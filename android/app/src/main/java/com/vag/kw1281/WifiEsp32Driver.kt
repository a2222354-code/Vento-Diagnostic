package com.vag.kw1281

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.BufferedInputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.util.ArrayDeque

/**
 * Wi-Fi TCP драйвер для связи с ESP32-S3, к которому по USB подключён KKL-кабель.
 *
 * Бинарный протокол поверх TCP (порт по умолчанию 3333, TCP_NODELAY):
 * Запросы Android -> ESP32:
 *   [0xAA, 0x01, addr, baudHi, baudLo]  -> 5-бодовая инициализация на стороне ESP32
 *   [0xAA, 0x02, len, data...]          -> Отправка байтов в USB KKL (1..240 байт)
 *   [0xAA, 0x03]                        -> Очистка USB/UART буферов
 *   [0xAA, 0x04]                        -> Запрос статуса подключённого USB KKL кабеля
 *
 * Ответы ESP32 -> Android:
 *   [0xAA, 0x81, status, errCode]       -> Результат 5-бодовой инициализации (1=OK, 0=ERR)
 *   [0xAA, 0x82, len, data...]          -> Принятые байты с линии K-Line
 *   [0xAA, 0x84, usbReady, vidH, vidL, pidH, pidL] -> Информация о USB KKL на ESP32
 */
class WifiEsp32Driver(
    private val host: String,
    private val port: Int = 3333,
    private val context: Context? = null
) : KLineTransport {

    data class Esp32UsbInfo(
        val usbReady: Boolean,
        val vendorId: Int,
        val productId: Int
    )

    private var socket: Socket? = null
    private var outputStream: OutputStream? = null
    private var readerJob: Job? = null
    private val driverScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val rxQueue = ArrayDeque<Byte>()
    private val rxSignal = Channel<Unit>(Channel.CONFLATED)
    private val writeLock = Any()

    @Volatile
    private var pending5BaudResult: CompletableDeferred<Pair<Boolean, Int>>? = null

    @Volatile
    private var pendingInfoResult: CompletableDeferred<Esp32UsbInfo>? = null

    private data class EspConnectRsp(
        val ok: Boolean,
        val codeOrEcho: Int,
        val kb1: Int,
        val kb2: Int,
        val extra: ByteArray
    )

    private data class EspBlockRsp(
        val status: Int,
        val payload: ByteArray
    )

    private data class EspSendRsp(
        val ok: Boolean,
        val errCode: Int,
        val extra: ByteArray
    )

    private data class EspConnectIdRsp(
        val status: Int,
        val codeOrEcho: Int,
        val kb1: Int,
        val kb2: Int,
        val blockFailStage: Int,
        val blocks: List<KwpRawBlock>,
        val extra: ByteArray
    )

    private data class EspXferRsp(
        val ok: Boolean,
        val failStage: Int,
        val failCode: Int,
        val blocks: List<KwpRawBlock>,
        val extra: ByteArray
    )

    @Volatile
    private var pendingKwpConnectResult: CompletableDeferred<EspConnectRsp>? = null

    @Volatile
    private var pendingKwpBlockResult: CompletableDeferred<EspBlockRsp>? = null

    @Volatile
    private var pendingKwpSendResult: CompletableDeferred<EspSendRsp>? = null

    @Volatile
    private var pendingKwpConnectIdResult: CompletableDeferred<EspConnectIdRsp>? = null

    @Volatile
    private var pendingKwpXferResult: CompletableDeferred<EspXferRsp>? = null

    override var lastError: String? = null
        private set

    override val isOpen: Boolean
        get() = socket?.let { it.isConnected && !it.isClosed } == true

    companion object {
        private const val MAGIC = 0xAA
        private const val CMD_5BAUD_INIT = 0x01
        private const val CMD_TX_DATA = 0x02
        private const val CMD_CLEAR_BUF = 0x03
        private const val CMD_PING_INFO = 0x04
        private const val CMD_KWP_CONNECT = 0x05
        private const val CMD_KWP_RECV_BLOCK = 0x06
        private const val CMD_KWP_SEND_BLOCK = 0x07
        private const val CMD_KWP_CONNECT_ID = 0x08
        private const val CMD_KWP_XFER = 0x09

        private const val RSP_5BAUD_DONE = 0x81
        private const val RSP_RX_DATA = 0x82
        private const val RSP_INFO = 0x84
        private const val RSP_KWP_CONNECT = 0x85
        private const val RSP_KWP_BLOCK = 0x86
        private const val RSP_KWP_SEND_DONE = 0x87
        private const val RSP_KWP_CONNECT_ID = 0x88
        private const val RSP_KWP_XFER = 0x89
    }

    @Suppress("DEPRECATION")
    private fun findWifiNetwork(): Network? {
        val ctx = context ?: return null
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
        return try {
            cm.allNetworks.firstOrNull { net ->
                val caps = cm.getNetworkCapabilities(net)
                caps != null &&
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
                    !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            }
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun open(): Boolean = withContext(Dispatchers.IO) {
        close()
        lastError = null

        val wifiNetwork = findWifiNetwork()
        var lastThrowable: Throwable? = null

        for (attempt in 1..2) {
            var s: Socket? = null
            try {
                s = Socket()
                s.tcpNoDelay = true
                s.keepAlive = true
                wifiNetwork?.let { net ->
                    try {
                        net.bindSocket(s)
                    } catch (_: Throwable) {}
                }
                s.connect(InetSocketAddress(host, port), 3500)

                socket = s
                outputStream = s.getOutputStream()

                val input = BufferedInputStream(s.getInputStream(), 2048)
                readerJob = driverScope.launch {
                    readLoop(input)
                }
                return@withContext true
            } catch (t: Throwable) {
                lastThrowable = t
                try { s?.close() } catch (_: Throwable) {}
                if (attempt == 1) {
                    delay(250)
                }
            }
        }

        val netHint = if (context != null && wifiNetwork == null) {
            " (Android не направляет трафик в Wi-Fi — выберите «Использовать сеть без интернета» или отключите мобильные данные)"
        } else ""
        lastError = "Не удалось подключиться к ESP32 ($host:$port): ${lastThrowable?.message ?: lastThrowable?.javaClass?.simpleName ?: "нет ответа"}$netHint"
        close()
        false
    }

    private suspend fun readLoop(input: BufferedInputStream) {
        try {
            while (driverScope.isActive && isOpen) {
                val b0 = input.read()
                if (b0 < 0) break
                if (b0 != MAGIC) continue

                val type = input.read()
                if (type < 0) break

                when (type) {
                    RSP_RX_DATA -> {
                        val len = input.read()
                        if (len < 0) break
                        if (len > 0) {
                            val buf = ByteArray(len)
                            var offset = 0
                            while (offset < len) {
                                val r = input.read(buf, offset, len - offset)
                                if (r < 0) return
                                offset += r
                            }
                            synchronized(rxQueue) {
                                for (byteVal in buf) {
                                    rxQueue.addLast(byteVal)
                                }
                            }
                            rxSignal.trySend(Unit)
                        }
                    }
                    RSP_5BAUD_DONE -> {
                        val status = input.read()
                        val err = input.read()
                        if (status < 0 || err < 0) break
                        pending5BaudResult?.complete((status == 1) to err)
                    }
                    RSP_INFO -> {
                        val ready = input.read()
                        val vh = input.read()
                        val vl = input.read()
                        val ph = input.read()
                        val pl = input.read()
                        if (ready < 0 || vh < 0 || vl < 0 || ph < 0 || pl < 0) break
                        val vid = ((vh and 0xFF) shl 8) or (vl and 0xFF)
                        val pid = ((ph and 0xFF) shl 8) or (pl and 0xFF)
                        pendingInfoResult?.complete(Esp32UsbInfo(ready == 1, vid, pid))
                    }
                    RSP_KWP_CONNECT -> {
                        val status = input.read()
                        val codeOrEcho = input.read()
                        val kb1 = input.read()
                        val kb2 = input.read()
                        val extraLen = input.read()
                        if (status < 0 || codeOrEcho < 0 || kb1 < 0 || kb2 < 0 || extraLen < 0) break
                        val extra = ByteArray(extraLen)
                        var offset = 0
                        while (offset < extraLen) {
                            val r = input.read(extra, offset, extraLen - offset)
                            if (r < 0) return
                            offset += r
                        }
                        pendingKwpConnectResult?.complete(
                            EspConnectRsp(status == 1, codeOrEcho, kb1 and 0xFF, kb2 and 0xFF, extra)
                        )
                    }
                    RSP_KWP_BLOCK -> {
                        val status = input.read()
                        val pLen = input.read()
                        if (status < 0 || pLen < 0) break
                        val payload = ByteArray(pLen)
                        var offset = 0
                        while (offset < pLen) {
                            val r = input.read(payload, offset, pLen - offset)
                            if (r < 0) return
                            offset += r
                        }
                        pendingKwpBlockResult?.complete(EspBlockRsp(status, payload))
                    }
                    RSP_KWP_SEND_DONE -> {
                        val status = input.read()
                        val errInfo = input.read()
                        val extraLen = input.read()
                        if (status < 0 || errInfo < 0 || extraLen < 0) break
                        val extra = ByteArray(extraLen)
                        var offset = 0
                        while (offset < extraLen) {
                            val r = input.read(extra, offset, extraLen - offset)
                            if (r < 0) return
                            offset += r
                        }
                        pendingKwpSendResult?.complete(EspSendRsp(status == 1, errInfo, extra))
                    }
                    RSP_KWP_CONNECT_ID -> {
                        val status = input.read()
                        val codeOrEcho = input.read()
                        val kb1 = input.read()
                        val kb2 = input.read()
                        val blockFailStage = input.read()
                        val numBlocks = input.read()
                        if (status < 0 || codeOrEcho < 0 || kb1 < 0 || kb2 < 0 || blockFailStage < 0 || numBlocks < 0) break
                        val blocks = ArrayList<KwpRawBlock>(numBlocks)
                        for (i in 0 until numBlocks) {
                            val bLen = input.read()
                            if (bLen < 0) return
                            val buf = ByteArray(bLen)
                            var offset = 0
                            while (offset < bLen) {
                                val r = input.read(buf, offset, bLen - offset)
                                if (r < 0) return
                                offset += r
                            }
                            if (bLen >= 3) {
                                val lenVal = buf[0].toInt() and 0xFF
                                val cntVal = buf[1].toInt() and 0xFF
                                val titleVal = buf[2].toInt() and 0xFF
                                val data = if (bLen > 3) buf.copyOfRange(3, bLen) else ByteArray(0)
                                blocks.add(KwpRawBlock(lenVal, cntVal, titleVal, data))
                            }
                        }
                        val extraLen = input.read()
                        if (extraLen < 0) break
                        val extra = ByteArray(extraLen)
                        var off = 0
                        while (off < extraLen) {
                            val r = input.read(extra, off, extraLen - off)
                            if (r < 0) return
                            off += r
                        }
                        pendingKwpConnectIdResult?.complete(
                            EspConnectIdRsp(
                                status = status,
                                codeOrEcho = codeOrEcho,
                                kb1 = kb1 and 0xFF,
                                kb2 = kb2 and 0xFF,
                                blockFailStage = blockFailStage,
                                blocks = blocks,
                                extra = extra
                            )
                        )
                    }
                    RSP_KWP_XFER -> {
                        val ok = input.read()
                        val failStage = input.read()
                        val failCode = input.read()
                        val numBlocks = input.read()
                        if (ok < 0 || failStage < 0 || failCode < 0 || numBlocks < 0) break
                        val blocks = ArrayList<KwpRawBlock>(numBlocks)
                        for (i in 0 until numBlocks) {
                            val bLen = input.read()
                            if (bLen < 0) return
                            val buf = ByteArray(bLen)
                            var offset = 0
                            while (offset < bLen) {
                                val r = input.read(buf, offset, bLen - offset)
                                if (r < 0) return
                                offset += r
                            }
                            if (bLen >= 3) {
                                val lenVal = buf[0].toInt() and 0xFF
                                val cntVal = buf[1].toInt() and 0xFF
                                val titleVal = buf[2].toInt() and 0xFF
                                val data = if (bLen > 3) buf.copyOfRange(3, bLen) else ByteArray(0)
                                blocks.add(KwpRawBlock(lenVal, cntVal, titleVal, data))
                            }
                        }
                        val extraLen = input.read()
                        if (extraLen < 0) break
                        val extra = ByteArray(extraLen)
                        var off = 0
                        while (off < extraLen) {
                            val r = input.read(extra, off, extraLen - off)
                            if (r < 0) return
                            off += r
                        }
                        pendingKwpXferResult?.complete(
                            EspXferRsp(
                                ok = ok == 1,
                                failStage = failStage,
                                failCode = failCode,
                                blocks = blocks,
                                extra = extra
                            )
                        )
                    }
                }
            }
        } catch (t: Throwable) {
            lastError = "Разрыв Wi-Fi соединения с ESP32: ${t.message ?: t.javaClass.simpleName}"
        } finally {
            pending5BaudResult?.complete(false to 0xFE)
            pendingInfoResult?.cancel()
            pendingKwpConnectResult?.cancel()
            pendingKwpBlockResult?.cancel()
            pendingKwpSendResult?.cancel()
            pendingKwpConnectIdResult?.cancel()
            pendingKwpXferResult?.cancel()
            rxSignal.trySend(Unit)
        }
    }

    private fun sendFrame(frame: ByteArray): Boolean {
        val out = outputStream ?: return false
        return try {
            synchronized(writeLock) {
                out.write(frame)
                out.flush()
            }
            true
        } catch (t: Throwable) {
            lastError = "Ошибка отправки в ESP32: ${t.message}"
            false
        }
    }

    suspend fun queryAdapterInfo(timeoutMs: Int = 1500): Esp32UsbInfo? = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext null
        val deferred = CompletableDeferred<Esp32UsbInfo>()
        pendingInfoResult = deferred
        if (!sendFrame(byteArrayOf(MAGIC.toByte(), CMD_PING_INFO.toByte()))) {
            pendingInfoResult = null
            return@withContext null
        }
        val info = withTimeoutOrNull(timeoutMs.toLong()) { deferred.await() }
        pendingInfoResult = null
        info
    }

    override suspend fun send5BaudInitAddress(
        address: Int,
        targetBaud: Int,
        onLog: (String) -> Unit
    ): Boolean = withContext(Dispatchers.IO) {
        if (!isOpen) {
            lastError = "Wi-Fi соединение с ESP32 закрыто"
            return@withContext false
        }

        synchronized(rxQueue) {
            rxQueue.clear()
        }

        onLog("Wi-Fi ESP32: запуск 5-бодовой инициализации (0x%02X -> %d бод)...".format(address, targetBaud))
        val deferred = CompletableDeferred<Pair<Boolean, Int>>()
        pending5BaudResult = deferred

        val frame = byteArrayOf(
            MAGIC.toByte(),
            CMD_5BAUD_INIT.toByte(),
            (address and 0xFF).toByte(),
            ((targetBaud shr 8) and 0xFF).toByte(),
            (targetBaud and 0xFF).toByte()
        )
        if (!sendFrame(frame)) {
            pending5BaudResult = null
            return@withContext false
        }

        val res = withTimeoutOrNull(4500L) { deferred.await() }
        pending5BaudResult = null

        if (res == null) {
            lastError = "Таймаут 5-бодовой инициализации на ESP32"
            return@withContext false
        }
        if (!res.first) {
            lastError = when (res.second) {
                1 -> "USB KKL кабель не подключён к порту USB-OTG платы ESP32"
                2 -> "Неподдерживаемый USB-UART адаптер в ESP32"
                else -> "Ошибка 5-бодовой посылки на ESP32 (код ${res.second})"
            }
            return@withContext false
        }
        true
    }

    override suspend fun connect5BaudWithHandshake(
        address: Int,
        targetBaud: Int,
        onLog: (String) -> Unit
    ): KwpHandshakeResult? = withContext(Dispatchers.IO) {
        if (!isOpen) {
            lastError = "Wi-Fi соединение с ESP32 закрыто"
            return@withContext KwpHandshakeResult(false)
        }

        synchronized(rxQueue) {
            rxQueue.clear()
        }

        onLog("Wi-Fi ESP32: 5-бод + аппаратное рукопожатие W4 (0x%02X -> %d бод)...".format(address, targetBaud))
        val deferred = CompletableDeferred<EspConnectRsp>()
        pendingKwpConnectResult = deferred

        val frame = byteArrayOf(
            MAGIC.toByte(),
            CMD_KWP_CONNECT.toByte(),
            (address and 0xFF).toByte(),
            ((targetBaud shr 8) and 0xFF).toByte(),
            (targetBaud and 0xFF).toByte()
        )
        if (!sendFrame(frame)) {
            pendingKwpConnectResult = null
            return@withContext KwpHandshakeResult(false)
        }

        val res = withTimeoutOrNull(8500L) { deferred.await() }
        pendingKwpConnectResult = null

        if (res == null) {
            lastError = "Таймаут аппаратного подключения на ESP32"
            onLog("Таймаут ожидания ответа от ESP32 при 5-бодовой инициализации.")
            return@withContext KwpHandshakeResult(false)
        }

        if (!res.ok) {
            when (res.codeOrEcho) {
                1 -> {
                    lastError = "USB KKL кабель не подключён к USB-OTG платы ESP32"
                    onLog("USB KKL кабель не обнаружен на ESP32.")
                }
                2 -> {
                    lastError = "Сбой 5-бодовой посылки на ESP32"
                    onLog("Сбой формирования 5-бодовой посылки на ESP32.")
                }
                3 -> {
                    val rxInfo = if (res.extra.isEmpty()) {
                        "байтов не получено"
                    } else {
                        "приняты байты: " + res.extra.joinToString(" ") { "0x%02X".format(it.toInt() and 0xFF) }
                    }
                    onLog("Нет синхробайта 0x55 на $targetBaud бод ($rxInfo).")
                }
                4 -> onLog("Получен 0x55 на $targetBaud бод, но таймаут KB1.")
                5 -> onLog("Получены 0x55 и KB1=0x%02X на $targetBaud бод, но таймаут KB2.".format(res.kb1))
                else -> onLog("Ошибка инициализации на ESP32 (код ${res.codeOrEcho}).")
            }
            return@withContext KwpHandshakeResult(false)
        }

        val echoOk = res.codeOrEcho == 1
        val echoTag = if (echoOk) "TX-эхо ~KB2 OK" else "нет TX-эхо ~KB2!"
        onLog("Ответ ЭБУ ($targetBaud бод): 0x55 KB1=0x%02X KB2=0x%02X (W4=30мс, $echoTag)".format(res.kb1, res.kb2))
        KwpHandshakeResult(success = true, kb1 = res.kb1, kb2 = res.kb2, txEchoOk = echoOk)
    }

    private fun formatSendErrorDetail(errCode: Int, extra: ByteArray): String {
        if (extra.size < 2) return "код $errCode"
        val sentB = extra[0].toInt() and 0xFF
        val gotEcho = extra[1].toInt() == 1
        val echoTxt = if (gotEcho) "OK" else "НЕТ"
        val rxTxt = if (extra.size > 2) {
            extra.copyOfRange(2, extra.size).joinToString(" ") { "0x%02X".format(it.toInt() and 0xFF) }
        } else "пусто"
        return "код $errCode, TX=0x%02X, эхо=$echoTxt, RX=[$rxTxt]".format(sentB)
    }

    override suspend fun connect5BaudAndReadIdFast(
        address: Int,
        targetBaud: Int,
        onLog: (String) -> Unit
    ): KwpFullConnectResult? = withContext(Dispatchers.IO) {
        if (!isOpen) {
            lastError = "Wi-Fi соединение с ESP32 закрыто"
            return@withContext KwpFullConnectResult(false)
        }

        synchronized(rxQueue) {
            rxQueue.clear()
        }

        onLog("Wi-Fi ESP32: 5-бод + W4 + чтение ID на борту ESP32 (0x%02X -> %d бод)...".format(address, targetBaud))
        val deferred = CompletableDeferred<EspConnectIdRsp>()
        pendingKwpConnectIdResult = deferred

        val frame = byteArrayOf(
            MAGIC.toByte(),
            CMD_KWP_CONNECT_ID.toByte(),
            (address and 0xFF).toByte(),
            ((targetBaud shr 8) and 0xFF).toByte(),
            (targetBaud and 0xFF).toByte()
        )
        if (!sendFrame(frame)) {
            pendingKwpConnectIdResult = null
            return@withContext KwpFullConnectResult(false)
        }

        val res = withTimeoutOrNull(11000L) { deferred.await() }
        pendingKwpConnectIdResult = null

        if (res == null) {
            lastError = "Таймаут аппаратного подключения на ESP32"
            onLog("Таймаут ожидания ответа от ESP32 при подключении.")
            return@withContext KwpFullConnectResult(false)
        }

        if (res.status == 0) {
            when (res.codeOrEcho) {
                1 -> {
                    lastError = "USB KKL кабель не подключён к USB-OTG платы ESP32"
                    onLog("USB KKL кабель не обнаружен на ESP32.")
                }
                2 -> {
                    lastError = "Сбой 5-бодовой посылки на ESP32"
                    onLog("Сбой формирования 5-бодовой посылки на ESP32.")
                }
                3 -> {
                    val rxInfo = if (res.extra.isEmpty()) {
                        "байтов не получено"
                    } else {
                        "приняты байты: " + res.extra.joinToString(" ") { "0x%02X".format(it.toInt() and 0xFF) }
                    }
                    onLog("Нет синхробайта 0x55 на $targetBaud бод ($rxInfo).")
                }
                4 -> onLog("Получен 0x55 на $targetBaud бод, но таймаут KB1.")
                5 -> onLog("Получены 0x55 и KB1=0x%02X на $targetBaud бод, но таймаут KB2.".format(res.kb1))
                else -> onLog("Ошибка инициализации на ESP32 (код ${res.codeOrEcho}).")
            }
            return@withContext KwpFullConnectResult(false)
        }

        val echoOk = res.codeOrEcho == 1
        val echoTag = if (echoOk) "TX-эхо ~KB2 OK" else "нет TX-эхо ~KB2!"
        onLog("Ответ ЭБУ ($targetBaud бод): 0x55 KB1=0x%02X KB2=0x%02X (W4=30мс, $echoTag)".format(res.kb1, res.kb2))

        if (res.status != 1) {
            when (res.blockFailStage) {
                2 -> onLog("ЭБУ не начал передачу блока ID (таймаут ожидания).")
                3 -> {
                    val hex = res.extra.joinToString(" ") { "0x%02X".format(it.toInt() and 0xFF) }
                    onLog("Некорректный старт блока ID от ЭБУ: $hex")
                }
                4 -> onLog("Обрыв приёма блока ID в середине (таймаут байта).")
                5 -> {
                    val detail = if (res.extra.isNotEmpty()) {
                        formatSendErrorDetail(res.extra[0].toInt() and 0xFF, res.extra.copyOfRange(1, res.extra.size))
                    } else "нет деталей"
                    onLog("Сбой локального ACK 0x09 на ESP32 (W3=8мс, $detail).")
                }
                6 -> {
                    val badEnd = res.extra.firstOrNull()?.let { "0x%02X".format(it.toInt() and 0xFF) } ?: "?"
                    onLog("Сдвиг кадра ID: вместо конца блока 0x03 принят байт $badEnd.")
                }
                else -> onLog("Сбой цикла чтения ID блоков (этап ${res.blockFailStage}).")
            }
            return@withContext KwpFullConnectResult(
                success = false,
                kb1 = res.kb1,
                kb2 = res.kb2,
                txEchoOk = echoOk,
                blocks = res.blocks
            )
        }

        KwpFullConnectResult(
            success = true,
            kb1 = res.kb1,
            kb2 = res.kb2,
            txEchoOk = echoOk,
            blocks = res.blocks
        )
    }

    override suspend fun exchangeKwpBlocksFast(
        counter: Int,
        title: Int,
        payload: ByteArray,
        readUntilEndOfTurn: Boolean,
        replyTimeoutMs: Int,
        onLog: (String) -> Unit
    ): KwpFastExchangeResult? = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext KwpFastExchangeResult(false)

        val modeFlags = if (readUntilEndOfTurn) 2 else 1
        val tClamped = replyTimeoutMs.coerceIn(100, 10000)
        val totalLen = (3 + payload.size).coerceAtMost(64)

        val deferred = CompletableDeferred<EspXferRsp>()
        pendingKwpXferResult = deferred

        val frame = ByteArray(6 + totalLen)
        frame[0] = MAGIC.toByte()
        frame[1] = CMD_KWP_XFER.toByte()
        frame[2] = modeFlags.toByte()
        frame[3] = ((tClamped shr 8) and 0xFF).toByte()
        frame[4] = (tClamped and 0xFF).toByte()
        frame[5] = totalLen.toByte()
        frame[6] = totalLen.toByte()
        frame[7] = (counter and 0xFF).toByte()
        frame[8] = (title and 0xFF).toByte()
        if (payload.isNotEmpty()) {
            System.arraycopy(payload, 0, frame, 9, totalLen - 3)
        }

        if (!sendFrame(frame)) {
            pendingKwpXferResult = null
            return@withContext KwpFastExchangeResult(false)
        }

        val waitMs = if (readUntilEndOfTurn) (tClamped + 6000L) else (tClamped + 2500L)
        val res = withTimeoutOrNull(waitMs) { deferred.await() }
        pendingKwpXferResult = null

        if (res == null) {
            onLog("Таймаут TCP при обмене блоками с ESP32.")
            return@withContext KwpFastExchangeResult(false)
        }

        if (!res.ok) {
            when (res.failStage) {
                1 -> {
                    val detail = formatSendErrorDetail(res.failCode, res.extra)
                    onLog("Сбой отправки команды 0x%02X на ESP32 ($detail).".format(title))
                }
                2 -> {
                    val extraTxt = if (res.extra.isNotEmpty()) {
                        res.extra.joinToString(" ") { "0x%02X".format(it.toInt() and 0xFF) }
                    } else ""
                    onLog("Сбой приёма ответа от ЭБУ (код ${res.failCode}${if (extraTxt.isNotEmpty()) ", [$extraTxt]" else ""}).")
                }
                3 -> {
                    val detail = formatSendErrorDetail(res.failCode, res.extra)
                    onLog("Сбой локального ACK 0x09 в ответе ($detail).")
                }
            }
            return@withContext KwpFastExchangeResult(false, res.blocks)
        }

        KwpFastExchangeResult(true, res.blocks)
    }

    override suspend fun receiveKwpBlockFast(
        timeoutMs: Int,
        autoAckIfNot09: Boolean,
        onLog: (String) -> Unit
    ): KwpFastBlockResult = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext KwpFastBlockResult(KwpFastBlockOutcome.FAILED)

        val deferred = CompletableDeferred<EspBlockRsp>()
        pendingKwpBlockResult = deferred
        val tClamped = timeoutMs.coerceIn(100, 10000)
        val flags = if (autoAckIfNot09) 1 else 0
        val frame = byteArrayOf(
            MAGIC.toByte(),
            CMD_KWP_RECV_BLOCK.toByte(),
            ((tClamped shr 8) and 0xFF).toByte(),
            (tClamped and 0xFF).toByte(),
            flags.toByte()
        )
        if (!sendFrame(frame)) {
            pendingKwpBlockResult = null
            return@withContext KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
        }

        val res = withTimeoutOrNull((tClamped + 2500).toLong()) { deferred.await() }
        pendingKwpBlockResult = null

        if (res == null) {
            onLog("Таймаут TCP при чтении блока с ESP32.")
            return@withContext KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
        }

        when (res.status) {
            1 -> {
                if (res.payload.size < 3) return@withContext KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
                val len = res.payload[0].toInt() and 0xFF
                val counter = res.payload[1].toInt() and 0xFF
                val title = res.payload[2].toInt() and 0xFF
                val data = if (res.payload.size > 3) res.payload.copyOfRange(3, res.payload.size) else ByteArray(0)
                val acked = autoAckIfNot09 && title != 0x09
                KwpFastBlockResult(
                    outcome = KwpFastBlockOutcome.OK,
                    block = KwpRawBlock(len, counter, title, data),
                    autoAckSent = acked,
                    autoAckFailed = false
                )
            }
            2 -> {
                onLog("ЭБУ не начал передачу блока (таймаут ожидания).")
                KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
            }
            3 -> {
                val hex = res.payload.joinToString(" ") { "0x%02X".format(it.toInt() and 0xFF) }
                onLog("Некорректный старт блока от ЭБУ: $hex")
                KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
            }
            4 -> {
                onLog("Обрыв приёма блока в середине (таймаут байта).")
                KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
            }
            5 -> {
                val p = res.payload
                if (p.isEmpty()) return@withContext KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
                val bLen = p[0].toInt() and 0xFF
                if (bLen < 3 || p.size < 1 + bLen + 4) {
                    onLog("Сбой локального ACK 0x09 на ESP32.")
                    return@withContext KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
                }
                val cnt = p[2].toInt() and 0xFF
                val title = p[3].toInt() and 0xFF
                val data = if (bLen > 3) p.copyOfRange(4, 1 + bLen) else ByteArray(0)
                val off = 1 + bLen
                val sendErr = p[off].toInt() and 0xFF
                val sentB = p[off + 1]
                val gotEcho = p[off + 2]
                val rxCapLen = p[off + 3].toInt() and 0xFF
                val rxCap = if (rxCapLen > 0 && p.size >= off + 4 + rxCapLen) {
                    p.copyOfRange(off + 4, off + 4 + rxCapLen)
                } else ByteArray(0)
                val detail = formatSendErrorDetail(sendErr, byteArrayOf(sentB, gotEcho) + rxCap)
                onLog("Сбой локального ACK 0x09 (W3=8мс, $detail).")
                KwpFastBlockResult(
                    outcome = KwpFastBlockOutcome.OK,
                    block = KwpRawBlock(bLen, cnt, title, data),
                    autoAckSent = false,
                    autoAckFailed = true
                )
            }
            else -> KwpFastBlockResult(KwpFastBlockOutcome.FAILED)
        }
    }

    override suspend fun sendKwpBlockFast(
        counter: Int,
        title: Int,
        payload: ByteArray,
        onLog: (String) -> Unit
    ): Boolean? = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext false
        val totalLen = (3 + payload.size).coerceAtMost(64)
        val deferred = CompletableDeferred<EspSendRsp>()
        pendingKwpSendResult = deferred

        val frame = ByteArray(3 + totalLen)
        frame[0] = MAGIC.toByte()
        frame[1] = CMD_KWP_SEND_BLOCK.toByte()
        frame[2] = totalLen.toByte()
        frame[3] = totalLen.toByte()
        frame[4] = (counter and 0xFF).toByte()
        frame[5] = (title and 0xFF).toByte()
        if (payload.isNotEmpty()) {
            System.arraycopy(payload, 0, frame, 6, totalLen - 3)
        }

        if (!sendFrame(frame)) {
            pendingKwpSendResult = null
            return@withContext false
        }

        val res = withTimeoutOrNull(3500L) { deferred.await() }
        pendingKwpSendResult = null

        if (res == null) {
            onLog("Таймаут TCP при передаче блока на ESP32.")
            return@withContext false
        }
        if (!res.ok) {
            val detail = formatSendErrorDetail(res.errCode, res.extra)
            onLog("Сбой передачи блока на ESP32 ($detail).")
            return@withContext false
        }
        true
    }

    private fun unreadByte(b: Int) {
        synchronized(rxQueue) {
            rxQueue.addFirst((b and 0xFF).toByte())
        }
        rxSignal.trySend(Unit)
    }

    override suspend fun readByte(timeoutMs: Int): Int = withContext(Dispatchers.IO) {
        synchronized(rxQueue) {
            if (rxQueue.isNotEmpty()) {
                return@withContext rxQueue.removeFirst().toInt() and 0xFF
            }
        }
        if (!isOpen) return@withContext -1

        val deadline = System.currentTimeMillis() + timeoutMs
        while (isOpen) {
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0) break

            withTimeoutOrNull(remaining) {
                rxSignal.receive()
            }

            synchronized(rxQueue) {
                if (rxQueue.isNotEmpty()) {
                    return@withContext rxQueue.removeFirst().toInt() and 0xFF
                }
            }
        }
        -1
    }

    override suspend fun writeByteAndVerifyAck(
        b: Byte,
        timeoutMs: Int,
        maxRetries: Int
    ): Boolean = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext false
        val sentVal = b.toInt() and 0xFF
        val compExpected = (sentVal xor 0xFF) and 0xFF
        val wifiTimeout = maxOf(timeoutMs, 450)

        for (attempt in 1..maxRetries) {
            val frame = byteArrayOf(MAGIC.toByte(), CMD_TX_DATA.toByte(), 1, b)
            if (!sendFrame(frame)) return@withContext false

            val start = System.currentTimeMillis()
            var gotEcho = false

            while (true) {
                val remaining = (wifiTimeout - (System.currentTimeMillis() - start)).toInt()
                if (remaining <= 0) break

                val rx = readByte(remaining)
                if (rx < 0) break

                if (!gotEcho && rx == sentVal) {
                    gotEcho = true
                    continue
                }
                if (rx == compExpected) {
                    delay(2)
                    return@withContext true
                }
                if (rx == sentVal) {
                    continue
                }
            }
            delay(5)
        }
        false
    }

    override suspend fun sendEndMarker(timeoutMs: Int) = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext
        val frame = byteArrayOf(MAGIC.toByte(), CMD_TX_DATA.toByte(), 1, 0x03)
        if (sendFrame(frame)) {
            val echoWait = maxOf(timeoutMs, 180)
            val rx = readByte(echoWait)
            if (rx >= 0 && rx != 0x03) {
                unreadByte(rx)
            }
            delay(5)
        }
    }

    override suspend fun writeRawByte(b: Byte, timeoutMs: Int) = withContext(Dispatchers.IO) {
        if (!isOpen) return@withContext
        val sentVal = b.toInt() and 0xFF
        val frame = byteArrayOf(MAGIC.toByte(), CMD_TX_DATA.toByte(), 1, b)
        if (sendFrame(frame)) {
            val echoWait = maxOf(timeoutMs, 180)
            val rx = readByte(echoWait)
            if (rx >= 0 && rx != sentVal) {
                unreadByte(rx)
            }
        }
    }

    override fun clearBuffers() {
        synchronized(rxQueue) {
            rxQueue.clear()
        }
        if (isOpen) {
            driverScope.launch {
                sendFrame(byteArrayOf(MAGIC.toByte(), CMD_CLEAR_BUF.toByte()))
            }
        }
    }

    override fun close() {
        synchronized(rxQueue) {
            rxQueue.clear()
        }
        pending5BaudResult?.cancel()
        pending5BaudResult = null
        pendingInfoResult?.cancel()
        pendingInfoResult = null
        pendingKwpConnectResult?.cancel()
        pendingKwpConnectResult = null
        pendingKwpBlockResult?.cancel()
        pendingKwpBlockResult = null
        pendingKwpSendResult?.cancel()
        pendingKwpSendResult = null
        pendingKwpConnectIdResult?.cancel()
        pendingKwpConnectIdResult = null
        pendingKwpXferResult?.cancel()
        pendingKwpXferResult = null
        try {
            readerJob?.cancel()
        } catch (_: Throwable) {}
        readerJob = null
        try {
            socket?.close()
        } catch (_: Throwable) {}
        socket = null
        outputStream = null
    }
}
