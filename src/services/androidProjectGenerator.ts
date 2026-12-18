/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import JSZip from 'jszip';

export interface AndroidProjectFile {
  path: string;
  filename: string;
  language: 'kotlin' | 'xml' | 'groovy' | 'markdown' | 'yaml' | 'properties' | 'cpp';
  description: string;
  content: string;
}

export const ANDROID_PROJECT_FILES: AndroidProjectFile[] = [
  {
    path: '.github/workflows/build-apk.yml',
    filename: 'build-apk.yml',
    language: 'yaml',
    description: 'GitHub Actions воркфлоу для автоматической сборки APK и прошивки ESP32-S3 (.bin) в облаке GitHub',
    content: `name: Build Android APK & ESP32-S3 Firmware (KW1281 Diag)

on:
  push:
    branches: [ main, master ]
  pull_request:
    branches: [ main, master ]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  build:
    name: Build Debug APK
    runs-on: ubuntu-latest

    steps:
      - name: 1. Checkout repository
        uses: actions/checkout@v6

      - name: 2. Set up Java JDK 17
        uses: actions/setup-java@v5
        with:
          java-version: '17'
          distribution: 'temurin'

      - name: 3. Download and Install Gradle 8.4
        run: |
          wget -q https://services.gradle.org/distributions/gradle-8.4-bin.zip
          unzip -q gradle-8.4-bin.zip
          echo "$GITHUB_WORKSPACE/gradle-8.4/bin" >> $GITHUB_PATH

      - name: 4. Build Debug APK with Gradle
        run: |
          export PATH="$GITHUB_WORKSPACE/gradle-8.4/bin:$PATH"
          export ANDROID_HOME="/usr/local/lib/android/sdk"
          export ANDROID_SDK_ROOT="/usr/local/lib/android/sdk"

          # Pre-accept Android SDK licenses
          mkdir -p "$ANDROID_HOME/licenses" || true
          echo "24333f8a63b6825ea9c5514f83c2829b004d1fee" > "$ANDROID_HOME/licenses/android-sdk-license" || true
          echo "d56f5187479edd34eabfb83902802b63065e7a56" >> "$ANDROID_HOME/licenses/android-sdk-license" || true
          echo "84831b9409646a918e30573bab4c9c91346d8abd" > "$ANDROID_HOME/licenses/android-sdk-preview-license" || true

          mkdir -p "$GITHUB_WORKSPACE/apk-out"

          if [ -f "android/build.gradle.kts" ]; then
            (cd android && gradle assembleDebug --stacktrace --no-daemon)
            cp android/app/build/outputs/apk/debug/app-debug.apk "$GITHUB_WORKSPACE/apk-out/vento-kw1281-debug.apk"
          else
            gradle assembleDebug --stacktrace --no-daemon
            cp app/build/outputs/apk/debug/app-debug.apk "$GITHUB_WORKSPACE/apk-out/vento-kw1281-debug.apk"
          fi

          ls -lh "$GITHUB_WORKSPACE/apk-out/vento-kw1281-debug.apk"

      - name: 5. Upload Debug APK (Direct .apk)
        uses: actions/upload-artifact@v7
        with:
          name: vento-kw1281-debug.apk
          path: apk-out/vento-kw1281-debug.apk
          archive: false
          if-no-files-found: error
          retention-days: 14

  build-esp32:
    name: Build ESP32-S3 SuperMini (.bin)
    runs-on: ubuntu-latest

    steps:
      - name: 1. Checkout repository
        uses: actions/checkout@v6

      - name: 2. Install Arduino CLI
        uses: arduino/setup-arduino-cli@v2

      - name: 3. Install ESP32 Arduino Core & esptool
        run: |
          arduino-cli config init --overwrite || true
          arduino-cli config set board_manager.additional_urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
          arduino-cli core update-index
          arduino-cli core install esp32:esp32
          python3 -m pip install --break-system-packages pyserial esptool || true

      - name: 4. Compile ESP32-S3 SuperMini Firmware (.bin)
        run: |
          SKETCH_DIR="esp32/esp32_kkl_wifi_bridge"
          if [ ! -d "$SKETCH_DIR" ] && [ -d "android/esp32/esp32_kkl_wifi_bridge" ]; then
            SKETCH_DIR="android/esp32/esp32_kkl_wifi_bridge"
          fi

          mkdir -p esp32-s3-supermini-bin

          # Настройки строго для ESP32-S3 SuperMini:
          # USBMode=hwcdc (Hardware CDC and JTAG), CDCOnBoot=default (Disabled),
          # FlashSize=4M (4MB), PSRAM=disabled
          arduino-cli compile --fqbn "esp32:esp32:esp32s3:USBMode=hwcdc,CDCOnBoot=default,FlashSize=4M,PSRAM=disabled" --output-dir esp32-s3-supermini-bin "$SKETCH_DIR"

          if [ ! -f "esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.merged.bin" ]; then
            BOOT_APP0=$(find "$HOME/.arduino15" -name "boot_app0.bin" | head -n 1 || true)
            PARTS="0x0 esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.bootloader.bin 0x8000 esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.partitions.bin"
            if [ -n "$BOOT_APP0" ] && [ -f "$BOOT_APP0" ]; then
              PARTS="$PARTS 0xe000 $BOOT_APP0"
            fi
            PARTS="$PARTS 0x10000 esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.bin"
            python3 -m esptool --chip esp32s3 merge-bin -o esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.merged.bin --flash-mode dio --flash-freq 80m --flash-size 4MB $PARTS || python3 -m esptool --chip esp32s3 merge_bin -o esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.merged.bin --flash_mode dio --flash_freq 80m --flash_size 4MB $PARTS
          fi

          cat > esp32-s3-supermini-bin/FLASH_INFO.txt << 'EOF'
          ESP32-S3 SuperMini — VENTO-KKL-WIFI Firmware (.bin)
          =====================================================
          1. Единый файл (ESP Web Tool / esptool на адрес 0x0):
             esp32_kkl_wifi_bridge.ino.merged.bin  -> 0x0

          2. Раздельные файлы (Flash Download Tool / esptool):
             esp32_kkl_wifi_bridge.ino.bootloader.bin -> 0x0
             esp32_kkl_wifi_bridge.ino.partitions.bin -> 0x8000
             esp32_kkl_wifi_bridge.ino.bin            -> 0x10000

          Перед прошивкой переведите SuperMini в режим загрузчика:
          Зажмите BOOT -> нажмите RST -> отпустите BOOT.
          После прошивки нажмите RST.
          EOF

          ls -lh esp32-s3-supermini-bin

      - name: 5. Upload ESP32-S3 Merged Firmware (.bin Direct)
        uses: actions/upload-artifact@v7
        with:
          name: esp32_kkl_wifi_bridge.ino.merged.bin
          path: esp32-s3-supermini-bin/esp32_kkl_wifi_bridge.ino.merged.bin
          archive: false
          if-no-files-found: error
          retention-days: 14

      - name: 6. Upload All ESP32-S3 .bin Files (Archive)
        uses: actions/upload-artifact@v7
        with:
          name: esp32-s3-supermini-kkl-bin
          path: esp32-s3-supermini-bin/
          archive: true
          if-no-files-found: error
          retention-days: 14
`
  },
  {
    path: 'app/src/main/java/com/vag/kw1281/KLineTransport.kt',
    filename: 'KLineTransport.kt',
    language: 'kotlin',
    description: 'Единый интерфейс транспорта K-Line (USB OTG и Wi-Fi ESP32)',
    content: `package com.vag.kw1281

data class KwpHandshakeResult(
    val success: Boolean,
    val kb1: Int = -1,
    val kb2: Int = -1,
    val txEchoOk: Boolean = true
)

data class KwpRawBlock(
    val len: Int,
    val counter: Int,
    val title: Int,
    val data: ByteArray
)

enum class KwpFastBlockOutcome {
    NOT_SUPPORTED,
    OK,
    FAILED
}

data class KwpFastBlockResult(
    val outcome: KwpFastBlockOutcome,
    val block: KwpRawBlock? = null,
    val autoAckSent: Boolean = false,
    val autoAckFailed: Boolean = false
)

data class KwpFullConnectResult(
    val success: Boolean,
    val kb1: Int = -1,
    val kb2: Int = -1,
    val txEchoOk: Boolean = true,
    val blocks: List<KwpRawBlock> = emptyList()
)

data class KwpFastExchangeResult(
    val ok: Boolean,
    val blocks: List<KwpRawBlock> = emptyList()
)

/**
 * Общий транспортный интерфейс шины K-Line для протокола KWP1281.
 * Позволяет работать как напрямую через USB-OTG (FTDI/CH340),
 * так и через Wi-Fi мост на базе ESP32 с подключённым USB KKL кабелем.
 */
interface KLineTransport {
    val isOpen: Boolean
    val lastError: String?

    suspend fun send5BaudInitAddress(
        address: Int = 0x01,
        targetBaud: Int = 9600,
        onLog: (String) -> Unit
    ): Boolean

    suspend fun connect5BaudWithHandshake(
        address: Int = 0x01,
        targetBaud: Int = 9600,
        onLog: (String) -> Unit
    ): KwpHandshakeResult? = null

    suspend fun connect5BaudAndReadIdFast(
        address: Int = 0x01,
        targetBaud: Int = 9600,
        onLog: (String) -> Unit
    ): KwpFullConnectResult? = null

    suspend fun exchangeKwpBlocksFast(
        counter: Int,
        title: Int,
        payload: ByteArray = ByteArray(0),
        readUntilEndOfTurn: Boolean = false,
        replyTimeoutMs: Int = 2000,
        onLog: (String) -> Unit = {}
    ): KwpFastExchangeResult? = null

    suspend fun receiveKwpBlockFast(
        timeoutMs: Int,
        autoAckIfNot09: Boolean = false,
        onLog: (String) -> Unit = {}
    ): KwpFastBlockResult = KwpFastBlockResult(KwpFastBlockOutcome.NOT_SUPPORTED)

    suspend fun sendKwpBlockFast(
        counter: Int,
        title: Int,
        payload: ByteArray,
        onLog: (String) -> Unit = {}
    ): Boolean? = null

    suspend fun readByte(timeoutMs: Int): Int

    suspend fun writeByteAndVerifyAck(
        b: Byte,
        timeoutMs: Int = 300,
        maxRetries: Int = 4
    ): Boolean

    suspend fun sendEndMarker(timeoutMs: Int = 300)

    suspend fun writeRawByte(b: Byte, timeoutMs: Int = 300)

    fun clearBuffers()

    fun close()
}
`
  },
  {
    path: 'app/src/main/java/com/vag/kw1281/WifiEsp32Driver.kt',
    filename: 'WifiEsp32Driver.kt',
    language: 'kotlin',
    description: 'TCP Wi-Fi драйвер связи с ESP32-S3 и подключённым USB KKL кабелем',
    content: `package com.vag.kw1281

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
        lastError = "Не удалось подключиться к ESP32 ($host:$port): \${lastThrowable?.message ?: lastThrowable?.javaClass?.simpleName ?: "нет ответа"}$netHint"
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
            lastError = "Разрыв Wi-Fi соединения с ESP32: \${t.message ?: t.javaClass.simpleName}"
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
            lastError = "Ошибка отправки в ESP32: \${t.message}"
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
                else -> "Ошибка 5-бодовой посылки на ESP32 (код \${res.second})"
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
                else -> onLog("Ошибка инициализации на ESP32 (код \${res.codeOrEcho}).")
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
                else -> onLog("Ошибка инициализации на ESP32 (код \${res.codeOrEcho}).")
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
                else -> onLog("Сбой цикла чтения ID блоков (этап \${res.blockFailStage}).")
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
                    onLog("Сбой приёма ответа от ЭБУ (код \${res.failCode}\${if (extraTxt.isNotEmpty()) ", [$extraTxt]" else ""}).")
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
`
  },
  {
    path: 'app/src/main/java/com/vag/kw1281/Ftdi5BaudDriver.kt',
    filename: 'Ftdi5BaudDriver.kt',
    language: 'kotlin',
    description: 'Отказоустойчивый высокоточный драйвер K-Line / FTDI FT232 для KW1281 (200.0 мс/бит)',
    content: `package com.vag.kw1281

import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import com.hoho.android.usbserial.driver.FtdiSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.util.ArrayDeque

/**
 * Высокоточный аппаратный драйвер FTDI FT232 для шины K-Line / VAG KWP1281.
 *
 * Ключевые особенности надёжности:
 * 1. 5-бодовая посылка формируется через стандартный аппаратный Break (setBreak).
 * 2. Абсолютный дедлайн 200.0 мс на бит (start + N * 200ms) без накопления ошибки.
 * 3. Пауза 250 мс перед стартом, стоп-бит 200 мс, пауза 25 мс до чтения ответа.
 * 4. Удержание линий DTR/RTS (питание трансивера K-Line) и FTDI Latency Timer = 2 мс.
 * 5. Буферизация FTDI через 256-байтный буфер с поддержкой unreadByte (возврат чужого байта в очередь).
 * 6. Фильтрация однопроводного K-Line эхо (isEchoOrComplement) без потери входящих байтов от ЭБУ.
 */
class Ftdi5BaudDriver(
    private val usbManager: UsbManager,
    private val device: UsbDevice
) : KLineTransport {
    private var connection: UsbDeviceConnection? = null
    private var port: UsbSerialPort? = null

    private val rxQueue = ArrayDeque<Byte>()
    override var lastError: String? = null
        private set

    override val isOpen: Boolean
        get() = port?.isOpen == true && connection != null

    companion object {
        private const val BIT_DURATION_NANOS = 200_000_000L // 200.0 мс = 5 бод
    }

    suspend fun open(baud: Int = 9600): Boolean = withContext(Dispatchers.IO) {
        try {
            close()
            lastError = null

            connection = usbManager.openDevice(device) ?: run {
                lastError = "Не удалось открыть USB подключение к FTDI"
                return@withContext false
            }

            val prober = try {
                UsbSerialProber.getDefaultProber().probeDevice(device)
            } catch (t: Throwable) {
                null
            }
            val driver = prober ?: FtdiSerialDriver(device)
            if (driver.ports.isEmpty()) {
                lastError = "COM порт не обнаружен в драйвере FTDI"
                return@withContext false
            }

            val p = driver.ports[0]
            port = p
            p.open(connection)

            // Устанавливаем режим UART 8N1 и активные DTR/RTS
            setUartMode(baud)

            // Снижаем FTDI Latency Timer до 1 мс для минимальной задержки K-Line при опросе датчиков
            try {
                connection?.controlTransfer(0x40, 0x09, 1, 1, null, 0, 100)
            } catch (t: Throwable) {}

            // Первичная очистка буферов
            try { p.purgeHwBuffers(true, true) } catch (t: Throwable) {}
            synchronized(rxQueue) {
                rxQueue.clear()
            }

            true
        } catch (t: Throwable) {
            lastError = "\${t.javaClass.simpleName}: \${t.message}"
            t.printStackTrace()
            false
        }
    }

    /**
     * Установка физического состояния линии TX через аппаратный UART Break:
     * high = true  -> Mark (TX = 5 В, K-Line = 12 В, неактивна/Idle)  -> Break OFF
     * high = false -> Space (TX = 0 В, K-Line = 0 В, активна)        -> Break ON
     */
    fun setPinState(high: Boolean) {
        try {
            port?.setBreak(!high)
        } catch (t: Throwable) {
            lastError = "setBreak error: \${t.message}"
        }
    }

    /**
     * Конфигурация режима UART (8N1) и удержание линий питания K-Line (DTR/RTS)
     */
    fun setUartMode(baud: Int = 9600) {
        try {
            port?.setBreak(false)
            port?.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
            port?.setDTR(true)
            port?.setRTS(true)
        } catch (t: Throwable) {
            lastError = "setUartMode error: \${t.message}"
        }
    }

    /**
     * Посылка 5-бодовой последовательности инициализации адреса ЭБУ
     * по абсолютному дедлайну согласно спецификации KWP1281 (2000.0 мс на посылку).
     */
    override suspend fun send5BaudInitAddress(
        address: Int,
        targetBaud: Int,
        onLog: (String) -> Unit
    ): Boolean = withContext(Dispatchers.IO) {
        val p = port ?: run {
            lastError = "Порт не открыт"
            return@withContext false
        }
        onLog("Инициализация K-Line (DTR/RTS активны, пауза 250 мс)...")

        try {
            // 1. Убеждаемся, что режим UART установлен и линия в состоянии Idle (HIGH, 12 В)
            setUartMode(targetBaud)
            setPinState(true)

            // 2. Пауза перед стартом: ~250 мс
            Thread.sleep(250)

            onLog("5 бод: посылка адреса 0x%02X (200.0 мс/бит, 7O1)...".format(address))

            val tStart = System.nanoTime()

            fun waitExactDeadline(stepIndex: Int) {
                val deadline = tStart + (stepIndex * BIT_DURATION_NANOS)
                while (System.nanoTime() < deadline) {
                    val remainingMs = (deadline - System.nanoTime()) / 1_000_000L
                    if (remainingMs > 12) {
                        try {
                            Thread.sleep(remainingMs - 6)
                        } catch (e: InterruptedException) {}
                    }
                }
            }

            // Шаг 1. Старт-бит: TX = LOW (0 В на K-Line), 200 мс
            setPinState(false)
            waitExactDeadline(1)

            // Шаги 2..8. 7 бит адреса, LSB first, по 200 мс каждый
            var parity = 0
            for (i in 0 until 7) {
                val bit = (address shr i) and 0x01
                parity = parity xor bit
                setPinState(bit == 1)
                waitExactDeadline(2 + i)
            }

            // Шаг 9. Бит чётности: TX = !(parity) -> нечётная чётность (odd), 200 мс
            val parityBit = if (parity != 0) 0 else 1
            setPinState(parityBit == 1)
            waitExactDeadline(9)

            // Шаг 10. Стоп-бит: TX = HIGH (12 В на K-Line), ровно 200 мс
            setPinState(true)
            waitExactDeadline(10)

            // Шаг 11. Дополнительная пауза после стопа: 25 мс
            Thread.sleep(25)

            // Шаг 12. Переключение UART на приём ответа от ЭБУ (8N1)
            setUartMode(targetBaud)

            // Очищаем приёмную очередь и аппаратные буферы от следов break-сигнала
            synchronized(rxQueue) {
                rxQueue.clear()
            }
            try {
                p.purgeHwBuffers(true, true)
            } catch (t: Throwable) {}

            onLog("5-бодовая посылка завершена (2000 мс). Ожидание ответа на $targetBaud бод 8N1...")
            true
        } catch (t: Throwable) {
            lastError = "\${t.javaClass.simpleName}: \${t.message}"
            onLog("Ошибка 5-бодовой посылки: \${t.message ?: t.javaClass.simpleName}")
            false
        }
    }

    private fun unreadByte(b: Int) {
        synchronized(rxQueue) {
            rxQueue.addFirst((b and 0xFF).toByte())
        }
    }

    /**
     * Побайтовое чтение из FTDI с таймаутом через 256-байтный буфер
     */
    override suspend fun readByte(timeoutMs: Int): Int = withContext(Dispatchers.IO) {
        val p = port ?: return@withContext -1

        synchronized(rxQueue) {
            if (rxQueue.isNotEmpty()) {
                return@withContext rxQueue.removeFirst().toInt() and 0xFF
            }
        }

        val start = System.currentTimeMillis()
        val tempBuf = ByteArray(256)

        while (true) {
            val remaining = (timeoutMs - (System.currentTimeMillis() - start)).toInt()
            if (remaining <= 0) break
            val slice = remaining.coerceIn(2, 20)

            try {
                val readLen = p.read(tempBuf, slice)
                if (readLen > 0) {
                    synchronized(rxQueue) {
                        for (i in 0 until readLen) {
                            rxQueue.addLast(tempBuf[i])
                        }
                        if (rxQueue.isNotEmpty()) {
                            return@withContext rxQueue.removeFirst().toInt() and 0xFF
                        }
                    }
                }
            } catch (t: Throwable) {
                lastError = "\${t.javaClass.simpleName}: \${t.message}"
            }
        }
        return@withContext -1
    }

    /**
     * Отправка байта с подтверждением инверсией от ЭБУ (~byte)
     * и корректной фильтрацией собственного loopback-эхо K-Line (алгоритм isEchoOrComplement).
     */
    override suspend fun writeByteAndVerifyAck(b: Byte, timeoutMs: Int, maxRetries: Int): Boolean = withContext(Dispatchers.IO) {
        val p = port ?: return@withContext false
        val sentVal = b.toInt() and 0xFF
        val compExpected = (sentVal xor 0xFF) and 0xFF

        for (attempt in 1..maxRetries) {
            try {
                p.write(byteArrayOf(b), timeoutMs)
            } catch (t: Throwable) {
                lastError = "\${t.javaClass.simpleName}: \${t.message}"
                return@withContext false
            }

            val start = System.currentTimeMillis()
            var gotEcho = false

            while (true) {
                val remaining = (timeoutMs - (System.currentTimeMillis() - start)).toInt()
                if (remaining <= 0) break

                val rx = readByte(remaining)
                if (rx < 0) break

                // 1. Проверяем, не является ли байт нашим собственным эхо на K-Line
                if (!gotEcho && rx == sentVal) {
                    gotEcho = true
                    continue // Эхо принято и отброшено, ждем инверсный ответ ЭБУ
                }

                // 2. Проверяем, является ли байт побитовой инверсией (~byte)
                if (rx == compExpected) {
                    delay(2) // Межбайтная пауза ~2-3 мс по спецификации KWP1281
                    return@withContext true
                }

                // Повторное эхо пропускаем
                if (rx == sentVal) {
                    continue
                }
            }
            delay(4)
        }
        return@withContext false
    }

    /**
     * Отправка завершающего байта блока 0x03 (не подтверждается инверсией).
     * Аккуратно поглощает только собственное эхо 0x03; если прочитан другой байт (уже ответ ЭБУ),
     * возвращает его в начало очереди rxQueue.
     */
    override suspend fun sendEndMarker(timeoutMs: Int) = withContext(Dispatchers.IO) {
        val p = port ?: return@withContext
        try {
            p.write(byteArrayOf(0x03), timeoutMs)
            val rx = readByte(25)
            if (rx >= 0 && rx != 0x03) {
                unreadByte(rx)
            }
            delay(5) // Межблочная пауза ~5–8 мс по спецификации KWP1281
        } catch (t: Throwable) {}
    }

    /**
     * Отправка байта без подтверждения (для инверсии ~KW2 или подтверждения входящего байта).
     * Поглощает только собственное эхо sentVal; любой иной байт возвращается в очередь.
     */
    override suspend fun writeRawByte(b: Byte, timeoutMs: Int) = withContext(Dispatchers.IO) {
        val p = port ?: return@withContext
        val sentVal = b.toInt() and 0xFF
        try {
            p.write(byteArrayOf(b), timeoutMs)
            val rx = readByte(25)
            if (rx >= 0 && rx != sentVal) {
                unreadByte(rx)
            }
        } catch (t: Throwable) {}
    }

    override fun clearBuffers() {
        synchronized(rxQueue) {
            rxQueue.clear()
        }
        try {
            port?.purgeHwBuffers(true, true)
        } catch (t: Throwable) {}
    }

    override fun close() {
        synchronized(rxQueue) {
            rxQueue.clear()
        }
        try {
            port?.setBreak(false)
        } catch (t: Throwable) {}
        try {
            port?.close()
        } catch (t: Throwable) {}
        try {
            connection?.close()
        } catch (t: Throwable) {}
        port = null
        connection = null
    }
}
`
  },
  {
    path: 'app/src/main/java/com/vag/kw1281/Kw1281Protocol.kt',
    filename: 'Kw1281Protocol.kt',
    language: 'kotlin',
    description: 'Машина состояний протокола KWP1281 с подтверждением инверсией и Keep-Alive',
    content: `package com.vag.kw1281

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Протокол VAG KWP1281 (ISO 9141-2) для диагностики блоков VW Vento / Golf 3:
 * 1. ЭБУ двигателя (0x01) — Bosch Mono-Motronic 1.2.3 (3A0 907 311, 1.8 ADZ / AAM / ABS).
 * 2. Блок иммобилайзера (0x25) — Wegfahrsicherung (1H0 953 257).
 *
 * Строго соблюдается полудуплексный обмен (ping-pong) KWP1281:
 * на каждый запрос тестера ЭБУ отвечает ровно одним блоком,
 * и каждый публичный метод под busMutex начинается и заканчивается в очереди тестера.
 */
class Kw1281Protocol(private val driver: KLineTransport) {

    var blockCounter: Int = 0
    var ecuPartNumber: String = ""
    var ecuComponent: String = ""
    var ecuExtra: String = ""
    var negotiatedBaud: Int = 9600
    var activeAddress: Int = 0x01

    @Volatile
    var isSessionActive: Boolean = false
        private set

    @Volatile
    var isKeepAlivePaused: Boolean = false

    private val busMutex = Mutex()
    private var keepAliveJob: Job? = null
    private var consecutiveKeepAliveErrors = 0
    private var preferredGroupReadCmd: Int? = null
    private var sessionLogger: ((String) -> Unit)? = null

    data class KwBlock(
        val length: Int,
        val counter: Int,
        val title: Int,
        val data: ByteArray
    )

    data class MeasuredField(
        val index: Int,
        val valueText: String,
        val formula: Int,
        val a: Int,
        val b: Int,
        val numericValue: Double = 0.0
    )

    data class LiveMeasurement(
        val group: Int,
        val rpm: Int? = null,
        val coolantTemp: Int? = null,
        val lambdaVoltage: Double? = null,
        val lambdaCorrection: Double? = null,
        val lambdaFactor: Double? = null,
        val throttleAngle: Double? = null,
        val batteryVoltage: Double? = null,
        val intakeAirTemp: Int? = null,
        val injectionTimeMs: Double? = null,
        val ignitionTiming: String? = null,
        val ignitionTimingDeg: Double? = null,
        val engineLoadPct: Double? = null,
        val vehicleSpeedKmh: Int? = null,
        val mixtureAdaptationPct: Double? = null,
        val idleSwitchClosed: Boolean? = null,
        val operatingModeText: String? = null,
        val rawStatusBits: String? = null,
        val rawValues: List<Int> = emptyList(),
        val fields: List<MeasuredField> = emptyList(),
        val isUnsupportedNak: Boolean = false,
        val errorMessage: String? = null
    )

    data class ActuatorStepResult(
        val active: Boolean,
        val finished: Boolean,
        val refused: Boolean = false,
        val text: String
    )

    data class BasicSettingsResult(
        val success: Boolean,
        val measurement: LiveMeasurement? = null,
        val isNak: Boolean = false,
        val message: String
    )

    data class AdaptationResult(
        val success: Boolean,
        val channel: Int,
        val value: Int,
        val message: String
    )

    data class ImmoStatus(
        val startPermitted: Boolean,
        val ecuResponds: Boolean,
        val keyAuthorized: Boolean,
        val keyCount: Int,
        val rawSummary: String = "",
        val errorMessage: String? = null
    )

    data class DtcDetailedItem(
        val code: String,
        val component: String,
        val statusText: String,
        val cause: String,
        val remedy: String,
        val isNormalWhenStopped: Boolean = false
    )

    companion object {
        private val VAG_ACTUATOR_CODES = mapOf(
            "01249" to "Форсунка впрыска топлива (N30)\\n→ Прислушайтесь к форсунке моновпрыска: должны раздаваться ритмичные щелчки.",
            "01247" to "Клапан продувки адсорбера (N80)\\n→ Клапан на правом брызговике должен тактированно щёлкать.",
            "00282" to "Регулятор положения дроссельной заслонки / РХХ (V60)\\n→ Сервопривод РХХ плавно выдвигает и втягивает шток заслонки.",
            "00670" to "Регулятор холостого хода / Датчик положения (V60 / G88)\\n→ Сервопривод РХХ выполняет ход проверки штока.",
            "01259" to "Реле топливного насоса (J17)\\n→ Кратковременное включение бензонасоса и подогрева коллектора.",
            "01250" to "Реле топливного насоса / Форсунка\\n→ Активация исполнительной цепи питания топлива."
        )

        val ALL_KNOWN_DTCS = mapOf(
            "00515" to DtcDetailedItem(
                code = "00515",
                component = "Датчик Холла (G40)",
                statusText = "03-00 — Нет сигнала / Обрыв цепи",
                cause = "Двигатель заглушен (зажигание ВКЛ) ЛИБО неисправен датчик Холла в трамблере, обрыв проводки, срезаны зубья ремня ГРМ.",
                remedy = "ВАЖНО ДЛЯ MONO-MOTRONIC: При незаведённом моторе эта ошибка ВСЕГДА присутствует в памяти блоков 1.2.3! Это штатная норма. Стирать не нужно. Если ошибка остаётся при РАБОТАЮЩЕМ моторе — проверить разъём трамблера (пины 1-3 питание, пин 2 сигнал).",
                isNormalWhenStopped = true
            ),
            "00525" to DtcDetailedItem(
                code = "00525",
                component = "Лямбда-зонд (G39)",
                statusText = "03-10 — Сигнал вне допуска / Нет сигнала",
                cause = "Неисправность датчика кислорода, обрыв сигнального провода, отсутствие подогрева (предохранитель №18), сильный подсос воздуха.",
                remedy = "Проверить опорное напряжение на разъёме (~0.45 В при снятом разъёме), сопротивление подогрева (3–5 Ом) и колебания напряжения 0.1–0.9 В на заведённом моторе."
            ),
            "00516" to DtcDetailedItem(
                code = "00516",
                component = "Концевой выключатель ХХ (F60)",
                statusText = "27-00 — Недостоверный сигнал",
                cause = "Заедание тросика газа, неправильный зазор штока РХХ, окисление контактов концевика холостого хода на электроприводе VDO.",
                remedy = "Проверить замыкание концевика при отпущенной педали газа (пины 1 и 2 на разъёме РХХ). Зазор упора дросселя должен быть 0.5 мм."
            ),
            "00522" to DtcDetailedItem(
                code = "00522",
                component = "Датчик температуры ОЖ (G62)",
                statusText = "30-00 — Обрыв или короткое замыкание",
                cause = "Неисправен синий датчик температуры на тройнике ГБЦ, окисление контактов разъёма, обрыв цепи к ЭБУ.",
                remedy = "Замерить сопротивление мультиметром: при 20°C должно быть ~2000–3000 Ом, при 90°C ~200–300 Ом. При обрыве ЭБУ заливает свечи."
            ),
            "00523" to DtcDetailedItem(
                code = "00523",
                component = "Датчик температуры воздуха (G42)",
                statusText = "30-00 — Обрыв цепи / Сигнал вне диапазона",
                cause = "Обрыв проводки в крышке форсунки моновпрыска (датчик встроен в пластмассовый каркас над форсункой).",
                remedy = "Замерить сопротивление между крайними пинами 1 и 4 на разъёме форсунки (норма ~2500 Ом при 20°C)."
            ),
            "00561" to DtcDetailedItem(
                code = "00561",
                component = "Адаптация смеси (Mixture Regulation)",
                statusText = "08-00 — Превышен предел регулирования",
                cause = "Порвана резино-металлическая подушка моновпрыска (подсос воздуха), трещины вакуумного шланга ВУТ, низкое давление топлива (< 0.8 бар).",
                remedy = "Покачать моновпрыск рукой на работающем моторе. Проверить давление топлива (0.8–1.2 бар для Mono-Motronic). Выполнить сброс в Адаптации (Канал 00)."
            ),
            "00670" to DtcDetailedItem(
                code = "00670",
                component = "Датчик положения регулятора дросселя (G88)",
                statusText = "27-00 — Недостоверный сигнал",
                cause = "Износ дорожек потенциометра внутри электропривода РХХ (VDO), заклинивание моторчика.",
                remedy = "Проверить плавность хода штока и сопротивление встроенного потенциометра при выдвижении."
            ),
            "00518" to DtcDetailedItem(
                code = "00518",
                component = "Потенциометр дроссельной заслонки (G69)",
                statusText = "27-00 — Недостоверный сигнал / Износ дорожек",
                cause = "Протерты резистивные дорожки потенциометра на нижней части моновпрыска (обычно в зоне малого газа).",
                remedy = "Проверить плавность изменения напряжения на пине 2 разъёма ДПДЗ (должно плавно расти от 0.18–0.20 В до ~4.8 В без провалов)."
            ),
            "00281" to DtcDetailedItem(
                code = "00281",
                component = "Датчик скорости движения (G68)",
                statusText = "03-00 — Нет сигнала",
                cause = "Обрыв проводки от датчика скорости на КПП (3-контактный) к щитку приборов или ЭБУ.",
                remedy = "Проверить питание +12В и целостность шестерни привода спидометра."
            ),
            "00532" to DtcDetailedItem(
                code = "00532",
                component = "Напряжение питания бортовой сети",
                statusText = "07-00 — Сигнал слишком мал / велик",
                cause = "Сильная просадка АКБ при пуске стартером (< 10 В) или перезаряд от генератора (> 15 В).",
                remedy = "Проверить клеммы аккумулятора, силовую шину массы на кузов и КПП, замерить напряжение зарядки."
            ),
            "01249" to DtcDetailedItem(
                code = "01249",
                component = "Форсунка впрыска топлива (N30)",
                statusText = "31-00 — Обрыв или короткое замыкание",
                cause = "Повреждение проводки форсунки или обмотки электромагнита.",
                remedy = "Сопротивление низкоомной форсунки Mono-Motronic составляет 1.2–1.6 Ом. Проверить проводку и балластный резистор."
            ),
            "01247" to DtcDetailedItem(
                code = "01247",
                component = "Электромагнитный клапан адсорбера (N80)",
                statusText = "31-00 — Обрыв или короткое замыкание",
                cause = "Обрыв цепи клапана продувки адсорбера на правом брызговике.",
                remedy = "Проверить сопротивление клапана (~40–50 Ом) и наличие +12В питания."
            ),
            "00537" to DtcDetailedItem(
                code = "00537",
                component = "Лямбда-регулирование",
                statusText = "08-00 — Достигнут предел регулирования",
                cause = "Сильное переобогащение или обеднение смеси из-за подсоса воздуха, капающей форсунки или ДТОЖ.",
                remedy = "Проверить распыл моновпрыска (факел должен быть конусом без капель), показания ДТОЖ и давление топлива."
            ),
            "65535" to DtcDetailedItem(
                code = "65535",
                component = "Блок управления — Внутренняя ошибка",
                statusText = "00-00 — Неисправность памяти EEPROM/ROM",
                cause = "Повреждение содержимого микросхемы памяти, перепад напряжения, плохая масса.",
                remedy = "Проверить контакты разъема (пины массы), замерить напряжение при включении зажигания."
            ),
            "01176" to DtcDetailedItem(
                code = "01176",
                component = "Ключ зажигания (Transponder Key)",
                statusText = "07-00 — Слишком низкий уровень сигнала / Не авторизован",
                cause = "Антенна иммобилайзера (катушка на замке зажигания) не может прочитать чип транспондера в ключе, либо чип отсутствует/не прописан.",
                remedy = "Проверить разъём кольцевой катушки на замке зажигания (контакты часто окисляются). Попробовать второй ключ. Замерить сопротивление катушки (~20–40 Ом)."
            ),
            "01177" to DtcDetailedItem(
                code = "01177",
                component = "Блок управления двигателя (ЭБУ)",
                statusText = "65-10 — Не авторизован / Блокирован иммобилайзером",
                cause = "Иммобилайзер заблокировал запуск двигателя. Мотор запускается и глохнет ровно через 1-2 секунды.",
                remedy = "Произвести адаптацию блока управления двигателем к иммобилайзеру: Иммобилайзер (0x25) → Адаптация → Канал 00 → Сохранить (значение 0), выключить зажигание на 30 сек."
            ),
            "01179" to DtcDetailedItem(
                code = "01179",
                component = "Неправильное программирование ключей",
                statusText = "35-00 — Сбой адаптации",
                cause = "Была предпринята неудачная попытка прописать новые транспондеры или стерта память ключей.",
                remedy = "Повторить процедуру привязки рабочих ключей транспондеров PCF7935 (ID33)."
            ),
            "00546" to DtcDetailedItem(
                code = "00546",
                component = "Линия передачи данных W-Line (ЭБУ - Иммо)",
                statusText = "27-00 — Недостоверный сигнал / Обрыв линии",
                cause = "Обрыв серого провода связи между контактом 29/43 разъема ЭБУ двигателя и блоком иммобилайзера за приборной панелью.",
                remedy = "Прозвонить провод связи (W-Line) от разъема блока иммобилайзера к разъему моторного ЭБУ на обрыв и замыкание на массу."
            )
        )
    }

    /**
     * Подключение к выбранному блоку управления:
     * @param targetAddr 0x01 для ЭБУ двигателя, 0x25 для Иммобилайзера
     */
    suspend fun connect(targetAddr: Int = 0x01, onLog: (String) -> Unit): Boolean = withContext(Dispatchers.IO) {
        busMutex.withLock {
            try {
                stopKeepAliveInternal()
                isSessionActive = false
                isKeepAlivePaused = false
                consecutiveKeepAliveErrors = 0
                preferredGroupReadCmd = null
                blockCounter = 0
                ecuPartNumber = ""
                ecuComponent = ""
                ecuExtra = ""
                activeAddress = targetAddr
                sessionLogger = onLog

                val blockName = if (targetAddr == 0x25) "Иммобилайзер (0x25)" else "ЭБУ Двигателя (0x01)"
                onLog("Подключение: $blockName...")

                val speeds = if (targetAddr == 0x25) listOf(9600) else listOf(9600, 10400)
                for (speed in speeds) {
                    if (tryConnectSpeed(targetAddr, speed, onLog)) {
                        negotiatedBaud = speed
                        isSessionActive = true
                        startKeepAlive()
                        onLog("Связь с $blockName установлена на $speed бод.")
                        return@withContext true
                    }
                    delay(300)
                }
                onLog("Блок $blockName не отвечает на 5-бодовую инициализацию.")
                return@withContext false
            } catch (t: Throwable) {
                onLog("Исключение сессии KWP1281: \${t.message ?: t.javaClass.simpleName}")
                return@withContext false
            }
        }
    }

    private suspend fun tryConnectSpeed(targetAddr: Int, targetBaud: Int, onLog: (String) -> Unit): Boolean {
        val fullInit = driver.connect5BaudAndReadIdFast(targetAddr, targetBaud, onLog)
        if (fullInit != null) {
            var blocksRead = 0
            for (rb in fullInit.blocks) {
                blocksRead++
                blockCounter = rb.counter
                if (rb.title == 0xF6 || rb.title == 0x00) {
                    val text = String(rb.data, Charsets.US_ASCII).trim()
                    when (blocksRead) {
                        1 -> { ecuPartNumber = text; onLog("Номер: $text") }
                        2 -> { ecuComponent = text; onLog("Компонент: $text") }
                        3 -> { ecuExtra = text; onLog("Кодировка: $text") }
                        else -> if (text.isNotEmpty()) onLog("Инфо: $text")
                    }
                } else if (rb.title != 0x09) {
                    val hex = rb.data.joinToString(" ") { "%02X".format(it.toInt() and 0xFF) }
                    onLog("Блок #$blocksRead (title=0x%02X, len=\${rb.len}, cnt=0x%02X): [$hex]".format(rb.title, rb.counter))
                }
            }
            return fullInit.success
        }

        val fastInit = driver.connect5BaudWithHandshake(targetAddr, targetBaud, onLog)
        if (fastInit != null) {
            if (!fastInit.success) return false
            return readIdentificationBlocks(onLog)
        }

        val sent = driver.send5BaudInitAddress(targetAddr, targetBaud, onLog)
        if (!sent) return false

        val syncStart = System.currentTimeMillis()
        var syncFound = false
        val unexpectedBytes = mutableListOf<String>()

        while (System.currentTimeMillis() - syncStart < 3500) {
            val b = driver.readByte(250)
            if (b == 0x55) {
                syncFound = true
                break
            } else if (b >= 0 && unexpectedBytes.size < 8) {
                unexpectedBytes.add("0x%02X".format(b))
            }
        }

        if (!syncFound) {
            val rxInfo = if (unexpectedBytes.isEmpty()) "байтов не получено" else "приняты байты: \${unexpectedBytes.joinToString(" ")}"
            onLog("Нет синхробайта 0x55 на $targetBaud бод ($rxInfo).")
            return false
        }

        val kb1 = driver.readByte(1000)
        if (kb1 < 0) {
            onLog("Получен 0x55, но таймаут KB1.")
            return false
        }
        val kb2 = driver.readByte(1000)
        if (kb2 < 0) {
            onLog("Получены 0x55, KB1=0x%02X, но таймаут KB2.".format(kb1))
            return false
        }

        onLog("Ответ ЭБУ ($targetBaud бод): 0x55 KB1=0x%02X KB2=0x%02X".format(kb1, kb2))
        delay(35)
        val comp = ((kb2 xor 0xFF) and 0xFF).toByte()
        driver.writeRawByte(comp, 300)

        return readIdentificationBlocks(onLog)
    }

    /**
     * Чтение блоков идентификации 0xF6 до завершающего 0x09 от ЭБУ.
     * На 0x09 выходим без отправки ACK — очередь передачи переходит к тестеру.
     */
    private suspend fun readIdentificationBlocks(onLog: (String) -> Unit): Boolean {
        var blocksRead = 0
        while (blocksRead < 10) {
            val fastRes = driver.receiveKwpBlockFast(2000, autoAckIfNot09 = true) { msg ->
                onLog(msg)
            }
            val block: KwBlock
            var alreadyAcked = false
            var autoAckFailed = false

            when (fastRes.outcome) {
                KwpFastBlockOutcome.OK -> {
                    val rb = fastRes.block ?: break
                    blockCounter = rb.counter
                    block = KwBlock(rb.len, rb.counter, rb.title, rb.data)
                    alreadyAcked = fastRes.autoAckSent
                    autoAckFailed = fastRes.autoAckFailed
                }
                KwpFastBlockOutcome.FAILED -> break
                KwpFastBlockOutcome.NOT_SUPPORTED -> {
                    block = receiveBlockInternal(2000) ?: break
                }
            }
            blocksRead++

            if (block.title == 0xF6 || block.title == 0x00) {
                val text = String(block.data, Charsets.US_ASCII).trim()
                when (blocksRead) {
                    1 -> { ecuPartNumber = text; onLog("Номер: $text") }
                    2 -> { ecuComponent = text; onLog("Компонент: $text") }
                    3 -> { ecuExtra = text; onLog("Кодировка: $text") }
                    else -> if (text.isNotEmpty()) onLog("Инфо: $text")
                }
                if (autoAckFailed) return false
                if (!alreadyAcked && !sendBlockInternal(0x09)) return false
            } else if (block.title == 0x09) {
                // Конец паспорта, очередь тестера
                return true
            } else {
                val hex = block.data.joinToString(" ") { "%02X".format(it.toInt() and 0xFF) }
                onLog("Блок #$blocksRead (title=0x%02X, len=\${block.length}, cnt=0x%02X): [$hex]".format(block.title, block.counter))
                if (autoAckFailed) return false
                if (!alreadyAcked && !sendBlockInternal(0x09)) return false
            }
        }
        return ecuPartNumber.isNotEmpty()
    }

    private suspend fun sendBlockInternal(title: Int, payload: ByteArray = ByteArray(0)): Boolean {
        blockCounter = (blockCounter + 1) and 0xFF
        val fastResult = driver.sendKwpBlockFast(blockCounter, title, payload) { msg ->
            sessionLogger?.invoke(msg)
        }
        if (fastResult != null) {
            return fastResult
        }

        val length = 3 + payload.size
        val packet = ArrayList<Byte>(length + 1)
        packet.add(length.toByte())
        packet.add(blockCounter.toByte())
        packet.add(title.toByte())
        for (b in payload) {
            packet.add(b)
        }

        for (b in packet) {
            val ack = driver.writeByteAndVerifyAck(b, 300, 4)
            if (!ack) {
                return false
            }
        }

        driver.sendEndMarker(300)
        return true
    }

    private suspend fun receiveBlockInternal(timeoutMs: Int = 1500): KwBlock? {
        val fastRes = driver.receiveKwpBlockFast(timeoutMs, autoAckIfNot09 = false) { msg ->
            sessionLogger?.invoke(msg)
        }
        when (fastRes.outcome) {
            KwpFastBlockOutcome.OK -> {
                val rb = fastRes.block ?: return null
                blockCounter = rb.counter
                return KwBlock(rb.len, rb.counter, rb.title, rb.data)
            }
            KwpFastBlockOutcome.FAILED -> return null
            KwpFastBlockOutcome.NOT_SUPPORTED -> {
                // Продолжаем побайтовый обмен (USB OTG)
            }
        }

        val len = driver.readByte(timeoutMs)
        if (len < 3 || len > 32) return null
        sendByteAck(len)

        val counter = driver.readByte(400)
        if (counter < 0) return null
        sendByteAck(counter)

        val title = driver.readByte(400)
        if (title < 0) return null
        sendByteAck(title)

        val dataLen = len - 3
        val data = ByteArray(dataLen)
        for (i in 0 until dataLen) {
            val d = driver.readByte(400)
            if (d < 0) return null
            data[i] = d.toByte()
            sendByteAck(d)
        }

        // Конец блока 0x03 (не подтверждается инверсией)
        driver.readByte(400)
        delay(5)

        blockCounter = counter
        return KwBlock(len, counter, title, data)
    }

    private suspend fun sendByteAck(b: Int) {
        val comp = ((b xor 0xFF) and 0xFF).toByte()
        driver.writeRawByte(comp, 200)
    }

    private suspend fun sendAndReceiveSingleInternal(
        title: Int,
        payload: ByteArray = ByteArray(0),
        timeoutMs: Int = 2000
    ): KwBlock? {
        val nextCounter = (blockCounter + 1) and 0xFF
        val fastXfer = driver.exchangeKwpBlocksFast(
            counter = nextCounter,
            title = title,
            payload = payload,
            readUntilEndOfTurn = false,
            replyTimeoutMs = timeoutMs
        ) { msg ->
            sessionLogger?.invoke(msg)
        }
        if (fastXfer != null) {
            blockCounter = nextCounter
            if (!fastXfer.ok || fastXfer.blocks.isEmpty()) return null
            val rb = fastXfer.blocks.last()
            blockCounter = rb.counter
            return KwBlock(rb.len, rb.counter, rb.title, rb.data)
        }

        if (!sendBlockInternal(title, payload)) return null
        return receiveBlockInternal(timeoutMs)
    }

    private suspend fun sendAndReceiveUntilEndInternal(
        title: Int,
        payload: ByteArray = ByteArray(0),
        timeoutMs: Int = 2000
    ): List<KwBlock>? {
        val nextCounter = (blockCounter + 1) and 0xFF
        val fastXfer = driver.exchangeKwpBlocksFast(
            counter = nextCounter,
            title = title,
            payload = payload,
            readUntilEndOfTurn = true,
            replyTimeoutMs = timeoutMs
        ) { msg ->
            sessionLogger?.invoke(msg)
        }
        if (fastXfer != null) {
            blockCounter = nextCounter
            if (fastXfer.blocks.isNotEmpty()) {
                blockCounter = fastXfer.blocks.last().counter
            }
            if (!fastXfer.ok) return null
            return fastXfer.blocks.map { KwBlock(it.len, it.counter, it.title, it.data) }
        }

        if (!sendBlockInternal(title, payload)) return null
        val out = ArrayList<KwBlock>()
        for (step in 0 until 12) {
            val reply = receiveBlockInternal(if (step == 0) timeoutMs else 1500) ?: return null
            out.add(reply)
            if (reply.title == 0x09 || reply.title == 0x0A) {
                break
            }
            if (!sendBlockInternal(0x09)) return null
        }
        return out
    }

    private fun startKeepAlive() {
        stopKeepAliveInternal()
        keepAliveJob = CoroutineScope(Dispatchers.IO).launch {
            var firstTick = true
            while (isActive && isSessionActive) {
                delay(if (firstTick) 120L else 180L)
                firstTick = false
                if (!isSessionActive) break
                if (isKeepAlivePaused) continue
                try {
                    busMutex.withLock {
                        if (isSessionActive && !isKeepAlivePaused) {
                            val reply = sendAndReceiveSingleInternal(0x09, ByteArray(0), 1000)
                            if (reply != null) {
                                consecutiveKeepAliveErrors = 0
                            } else {
                                consecutiveKeepAliveErrors++
                                if (consecutiveKeepAliveErrors >= 6) {
                                    isSessionActive = false
                                }
                            }
                        }
                    }
                } catch (t: Throwable) {
                    consecutiveKeepAliveErrors++
                }
            }
        }
    }

    /**
     * Выход из режима Базовых установок: возобновление keep-alive 0x09
     * и отправка одиночного ACK 0x09 для возврата ЭБУ в штатный режим.
     */
    suspend fun finishBasicSettings() = withContext(Dispatchers.IO) {
        isKeepAlivePaused = false
        busMutex.withLock {
            try {
                if (isSessionActive) {
                    sendAndReceiveSingleInternal(0x09, ByteArray(0), 1000)
                }
            } catch (t: Throwable) {}
        }
    }

    private fun stopKeepAliveInternal() {
        try {
            keepAliveJob?.cancel()
            keepAliveJob = null
        } catch (t: Throwable) {}
    }

    fun stopSession() {
        isSessionActive = false
        stopKeepAliveInternal()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                busMutex.withLock {
                    sendBlockInternal(0x06)
                    delay(40)
                }
            } catch (t: Throwable) {}
        }
    }

    /**
     * Чтение кодов неисправностей (DTC 0x07)
     */
    suspend fun readFaultCodesDetailed(onLog: (String) -> Unit): List<DtcDetailedItem> = withContext(Dispatchers.IO) {
        val faults = mutableListOf<DtcDetailedItem>()
        busMutex.withLock {
            try {
                if (!isSessionActive) return@withContext faults
                val blocks = sendAndReceiveUntilEndInternal(0x07, ByteArray(0), 2000)
                if (blocks == null) {
                    onLog("Ошибка чтения ошибок (0x07)")
                    return@withContext faults
                }

                for (block in blocks) {
                    if (block.title == 0xFC) {
                        var idx = 0
                        while (idx + 2 < block.data.size) {
                            val hi = block.data[idx].toInt() and 0xFF
                            val lo = block.data[idx + 1].toInt() and 0xFF
                            val status = block.data[idx + 2].toInt() and 0xFF
                            idx += 3

                            val code = (hi shl 8) or lo
                            // В KWP1281 тройка FF FF 88 (65535, статус 0x88) — штатный маркер «Ошибок нет»
                            val isNoFaultSentinel = (code == 0) || (code == 0xFFFF && (status == 0x88 || status == 0xFF))
                            if (!isNoFaultSentinel) {
                                val dtc = "%05d".format(code)
                                val known = ALL_KNOWN_DTCS[dtc]
                                val item = known ?: DtcDetailedItem(
                                    code = dtc,
                                    component = "Компонент VAG $dtc",
                                    statusText = "Статус 0x%02X".format(status),
                                    cause = "Требуется проверка по сервисным таблицам VAG.",
                                    remedy = "Проверить проводку и электрические параметры датчика."
                                )
                                faults.add(item)
                            }
                        }
                    } else if (block.title == 0x09 || block.title == 0x0A) {
                        break
                    } else {
                        break
                    }
                }
            } catch (t: Throwable) {
                onLog("Ошибка чтения DTC: \${t.message ?: t.javaClass.simpleName}")
            }
        }
        faults
    }

    /**
     * Стирание кодов неисправностей (0x05)
     */
    suspend fun clearFaultCodes(onLog: (String) -> Unit): Boolean = withContext(Dispatchers.IO) {
        busMutex.withLock {
            try {
                if (!isSessionActive) return@withContext false
                val blocks = sendAndReceiveUntilEndInternal(0x05, ByteArray(0), 2000) ?: return@withContext false
                val last = blocks.lastOrNull() ?: return@withContext false
                last.title == 0x09
            } catch (t: Throwable) {
                false
            }
        }
    }

    /**
     * Тест исполнительных механизмов (Команда 0x04)
     * Keep-alive продолжает работать между нажатиями пользователя,
     * так как все операции синхронизированы через busMutex.
     */
    suspend fun stepActuatorTest(onLog: (String) -> Unit): ActuatorStepResult = withContext(Dispatchers.IO) {
        busMutex.withLock {
            try {
                if (!isSessionActive) {
                    return@withContext ActuatorStepResult(
                        active = false,
                        finished = true,
                        text = "Сеанс связи с ЭБУ не активен. Подключитесь заново."
                    )
                }

                val reply = sendAndReceiveSingleInternal(0x04, ByteArray(0), 2500)
                if (reply == null) {
                    return@withContext ActuatorStepResult(
                        active = false,
                        finished = true,
                        text = "Таймаут ответа ЭБУ на тест исполнителей (0x04)."
                    )
                }

                when (reply.title) {
                    0xF5 -> {
                        val desc = decodeActuatorPayload(reply.data)
                        ActuatorStepResult(active = true, finished = false, text = desc)
                    }
                    0x09 -> {
                        ActuatorStepResult(
                            active = false,
                            finished = true,
                            text = "Тест исполнительных механизмов завершён (все элементы проверены)."
                        )
                    }
                    0x0A -> {
                        ActuatorStepResult(
                            active = false,
                            finished = true,
                            refused = true,
                            text = "ЭБУ отклонил тест исполнителей (NAK 0x0A).\\n• Убедитесь, что двигатель ЗАГЛУШЕН (0 об/мин), а зажигание включено!"
                        )
                    }
                    else -> {
                        ActuatorStepResult(
                            active = false,
                            finished = true,
                            text = "Неожиданный ответ ЭБУ: Title 0x%02X".format(reply.title)
                        )
                    }
                }
            } catch (t: Throwable) {
                ActuatorStepResult(
                    active = false,
                    finished = true,
                    text = "Ошибка теста исполнителей: \${t.message ?: t.javaClass.simpleName}"
                )
            }
        }
    }

    /**
     * Штатное завершение теста исполнителей в KWP1281 (пролистывание шагов 0x04 до 0x09)
     */
    suspend fun finishActuatorTest(): Boolean = withContext(Dispatchers.IO) {
        busMutex.withLock {
            try {
                if (!isSessionActive) return@withContext false
                for (i in 0 until 8) {
                    val reply = sendAndReceiveSingleInternal(0x04, ByteArray(0), 2000) ?: return@withContext false
                    if (reply.title == 0x09 || reply.title == 0x0A) {
                        return@withContext true
                    }
                    delay(40)
                }
                true
            } catch (t: Throwable) {
                false
            }
        }
    }

    private fun decodeActuatorPayload(data: ByteArray): String {
        if (data.size == 2) {
            val code = ((data[0].toInt() and 0xFF) shl 8) or (data[1].toInt() and 0xFF)
            val vagCode = "%05d".format(code)
            return VAG_ACTUATOR_CODES[vagCode]
                ?: "Активен исполнительный механизм VAG $vagCode\\n→ Проверьте срабатывание элемента под капотом."
        }
        val ascii = String(data, Charsets.US_ASCII).trim()
        if (ascii.isNotEmpty() && ascii.all { it.code in 32..126 }) {
            // Проверка на присутствие кода VAG в строке
            for ((code, desc) in VAG_ACTUATOR_CODES) {
                if (ascii.contains(code)) return "$ascii\\n$desc"
            }
            return "Активен исполнитель: $ascii"
        }
        val hex = data.joinToString(" ") { "%02X".format(it.toInt() and 0xFF) }
        return "Активен тест исполнителя (данные: $hex)"
    }

    private fun extractImmoInt(f: MeasuredField): Int {
        return when (f.formula) {
            0x25, 0x10 -> f.b
            0x0A -> if (f.b != 0 || f.a != 0) 1 else 0
            0x11 -> {
                val clean = f.valueText.trim()
                clean.toIntOrNull() ?: if (clean.contains("1") || clean.equals("YES", true) || clean.equals("ДА", true)) 1 else 0
            }
            else -> {
                val rounded = f.numericValue.roundToInt()
                if (rounded != 0 || (f.a == 0 && f.b == 0)) rounded else if (f.b in 0..10) f.b else rounded
            }
        }
    }

    /**
     * Чтение статуса иммобилайзера (Группа 001 блока 0x25: 1H0 953 257)
     */
    suspend fun readImmobilizerStatus(onLog: (String) -> Unit): ImmoStatus = withContext(Dispatchers.IO) {
        val m1 = readMeasuringGroup(1, onLog)
        if (m1 == null) {
            return@withContext ImmoStatus(
                startPermitted = false,
                ecuResponds = false,
                keyAuthorized = false,
                keyCount = 0,
                errorMessage = "Нет ответа от иммобилайзера на запрос Группы 001"
            )
        }
        if (m1.errorMessage != null || m1.isUnsupportedNak) {
            return@withContext ImmoStatus(
                startPermitted = false,
                ecuResponds = false,
                keyAuthorized = false,
                keyCount = 0,
                errorMessage = m1.errorMessage ?: "Группа 001 не поддерживается"
            )
        }

        val summary = if (m1.fields.isNotEmpty()) {
            m1.fields.joinToString(" | ") { "\${it.valueText} [0x%02X:%d,%d]".format(it.formula, it.a, it.b) }
        } else {
            m1.rawValues.joinToString(" ") { "%03d".format(it) }
        }

        if (m1.fields.size >= 4) {
            return@withContext ImmoStatus(
                startPermitted = extractImmoInt(m1.fields[0]) >= 1,
                ecuResponds = extractImmoInt(m1.fields[1]) >= 1,
                keyAuthorized = extractImmoInt(m1.fields[2]) >= 1,
                keyCount = extractImmoInt(m1.fields[3]),
                rawSummary = summary
            )
        }

        if (m1.fields.size == 3) {
            // На некоторых прошивках 1H0 953 257 число ключей или таймер блокировки в Группе 002
            val m2 = readMeasuringGroup(2, onLog)
            val keyCnt = if (m2 != null && m2.errorMessage == null && m2.fields.isNotEmpty()) {
                extractImmoInt(m2.fields.last())
            } else {
                0
            }
            return@withContext ImmoStatus(
                startPermitted = extractImmoInt(m1.fields[0]) >= 1,
                ecuResponds = extractImmoInt(m1.fields[1]) >= 1,
                keyAuthorized = extractImmoInt(m1.fields[2]) >= 1,
                keyCount = keyCnt,
                rawSummary = summary
            )
        }

        if (m1.rawValues.size >= 4) {
            return@withContext ImmoStatus(
                startPermitted = m1.rawValues[0] >= 1,
                ecuResponds = m1.rawValues[1] >= 1,
                keyAuthorized = m1.rawValues[2] >= 1,
                keyCount = m1.rawValues[3],
                rawSummary = summary
            )
        }

        ImmoStatus(
            startPermitted = false,
            ecuResponds = false,
            keyAuthorized = false,
            keyCount = 0,
            rawSummary = summary,
            errorMessage = "Нестандартный формат Группы 001 ($summary)"
        )
    }

    /**
     * Чтение группы измерительных величин Live Data (Команда 0x29 / 0x08)
     */
    suspend fun readMeasuringGroup(group: Int = 1, onLog: (String) -> Unit): LiveMeasurement? = withContext(Dispatchers.IO) {
        busMutex.withLock {
            readMeasuringGroupUnlocked(group, onLog)
        }
    }

    private fun isMeasuringBlockTitle(title: Int): Boolean {
        return title == 0xE7 || title == 0xF4 || title == 0x02 || title == 0xFE
    }

    private suspend fun readMeasuringGroupUnlocked(group: Int, onLog: (String) -> Unit): LiveMeasurement? {
        try {
            if (!isSessionActive) {
                return LiveMeasurement(group = group, errorMessage = "Сеанс связи закрыт")
            }

            if (group == 0) {
                // Группа 000: пробуем 0x29 без аргументов, 0x29 [0x00] и 0x08 [0x00]
                val attempts: List<Pair<Int, ByteArray>> = listOf(
                    0x29 to ByteArray(0),
                    0x29 to byteArrayOf(0x00),
                    0x08 to byteArrayOf(0x00)
                )
                var lastTitle = -1
                for ((cmd, payload) in attempts) {
                    val reply = sendAndReceiveSingleInternal(cmd, payload, 2000) ?: continue
                    lastTitle = reply.title
                    if (isMeasuringBlockTitle(reply.title)) {
                        return parseMeasuringBlock(reply.data, 0)
                    }
                }
                if (lastTitle == 0x0A) {
                    return LiveMeasurement(group = 0, isUnsupportedNak = true, errorMessage = "Группа 000 отклонена (NAK 0x0A)")
                }
                return LiveMeasurement(group = 0, errorMessage = "Нет ответа ЭБУ на запрос Группы 000")
            }

            val cmdsToTry = preferredGroupReadCmd?.let { listOf(it) } ?: listOf(0x29, 0x08)
            var lastReplyTitle = -1
            var anyReplyReceived = false

            for (cmd in cmdsToTry) {
                val reply = sendAndReceiveSingleInternal(cmd, byteArrayOf(group.toByte()), 2000) ?: continue
                anyReplyReceived = true
                lastReplyTitle = reply.title

                if (isMeasuringBlockTitle(reply.title)) {
                    preferredGroupReadCmd = cmd
                    return parseMeasuringBlock(reply.data, group)
                }
            }

            if (!anyReplyReceived) {
                return LiveMeasurement(group = group, errorMessage = "Таймаут чтения группы %03d".format(group))
            }

            return when (lastReplyTitle) {
                0x0A -> LiveMeasurement(
                    group = group,
                    isUnsupportedNak = true,
                    errorMessage = "Группа %03d не поддерживается блоком (NAK 0x0A)".format(group)
                )
                0x09 -> LiveMeasurement(group = group, errorMessage = "Группа %03d: пустой ответ (0x09)".format(group))
                else -> LiveMeasurement(
                    group = group,
                    errorMessage = "Неожиданный блок 0x%02X на группу %03d".format(lastReplyTitle, group)
                )
            }
        } catch (t: Throwable) {
            onLog("Ошибка чтения группы %03d: \${t.message}".format(group))
            return LiveMeasurement(group = group, errorMessage = t.message)
        }
    }

    /**
     * Базовые установки (Команда 0x28 [group], для ранних блоков фоллбек 0x11)
     * Во время работы в базовых установках keep-alive 0x09 приостанавливается,
     * так как блок 0x09 выводит Mono-Motronic 1.2.3 обратно в обычный режим.
     */
    suspend fun enterBasicSettings(group: Int = 0, onLog: (String) -> Unit): BasicSettingsResult = withContext(Dispatchers.IO) {
        busMutex.withLock {
            try {
                if (!isSessionActive) {
                    return@withContext BasicSettingsResult(false, message = "Сеанс связи с ЭБУ не активен.")
                }

                val attempts: MutableList<Pair<Int, ByteArray>> = mutableListOf(
                    0x28 to byteArrayOf(group.toByte())
                )
                if (group == 0) {
                    attempts.add(0x11 to ByteArray(0))
                }

                var sawNak = false
                var lastTitle = -1
                val attemptTrace = mutableListOf<String>()

                for ((attemptIdx, pair) in attempts.withIndex()) {
                    val (cmd, payload) = pair
                    if (attemptIdx > 0) delay(60)
                    val cmdLabel = if (payload.isEmpty()) "0x%02X".format(cmd) else "0x%02X %02X".format(cmd, payload[0].toInt() and 0xFF)

                    val reply = sendAndReceiveSingleInternal(cmd, payload, 2000)
                    if (reply == null) {
                        attemptTrace.add("$cmdLabel→нет ответа")
                        continue
                    }
                    lastTitle = reply.title

                    when {
                        isMeasuringBlockTitle(reply.title) -> {
                            isKeepAlivePaused = true
                            val m = parseMeasuringBlock(reply.data, group)
                            return@withContext BasicSettingsResult(
                                success = true,
                                measurement = m,
                                message = "Базовые установки группы %03d активны!".format(group)
                            )
                        }
                        reply.title == 0x09 -> {
                            isKeepAlivePaused = true
                            return@withContext BasicSettingsResult(
                                success = true,
                                measurement = LiveMeasurement(group = group),
                                message = "Режим базовых установок подтверждён ЭБУ (0x09)."
                            )
                        }
                        reply.title == 0xFC -> {
                            return@withContext BasicSettingsResult(
                                success = false,
                                isNak = true,
                                message = "ЭБУ не пускает в Базовые установки (в памяти активны ошибки 0xFC). Прочитайте и сотрите ошибки (07 → 05)."
                            )
                        }
                        reply.title == 0x0A -> {
                            sawNak = true
                            attemptTrace.add("$cmdLabel→NAK(0x0A)")
                        }
                        else -> {
                            val hex = reply.data.joinToString(" ") { "%02X".format(it.toInt() and 0xFF) }
                            attemptTrace.add("$cmdLabel→Title=0x%02X[$hex]".format(reply.title))
                        }
                    }
                }

                val traceText = attemptTrace.joinToString("; ")
                if (sawNak) {
                    return@withContext BasicSettingsResult(
                        success = false,
                        isNak = true,
                        message = "ЭБУ отклонил Базовые установки группы %03d ($traceText).".format(group)
                    )
                }

                if (lastTitle >= 0) {
                    return@withContext BasicSettingsResult(
                        success = false,
                        message = "Неожиданный ответ ЭБУ на Базовые установки ($traceText)"
                    )
                }

                BasicSettingsResult(
                    success = false,
                    message = "Таймаут ответа ЭБУ на Базовые установки ($traceText)."
                )
            } catch (t: Throwable) {
                BasicSettingsResult(false, message = "Ошибка входа в Базовые установки: \${t.message ?: t.javaClass.simpleName}")
            }
        }
    }

    /**
     * АДАПТАЦИЯ: Чтение канала (0x21)
     */
    suspend fun readAdaptation(channel: Int): AdaptationResult = withContext(Dispatchers.IO) {
        executeAdaptationCommand(0x21, channel, 0, "Чтение")
    }

    /**
     * АДАПТАЦИЯ: Проверка значения в канале без сохранения (0x22)
     */
    suspend fun testAdaptation(channel: Int, value: Int): AdaptationResult = withContext(Dispatchers.IO) {
        executeAdaptationCommand(0x22, channel, value, "Тест")
    }

    /**
     * АДАПТАЦИЯ: Сохранение значения в память ЭБУ (0x2A)
     */
    suspend fun saveAdaptation(channel: Int, value: Int): AdaptationResult = withContext(Dispatchers.IO) {
        executeAdaptationCommand(0x2A, channel, value, "Сохранение")
    }

    private suspend fun executeAdaptationCommand(
        cmd: Int,
        channel: Int,
        value: Int,
        opName: String
    ): AdaptationResult {
        return busMutex.withLock {
            try {
                if (!isSessionActive) {
                    return@withLock AdaptationResult(false, channel, value, "Сеанс связи с блоком не активен.")
                }

                val payload = if (cmd == 0x21) {
                    byteArrayOf(channel.toByte())
                } else {
                    byteArrayOf(
                        channel.toByte(),
                        ((value shr 8) and 0xFF).toByte(),
                        (value and 0xFF).toByte()
                    )
                }

                val reply = sendAndReceiveSingleInternal(cmd, payload, 2500)
                    ?: return@withLock AdaptationResult(false, channel, value, "Нет ответа блока на команду $opName (канал %02d).".format(channel))

                when (reply.title) {
                    0xE6 -> {
                        val ch = if (reply.data.isNotEmpty()) (reply.data[0].toInt() and 0xFF) else channel
                        val decodedVal = if (reply.data.size >= 3) {
                            ((reply.data[1].toInt() and 0xFF) shl 8) or (reply.data[2].toInt() and 0xFF)
                        } else if (reply.data.size == 2) {
                            reply.data[1].toInt() and 0xFF
                        } else {
                            value
                        }
                        AdaptationResult(
                            success = true,
                            channel = ch,
                            value = decodedVal,
                            message = "$opName успешно: Канал %02d = $decodedVal".format(ch)
                        )
                    }
                    0x09 -> {
                        AdaptationResult(
                            success = true,
                            channel = channel,
                            value = value,
                            message = "$opName выполнено: Канал %02d (подтверждение 0x09)".format(channel)
                        )
                    }
                    0x0A -> {
                        AdaptationResult(
                            success = false,
                            channel = channel,
                            value = value,
                            message = "Канал %02d недоступен или операция отклонена блоком (NAK 0x0A).".format(channel)
                        )
                    }
                    else -> {
                        AdaptationResult(
                            success = false,
                            channel = channel,
                            value = value,
                            message = "Ответ блока на адаптацию: Title 0x%02X".format(reply.title)
                        )
                    }
                }
            } catch (t: Throwable) {
                AdaptationResult(false, channel, value, "Ошибка адаптации: \${t.message ?: t.javaClass.simpleName}")
            }
        }
    }

    /**
     * Полное декодирование измерительных блоков KWP1281 (0xE7 / 0xF4 / 0x02)
     */
    private fun parseMeasuringBlock(data: ByteArray, group: Int): LiveMeasurement {
        val raw = data.map { it.toInt() and 0xFF }

        // Вариант 1: 10 сырых байт группы 000 Bosch Mono-Motronic 1.2.3
        if (data.size == 10) {
            val coolantRaw = raw[0]
            val throttleRaw = raw[1]
            val rpmRaw = raw[2]
            val lambdaRaw = raw[4]
            val adaptIdleRaw = raw[5]
            val batteryRaw = raw[8]
            val airTempRaw = raw[9]

            // На Mono-Motronic 1.2.3 ДТОЖ/ДТВВ в группе 000 может быть прямым (>=60 при прогреве) или инверсным NTC
            val coolantC = if (coolantRaw > 60) {
                (coolantRaw * 0.65 - 30.0).toInt()
            } else {
                (115.0 - coolantRaw * 1.4).toInt()
            }
            val airTempC = if (airTempRaw > 60) {
                (airTempRaw * 0.65 - 30.0).toInt()
            } else {
                (115.0 - airTempRaw * 1.4).toInt()
            }
            val rpm = rpmRaw * 25
            // Окно 5 в группе 000 Mono-Motronic — интегратор лямбда-регулирования (центр 128 = 0%)
            val lambdaCorr = ((lambdaRaw - 128) * 100.0 / 128.0).let { "%.1f".format(it).replace(',', '.').toDoubleOrNull() }
            val adaptPct = ((adaptIdleRaw - 128) * 100.0 / 128.0).let { "%.1f".format(it).replace(',', '.').toDoubleOrNull() }
            val throttleAngle = (throttleRaw * 0.35).let { "%.1f".format(it).replace(',', '.').toDoubleOrNull() }
            val batteryV = (batteryRaw * 0.08).let { "%.1f".format(it).replace(',', '.').toDoubleOrNull() }
            val idleClosed = throttleRaw <= 12
            val modeText = if (idleClosed) "Холостой ход (по Гр.000)" else "Нагрузка (газ нажат)"

            val fields = raw.mapIndexed { i, v ->
                MeasuredField(i + 1, "%03d".format(v), 0, 0, v, v.toDouble())
            }

            return LiveMeasurement(
                group = group,
                rpm = rpm,
                coolantTemp = coolantC,
                lambdaCorrection = lambdaCorr,
                throttleAngle = throttleAngle,
                batteryVoltage = batteryV,
                intakeAirTemp = airTempC,
                mixtureAdaptationPct = adaptPct,
                idleSwitchClosed = idleClosed,
                operatingModeText = modeText,
                rawValues = raw,
                fields = fields
            )
        }

        // Вариант 2: Тройки [формула][A][B] (до 4 полей в блоке 0xE7 / 0xF4)
        var parsedRpm: Int? = null
        var parsedCoolantTemp: Int? = null
        var parsedAirTemp: Int? = null
        var parsedLambdaV: Double? = null
        var parsedLambdaCorr: Double? = null
        var parsedLambdaFactor: Double? = null
        var parsedThrottle: Double? = null
        var parsedBatteryV: Double? = null
        var parsedInjMs: Double? = null
        var parsedTiming: String? = null
        var parsedTimingDeg: Double? = null
        var parsedLoadPct: Double? = null
        var parsedSpeedKmh: Int? = null
        var parsedMixtureAdaptPct: Double? = null
        var parsedIdleSwitchClosed: Boolean? = null
        var parsedModeText: String? = null
        var parsedStatusBits: String? = null

        val fields = mutableListOf<MeasuredField>()
        var idx = 0
        var itemNum = 1

        while (idx + 2 < data.size && itemNum <= 4) {
            val formula = raw[idx]
            val a = raw[idx + 1]
            val b = raw[idx + 2]
            idx += 3

            val decoded = decodeFormula(formula, a, b)
            fields.add(MeasuredField(itemNum, decoded.displayText, formula, a, b, decoded.numeric))

            when (decoded.kind) {
                FieldKind.RPM -> if (parsedRpm == null) parsedRpm = decoded.numeric.toInt()
                FieldKind.TEMP -> {
                    // В группах 1, 4(поле 3), 5 это ОЖ; в группах 2(поле 4), 3(поле 4), 4(поле 4) это воздух
                    if (group == 1 || (group == 5 && itemNum == 2) || (group == 4 && itemNum == 3)) {
                        parsedCoolantTemp = decoded.numeric.toInt()
                    } else if (parsedCoolantTemp == null && itemNum <= 2) {
                        parsedCoolantTemp = decoded.numeric.toInt()
                    } else {
                        parsedAirTemp = decoded.numeric.toInt()
                    }
                }
                FieldKind.VOLTAGE -> {
                    if (decoded.numeric in 0.0..1.8) {
                        parsedLambdaV = decoded.numeric
                    } else if (decoded.numeric > 5.0) {
                        parsedBatteryV = decoded.numeric
                    }
                }
                FieldKind.LAMBDA_PCT -> {
                    if (group == 5) {
                        if (itemNum == 3 || parsedMixtureAdaptPct == null) {
                            parsedMixtureAdaptPct = decoded.numeric
                        }
                    } else {
                        parsedLambdaCorr = decoded.numeric
                    }
                }
                FieldKind.LAMBDA_FACTOR -> {
                    if (group != 5) {
                        parsedLambdaFactor = decoded.numeric
                    }
                }
                FieldKind.ANGLE -> {
                    // В группе 3 поле 3 — угол ДПДЗ (G69), а поле 4 может быть УОЗ!
                    if (group == 3 && itemNum == 4) {
                        if (parsedTiming == null) {
                            parsedTiming = "%.1f°".format(decoded.numeric)
                            parsedTimingDeg = decoded.numeric
                        }
                    } else if (itemNum == 3 || (group != 3 && parsedThrottle == null)) {
                        parsedThrottle = decoded.numeric
                    }
                }
                FieldKind.TIMING -> {
                    parsedTiming = decoded.displayText
                    parsedTimingDeg = if (b < 127) decoded.numeric else -decoded.numeric
                }
                FieldKind.LOAD_PCT -> {
                    if (group == 3 || group == 4) {
                        if (parsedLoadPct == null) parsedLoadPct = decoded.numeric
                    } else if (group == 5) {
                        if (itemNum == 3 || parsedMixtureAdaptPct == null) {
                            parsedMixtureAdaptPct = decoded.numeric
                        }
                    }
                }
                FieldKind.INJ_MS -> parsedInjMs = decoded.numeric
                FieldKind.SPEED -> parsedSpeedKmh = decoded.numeric.toInt()
                FieldKind.BITS -> {
                    parsedStatusBits = decoded.displayText
                    if ((group == 4 || group == 5) && itemNum == 4) {
                        when {
                            (b and 0x02) != 0 -> {
                                parsedIdleSwitchClosed = true
                                parsedModeText = "Холостой ход (ХХ)"
                            }
                            (b and 0x01) != 0 -> {
                                parsedIdleSwitchClosed = true
                                parsedModeText = "ПХХ (Отсечка)"
                            }
                            (b and 0x08) != 0 -> {
                                parsedIdleSwitchClosed = false
                                parsedModeText = "Полная нагрузка"
                            }
                            (b and 0x04) != 0 -> {
                                parsedIdleSwitchClosed = false
                                parsedModeText = "Частичная нагрузка"
                            }
                            (b and 0x10) != 0 -> {
                                parsedIdleSwitchClosed = false
                                parsedModeText = "Обогащение (уск.)"
                            }
                            else -> {
                                parsedIdleSwitchClosed = false
                                parsedModeText = "Активен"
                            }
                        }
                    } else if (group == 1 && itemNum == 4 && parsedIdleSwitchClosed == null) {
                        // В группе 001 поле 4 бит 3 (0x08): 0 = концевик ХХ F60 замкнут, 1 = дроссель приоткрыт
                        parsedIdleSwitchClosed = (b and 0x08) == 0
                    }
                }
                else -> {
                    // Запасная интерпретация температуры в Группе 001 (поле 2), если код формулы нестандартный
                    if (group == 1 && itemNum == 2 && parsedCoolantTemp == null && decoded.numeric in -40.0..140.0) {
                        parsedCoolantTemp = decoded.numeric.toInt()
                    }
                }
            }
            itemNum++
        }

        return LiveMeasurement(
            group = group,
            rpm = parsedRpm,
            coolantTemp = parsedCoolantTemp,
            lambdaVoltage = parsedLambdaV,
            lambdaCorrection = parsedLambdaCorr,
            lambdaFactor = parsedLambdaFactor,
            throttleAngle = parsedThrottle,
            batteryVoltage = parsedBatteryV,
            intakeAirTemp = parsedAirTemp,
            injectionTimeMs = parsedInjMs,
            ignitionTiming = parsedTiming,
            ignitionTimingDeg = parsedTimingDeg,
            engineLoadPct = parsedLoadPct,
            vehicleSpeedKmh = parsedSpeedKmh,
            mixtureAdaptationPct = parsedMixtureAdaptPct,
            idleSwitchClosed = parsedIdleSwitchClosed,
            operatingModeText = parsedModeText,
            rawStatusBits = parsedStatusBits,
            rawValues = raw,
            fields = fields
        )
    }

    private enum class FieldKind {
        RPM, TEMP, VOLTAGE, LAMBDA_PCT, LAMBDA_FACTOR, ANGLE, TIMING, LOAD_PCT, INJ_MS, SPEED, BITS, OTHER
    }

    private data class DecodedFormula(
        val numeric: Double,
        val displayText: String,
        val kind: FieldKind
    )

    private fun decodeFormula(formula: Int, a: Int, b: Int): DecodedFormula {
        return when (formula) {
            0x01 -> {
                val v = 0.2 * a * b
                DecodedFormula(v, "\${v.toInt()} об/мин", FieldKind.RPM)
            }
            0x02 -> {
                val v = 0.002 * a * b
                DecodedFormula(v, "%.1f %%".format(v), FieldKind.LOAD_PCT)
            }
            0x03 -> {
                val v = 0.002 * a * b
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            0x04 -> {
                val v = abs(b - 127) * 0.01 * a
                val dir = if (b < 127) "до ВМТ" else "после ВМТ"
                DecodedFormula(v, "%.1f° $dir".format(v), FieldKind.TIMING)
            }
            0x05 -> {
                val v = a * (b - 100) * 0.1
                DecodedFormula(v, "%.1f °C".format(v), FieldKind.TEMP)
            }
            0x06, 0x15, 0x2B, 0x42 -> {
                val v = 0.001 * a * b
                DecodedFormula(v, "%.2f В".format(v), FieldKind.VOLTAGE)
            }
            0x07 -> {
                val v = 0.01 * a * b
                DecodedFormula(v, "%.0f км/ч".format(v), FieldKind.SPEED)
            }
            0x08 -> {
                val v = 0.1 * a * b
                DecodedFormula(v, "%.1f".format(v), FieldKind.OTHER)
            }
            0x09 -> {
                val v = (b - 127) * 0.02 * a
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            0x0A -> {
                val txt = if (b == 0) "НЕТ / Хол." else "ДА / Прогр."
                DecodedFormula(b.toDouble(), txt, FieldKind.OTHER)
            }
            0x0B -> {
                val v = 0.0001 * a * (b - 128) + 1.0
                DecodedFormula(v, "%.3f λ".format(v), FieldKind.LAMBDA_FACTOR)
            }
            0x0D -> {
                val v = (b - 127) * 0.001 * a
                DecodedFormula(v, "%.2f В".format(v), FieldKind.VOLTAGE)
            }
            0x0F -> {
                val v = 0.01 * a * b
                DecodedFormula(v, "%.2f мс".format(v), FieldKind.INJ_MS)
            }
            0x10 -> {
                val bin = Integer.toBinaryString(b).padStart(8, '0')
                DecodedFormula(b.toDouble(), bin, FieldKind.BITS)
            }
            0x11 -> {
                val c1 = if (a in 32..126) a.toChar() else ' '
                val c2 = if (b in 32..126) b.toChar() else ' '
                val txt = "$c1$c2".trim().ifEmpty { "$b" }
                DecodedFormula(txt.toDoubleOrNull() ?: b.toDouble(), txt, FieldKind.OTHER)
            }
            0x12 -> {
                val v = 0.04 * a * b
                DecodedFormula(v, "%.0f мбар".format(v), FieldKind.OTHER)
            }
            0x13 -> {
                val v = 0.01 * a * b
                DecodedFormula(v, "%.2f л".format(v), FieldKind.OTHER)
            }
            0x14 -> {
                val v = a * (b - 128) / 128.0
                DecodedFormula(v, "%.1f %%".format(v), FieldKind.LAMBDA_PCT)
            }
            0x16 -> {
                val v = 0.001 * a * b
                DecodedFormula(v, "%.2f мс".format(v), FieldKind.INJ_MS)
            }
            0x17 -> {
                val v = (b / 256.0) * a
                DecodedFormula(v, "%.1f %%".format(v), FieldKind.LOAD_PCT)
            }
            0x18 -> {
                val v = 0.001 * a * b
                DecodedFormula(v, "%.2f А".format(v), FieldKind.OTHER)
            }
            0x1A -> {
                val v = (b - a).toDouble()
                DecodedFormula(v, "%.0f °C".format(v), FieldKind.TEMP)
            }
            0x1B -> {
                val v = abs(b - 128) * 0.01 * a
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            0x1E -> {
                val v = (b / 12.0) * a
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            0x1F -> {
                val v = (b / 2560.0) * a
                DecodedFormula(v, "%.1f °C".format(v), FieldKind.TEMP)
            }
            0x20 -> {
                val v = (b - 128).toDouble()
                DecodedFormula(v, "%.0f".format(v), FieldKind.OTHER)
            }
            0x21 -> {
                val v = if (a == 0) 100.0 * b else (100.0 * b / a)
                DecodedFormula(v, "%.1f %%".format(v), FieldKind.LOAD_PCT)
            }
            0x22 -> {
                val v = (b - 128) * 0.01 * a
                DecodedFormula(v, "%.1f %%".format(v), FieldKind.LAMBDA_PCT)
            }
            0x25 -> {
                DecodedFormula(b.toDouble(), "$b", FieldKind.OTHER)
            }
            0x26 -> {
                val v = (b - 128) * 0.001 * a
                DecodedFormula(v, "%.2f".format(v), FieldKind.OTHER)
            }
            0x27 -> {
                val v = (b / 256.0) * a
                DecodedFormula(v, "%.1f мг".format(v), FieldKind.OTHER)
            }
            0x28 -> {
                val v = b * 0.1 - a
                DecodedFormula(v, "%.1f".format(v), FieldKind.OTHER)
            }
            0x2C -> {
                DecodedFormula(a.toDouble(), "%02d:%02d".format(a, b), FieldKind.OTHER)
            }
            0x2D, 0x37 -> {
                val v = if (formula == 0x2D) 0.01 * a * b else 0.005 * a * b
                DecodedFormula(v, "%.2f".format(v), FieldKind.OTHER)
            }
            0x2E -> {
                val v = (a * b - 3200) * 0.0027
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            0x2F -> {
                val v = (b - 128) * a.toDouble()
                DecodedFormula(v, "%.0f мс".format(v), FieldKind.INJ_MS)
            }
            0x31 -> {
                val v = (b / 4.0) * a * 0.1
                DecodedFormula(v, "%.1f".format(v), FieldKind.OTHER)
            }
            0x33 -> {
                val v = ((b - 128) / 255.0) * a
                DecodedFormula(v, "%.1f %%".format(v), FieldKind.LAMBDA_PCT)
            }
            0x34 -> {
                val v = b * 0.02 * a - a
                DecodedFormula(v, "%.1f".format(v), FieldKind.OTHER)
            }
            0x35 -> {
                val v = (b - 128) * 1.4222 + 0.006 * a
                DecodedFormula(v, "%.1f".format(v), FieldKind.OTHER)
            }
            0x36 -> {
                val v = (a * 256 + b).toDouble()
                DecodedFormula(v, "\${a * 256 + b}", FieldKind.OTHER)
            }
            0x3B -> {
                val v = (a * 256 + b) / 512.0
                DecodedFormula(v, "%.3f".format(v), FieldKind.OTHER)
            }
            0x3E -> {
                val v = 0.256 * a * b
                DecodedFormula(v, "%.1f".format(v), FieldKind.OTHER)
            }
            0x40 -> {
                val v = (a + b).toDouble()
                DecodedFormula(v, "%.0f".format(v), FieldKind.OTHER)
            }
            0x41 -> {
                val v = 0.01 * a * (b - 127)
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            0x43 -> {
                val v = 0.1 * a * b
                DecodedFormula(v, "%.1f°".format(v), FieldKind.ANGLE)
            }
            else -> {
                val v = a * 0.1 * b
                DecodedFormula(v, "0x%02X(%d/%d)".format(formula, a, b), FieldKind.OTHER)
            }
        }
    }
}
`
  },
  {
    path: 'app/src/main/java/com/vag/kw1281/OscilloscopeView.kt',
    filename: 'OscilloscopeView.kt',
    language: 'kotlin',
    description: 'Многоканальный осциллограф реального времени для живых датчиков KWP1281',
    content: `package com.vag.kw1281

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Многоканальный автомобильный осциллограф реального времени для VAG KWP1281.
 * Отображает одновременно произвольный набор датчиков с авто-масштабированием по каждому каналу
 * и цифровой ступенчатой кривой для концевика ДЗ (F60).
 */
class OscilloscopeView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    enum class SensorChannel(
        val label: String,
        val unit: String,
        val colorInt: Int,
        val minSpan: Float,
        val isDigital: Boolean = false
    ) {
        RPM("Обороты", "об/мин", Color.parseColor("#38BDF8"), 1000f),
        COOLANT("ДТОЖ G62", "°C", Color.parseColor("#F59E0B"), 20f),
        LAMBDA("Лямбда G39", "", Color.parseColor("#10B981"), 1.0f),
        THROTTLE("ДПДЗ G69", "°", Color.parseColor("#EC4899"), 15f),
        BATTERY("АКБ", "В", Color.parseColor("#A78BFA"), 2.0f),
        INJECTION("Впрыск", "мс", Color.parseColor("#2DD4BF"), 4.0f),
        AIR_TEMP("ДТВВ G42", "°C", Color.parseColor("#FB923C"), 20f),
        TIMING("УОЗ", "°", Color.parseColor("#FACC15"), 15f),
        LOAD("Нагрузка", "%", Color.parseColor("#60A5FA"), 25f),
        IDLE_SWITCH("Конц. F60", "", Color.parseColor("#34D399"), 1.2f, isDigital = true)
    }

    data class Sample(
        val timestampMs: Long,
        val value: Float
    )

    private val history = LinkedHashMap<SensorChannel, ArrayList<Sample>>()
    private var activeChannels: List<SensorChannel> = listOf(SensorChannel.RPM, SensorChannel.LAMBDA)
    private var timeWindowMs: Long = 30_000L
    private var isPaused: Boolean = false
    private var frozenNowMs: Long = System.currentTimeMillis()
    private var lambdaUnitLabel: String = "В"

    private val density = resources.displayMetrics.density

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#020617")
        style = Paint.Style.FILL
    }

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#1E293B")
        strokeWidth = 1f * density
        style = Paint.Style.STROKE
        pathEffect = DashPathEffect(floatArrayOf(4f * density, 4f * density), 0f)
    }

    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#334155")
        strokeWidth = 1.2f * density
        style = Paint.Style.STROKE
    }

    private val axisTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#64748B")
        textSize = 10f * density
        isFakeBoldText = true
    }

    private val emptyTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#94A3B8")
        textSize = 12f * density
        textAlign = Paint.Align.CENTER
    }

    private val tracePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeWidth = 2.3f * density
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }

    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    private val legendBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(195, 15, 23, 42)
        style = Paint.Style.FILL
    }

    private val legendTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 10.5f * density
        isFakeBoldText = true
    }

    private val tracePath = Path()
    private val legendRect = RectF()

    init {
        for (ch in SensorChannel.values()) {
            history[ch] = ArrayList(256)
        }
    }

    fun setActiveChannels(channels: Collection<SensorChannel>) {
        activeChannels = SensorChannel.values().filter { channels.contains(it) }
        invalidate()
    }

    fun setLambdaUnitLabel(unit: String) {
        lambdaUnitLabel = unit
    }

    fun setPaused(paused: Boolean) {
        if (paused && !isPaused) {
            frozenNowMs = System.currentTimeMillis()
        }
        isPaused = paused
        invalidate()
    }

    fun isPausedState(): Boolean = isPaused

    fun setTimeWindowMs(windowMs: Long) {
        timeWindowMs = windowMs.coerceIn(10_000L, 120_000L)
        invalidate()
    }

    fun getTimeWindowSeconds(): Int = (timeWindowMs / 1000L).toInt()

    fun clearSamples() {
        for (list in history.values) {
            list.clear()
        }
        frozenNowMs = System.currentTimeMillis()
        invalidate()
    }

    fun appendSample(timestampMs: Long, values: Map<SensorChannel, Float>) {
        val cutoff = timestampMs - 130_000L
        for ((ch, v) in values) {
            val list = history[ch] ?: continue
            list.add(Sample(timestampMs, v))
            while (list.size > 500 || (list.isNotEmpty() && list[0].timestampMs < cutoff)) {
                list.removeAt(0)
            }
        }
        if (!isPaused) {
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val padLeft = 8f * density
        val padRight = 10f * density
        val padTop = 8f * density
        val padBottom = 18f * density

        canvas.drawRect(0f, 0f, w, h, bgPaint)

        val plotLeft = padLeft
        val plotRight = w - padRight
        val plotTop = padTop
        val plotBottom = h - padBottom
        val plotW = max(1f, plotRight - plotLeft)
        val plotH = max(1f, plotBottom - plotTop)

        // Горизонтальные линии сетки (4 деления)
        for (i in 0..4) {
            val y = plotTop + (plotH * i / 4f)
            canvas.drawLine(plotLeft, y, plotRight, y, gridPaint)
        }

        // Вертикальные линии сетки времени (6 делений)
        val secsTotal = (timeWindowMs / 1000L).toInt()
        for (i in 0..6) {
            val x = plotLeft + (plotW * i / 6f)
            canvas.drawLine(x, plotTop, x, plotBottom, gridPaint)
            if (i % 2 == 0) {
                val secOffset = -((secsTotal * (6 - i)) / 6)
                val label = if (secOffset == 0) "0с" else "\${secOffset}с"
                axisTextPaint.textAlign = when (i) {
                    0 -> Paint.Align.LEFT
                    6 -> Paint.Align.RIGHT
                    else -> Paint.Align.CENTER
                }
                canvas.drawText(label, x, h - 4f * density, axisTextPaint)
            }
        }

        canvas.drawRect(plotLeft, plotTop, plotRight, plotBottom, borderPaint)

        if (activeChannels.isEmpty()) {
            val centerY = plotTop + plotH / 2f - 6f * density
            canvas.drawText(
                "Нажмите на карточку датчика ниже,",
                w / 2f,
                centerY,
                emptyTextPaint
            )
            canvas.drawText(
                "чтобы добавить его на осциллограмму",
                w / 2f,
                centerY + 18f * density,
                emptyTextPaint
            )
            return
        }

        val endTime = if (isPaused) frozenNowMs else System.currentTimeMillis()
        val startTime = endTime - timeWindowMs

        // Отрисовка кривых и расчёт легенды
        val legendEntries = ArrayList<Pair<Int, String>>(activeChannels.size)

        for (ch in activeChannels) {
            val list = history[ch] ?: continue
            val visible = list.filter { it.timestampMs >= startTime - 5_000L && it.timestampMs <= endTime }
            if (visible.isEmpty()) {
                legendEntries.add(ch.colorInt to "\${ch.label}: ---")
                continue
            }

            var obsMin = Float.MAX_VALUE
            var obsMax = -Float.MAX_VALUE
            for (s in visible) {
                if (s.value < obsMin) obsMin = s.value
                if (s.value > obsMax) obsMax = s.value
            }

            val yMin: Float
            val yMax: Float
            if (ch.isDigital) {
                yMin = -0.15f
                yMax = 1.25f
            } else {
                val effectiveMinSpan = if (ch == SensorChannel.LAMBDA && abs(obsMax - obsMin) > 2.5f) {
                    20f
                } else {
                    ch.minSpan
                }
                val rawSpan = obsMax - obsMin
                val span = max(rawSpan * 1.18f, effectiveMinSpan)
                val mid = (obsMin + obsMax) / 2f
                yMin = mid - span / 2f
                yMax = mid + span / 2f
            }
            val ySpan = max(0.0001f, yMax - yMin)

            tracePath.reset()
            var lastX = 0f
            var lastY = 0f
            var started = false

            for (s in visible) {
                val normX = ((s.timestampMs - startTime).toFloat() / timeWindowMs.toFloat()).coerceIn(0f, 1f)
                val x = plotLeft + normX * plotW
                val normY = ((s.value - yMin) / ySpan).coerceIn(0f, 1f)
                val y = plotBottom - normY * plotH

                if (!started) {
                    tracePath.moveTo(x, y)
                    started = true
                } else {
                    if (ch.isDigital) {
                        // Прямоугольный фронт для дискретного сигнала концевика F60
                        tracePath.lineTo(x, lastY)
                    }
                    tracePath.lineTo(x, y)
                }
                lastX = x
                lastY = y
            }

            tracePaint.color = ch.colorInt
            canvas.drawPath(tracePath, tracePaint)

            if (started) {
                dotPaint.color = ch.colorInt
                canvas.drawCircle(lastX, lastY, 3.6f * density, dotPaint)
            }

            val latest = visible.last().value
            val legendText = formatLegendValue(ch, latest, obsMin, obsMax)
            legendEntries.add(ch.colorInt to legendText)
        }

        // Компактная легенда в левом верхнем углу экрана осциллографа
        val rowH = 15f * density
        val maxRows = min(legendEntries.size, 6)
        var maxTextW = 0f
        for (i in 0 until maxRows) {
            val tw = legendTextPaint.measureText(legendEntries[i].second)
            if (tw > maxTextW) maxTextW = tw
        }
        val boxPadX = 6f * density
        val boxPadY = 4f * density
        val boxRight = min(plotRight - 4f * density, plotLeft + 18f * density + maxTextW + boxPadX * 2f)
        val boxBottom = min(plotBottom - 4f * density, plotTop + 4f * density + maxRows * rowH + boxPadY * 2f)
        legendRect.set(plotLeft + 4f * density, plotTop + 4f * density, boxRight, boxBottom)
        canvas.drawRoundRect(legendRect, 6f * density, 6f * density, legendBgPaint)

        for (i in 0 until maxRows) {
            val (c, txt) = legendEntries[i]
            val cy = legendRect.top + boxPadY + (i + 0.65f) * rowH
            dotPaint.color = c
            canvas.drawCircle(legendRect.left + boxPadX + 3f * density, cy - 3f * density, 3.2f * density, dotPaint)
            legendTextPaint.color = c
            canvas.drawText(txt, legendRect.left + boxPadX + 10f * density, cy, legendTextPaint)
        }
        if (legendEntries.size > maxRows) {
            // При >6 каналах показываем счётчик оставшихся
            legendTextPaint.color = Color.parseColor("#94A3B8")
            canvas.drawText(
                "+ ещё \${legendEntries.size - maxRows}",
                legendRect.right - 46f * density,
                legendRect.bottom - 4f * density,
                legendTextPaint
            )
        }
    }

    private fun formatLegendValue(
        ch: SensorChannel,
        latest: Float,
        obsMin: Float,
        obsMax: Float
    ): String {
        return when (ch) {
            SensorChannel.RPM -> "\${ch.label}: \${latest.toInt()} [\${obsMin.toInt()}..\${obsMax.toInt()}]"
            SensorChannel.COOLANT,
            SensorChannel.AIR_TEMP -> "\${ch.label}: \${latest.toInt()} \${ch.unit}"
            SensorChannel.IDLE_SWITCH -> {
                val st = if (latest >= 0.5f) "ЗАМКН.(ХХ)" else "РАЗОМКН."
                "\${ch.label}: $st"
            }
            SensorChannel.LAMBDA -> {
                when (lambdaUnitLabel) {
                    "λ" -> "\${ch.label}: \${"%.3f".format(latest)} λ [\${"%.3f".format(obsMin)}..\${"%.3f".format(obsMax)}]"
                    "В" -> "\${ch.label}: \${"%.2f".format(latest)} В [\${"%.2f".format(obsMin)}..\${"%.2f".format(obsMax)}]"
                    else -> "\${ch.label}: \${"%.1f".format(latest)} % [\${"%.0f".format(obsMin)}..\${"%.0f".format(obsMax)}]"
                }
            }
            SensorChannel.BATTERY,
            SensorChannel.INJECTION -> "\${ch.label}: \${"%.2f".format(latest)} \${ch.unit} [\${"%.2f".format(obsMin)}..\${"%.2f".format(obsMax)}]"
            else -> "\${ch.label}: \${"%.1f".format(latest)} \${ch.unit} [\${"%.1f".format(obsMin)}..\${"%.1f".format(obsMax)}]"
        }
    }
}
`
  },
  {
    path: 'app/src/main/res/layout/activity_main.xml',
    filename: 'activity_main.xml',
    language: 'xml',
    description: 'Разметка интерфейса с фиксированной скоростью 9600 бод и журналом KW1281',
    content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="#090D16"
    android:padding="12dp">

    <!-- Top App Header -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="8dp">

        <ImageView
            android:layout_width="44dp"
            android:layout_height="44dp"
            android:src="@drawable/ic_launcher"
            android:layout_marginEnd="10dp"
            android:contentDescription="VW Vento" />

        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:orientation="vertical">

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="VENTO DIAGNOSTIC"
                android:textColor="#38BDF8"
                android:textSize="18sp"
                android:textStyle="bold"
                android:typeface="monospace" />

            <TextView
                android:id="@+id/tvSubtitle"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="VW Vento 1995 1.8 ADZ • KWP1281"
                android:textColor="#94A3B8"
                android:textSize="11sp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:orientation="vertical"
            android:gravity="end">

            <TextView
                android:id="@+id/tvBaudBadge"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="9600 бод"
                android:textColor="#38BDF8"
                android:background="#1E293B"
                android:paddingStart="8dp"
                android:paddingEnd="8dp"
                android:paddingTop="3dp"
                android:paddingBottom="3dp"
                android:textSize="11sp"
                android:textStyle="bold"
                android:typeface="monospace" />

            <TextView
                android:id="@+id/tvTransportBadge"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginTop="3dp"
                android:text="USB OTG"
                android:textColor="#2DD4BF"
                android:background="#0F172A"
                android:paddingStart="8dp"
                android:paddingEnd="8dp"
                android:paddingTop="2dp"
                android:paddingBottom="2dp"
                android:textSize="10sp"
                android:textStyle="bold"
                android:typeface="monospace" />
        </LinearLayout>

        <ImageButton
            android:id="@+id/btnOpenSettings"
            android:layout_width="38dp"
            android:layout_height="38dp"
            android:layout_marginStart="6dp"
            android:background="@drawable/bg_icon_button"
            android:src="@drawable/ic_settings_gear"
            android:padding="8dp"
            android:scaleType="fitCenter"
            android:contentDescription="Настройки" />
    </LinearLayout>

    <!-- ECU Module Switcher Tabs: Engine (0x01) vs Immobilizer (0x25) -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:baselineAligned="false"
        android:layout_marginBottom="6dp">

        <Button
            android:id="@+id/btnTabEngine"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginEnd="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="4dp"
            android:paddingEnd="4dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:breakStrategy="simple"
            android:hyphenationFrequency="none"
            android:maxLines="2"
            android:text="ДВИГАТЕЛЬ (01)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#0284C7"
            android:textColor="#FFFFFF" />

        <Button
            android:id="@+id/btnTabImmo"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginStart="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="4dp"
            android:paddingEnd="4dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:breakStrategy="simple"
            android:hyphenationFrequency="none"
            android:maxLines="2"
            android:text="ИММОБИЛАЙЗЕР (25)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#334155"
            android:textColor="#94A3B8" />
    </LinearLayout>

    <!-- Transport Mode & Wi-Fi settings moved to dedicated Settings submenu (btnOpenSettings) -->

    <!-- Status Card -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="#1E293B"
        android:padding="10dp"
        android:layout_marginBottom="8dp">

        <TextView
            android:id="@+id/tvStatus"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="Статус: Ожидание подключения к ЭБУ"
            android:textColor="#FFFFFF"
            android:textSize="14sp"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/tvDeviceInfo"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="Блок: Bosch Mono-Motronic 1.2.3 (3A0 907 311)"
            android:textColor="#38BDF8"
            android:textSize="12sp"
            android:layout_marginTop="2dp" />
    </LinearLayout>

    <!-- Live measurements & oscilloscope open in dedicated dialog_measuring window -->

    <!-- Immobilizer Status Card (visible when Immo tab selected) -->
    <LinearLayout
        android:id="@+id/layoutImmoStatus"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="#0F172A"
        android:padding="10dp"
        android:layout_marginBottom="8dp"
        android:visibility="gone">

        <TextView
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="СОСТОЯНИЕ ИММОБИЛАЙЗЕРА (1H0 953 257):"
            android:textColor="#38BDF8"
            android:textSize="12sp"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/tvImmoKeyStatus"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="• Транспондер ключа: Ожидание опроса..."
            android:textColor="#CBD5E1"
            android:textSize="12sp"
            android:layout_marginTop="3dp" />

        <TextView
            android:id="@+id/tvImmoStartStatus"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="• Разрешение пуска двигателя: Не проверено"
            android:textColor="#CBD5E1"
            android:textSize="12sp"
            android:layout_marginTop="2dp" />

        <TextView
            android:id="@+id/tvImmoKeyCount"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="• Ключей обучено в памяти: ---"
            android:textColor="#CBD5E1"
            android:textSize="12sp"
            android:layout_marginTop="2dp" />
    </LinearLayout>

    <!-- Actuator Test Controls Card (shows during actuator test) -->
    <LinearLayout
        android:id="@+id/layoutActuatorTest"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="#1E1B4B"
        android:padding="10dp"
        android:layout_marginBottom="8dp"
        android:visibility="gone">

        <TextView
            android:id="@+id/tvActuatorTitle"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="ТЕСТ ИСПОЛНИТЕЛЬНЫХ МЕХАНИЗМОВ (0x04)"
            android:textColor="#A78BFA"
            android:textSize="13sp"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/tvActuatorDesc"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="Запуск теста..."
            android:textColor="#FFFFFF"
            android:textSize="12sp"
            android:layout_marginTop="4dp" />

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:baselineAligned="false"
            android:layout_marginTop="8dp">

            <Button
                android:id="@+id/btnActuatorNext"
                android:layout_width="0dp"
                android:layout_height="54dp"
                android:layout_weight="1"
                android:layout_marginEnd="4dp"
                android:minHeight="0dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="6dp"
                android:paddingEnd="6dp"
                android:paddingTop="4dp"
                android:paddingBottom="4dp"
                android:gravity="center"
                android:textAlignment="center"
                android:letterSpacing="0.02"
                android:maxLines="2"
                android:text="СЛЕДУЮЩИЙ ТЕСТ"
                android:textSize="12sp"
                android:textStyle="bold"
                android:backgroundTint="#7C3AED"
                android:textColor="#FFFFFF" />

            <Button
                android:id="@+id/btnActuatorStop"
                android:layout_width="0dp"
                android:layout_height="54dp"
                android:layout_weight="1"
                android:layout_marginStart="4dp"
                android:minHeight="0dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="6dp"
                android:paddingEnd="6dp"
                android:paddingTop="4dp"
                android:paddingBottom="4dp"
                android:gravity="center"
                android:textAlignment="center"
                android:letterSpacing="0.02"
                android:maxLines="2"
                android:text="ЗАВЕРШИТЬ"
                android:textSize="12sp"
                android:textStyle="bold"
                android:backgroundTint="#EF4444"
                android:textColor="#FFFFFF" />
        </LinearLayout>
    </LinearLayout>

    <!-- Adaptation Controls Card (shows when Adaptation block is opened) -->
    <LinearLayout
        android:id="@+id/layoutAdaptation"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="#172554"
        android:padding="10dp"
        android:layout_marginBottom="8dp"
        android:visibility="gone">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical">

            <TextView
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="АДАПТАЦИЯ БЛОКА (KWP1281)"
                android:textColor="#60A5FA"
                android:textSize="13sp"
                android:textStyle="bold" />

            <Button
                android:id="@+id/btnAdaptClose"
                android:layout_width="wrap_content"
                android:layout_height="34dp"
                android:minHeight="0dp"
                android:minWidth="0dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="12dp"
                android:paddingEnd="12dp"
                android:paddingTop="4dp"
                android:paddingBottom="4dp"
                android:maxLines="1"
                android:text="Закрыть"
                android:textSize="11sp"
                android:backgroundTint="#1E293B"
                android:textColor="#94A3B8" />
        </LinearLayout>

        <TextView
            android:id="@+id/tvAdaptHint"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:text="Канал 00: сброс выученных адаптаций / привязка ЭБУ"
            android:textColor="#CBD5E1"
            android:textSize="11sp"
            android:layout_marginTop="2dp"
            android:layout_marginBottom="6dp" />

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="6dp">

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="44dp"
                android:gravity="center"
                android:background="#0F172A"
                android:paddingStart="12dp"
                android:paddingEnd="12dp"
                android:text="Группа / Канал: 00"
                android:textColor="#38BDF8"
                android:textSize="13sp"
                android:textStyle="bold"
                android:layout_marginEnd="10dp" />

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="Значение:"
                android:textColor="#FFFFFF"
                android:textSize="12sp"
                android:textStyle="bold"
                android:layout_marginEnd="6dp" />

            <EditText
                android:id="@+id/etAdaptValue"
                android:layout_width="0dp"
                android:layout_height="44dp"
                android:layout_weight="1"
                android:background="#0F172A"
                android:text="0"
                android:textColor="#10B981"
                android:textSize="15sp"
                android:textStyle="bold"
                android:gravity="center"
                android:inputType="number"
                android:maxLength="5" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:baselineAligned="false">

            <Button
                android:id="@+id/btnAdaptRead"
                android:layout_width="0dp"
                android:layout_height="54dp"
                android:layout_weight="1"
                android:layout_marginEnd="4dp"
                android:minHeight="0dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="6dp"
                android:paddingEnd="6dp"
                android:paddingTop="4dp"
                android:paddingBottom="4dp"
                android:gravity="center"
                android:textAlignment="center"
                android:letterSpacing="0.02"
                android:maxLines="2"
                android:text="ЧИТАТЬ"
                android:textSize="12sp"
                android:textStyle="bold"
                android:backgroundTint="#0284C7"
                android:textColor="#FFFFFF" />

            <Button
                android:id="@+id/btnAdaptSave"
                android:layout_width="0dp"
                android:layout_height="54dp"
                android:layout_weight="1"
                android:layout_marginStart="4dp"
                android:minHeight="0dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="6dp"
                android:paddingEnd="6dp"
                android:paddingTop="4dp"
                android:paddingBottom="4dp"
                android:gravity="center"
                android:textAlignment="center"
                android:letterSpacing="0.02"
                android:maxLines="2"
                android:text="СОХРАНИТЬ"
                android:textSize="12sp"
                android:textStyle="bold"
                android:backgroundTint="#10B981"
                android:textColor="#FFFFFF" />
        </LinearLayout>
    </LinearLayout>

    <!-- Main Action Buttons (Uniform 54dp height and uniform 12sp font across all buttons) -->
    <!-- Row 1: Connect ECU -->
    <Button
        android:id="@+id/btnConnectEcu"
        android:layout_width="match_parent"
        android:layout_height="54dp"
        android:layout_marginBottom="6dp"
        android:minHeight="0dp"
        android:insetTop="0dp"
        android:insetBottom="0dp"
        android:paddingStart="6dp"
        android:paddingEnd="6dp"
        android:paddingTop="4dp"
        android:paddingBottom="4dp"
        android:gravity="center"
        android:textAlignment="center"
        android:letterSpacing="0.02"
        android:maxLines="2"
        android:text="ПОДКЛЮЧИТЬ ЭБУ"
        android:textSize="12sp"
        android:textStyle="bold"
        android:backgroundTint="#10B981"
        android:textColor="#FFFFFF" />

    <!-- Row 2: DTC Faults -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:baselineAligned="false"
        android:layout_marginBottom="6dp">

        <Button
            android:id="@+id/btnReadFaults"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginEnd="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="ОШИБКИ (07)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#F59E0B"
            android:textColor="#FFFFFF"
            android:enabled="false" />

        <Button
            android:id="@+id/btnClearFaults"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginStart="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="СТЕРЕТЬ (05)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#EF4444"
            android:textColor="#FFFFFF"
            android:enabled="false" />
    </LinearLayout>

    <!-- Row 3: Live Data & Actuator Test -->
    <LinearLayout
        android:id="@+id/rowEngineDiagnostics"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:baselineAligned="false"
        android:layout_marginBottom="6dp">

        <Button
            android:id="@+id/btnMeasuring"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginEnd="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="ИЗМЕРЕНИЯ (08)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#8B5CF6"
            android:textColor="#FFFFFF"
            android:enabled="false" />

        <Button
            android:id="@+id/btnActuatorStart"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginStart="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="ИСПОЛНИТЕЛИ (04)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#7C3AED"
            android:textColor="#FFFFFF"
            android:enabled="false" />
    </LinearLayout>

    <!-- Row 4: Basic Settings & Adaptation -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:baselineAligned="false"
        android:layout_marginBottom="6dp">

        <Button
            android:id="@+id/btnBasicSettings"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginEnd="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="БАЗОВЫЕ (УОЗ 6°)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#0D9488"
            android:textColor="#FFFFFF"
            android:enabled="false" />

        <Button
            android:id="@+id/btnAdaptationOpen"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginStart="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="АДАПТАЦИЯ (10)"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#2563EB"
            android:textColor="#FFFFFF"
            android:enabled="false" />
    </LinearLayout>

    <!-- Row 5: ECU Passport & Report -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:baselineAligned="false"
        android:layout_marginBottom="8dp">

        <Button
            android:id="@+id/btnEcuPassport"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginEnd="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="ПАСПОРТ ЭБУ"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#475569"
            android:textColor="#FFFFFF"
            android:enabled="false" />

        <Button
            android:id="@+id/btnShareReport"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginStart="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="КОПИРОВАТЬ ОТЧЁТ"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#1E293B"
            android:textColor="#38BDF8" />
    </LinearLayout>

    <!-- Diagnostic Results Display -->
    <ScrollView
        android:id="@+id/scrollViewResults"
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:background="#020617"
        android:padding="10dp">

        <TextView
            android:id="@+id/tvResults"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:textColor="#F1F5F9"
            android:textSize="12sp"
            android:lineSpacingExtra="3dp"
            android:text="Подключите USB KKL адаптер к телефону, включите зажигание и нажмите «ПОДКЛЮЧИТЬ ЭБУ»." />
    </ScrollView>

</LinearLayout>
`
  },
  {
    path: 'app/src/main/res/layout/dialog_measuring.xml',
    filename: 'dialog_measuring.xml',
    language: 'xml',
    description: 'Отдельное окно измерений датчиков с интерактивным осциллографом',
    content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="#090D16">

    <!-- Top Window Bar -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:background="#0F172A"
        android:paddingStart="12dp"
        android:paddingEnd="10dp"
        android:paddingTop="8dp"
        android:paddingBottom="8dp">

        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:layout_marginEnd="8dp"
            android:orientation="vertical">

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:text="ИЗМЕРЕНИЯ ЭБУ (08)"
                android:textColor="#38BDF8"
                android:textSize="14sp"
                android:maxLines="1"
                android:autoSizeTextType="uniform"
                android:autoSizeMinTextSize="10sp"
                android:autoSizeMaxTextSize="14sp"
                android:autoSizeStepGranularity="1sp"
                android:textStyle="bold"
                android:typeface="monospace" />

            <TextView
                android:id="@+id/tvMeasStatus"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:maxLines="1"
                android:ellipsize="end"
                android:text="Подготовка опроса датчиков..."
                android:textColor="#94A3B8"
                android:textSize="11sp" />
        </LinearLayout>

        <Button
            android:id="@+id/btnToggleScope"
            android:layout_width="wrap_content"
            android:layout_height="40dp"
            android:layout_marginEnd="6dp"
            android:minHeight="0dp"
            android:minWidth="78dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="10dp"
            android:paddingEnd="10dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:maxLines="1"
            android:text="ГРАФИКИ"
            android:textSize="11sp"
            android:textStyle="bold"
            android:backgroundTint="#0284C7"
            android:textColor="#FFFFFF" />

        <Button
            android:id="@+id/btnCloseMeas"
            android:layout_width="wrap_content"
            android:layout_height="40dp"
            android:minHeight="0dp"
            android:minWidth="78dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="10dp"
            android:paddingEnd="10dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:maxLines="1"
            android:text="ЗАКРЫТЬ"
            android:textSize="11sp"
            android:textStyle="bold"
            android:backgroundTint="#DC2626"
            android:textColor="#FFFFFF" />
    </LinearLayout>

    <!-- Oscilloscope Window Panel (toggleable) -->
    <LinearLayout
        android:id="@+id/layoutOscilloscopePanel"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="#0B1120"
        android:paddingStart="8dp"
        android:paddingEnd="8dp"
        android:paddingTop="6dp"
        android:paddingBottom="6dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="4dp">

            <TextView
                android:id="@+id/tvScopeCount"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:maxLines="1"
                android:text="ОСЦИЛЛОГРАММА (2 кан.)"
                android:textColor="#E2E8F0"
                android:textSize="11sp"
                android:textStyle="bold" />

            <Button
                android:id="@+id/btnScopeWindow"
                android:layout_width="wrap_content"
                android:layout_height="34dp"
                android:minHeight="0dp"
                android:minWidth="56dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="8dp"
                android:paddingEnd="8dp"
                android:paddingTop="2dp"
                android:paddingBottom="2dp"
                android:maxLines="1"
                android:layout_marginEnd="4dp"
                android:text="30с"
                android:textSize="10sp"
                android:textStyle="bold"
                android:backgroundTint="#1E293B"
                android:textColor="#38BDF8" />

            <Button
                android:id="@+id/btnScopePause"
                android:layout_width="wrap_content"
                android:layout_height="34dp"
                android:minHeight="0dp"
                android:minWidth="56dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="8dp"
                android:paddingEnd="8dp"
                android:paddingTop="2dp"
                android:paddingBottom="2dp"
                android:maxLines="1"
                android:layout_marginEnd="4dp"
                android:text="ПАУЗА"
                android:textSize="10sp"
                android:textStyle="bold"
                android:backgroundTint="#334155"
                android:textColor="#FFFFFF" />

            <Button
                android:id="@+id/btnScopeClear"
                android:layout_width="wrap_content"
                android:layout_height="34dp"
                android:minHeight="0dp"
                android:minWidth="56dp"
                android:insetTop="0dp"
                android:insetBottom="0dp"
                android:paddingStart="8dp"
                android:paddingEnd="8dp"
                android:paddingTop="2dp"
                android:paddingBottom="2dp"
                android:maxLines="1"
                android:text="СБРОС"
                android:textSize="10sp"
                android:textStyle="bold"
                android:backgroundTint="#334155"
                android:textColor="#CBD5E1" />
        </LinearLayout>

        <com.vag.kw1281.OscilloscopeView
            android:id="@+id/oscilloscopeView"
            android:layout_width="match_parent"
            android:layout_height="210dp" />
    </LinearLayout>

    <!-- Instruction Strip -->
    <TextView
        android:id="@+id/tvMeasHint"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:background="#172554"
        android:paddingStart="10dp"
        android:paddingEnd="10dp"
        android:paddingTop="5dp"
        android:paddingBottom="5dp"
        android:text="Нажмите на любой датчик ниже, чтобы добавить или убрать его с осциллограммы"
        android:textColor="#93C5FD"
        android:textSize="11sp"
        android:gravity="center" />

    <!-- Scrollable Tappable Sensor Cards Grid -->
    <ScrollView
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:padding="8dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="vertical">

            <!-- Row 1: RPM + Coolant Temp -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal"
                android:baselineAligned="false"
                android:layout_marginBottom="6dp">

                <LinearLayout
                    android:id="@+id/cardRpm"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginEnd="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="ОБОРОТЫ (G40)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeRpm"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="НА ГРАФИКЕ"
                            android:textColor="#38BDF8"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasRpm"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#38BDF8"
                        android:textSize="22sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="об/мин"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>

                <LinearLayout
                    android:id="@+id/cardTemp"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginStart="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="ДТОЖ (G62)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeTemp"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasTemp"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#F59E0B"
                        android:textSize="22sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="°C охлажд. жидк."
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>
            </LinearLayout>

            <!-- Row 2: Lambda + Throttle Angle -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal"
                android:baselineAligned="false"
                android:layout_marginBottom="6dp">

                <LinearLayout
                    android:id="@+id/cardLambda"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginEnd="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="ЛЯМБДА (G39)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeLambda"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="НА ГРАФИКЕ"
                            android:textColor="#10B981"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasLambda"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#10B981"
                        android:textSize="22sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:id="@+id/tvMeasLambdaUnit"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="Вольт"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>

                <LinearLayout
                    android:id="@+id/cardThrottle"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginStart="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="ДПДЗ (G69)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeThrottle"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasThrottle"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#EC4899"
                        android:textSize="22sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="угол дросселя °"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>
            </LinearLayout>

            <!-- Row 3: Battery + Injection Time -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal"
                android:baselineAligned="false"
                android:layout_marginBottom="6dp">

                <LinearLayout
                    android:id="@+id/cardBattery"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginEnd="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="НАПРЯЖЕНИЕ АКБ"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeBattery"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasBattery"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#A78BFA"
                        android:textSize="20sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="Вольт (бортовая сеть)"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>

                <LinearLayout
                    android:id="@+id/cardInj"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginStart="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="ВПРЫСК (N30)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeInj"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasInj"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#2DD4BF"
                        android:textSize="20sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="мс длительность"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>
            </LinearLayout>

            <!-- Row 4: Air Temp G42 + Ignition Timing -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal"
                android:baselineAligned="false"
                android:layout_marginBottom="6dp">

                <LinearLayout
                    android:id="@+id/cardAirTemp"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginEnd="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="ДТВВ (G42)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeAirTemp"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasAirTemp"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#FB923C"
                        android:textSize="20sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="°C воздух на впуске"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>

                <LinearLayout
                    android:id="@+id/cardTiming"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginStart="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="УОЗ ЗАЖИГАНИЯ"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeTiming"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasTiming"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#FACC15"
                        android:textSize="18sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="угол опережения °"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>
            </LinearLayout>

            <!-- Row 5: Engine Load + F60 Idle Switch -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal"
                android:baselineAligned="false"
                android:layout_marginBottom="8dp">

                <LinearLayout
                    android:id="@+id/cardLoad"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginEnd="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="НАГРУЗКА"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeLoad"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasLoad"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#60A5FA"
                        android:textSize="20sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="2dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="% расчётная"
                        android:textColor="#64748B"
                        android:textSize="10sp" />
                </LinearLayout>

                <LinearLayout
                    android:id="@+id/cardIdleSwitch"
                    android:layout_width="0dp"
                    android:layout_height="match_parent"
                    android:layout_weight="1"
                    android:layout_marginStart="3dp"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:clickable="true"
                    android:focusable="true">

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="0dp"
                            android:layout_height="wrap_content"
                            android:layout_weight="1"
                            android:text="КОНЦЕВИК ДЗ (F60)"
                            android:textColor="#94A3B8"
                            android:textSize="10sp"
                            android:textStyle="bold" />

                        <TextView
                            android:id="@+id/tvBadgeIdleSwitch"
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="+ график"
                            android:textColor="#64748B"
                            android:textSize="9sp"
                            android:textStyle="bold" />
                    </LinearLayout>

                    <TextView
                        android:id="@+id/tvMeasIdleSwitch"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="---"
                        android:textColor="#34D399"
                        android:textSize="16sp"
                        android:textStyle="bold"
                        android:typeface="monospace"
                        android:layout_marginTop="3dp" />

                    <TextView
                        android:id="@+id/tvMeasMode"
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="Режим: ---"
                        android:textColor="#64748B"
                        android:textSize="10sp"
                        android:layout_marginTop="2dp" />
                </LinearLayout>
            </LinearLayout>

            <!-- Raw Groups / Debug Details -->
            <TextView
                android:id="@+id/tvMeasRawGroups"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:background="#020617"
                android:padding="10dp"
                android:text="Ожидание первых данных от ЭБУ..."
                android:textColor="#CBD5E1"
                android:textSize="11sp"
                android:typeface="monospace"
                android:lineSpacingExtra="2dp" />
        </LinearLayout>
    </ScrollView>

</LinearLayout>
`
  },
  {
    path: 'app/src/main/java/com/vag/kw1281/MainActivity.kt',
    filename: 'MainActivity.kt',
    language: 'kotlin',
    description: 'Главный экран Android-приложения с фиксированной скоростью 9600 бод и защитой от сбоев',
    content: `package com.vag.kw1281

import android.app.Dialog
import android.app.PendingIntent
import android.app.UiModeManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Point
import android.graphics.drawable.GradientDrawable
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Bundle
import android.view.Surface
import android.view.View
import android.view.Window
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.vag.kw1281.OscilloscopeView.SensorChannel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private var usbManager: UsbManager? = null
    private val ACTION_USB_PERMISSION = "com.vag.kw1281.USB_PERMISSION"

    // UI элементы статуса
    private lateinit var tvStatus: TextView
    private lateinit var tvDeviceInfo: TextView
    private lateinit var tvBaudBadge: TextView
    private lateinit var tvResults: TextView
    private lateinit var scrollViewResults: ScrollView

    // Табы выбора ЭБУ
    private lateinit var btnTabEngine: Button
    private lateinit var btnTabImmo: Button
    private var selectedEcuAddress: Int = 0x01 // 0x01 = Двигатель, 0x25 = Иммобилайзер

    // Настройки подключения и экрана (сохраняются в SharedPreferences)
    private lateinit var tvTransportBadge: TextView
    private lateinit var btnOpenSettings: ImageButton
    private var isWifiMode: Boolean = false
    private var wifiHost: String = "192.168.4.1"
    private var wifiPort: Int = 3333
    private var orientationMode: String = ORIENT_AUTO
    private var keepScreenOn: Boolean = true

    companion object {
        private const val PREFS_NAME = "vento_diag_prefs"
        private const val PREF_WIFI_MODE = "use_wifi_esp32"
        private const val PREF_WIFI_HOST = "wifi_esp32_host"
        private const val PREF_WIFI_PORT = "wifi_esp32_port"
        private const val PREF_ORIENTATION_MODE = "screen_orientation_mode"
        private const val PREF_KEEP_SCREEN_ON = "keep_screen_on"

        private const val ORIENT_AUTO = "AUTO"
        private const val ORIENT_PORTRAIT = "PORTRAIT"
        private const val ORIENT_LANDSCAPE = "LANDSCAPE"
    }

    // Отдельное окно измерений и осциллограф
    private var measuringDialog: Dialog? = null
    private val selectedScopeChannels = linkedSetOf(SensorChannel.RPM, SensorChannel.LAMBDA)
    private var isScopePanelVisible: Boolean = true

    private class MeasuringWindowViews(dialog: Dialog) {
        val tvStatus: TextView = dialog.findViewById(R.id.tvMeasStatus)
        val btnToggleScope: Button = dialog.findViewById(R.id.btnToggleScope)
        val btnClose: Button = dialog.findViewById(R.id.btnCloseMeas)
        val layoutScopePanel: LinearLayout = dialog.findViewById(R.id.layoutOscilloscopePanel)
        val tvScopeCount: TextView = dialog.findViewById(R.id.tvScopeCount)
        val btnScopeWindow: Button = dialog.findViewById(R.id.btnScopeWindow)
        val btnScopePause: Button = dialog.findViewById(R.id.btnScopePause)
        val btnScopeClear: Button = dialog.findViewById(R.id.btnScopeClear)
        val scopeView: OscilloscopeView = dialog.findViewById(R.id.oscilloscopeView)

        val tvRpm: TextView = dialog.findViewById(R.id.tvMeasRpm)
        val tvTemp: TextView = dialog.findViewById(R.id.tvMeasTemp)
        val tvLambda: TextView = dialog.findViewById(R.id.tvMeasLambda)
        val tvLambdaUnit: TextView = dialog.findViewById(R.id.tvMeasLambdaUnit)
        val tvThrottle: TextView = dialog.findViewById(R.id.tvMeasThrottle)
        val tvBattery: TextView = dialog.findViewById(R.id.tvMeasBattery)
        val tvInj: TextView = dialog.findViewById(R.id.tvMeasInj)
        val tvAirTemp: TextView = dialog.findViewById(R.id.tvMeasAirTemp)
        val tvTiming: TextView = dialog.findViewById(R.id.tvMeasTiming)
        val tvLoad: TextView = dialog.findViewById(R.id.tvMeasLoad)
        val tvIdleSwitch: TextView = dialog.findViewById(R.id.tvMeasIdleSwitch)
        val tvMode: TextView = dialog.findViewById(R.id.tvMeasMode)
        val tvRawGroups: TextView = dialog.findViewById(R.id.tvMeasRawGroups)

        val channelCards: Map<SensorChannel, Pair<LinearLayout, TextView>> = mapOf(
            SensorChannel.RPM to (dialog.findViewById<LinearLayout>(R.id.cardRpm) to dialog.findViewById<TextView>(R.id.tvBadgeRpm)),
            SensorChannel.COOLANT to (dialog.findViewById<LinearLayout>(R.id.cardTemp) to dialog.findViewById<TextView>(R.id.tvBadgeTemp)),
            SensorChannel.LAMBDA to (dialog.findViewById<LinearLayout>(R.id.cardLambda) to dialog.findViewById<TextView>(R.id.tvBadgeLambda)),
            SensorChannel.THROTTLE to (dialog.findViewById<LinearLayout>(R.id.cardThrottle) to dialog.findViewById<TextView>(R.id.tvBadgeThrottle)),
            SensorChannel.BATTERY to (dialog.findViewById<LinearLayout>(R.id.cardBattery) to dialog.findViewById<TextView>(R.id.tvBadgeBattery)),
            SensorChannel.INJECTION to (dialog.findViewById<LinearLayout>(R.id.cardInj) to dialog.findViewById<TextView>(R.id.tvBadgeInj)),
            SensorChannel.AIR_TEMP to (dialog.findViewById<LinearLayout>(R.id.cardAirTemp) to dialog.findViewById<TextView>(R.id.tvBadgeAirTemp)),
            SensorChannel.TIMING to (dialog.findViewById<LinearLayout>(R.id.cardTiming) to dialog.findViewById<TextView>(R.id.tvBadgeTiming)),
            SensorChannel.LOAD to (dialog.findViewById<LinearLayout>(R.id.cardLoad) to dialog.findViewById<TextView>(R.id.tvBadgeLoad)),
            SensorChannel.IDLE_SWITCH to (dialog.findViewById<LinearLayout>(R.id.cardIdleSwitch) to dialog.findViewById<TextView>(R.id.tvBadgeIdleSwitch))
        )
    }

    // Панель иммобилайзера (Immo)
    private lateinit var layoutImmoStatus: LinearLayout
    private lateinit var tvImmoKeyStatus: TextView
    private lateinit var tvImmoStartStatus: TextView
    private lateinit var tvImmoKeyCount: TextView

    // Панель теста исполнителей (0x04)
    private lateinit var layoutActuatorTest: LinearLayout
    private lateinit var tvActuatorTitle: TextView
    private lateinit var tvActuatorDesc: TextView
    private lateinit var btnActuatorNext: Button
    private lateinit var btnActuatorStop: Button

    // Панель адаптации (Канал 00: 0x21 / 0x2A)
    private lateinit var layoutAdaptation: LinearLayout
    private lateinit var tvAdaptHint: TextView
    private lateinit var etAdaptValue: EditText
    private lateinit var btnAdaptRead: Button
    private lateinit var btnAdaptSave: Button
    private lateinit var btnAdaptClose: Button

    // Основные кнопки управления (без "ПОИСК KKL")
    private lateinit var rowEngineDiagnostics: LinearLayout
    private lateinit var btnConnectEcu: Button
    private lateinit var btnReadFaults: Button
    private lateinit var btnClearFaults: Button
    private lateinit var btnMeasuring: Button
    private lateinit var btnActuatorStart: Button
    private lateinit var btnBasicSettings: Button
    private lateinit var btnAdaptationOpen: Button
    private lateinit var btnEcuPassport: Button
    private lateinit var btnShareReport: Button

    // Связь и фоновые потоки
    private var foundDevice: UsbDevice? = null
    private var kwDriver: KLineTransport? = null
    private var kwProtocol: Kw1281Protocol? = null
    private var isReceiverRegistered = false
    private var pendingConnectAfterPermission = false
    private var liveStreamJob: Job? = null
    private var basicSettingsJob: Job? = null

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            when (action) {
                ACTION_USB_PERMISSION -> {
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    val shouldConnect = pendingConnectAfterPermission
                    pendingConnectAfterPermission = false

                    if (granted) {
                        findUsbAdapter(autoRequestPermission = false)
                        if (shouldConnect && !isWifiMode) {
                            connectToSelectedEcu()
                        } else {
                            setResultText("Разрешение на USB адаптер получено. Нажмите «ПОДКЛЮЧИТЬ ЭБУ».")
                        }
                    } else {
                        setResultText("Разрешение USB отклонено. Нажмите «ПОДКЛЮЧИТЬ ЭБУ» и подтвердите доступ к адаптеру.")
                    }
                }
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    if (!isWifiMode) {
                        findUsbAdapter(autoRequestPermission = true)
                    }
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    val currentList = usbManager?.deviceList
                    val stillPresent = currentList?.values?.any { isSupportedAdapter(it) } == true
                    if (!stillPresent) {
                        foundDevice = null
                        if (!isWifiMode) {
                            disconnectSession()
                            updateConnectButtonState(connected = false)
                            setDiagnosticButtonsEnabled(false)
                            tvStatus.text = "Статус: USB-адаптер отключён"
                            tvDeviceInfo.text = "Подключите USB-OTG KKL кабель"
                            setResultText("USB KKL адаптер отключён от смартфона.")
                        }
                    } else if (!isWifiMode) {
                        findUsbAdapter(autoRequestPermission = false)
                    }
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        isWifiMode = prefs.getBoolean(PREF_WIFI_MODE, false)
        wifiHost = prefs.getString(PREF_WIFI_HOST, "192.168.4.1") ?: "192.168.4.1"
        wifiPort = prefs.getInt(PREF_WIFI_PORT, 3333)
        orientationMode = prefs.getString(PREF_ORIENTATION_MODE, ORIENT_AUTO) ?: ORIENT_AUTO
        keepScreenOn = prefs.getBoolean(PREF_KEEP_SCREEN_ON, true)

        applyOrientationPreference()
        applyKeepScreenOnFlag()

        try {
            setContentView(R.layout.activity_main)

            usbManager = getSystemService(Context.USB_SERVICE) as? UsbManager

            // Привязка UI
            tvStatus = findViewById(R.id.tvStatus)
            tvDeviceInfo = findViewById(R.id.tvDeviceInfo)
            tvBaudBadge = findViewById(R.id.tvBaudBadge)
            tvTransportBadge = findViewById(R.id.tvTransportBadge)
            tvResults = findViewById(R.id.tvResults)
            scrollViewResults = findViewById(R.id.scrollViewResults)

            btnTabEngine = findViewById(R.id.btnTabEngine)
            btnTabImmo = findViewById(R.id.btnTabImmo)
            btnOpenSettings = findViewById(R.id.btnOpenSettings)

            layoutImmoStatus = findViewById(R.id.layoutImmoStatus)
            tvImmoKeyStatus = findViewById(R.id.tvImmoKeyStatus)
            tvImmoStartStatus = findViewById(R.id.tvImmoStartStatus)
            tvImmoKeyCount = findViewById(R.id.tvImmoKeyCount)

            layoutActuatorTest = findViewById(R.id.layoutActuatorTest)
            tvActuatorTitle = findViewById(R.id.tvActuatorTitle)
            tvActuatorDesc = findViewById(R.id.tvActuatorDesc)
            btnActuatorNext = findViewById(R.id.btnActuatorNext)
            btnActuatorStop = findViewById(R.id.btnActuatorStop)

            layoutAdaptation = findViewById(R.id.layoutAdaptation)
            tvAdaptHint = findViewById(R.id.tvAdaptHint)
            etAdaptValue = findViewById(R.id.etAdaptValue)
            btnAdaptRead = findViewById(R.id.btnAdaptRead)
            btnAdaptSave = findViewById(R.id.btnAdaptSave)
            btnAdaptClose = findViewById(R.id.btnAdaptClose)

            rowEngineDiagnostics = findViewById(R.id.rowEngineDiagnostics)
            btnConnectEcu = findViewById(R.id.btnConnectEcu)
            btnReadFaults = findViewById(R.id.btnReadFaults)
            btnClearFaults = findViewById(R.id.btnClearFaults)
            btnMeasuring = findViewById(R.id.btnMeasuring)
            btnActuatorStart = findViewById(R.id.btnActuatorStart)
            btnBasicSettings = findViewById(R.id.btnBasicSettings)
            btnAdaptationOpen = findViewById(R.id.btnAdaptationOpen)
            btnEcuPassport = findViewById(R.id.btnEcuPassport)
            btnShareReport = findViewById(R.id.btnShareReport)

            // Переключение табов ЭБУ и подменю настроек
            btnTabEngine.setOnClickListener { switchEcuTab(0x01) }
            btnTabImmo.setOnClickListener { switchEcuTab(0x25) }
            btnOpenSettings.setOnClickListener { openSettingsDialog() }
            tvTransportBadge.setOnClickListener { openSettingsDialog() }

            // Обработчики кнопок
            btnConnectEcu.setOnClickListener { onConnectButtonClicked() }
            btnReadFaults.setOnClickListener { readFaultCodes() }
            btnClearFaults.setOnClickListener { clearFaultCodes() }
            btnMeasuring.setOnClickListener {
                if (selectedEcuAddress == 0x25) refreshImmobilizerStatus() else toggleLiveMeasuring()
            }
            btnActuatorStart.setOnClickListener { startActuatorTest() }
            btnActuatorNext.setOnClickListener { nextActuatorTest() }
            btnActuatorStop.setOnClickListener { stopActuatorTest() }
            btnBasicSettings.setOnClickListener { toggleBasicSettings() }
            btnAdaptationOpen.setOnClickListener { toggleAdaptationPanel() }
            btnAdaptClose.setOnClickListener { layoutAdaptation.visibility = View.GONE }
            btnAdaptRead.setOnClickListener { performAdaptationRead() }
            btnAdaptSave.setOnClickListener { performAdaptationSave() }
            btnEcuPassport.setOnClickListener { showEcuPassport() }
            btnShareReport.setOnClickListener { copyDiagnosticReport() }

            val filter = IntentFilter().apply {
                addAction(ACTION_USB_PERMISSION)
                addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
                addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(usbReceiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                registerReceiver(usbReceiver, filter)
            }
            isReceiverRegistered = true

            switchEcuTab(0x01)
            switchTransportMode(isWifiMode, resetSession = false)
            updateConnectButtonState(connected = false)
            if (!isWifiMode) {
                findUsbAdapter(autoRequestPermission = true)
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    override fun onResume() {
        super.onResume()
        if (!isWifiMode && kwProtocol?.isSessionActive != true) {
            findUsbAdapter(autoRequestPermission = false)
        }
    }

    private fun isSupportedAdapter(dev: UsbDevice): Boolean {
        return dev.vendorId == 0x0403 || dev.vendorId == 0x1A86 || dev.vendorId == 0x10C4
    }

    private fun switchEcuTab(addr: Int) {
        if (selectedEcuAddress != addr) {
            disconnectSession()
            setDiagnosticButtonsEnabled(false)
            updateConnectButtonState(connected = false)
        }
        selectedEcuAddress = addr

        if (addr == 0x01) {
            btnTabEngine.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#0284C7"))
            btnTabEngine.setTextColor(Color.WHITE)
            btnTabImmo.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#334155"))
            btnTabImmo.setTextColor(Color.parseColor("#94A3B8"))

            tvDeviceInfo.text = "Блок: Bosch Mono-Motronic 1.2.3 (3A0 907 311)"
            layoutImmoStatus.visibility = View.GONE
            rowEngineDiagnostics.visibility = View.VISIBLE
            btnMeasuring.visibility = View.VISIBLE
            btnMeasuring.text = "ИЗМЕРЕНИЯ (08)"
            btnMeasuring.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#8B5CF6"))
            btnActuatorStart.visibility = View.VISIBLE
            btnBasicSettings.visibility = View.VISIBLE
            btnAdaptationOpen.visibility = View.VISIBLE
            tvAdaptHint.text = "Канал 00: сброс выученных адаптаций смеси/РХХ (Сохранить 0)"
        } else {
            btnTabImmo.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#0284C7"))
            btnTabImmo.setTextColor(Color.WHITE)
            btnTabEngine.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#334155"))
            btnTabEngine.setTextColor(Color.parseColor("#94A3B8"))

            tvDeviceInfo.text = "Блок: Иммобилайзер Wegfahrsicherung (1H0 953 257)"
            layoutImmoStatus.visibility = View.VISIBLE
            tvImmoKeyStatus.text = "• Транспондер ключа: Ожидание опроса..."
            tvImmoStartStatus.text = "• Разрешение пуска двигателя: Не проверено"
            tvImmoKeyCount.text = "• Ключей обучено в памяти: ---"
            rowEngineDiagnostics.visibility = View.VISIBLE
            btnMeasuring.visibility = View.VISIBLE
            btnMeasuring.text = "СТАТУС ИММО (08)"
            btnMeasuring.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#8B5CF6"))
            btnActuatorStart.visibility = View.GONE
            btnBasicSettings.visibility = View.GONE
            btnAdaptationOpen.visibility = View.VISIBLE
            tvAdaptHint.text = "Канал 00: привязка ЭБУ двигателя к иммобилайзеру (введите 0 и Сохранить)"
        }
    }

    private fun detectNaturalLandscape(): Boolean {
        val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        if (uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_CAR) {
            return true
        }
        if (resources.configuration.smallestScreenWidthDp >= 580) {
            return true
        }
        return try {
            val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
            @Suppress("DEPRECATION")
            val display = wm.defaultDisplay
            val size = Point()
            @Suppress("DEPRECATION")
            display.getRealSize(size)
            val rotation = display.rotation
            if (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270) {
                size.y > size.x
            } else {
                size.x > size.y
            }
        } catch (_: Throwable) {
            resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        }
    }

    private fun applyOrientationPreference() {
        val target = when (orientationMode) {
            ORIENT_PORTRAIT -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            ORIENT_LANDSCAPE -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else -> if (detectNaturalLandscape()) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            }
        }
        if (requestedOrientation != target) {
            requestedOrientation = target
        }
    }

    private fun applyKeepScreenOnFlag() {
        if (keepScreenOn) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun openSettingsDialog() {
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dialog.setContentView(R.layout.dialog_settings)
        dialog.window?.setLayout(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT
        )
        @Suppress("DEPRECATION")
        dialog.window?.setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
                WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
        )
        if (keepScreenOn) {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        val btnSetUsb = dialog.findViewById<Button>(R.id.btnSetUsb)
        val btnSetWifi = dialog.findViewById<Button>(R.id.btnSetWifi)
        val tvSetTransportHint = dialog.findViewById<TextView>(R.id.tvSetTransportHint)
        val layoutSetWifiFields = dialog.findViewById<LinearLayout>(R.id.layoutSetWifiFields)
        val etSetWifiHost = dialog.findViewById<EditText>(R.id.etSetWifiHost)
        val etSetWifiPort = dialog.findViewById<EditText>(R.id.etSetWifiPort)

        val btnOrientAuto = dialog.findViewById<Button>(R.id.btnOrientAuto)
        val btnOrientLandscape = dialog.findViewById<Button>(R.id.btnOrientLandscape)
        val btnOrientPortrait = dialog.findViewById<Button>(R.id.btnOrientPortrait)
        val tvOrientHint = dialog.findViewById<TextView>(R.id.tvOrientHint)
        val cbKeepScreenOn = dialog.findViewById<CheckBox>(R.id.cbKeepScreenOn)

        val btnSettingsCancel = dialog.findViewById<Button>(R.id.btnSettingsCancel)
        val btnSettingsSave = dialog.findViewById<Button>(R.id.btnSettingsSave)

        var draftWifi = isWifiMode
        var draftOrient = if (orientationMode == ORIENT_PORTRAIT || orientationMode == ORIENT_LANDSCAPE) orientationMode else ORIENT_AUTO

        etSetWifiHost.setText(wifiHost)
        etSetWifiPort.setText(wifiPort.toString())
        cbKeepScreenOn.isChecked = keepScreenOn

        fun refreshTransportUi() {
            if (draftWifi) {
                btnSetWifi.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#0F766E"))
                btnSetWifi.setTextColor(Color.WHITE)
                btnSetUsb.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#334155"))
                btnSetUsb.setTextColor(Color.parseColor("#94A3B8"))
                layoutSetWifiFields.visibility = View.VISIBLE
                tvSetTransportHint.text = "Беспроводной мост Wi-Fi ESP32-S3 + USB KKL (подключитесь к сети VENTO-KKL-WIFI)."
            } else {
                btnSetUsb.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#0F766E"))
                btnSetUsb.setTextColor(Color.WHITE)
                btnSetWifi.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#334155"))
                btnSetWifi.setTextColor(Color.parseColor("#94A3B8"))
                layoutSetWifiFields.visibility = View.GONE
                tvSetTransportHint.text = "Прямое подключение USB KKL кабеля (FT232/CH340) к телефону или автомагнитоле."
            }
        }

        fun styleOrientBtn(btn: Button, selected: Boolean) {
            btn.backgroundTintList = ColorStateList.valueOf(
                Color.parseColor(if (selected) "#0284C7" else "#334155")
            )
            btn.setTextColor(if (selected) Color.WHITE else Color.parseColor("#94A3B8"))
        }

        fun refreshOrientUi() {
            styleOrientBtn(btnOrientAuto, draftOrient == ORIENT_AUTO)
            styleOrientBtn(btnOrientLandscape, draftOrient == ORIENT_LANDSCAPE)
            styleOrientBtn(btnOrientPortrait, draftOrient == ORIENT_PORTRAIT)

            tvOrientHint.text = when (draftOrient) {
                ORIENT_LANDSCAPE -> "Горизонтальный 2-колоночный интерфейс для 7\\" Android автомагнитол (1024×600 / 1280×720) и планшетов."
                ORIENT_PORTRAIT -> "Фиксированный вертикальный режим для смартфонов (поворот экрана заблокирован)."
                else -> "Авто: смартфон фиксируется вертикально, а 7\\" автомагнитола открывается горизонтально в две колонки."
            }
        }

        btnSetUsb.setOnClickListener {
            draftWifi = false
            refreshTransportUi()
        }
        btnSetWifi.setOnClickListener {
            draftWifi = true
            refreshTransportUi()
        }

        btnOrientAuto.setOnClickListener {
            draftOrient = ORIENT_AUTO
            refreshOrientUi()
        }
        btnOrientLandscape.setOnClickListener {
            draftOrient = ORIENT_LANDSCAPE
            refreshOrientUi()
        }
        btnOrientPortrait.setOnClickListener {
            draftOrient = ORIENT_PORTRAIT
            refreshOrientUi()
        }

        btnSettingsCancel.setOnClickListener { dialog.dismiss() }
        btnSettingsSave.setOnClickListener {
            val newHost = etSetWifiHost.text.toString().trim().ifEmpty { "192.168.4.1" }
            val newPort = etSetWifiPort.text.toString().trim().toIntOrNull()?.takeIf { it in 1..65535 } ?: 3333
            val newKeepScreenOn = cbKeepScreenOn.isChecked

            wifiHost = newHost
            wifiPort = newPort
            orientationMode = draftOrient
            keepScreenOn = newKeepScreenOn

            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_WIFI_MODE, draftWifi)
                .putString(PREF_WIFI_HOST, newHost)
                .putInt(PREF_WIFI_PORT, newPort)
                .putString(PREF_ORIENTATION_MODE, draftOrient)
                .putBoolean(PREF_KEEP_SCREEN_ON, newKeepScreenOn)
                .apply()

            applyKeepScreenOnFlag()
            switchTransportMode(draftWifi, resetSession = true)
            dialog.dismiss()
            applyOrientationPreference()
            Toast.makeText(this, "Настройки сохранены", Toast.LENGTH_SHORT).show()
        }

        refreshTransportUi()
        refreshOrientUi()
        dialog.show()
    }

    private fun switchTransportMode(wifi: Boolean, resetSession: Boolean = true) {
        if (resetSession && isWifiMode != wifi) {
            disconnectSession()
            setDiagnosticButtonsEnabled(false)
            updateConnectButtonState(connected = false)
        }
        isWifiMode = wifi
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREF_WIFI_MODE, wifi)
            .apply()

        if (wifi) {
            tvTransportBadge.text = "WI-FI ESP32"
            tvTransportBadge.setTextColor(Color.parseColor("#38BDF8"))

            if (kwProtocol?.isSessionActive != true) {
                val host = wifiHost.trim().ifEmpty { "192.168.4.1" }
                val port = wifiPort.takeIf { it in 1..65535 } ?: 3333
                tvStatus.text = "Статус: Wi-Fi мост ESP32 ($host:$port)"
                setResultText("Режим беспроводного подключения через ESP32-S3 + USB KKL ($host:$port):\\n\\n" +
                        "1. Подключите USB KKL кабель (FT232 / CH340) к порту USB-OTG платы ESP32-S3.\\n" +
                        "2. На устройстве подключитесь к Wi-Fi сети ESP32: VENTO-KKL-WIFI (пароль: ventokkl).\\n" +
                        "3. Включите зажигание автомобиля и нажмите «ПОДКЛЮЧИТЬ ЭБУ».\\n\\n" +
                        "Сменить способ подключения или IP/порт можно по иконке шестерёнки вверху справа.")
            }
        } else {
            tvTransportBadge.text = "USB OTG"
            tvTransportBadge.setTextColor(Color.parseColor("#2DD4BF"))

            if (kwProtocol?.isSessionActive != true) {
                findUsbAdapter(autoRequestPermission = false)
                setResultText("Режим прямого подключения через USB KKL кабель.\\nПодключите кабель к устройству (смартфону или USB-порту автомагнитолы), включите зажигание и нажмите «ПОДКЛЮЧИТЬ ЭБУ».\\n\\n" +
                        "Для работы по Wi-Fi (ESP32) нажмите шестерёнку вверху справа.")
            }
        }
    }

    private fun setResultText(msg: String) {
        runOnUiThread {
            try {
                tvResults.text = msg
                scrollViewResults.post {
                    scrollViewResults.fullScroll(ScrollView.FOCUS_UP)
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    private fun updateConnectButtonState(connected: Boolean) {
        runOnUiThread {
            if (connected) {
                btnConnectEcu.text = "ОТКЛЮЧИТЬ СЕАНС"
                btnConnectEcu.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#475569"))
            } else {
                btnConnectEcu.text = "ПОДКЛЮЧИТЬ ЭБУ"
                btnConnectEcu.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#10B981"))
            }
        }
    }

    private fun setDiagnosticButtonsEnabled(enabled: Boolean) {
        btnReadFaults.isEnabled = enabled
        btnClearFaults.isEnabled = enabled
        btnMeasuring.isEnabled = enabled
        btnActuatorStart.isEnabled = enabled
        btnBasicSettings.isEnabled = enabled
        btnAdaptationOpen.isEnabled = enabled
        btnEcuPassport.isEnabled = enabled
    }

    private fun findUsbAdapter(autoRequestPermission: Boolean): UsbDevice? {
        val manager = usbManager ?: return null
        val deviceList = manager.deviceList
        val ftdi = deviceList.values.firstOrNull { it.vendorId == 0x0403 }
            ?: deviceList.values.firstOrNull { it.vendorId == 0x1A86 || it.vendorId == 0x10C4 }

        foundDevice = ftdi
        if (ftdi != null) {
            if (kwProtocol?.isSessionActive != true) {
                tvStatus.text = "Статус: Адаптер KKL готов (VID 0x%04X)".format(ftdi.vendorId)
            }
            if (!manager.hasPermission(ftdi) && autoRequestPermission) {
                requestUsbPermission(ftdi)
            }
        } else {
            if (kwProtocol?.isSessionActive != true) {
                tvStatus.text = "Статус: Подключите USB KKL кабель"
            }
        }
        return ftdi
    }

    private fun requestUsbPermission(device: UsbDevice) {
        val manager = usbManager ?: return
        try {
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_MUTABLE
            } else {
                0
            }
            val permissionIntent = PendingIntent.getBroadcast(
                this, 0, Intent(ACTION_USB_PERMISSION).setPackage(packageName), flags
            )
            manager.requestPermission(device, permissionIntent)
        } catch (e: Exception) {}
    }

    private fun onConnectButtonClicked() {
        if (kwProtocol?.isSessionActive == true) {
            disconnectSession()
            setDiagnosticButtonsEnabled(false)
            updateConnectButtonState(connected = false)
            tvStatus.text = "Статус: Сеанс завершён"
            setResultText("Диагностический сеанс с блоком закрыт.")
            return
        }
        connectToSelectedEcu()
    }

    private fun disconnectSession() {
        stopAllBackgroundLoops()
        layoutActuatorTest.visibility = View.GONE
        layoutAdaptation.visibility = View.GONE
        try {
            kwProtocol?.stopSession()
        } catch (t: Throwable) {}
        try {
            kwDriver?.close()
        } catch (t: Throwable) {}
        kwProtocol = null
        kwDriver = null
    }

    private fun stopAllBackgroundLoops() {
        stopLiveStream()
        stopBasicSettingsStream()
    }

    private fun connectToSelectedEcu() {
        if (isWifiMode) {
            connectToSelectedEcuViaWifi()
        } else {
            connectToSelectedEcuViaUsb()
        }
    }

    private fun connectToSelectedEcuViaWifi() {
        val host = wifiHost.trim().ifEmpty { "192.168.4.1" }
        val port = wifiPort.takeIf { it in 1..65535 } ?: 3333

        lifecycleScope.launch {
            try {
                stopAllBackgroundLoops()
                layoutActuatorTest.visibility = View.GONE
                layoutAdaptation.visibility = View.GONE
                btnConnectEcu.isEnabled = false
                setDiagnosticButtonsEnabled(false)

                val blockName = if (selectedEcuAddress == 0x25) "Иммобилайзера (0x25)" else "ЭБУ Двигателя (0x01)"
                tvStatus.text = "Подключение к ESP32 ($host:$port)..."
                setResultText("Установка Wi-Fi соединения с ESP32 ($host:$port)...")

                disconnectSession()
                val wifiDriver = WifiEsp32Driver(host, port, applicationContext)
                if (!wifiDriver.open()) {
                    tvStatus.text = "ESP32 недоступен по Wi-Fi"
                    setResultText("\${wifiDriver.lastError ?: "Не удалось подключиться к ESP32"}\\n\\n" +
                            "• Убедитесь, что телефон подключён к Wi-Fi сети «VENTO-KKL-WIFI».\\n" +
                            "• Если Android спрашивает «Нет доступа к интернету» — нажмите «Использовать сеть».\\n" +
                            "• Проверьте питание платы ESP32-S3 и отключение 4G при сбоях маршрутизации.")
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = false)
                    return@launch
                }
                kwDriver = wifiDriver

                val usbInfo = wifiDriver.queryAdapterInfo()
                if (usbInfo != null && !usbInfo.usbReady) {
                    disconnectSession()
                    tvStatus.text = "ESP32: USB KKL не подключён"
                    setResultText("Wi-Fi связь с ESP32 установлена ($host:$port), но USB KKL кабель не обнаружен!\\n\\n" +
                            "• Подключите KKL кабель (FTDI FT232 / CH340) в разъём USB-C OTG платы ESP32-S3.\\n" +
                            "• Проверьте питание +5В на Pin 1 (VBUS) разъёма KKL.")
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = false)
                    return@launch
                }

                val adapterSuffix = if (usbInfo != null && usbInfo.usbReady) {
                    " (USB VID 0x%04X)".format(usbInfo.vendorId)
                } else ""

                tvStatus.text = "Инициализация $blockName по Wi-Fi..."
                setResultText("ESP32 готов$adapterSuffix.\\nУстановка связи с $blockName (5 бод -> 9600 бод)...")

                val connectLogs = mutableListOf<String>()
                val protocol = Kw1281Protocol(wifiDriver)
                kwProtocol = protocol
                val success = protocol.connect(selectedEcuAddress) { msg ->
                    synchronized(connectLogs) { connectLogs.add(msg) }
                }

                if (success) {
                    val pNum = if (protocol.ecuPartNumber.isNotEmpty()) protocol.ecuPartNumber else (if (selectedEcuAddress == 0x25) "1H0 953 257" else "3A0 907 311")
                    tvStatus.text = "Wi-Fi: $pNum"
                    tvBaudBadge.text = "\${protocol.negotiatedBaud} бод"
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = true)
                    setDiagnosticButtonsEnabled(true)

                    if (selectedEcuAddress == 0x25) {
                        checkImmobilizerStatus(protocol)
                    } else {
                        setResultText("Связь с ЭБУ Двигателя по Wi-Fi (ESP32) установлена!\\n" +
                                "• Мост: $host:$port$adapterSuffix\\n" +
                                "• Номер VAG: \${protocol.ecuPartNumber}\\n" +
                                "• Компонент: \${protocol.ecuComponent}\\n" +
                                "• Кодировка: \${protocol.ecuExtra}\\n\\n" +
                                "Доступны: Ошибки (07), Измерения (08), Тест исполнителей (04), Базовые (УОЗ 6°) и Адаптация (10).")
                    }
                } else {
                    val errDetail = wifiDriver.lastError?.let { "\\nДетали: $it" } ?: ""
                    val traceText = if (connectLogs.isNotEmpty()) "\\n\\nЖурнал инициализации:\\n• " + connectLogs.joinToString("\\n• ") else ""
                    disconnectSession()
                    tvStatus.text = "Нет ответа от блока"
                    setResultText("Блок $blockName не отвечает через ESP32$adapterSuffix.$errDetail$traceText\\n\\n" +
                            "• Проверьте, включено ли зажигание (приборная панель горит).\\n" +
                            "• Проверьте +12В на Pin 16 OBD-II, массу (Pin 4/5) и контакт Pin 7 (K-Line).")
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = false)
                }
            } catch (t: Throwable) {
                t.printStackTrace()
                disconnectSession()
                tvStatus.text = "Сбой Wi-Fi подключения"
                setResultText("Сбой при Wi-Fi подключении: \${t.message ?: t.javaClass.simpleName}")
                btnConnectEcu.isEnabled = true
                updateConnectButtonState(connected = false)
            }
        }
    }

    private fun connectToSelectedEcuViaUsb() {
        val manager = usbManager ?: return
        val dev = findUsbAdapter(autoRequestPermission = false)
        if (dev == null) {
            setResultText("USB KKL адаптер не обнаружен.\\n\\n• Подключите кабель через USB-OTG переходник (или к USB автомагнитолы).\\n• Либо нажмите шестерёнку вверху справа и выберите «WI-FI (ESP32)».")
            return
        }

        if (!manager.hasPermission(dev)) {
            pendingConnectAfterPermission = true
            setResultText("Запрос системного разрешения Android на доступ к USB адаптеру...")
            requestUsbPermission(dev)
            return
        }

        lifecycleScope.launch {
            try {
                stopAllBackgroundLoops()
                layoutActuatorTest.visibility = View.GONE
                layoutAdaptation.visibility = View.GONE
                btnConnectEcu.isEnabled = false
                setDiagnosticButtonsEnabled(false)

                val blockName = if (selectedEcuAddress == 0x25) "Иммобилайзера (0x25)" else "ЭБУ Двигателя (0x01)"
                tvStatus.text = "Инициализация $blockName..."
                setResultText("Установка связи с $blockName (5 бод -> 9600 бод)...")

                disconnectSession()
                val newDriver = Ftdi5BaudDriver(manager, dev)
                if (!newDriver.open(9600)) {
                    tvStatus.text = "Ошибка открытия USB порта"
                    setResultText("Не удалось открыть USB порт: \${newDriver.lastError ?: "проверьте кабель"}")
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = false)
                    return@launch
                }
                kwDriver = newDriver

                val protocol = Kw1281Protocol(newDriver)
                kwProtocol = protocol
                val success = protocol.connect(selectedEcuAddress) { }

                if (success) {
                    val pNum = if (protocol.ecuPartNumber.isNotEmpty()) protocol.ecuPartNumber else (if (selectedEcuAddress == 0x25) "1H0 953 257" else "3A0 907 311")
                    tvStatus.text = "Подключен: $pNum"
                    tvBaudBadge.text = "\${protocol.negotiatedBaud} бод"
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = true)
                    setDiagnosticButtonsEnabled(true)

                    if (selectedEcuAddress == 0x25) {
                        checkImmobilizerStatus(protocol)
                    } else {
                        setResultText("Связь с ЭБУ Двигателя установлена!\\n" +
                                "• Номер VAG: \${protocol.ecuPartNumber}\\n" +
                                "• Компонент: \${protocol.ecuComponent}\\n" +
                                "• Кодировка: \${protocol.ecuExtra}\\n\\n" +
                                "Доступны: Ошибки (07), Измерения (08), Тест исполнителей (04), Базовые (УОЗ 6°) и Адаптация (10).")
                    }
                } else {
                    disconnectSession()
                    tvStatus.text = "Нет ответа от блока"
                    setResultText("Блок $blockName не отвечает на запрос инициализации.\\n" +
                            "• Проверьте, включено ли зажигание (приборная панель горит).\\n" +
                            "• Проверьте питание +12В на KKL адаптере (горит светодиод на шнурке) и контакт K-Line.")
                    btnConnectEcu.isEnabled = true
                    updateConnectButtonState(connected = false)
                }
            } catch (t: Throwable) {
                t.printStackTrace()
                disconnectSession()
                tvStatus.text = "Сбой подключения"
                setResultText("Сбой при подключении: \${t.message ?: t.javaClass.simpleName}")
                btnConnectEcu.isEnabled = true
                updateConnectButtonState(connected = false)
            }
        }
    }

    private fun refreshImmobilizerStatus() {
        val protocol = kwProtocol ?: run {
            setResultText("Сначала подключитесь к иммобилайзеру.")
            return
        }
        lifecycleScope.launch {
            btnMeasuring.isEnabled = false
            setResultText("Опрос состояния иммобилайзера и ключей (Группа 001 / 002)...")
            checkImmobilizerStatus(protocol)
            btnMeasuring.isEnabled = true
        }
    }

    private suspend fun checkImmobilizerStatus(protocol: Kw1281Protocol) {
        val status = protocol.readImmobilizerStatus { }
        if (status.errorMessage == null) {
            tvImmoKeyStatus.text = "• Транспондер ключа: \${if (status.keyAuthorized) "✅ Распознан (ID33 OK)" else "❌ ОШИБКА (Чип не прочитан)"}"
            tvImmoStartStatus.text = "• Разрешение пуска двигателя: \${if (status.startPermitted) "✅ РАЗРЕШЁН" else "❌ ЗАБЛОКИРОВАН (заглохнет через 1 сек)"}"
            tvImmoKeyCount.text = "• Ключей обучено в памяти: \${status.keyCount} шт."

            setResultText("Блок иммобилайзера \${protocol.ecuPartNumber.ifEmpty { "1H0 953 257" }} подключен!\\n\\n" +
                    "ДИАГНОСТИКА КЛЮЧА И СИСТЕМЫ ПУСКА:\\n" +
                    "• Разрешение запуска: \${if (status.startPermitted) "РАЗРЕШЕНО (ЭБУ не блокируется)" else "ЗАПРЕЩЕНО (Блокировка мотора)"}\\n" +
                    "• Ответ ЭБУ двигателя: \${if (status.ecuResponds) "Есть связь по W-Line" else "Нет связи с моторным ЭБУ"}\\n" +
                    "• Транспондер чипа: \${if (status.keyAuthorized) "Авторизован" else "Не авторизован / Слабый сигнал катушки"}\\n" +
                    "• Ключей прописано: \${status.keyCount} шт.\\n" +
                    (if (status.rawSummary.isNotEmpty()) "• Данные группы 001: \${status.rawSummary}\\n\\n" else "\\n") +
                    "Для синхронизации ЭБУ с иммобилайзером откройте «АДАПТАЦИЯ (10)» → Канал 00 → «СОХРАНИТЬ» (значение 0).")
        } else {
            tvImmoKeyStatus.text = "• Транспондер ключа: ⚠️ Не прочитан"
            tvImmoStartStatus.text = "• Разрешение пуска двигателя: ⚠️ \${status.errorMessage}"
            tvImmoKeyCount.text = "• Ключей обучено в памяти: ---"

            setResultText("Иммобилайзер подключен (\${protocol.ecuPartNumber.ifEmpty { "1H0 953 257" }}).\\n\\n" +
                    "⚠️ Не удалось прочитать статус ключей (Группа 001):\\n" +
                    "Причина: \${status.errorMessage}\\n" +
                    (if (status.rawSummary.isNotEmpty()) "Ответ блока: \${status.rawSummary}\\n\\n" else "\\n") +
                    "Нажмите «СТАТУС ИММО (08)» для повторного опроса или «ОШИБКИ (07)».")
        }
    }

    private fun readFaultCodes() {
        val protocol = kwProtocol ?: return
        lifecycleScope.launch {
            try {
                stopAllBackgroundLoops()
                layoutActuatorTest.visibility = View.GONE
                btnReadFaults.isEnabled = false
                val faults = protocol.readFaultCodesDetailed { }
                btnReadFaults.isEnabled = true

                val sb = StringBuilder()
                val blockTitle = if (selectedEcuAddress == 0x25) "ИММОБИЛАЙЗЕР (1H0 953 257)" else "ЭБУ ДВИГАТЕЛЯ (Mono-Motronic)"
                sb.append("РЕЗУЛЬТАТЫ ОПРОСА ПАМЯТИ НЕИСПРАВНОСТЕЙ:\\n")
                sb.append("Блок: ").append(blockTitle).append("\\n\\n")

                if (faults.isEmpty()) {
                    sb.append("✅ В памяти ошибок нет (DTC 00000).\\n")
                    sb.append("Все электрические цепи и датчики в пределах нормы.")
                } else {
                    sb.append("⚠️ ОБНАРУЖЕНО НЕИСПРАВНОСТЕЙ: ").append(faults.size).append("\\n\\n")
                    for (f in faults) {
                        sb.append("━━━━━━━━━━━━━━━━━━━━━━━━━━━━\\n")
                        sb.append("КОД: ").append(f.code).append(" — ").append(f.component).append("\\n")
                        sb.append("Статус: ").append(f.statusText).append("\\n")
                        sb.append("Причина: ").append(f.cause).append("\\n")
                        sb.append("Совет: ").append(f.remedy).append("\\n")
                        if (f.isNormalWhenStopped) {
                            sb.append("ℹ️ ПРИМЕЧАНИЕ: На незаведённом моторе эта ошибка является нормой для Mono-Motronic 1.2.3!\\n")
                        }
                    }
                    sb.append("━━━━━━━━━━━━━━━━━━━━━━━━━━━━\\n")
                }
                setResultText(sb.toString())
            } catch (t: Throwable) {
                btnReadFaults.isEnabled = true
                setResultText("Ошибка чтения памяти неисправностей: \${t.message}")
            }
        }
    }

    private fun clearFaultCodes() {
        val protocol = kwProtocol ?: return
        lifecycleScope.launch {
            try {
                stopAllBackgroundLoops()
                layoutActuatorTest.visibility = View.GONE
                btnClearFaults.isEnabled = false
                val success = protocol.clearFaultCodes { }
                btnClearFaults.isEnabled = true
                if (success) {
                    setResultText("✅ Память кодов неисправностей успешно очищена!\\n" +
                            "Нажмите «ОШИБКИ (07)» для контрольной проверки.")
                } else {
                    setResultText("Не удалось выполнить команду стирания ошибок.")
                }
            } catch (t: Throwable) {
                btnClearFaults.isEnabled = true
                setResultText("Ошибка стирания ошибок: \${t.message}")
            }
        }
    }

    private fun toggleLiveMeasuring() {
        if (measuringDialog?.isShowing == true || liveStreamJob != null) {
            stopLiveStream()
            setResultText("Окно измерений закрыто. Связь с ЭБУ активна.")
            return
        }

        val protocol = kwProtocol ?: run {
            setResultText("Сначала подключитесь к ЭБУ.")
            return
        }

        stopBasicSettingsStream()
        layoutActuatorTest.visibility = View.GONE
        layoutAdaptation.visibility = View.GONE

        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dialog.setContentView(R.layout.dialog_measuring)
        dialog.window?.setLayout(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT
        )
        if (keepScreenOn) {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        measuringDialog = dialog

        val views = MeasuringWindowViews(dialog)
        views.scopeView.setActiveChannels(selectedScopeChannels)
        updateScopeHeaderAndCards(views)

        views.btnToggleScope.setOnClickListener {
            isScopePanelVisible = !isScopePanelVisible
            updateScopeHeaderAndCards(views)
        }

        views.btnScopeWindow.setOnClickListener {
            val nextWindow = when (views.scopeView.getTimeWindowSeconds()) {
                15 -> 30_000L
                30 -> 60_000L
                else -> 15_000L
            }
            views.scopeView.setTimeWindowMs(nextWindow)
            views.btnScopeWindow.text = "\${nextWindow / 1000L}с"
        }

        views.btnScopePause.setOnClickListener {
            val paused = !views.scopeView.isPausedState()
            views.scopeView.setPaused(paused)
            views.btnScopePause.text = if (paused) "ПУСК" else "ПАУЗА"
            views.btnScopePause.backgroundTintList = ColorStateList.valueOf(
                Color.parseColor(if (paused) "#D97706" else "#334155")
            )
        }

        views.btnScopeClear.setOnClickListener {
            views.scopeView.clearSamples()
        }

        for ((channel, pair) in views.channelCards) {
            val (card, _) = pair
            card.setOnClickListener {
                if (selectedScopeChannels.contains(channel)) {
                    selectedScopeChannels.remove(channel)
                } else {
                    selectedScopeChannels.add(channel)
                    if (!isScopePanelVisible) {
                        isScopePanelVisible = true
                    }
                }
                views.scopeView.setActiveChannels(selectedScopeChannels)
                updateScopeHeaderAndCards(views)
            }
        }

        var closedByDismiss = false
        views.btnClose.setOnClickListener {
            dialog.dismiss()
        }
        dialog.setOnDismissListener {
            if (!closedByDismiss) {
                closedByDismiss = true
                measuringDialog = null
                cancelLiveStreamJobOnly()
                setResultText("Окно измерений закрыто. Связь с ЭБУ активна.")
            }
        }

        dialog.show()

        btnMeasuring.text = "ОКНО ОТКРЫТО"
        btnMeasuring.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#DC2626"))
        setResultText("Открыто окно измерений и осциллограммы (Группы 001–004)...")

        // Пауза фонового keep-alive 0x09 ускоряет опрос и исключает конкуренцию за busMutex
        protocol.isKeepAlivePaused = true

        liveStreamJob = lifecycleScope.launch {
            var useGroupZeroOnly = false
            var g3Supported = true
            var g4Supported = true
            var g2Supported = true
            var consecutiveErrors = 0
            var cycleCount = 0
            var prevUpdateMs = 0L

            var lastRpm: Int? = null
            var lastTemp: Int? = null
            var lastLambdaV: Double? = null
            var lastLambdaCorr: Double? = null
            var lastLambdaFactor: Double? = null
            var lastThrottle: Double? = null
            var lastAirTemp: Int? = null
            var lastBatteryV: Double? = null
            var lastInjMs: Double? = null
            var lastTiming: String? = null
            var lastTimingDeg: Double? = null
            var lastLoadPct: Double? = null
            var lastIdleSwitchClosed: Boolean? = null
            var lastModeText: String? = null
            var lastStatusBits: String? = null

            try {
                while (isActive && protocol.isSessionActive && dialog.isShowing) {
                    var gotValid = false
                    var lastErr: String? = null
                    var g1Fields = emptyList<Kw1281Protocol.MeasuredField>()
                    var g2Fields = emptyList<Kw1281Protocol.MeasuredField>()
                    var g3Fields = emptyList<Kw1281Protocol.MeasuredField>()
                    var g4Fields = emptyList<Kw1281Protocol.MeasuredField>()
                    var g0Raw = emptyList<Int>()
                    var gotG4SwitchThisCycle = false

                    if (!useGroupZeroOnly) {
                        val m1 = protocol.readMeasuringGroup(1) { }
                        if (m1 != null) {
                            if (m1.isUnsupportedNak) {
                                useGroupZeroOnly = true
                            } else if (m1.errorMessage == null && (m1.fields.isNotEmpty() || m1.rpm != null)) {
                                gotValid = true
                                m1.rpm?.let { lastRpm = it }
                                m1.coolantTemp?.let { lastTemp = it }
                                when {
                                    m1.lambdaFactor != null -> {
                                        lastLambdaFactor = m1.lambdaFactor
                                        lastLambdaV = null
                                        lastLambdaCorr = null
                                    }
                                    m1.lambdaCorrection != null -> {
                                        lastLambdaCorr = m1.lambdaCorrection
                                        lastLambdaV = null
                                        lastLambdaFactor = null
                                    }
                                    m1.lambdaVoltage != null -> {
                                        lastLambdaV = m1.lambdaVoltage
                                        lastLambdaCorr = null
                                        lastLambdaFactor = null
                                    }
                                }
                                if (m1.idleSwitchClosed != null && (!g4Supported || lastIdleSwitchClosed == null)) {
                                    lastIdleSwitchClosed = m1.idleSwitchClosed
                                }
                                m1.rawStatusBits?.let { if (!g4Supported || lastStatusBits == null) lastStatusBits = it }
                                g1Fields = m1.fields
                            } else {
                                lastErr = m1.errorMessage
                            }
                        }

                        if (!useGroupZeroOnly && g3Supported && isActive && protocol.isSessionActive) {
                            delay(10)
                            val m3 = protocol.readMeasuringGroup(3) { }
                            if (m3 != null && !m3.isUnsupportedNak && m3.errorMessage == null) {
                                gotValid = true
                                m3.rpm?.let { lastRpm = it }
                                m3.coolantTemp?.let { if (lastTemp == null) lastTemp = it }
                                m3.throttleAngle?.let { lastThrottle = it }
                                m3.engineLoadPct?.let { lastLoadPct = it }
                                m3.ignitionTiming?.let { lastTiming = it }
                                m3.ignitionTimingDeg?.let { lastTimingDeg = it }
                                m3.intakeAirTemp?.let { if (lastAirTemp == null) lastAirTemp = it }
                                g3Fields = m3.fields
                            } else if (m3?.isUnsupportedNak == true) {
                                g3Supported = false
                            }
                        }

                        // Группа 004: концевик ДЗ (F60), режим работы, нагрузка, скорость или ДТОЖ
                        if (!useGroupZeroOnly && g4Supported && isActive && protocol.isSessionActive) {
                            delay(10)
                            val m4 = protocol.readMeasuringGroup(4) { }
                            if (m4 != null && !m4.isUnsupportedNak && m4.errorMessage == null) {
                                gotValid = true
                                m4.rpm?.let { if (lastRpm == null) lastRpm = it }
                                m4.coolantTemp?.let { if (lastTemp == null) lastTemp = it }
                                m4.intakeAirTemp?.let { if (lastAirTemp == null) lastAirTemp = it }
                                m4.engineLoadPct?.let { if (lastLoadPct == null) lastLoadPct = it }
                                m4.idleSwitchClosed?.let {
                                    lastIdleSwitchClosed = it
                                    gotG4SwitchThisCycle = true
                                }
                                m4.operatingModeText?.let { lastModeText = it }
                                m4.rawStatusBits?.let { lastStatusBits = it }
                                g4Fields = m4.fields
                            } else if (m4?.isUnsupportedNak == true) {
                                g4Supported = false
                            }
                        }

                        // Опрос вторичной Группы 002 (АКБ, время впрыска, ДТВВ) раз в 3 цикла для высокой частоты
                        val pollG2Now = g2Supported && (cycleCount % 3 == 0 || lastBatteryV == null || lastInjMs == null)

                        if (!useGroupZeroOnly && pollG2Now && isActive && protocol.isSessionActive) {
                            delay(10)
                            val m2 = protocol.readMeasuringGroup(2) { }
                            if (m2 != null && !m2.isUnsupportedNak && m2.errorMessage == null) {
                                gotValid = true
                                m2.batteryVoltage?.let { lastBatteryV = it }
                                m2.injectionTimeMs?.let { lastInjMs = it }
                                m2.intakeAirTemp?.let { lastAirTemp = it }
                                g2Fields = m2.fields
                            } else if (m2?.isUnsupportedNak == true) {
                                g2Supported = false
                            }
                        }
                    }

                    // Фоллбек на Группу 000 (10 байт Mono-Motronic): если Группа 001 отклонена ИЛИ ДТОЖ/Лямбда отсутствуют
                    val needGroupZeroFallback = useGroupZeroOnly || lastTemp == null || (lastLambdaV == null && lastLambdaCorr == null && lastLambdaFactor == null)
                    if (needGroupZeroFallback && isActive && protocol.isSessionActive) {
                        delay(10)
                        val m0 = protocol.readMeasuringGroup(0) { }
                        if (m0 != null && m0.errorMessage == null && (m0.rawValues.isNotEmpty() || m0.fields.isNotEmpty())) {
                            gotValid = true
                            m0.rpm?.let { if (lastRpm == null || useGroupZeroOnly) lastRpm = it }
                            m0.coolantTemp?.let { lastTemp = it }
                            val hasG1Lambda = lastLambdaV != null || lastLambdaCorr != null || lastLambdaFactor != null
                            m0.lambdaVoltage?.let { if (!hasG1Lambda || useGroupZeroOnly) lastLambdaV = it }
                            m0.lambdaCorrection?.let { if (!hasG1Lambda || useGroupZeroOnly) lastLambdaCorr = it }
                            m0.throttleAngle?.let { if (lastThrottle == null || useGroupZeroOnly) lastThrottle = it }
                            m0.batteryVoltage?.let { if (lastBatteryV == null || useGroupZeroOnly) lastBatteryV = it }
                            m0.intakeAirTemp?.let { if (lastAirTemp == null || useGroupZeroOnly) lastAirTemp = it }
                            m0.idleSwitchClosed?.let { if (!gotG4SwitchThisCycle && (lastIdleSwitchClosed == null || useGroupZeroOnly)) lastIdleSwitchClosed = it }
                            m0.operatingModeText?.let { if (lastModeText == null || useGroupZeroOnly) lastModeText = it }
                            g0Raw = m0.rawValues
                        } else if (m0 != null && !gotValid) {
                            lastErr = m0.errorMessage
                        }
                    }

                    if (gotValid) {
                        consecutiveErrors = 0
                        val nowMs = System.currentTimeMillis()
                        val hzText = if (prevUpdateMs > 0L && nowMs > prevUpdateMs) {
                            val hz = 1000.0 / (nowMs - prevUpdateMs).toDouble()
                            "%.1f Гц".format(hz)
                        } else {
                            "опрос..."
                        }
                        prevUpdateMs = nowMs

                        val sampleMap = LinkedHashMap<SensorChannel, Float>()
                        lastRpm?.let { sampleMap[SensorChannel.RPM] = it.toFloat() }
                        lastTemp?.let { sampleMap[SensorChannel.COOLANT] = it.toFloat() }
                        val lambdaNumeric = lastLambdaV ?: lastLambdaCorr ?: lastLambdaFactor
                        val lambdaUnit = when {
                            lastLambdaV != null -> "В"
                            lastLambdaCorr != null -> "%"
                            else -> "λ"
                        }
                        lambdaNumeric?.let { sampleMap[SensorChannel.LAMBDA] = it.toFloat() }
                        lastThrottle?.let { sampleMap[SensorChannel.THROTTLE] = it.toFloat() }
                        lastBatteryV?.let { sampleMap[SensorChannel.BATTERY] = it.toFloat() }
                        lastInjMs?.let { sampleMap[SensorChannel.INJECTION] = it.toFloat() }
                        lastAirTemp?.let { sampleMap[SensorChannel.AIR_TEMP] = it.toFloat() }
                        lastTimingDeg?.let { sampleMap[SensorChannel.TIMING] = it.toFloat() }
                        lastLoadPct?.let { sampleMap[SensorChannel.LOAD] = it.toFloat() }
                        lastIdleSwitchClosed?.let { sampleMap[SensorChannel.IDLE_SWITCH] = if (it) 1f else 0f }

                        val rawSummary = buildString {
                            append(if (useGroupZeroOnly) "Режим: Группа 000 (10 байт)\\n" else "Сырые группы KWP1281:\\n")
                            if (g1Fields.isNotEmpty()) append("Гр.001: \${g1Fields.joinToString(" | ") { it.valueText }}\\n")
                            if (g2Fields.isNotEmpty()) append("Гр.002: \${g2Fields.joinToString(" | ") { it.valueText }}\\n")
                            if (g3Fields.isNotEmpty()) append("Гр.003: \${g3Fields.joinToString(" | ") { it.valueText }}\\n")
                            if (g4Fields.isNotEmpty()) append("Гр.004: \${g4Fields.joinToString(" | ") { it.valueText }}\\n")
                            if (g0Raw.isNotEmpty()) append("Байты 000: \${g0Raw.joinToString(" ") { "%03d".format(it) }}")
                        }.trim()

                        runOnUiThread {
                            if (!dialog.isShowing) return@runOnUiThread
                            views.tvStatus.text = "\${protocol.negotiatedBaud} бод • Частота: $hzText"
                            views.scopeView.setLambdaUnitLabel(lambdaUnit)
                            views.scopeView.appendSample(nowMs, sampleMap)

                            lastRpm?.let { views.tvRpm.text = "$it" }
                            lastTemp?.let { views.tvTemp.text = "$it" }
                            if (lastLambdaV != null) {
                                views.tvLambda.text = "%.2f".format(lastLambdaV)
                                views.tvLambdaUnit.text = "Вольт"
                            } else if (lastLambdaCorr != null) {
                                views.tvLambda.text = "%.1f".format(lastLambdaCorr)
                                views.tvLambdaUnit.text = "% коррекция"
                            } else if (lastLambdaFactor != null) {
                                views.tvLambda.text = "%.3f".format(lastLambdaFactor)
                                views.tvLambdaUnit.text = "λ фактор"
                            }
                            lastThrottle?.let { views.tvThrottle.text = "%.1f".format(it) }
                            lastBatteryV?.let { views.tvBattery.text = "%.2f".format(it) }
                            lastInjMs?.let { views.tvInj.text = "%.2f".format(it) }
                            lastAirTemp?.let { views.tvAirTemp.text = "$it" }
                            lastTiming?.let { views.tvTiming.text = it }
                            lastLoadPct?.let { views.tvLoad.text = "%.0f%%".format(it) }

                            if (lastIdleSwitchClosed != null || lastModeText != null || lastStatusBits != null) {
                                when (lastIdleSwitchClosed) {
                                    true -> {
                                        views.tvIdleSwitch.text = "ЗАМКНУТ (ХХ)"
                                        views.tvIdleSwitch.setTextColor(Color.parseColor("#10B981"))
                                    }
                                    false -> {
                                        views.tvIdleSwitch.text = "РАЗОМКНУТ (Газ)"
                                        views.tvIdleSwitch.setTextColor(Color.parseColor("#F59E0B"))
                                    }
                                    null -> {
                                        views.tvIdleSwitch.text = "---"
                                        views.tvIdleSwitch.setTextColor(Color.parseColor("#94A3B8"))
                                    }
                                }
                                views.tvMode.text = "Режим: \${lastModeText ?: lastStatusBits ?: "---"}"
                            }

                            if (rawSummary.isNotEmpty()) {
                                views.tvRawGroups.text = rawSummary
                            }
                        }
                    } else {
                        consecutiveErrors++
                        if (consecutiveErrors >= 3) {
                            runOnUiThread {
                                if (dialog.isShowing) {
                                    views.tvStatus.text = "Нет ответа от ЭБУ..."
                                    views.tvRawGroups.text = "⚠️ Нет данных от ЭБУ при чтении измерений.\\nПричина: \${lastErr ?: "ЭБУ не отвечает"}.\\nПроверьте зажигание и соединение K-Line."
                                }
                            }
                        }
                    }

                    cycleCount++
                    delay(10)
                }
            } catch (t: Throwable) {
                // Корректное завершение при отмене job
            } finally {
                liveStreamJob = null
                if (basicSettingsJob == null) {
                    protocol.isKeepAlivePaused = false
                }
                runOnUiThread {
                    btnMeasuring.text = if (selectedEcuAddress == 0x25) "СТАТУС ИММО (08)" else "ИЗМЕРЕНИЯ (08)"
                    btnMeasuring.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#8B5CF6"))
                }
            }
        }
    }

    private fun updateScopeHeaderAndCards(views: MeasuringWindowViews) {
        val density = resources.displayMetrics.density
        views.layoutScopePanel.visibility = if (isScopePanelVisible) View.VISIBLE else View.GONE
        views.btnToggleScope.text = if (isScopePanelVisible) "СКРЫТЬ" else "ГРАФИКИ"
        views.btnToggleScope.backgroundTintList = ColorStateList.valueOf(
            Color.parseColor(if (isScopePanelVisible) "#0284C7" else "#334155")
        )
        views.tvScopeCount.text = "ОСЦИЛЛОГРАММА (\${selectedScopeChannels.size} кан.)"

        for ((channel, pair) in views.channelCards) {
            val (card, badge) = pair
            val active = selectedScopeChannels.contains(channel)
            val bg = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#0F172A" else "#1E293B"))
                cornerRadius = 8f * density
                setStroke(
                    if (active) (2f * density).toInt() else (1f * density).toInt(),
                    if (active) channel.colorInt else Color.parseColor("#334155")
                )
            }
            card.background = bg
            if (active) {
                badge.text = "● НА ГРАФИКЕ"
                badge.setTextColor(channel.colorInt)
            } else {
                badge.text = "+ график"
                badge.setTextColor(Color.parseColor("#64748B"))
            }
        }
    }

    private fun cancelLiveStreamJobOnly() {
        liveStreamJob?.cancel()
        liveStreamJob = null
        if (basicSettingsJob == null) {
            kwProtocol?.isKeepAlivePaused = false
        }
        runOnUiThread {
            btnMeasuring.text = if (selectedEcuAddress == 0x25) "СТАТУС ИММО (08)" else "ИЗМЕРЕНИЯ (08)"
            btnMeasuring.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#8B5CF6"))
        }
    }

    private fun stopLiveStream() {
        cancelLiveStreamJobOnly()
        try {
            measuringDialog?.dismiss()
        } catch (_: Throwable) {}
        measuringDialog = null
    }

    // Тест исполнительных механизмов (0x04)
    private fun startActuatorTest() {
        if (kwProtocol == null) return
        stopAllBackgroundLoops()
        layoutAdaptation.visibility = View.GONE
        layoutActuatorTest.visibility = View.VISIBLE
        tvActuatorTitle.text = "ТЕСТ ИСПОЛНИТЕЛЬНЫХ МЕХАНИЗМОВ (0x04)"
        tvActuatorDesc.text = "Запуск первого теста..."
        nextActuatorTest()
    }

    private fun nextActuatorTest() {
        val protocol = kwProtocol ?: return
        lifecycleScope.launch {
            try {
                btnActuatorNext.isEnabled = false
                val res = protocol.stepActuatorTest { }
                btnActuatorNext.isEnabled = true

                if (res.active && !res.finished) {
                    tvActuatorDesc.text = res.text
                    setResultText("АКТИВЕН ТЕСТ ИСПОЛНИТЕЛЕЙ (0x04):\\n\\n\${res.text}\\n\\n" +
                            "Для перехода к следующему механизму нажмите «СЛЕДУЮЩИЙ ТЕСТ».")
                } else {
                    layoutActuatorTest.visibility = View.GONE
                    setResultText(res.text)
                }
            } catch (t: Throwable) {
                btnActuatorNext.isEnabled = true
                layoutActuatorTest.visibility = View.GONE
                setResultText("Ошибка шага теста исполнителей: \${t.message}")
            }
        }
    }

    private fun stopActuatorTest() {
        val protocol = kwProtocol
        lifecycleScope.launch {
            btnActuatorNext.isEnabled = false
            btnActuatorStop.isEnabled = false
            try {
                protocol?.finishActuatorTest()
            } catch (t: Throwable) {}
            btnActuatorNext.isEnabled = true
            btnActuatorStop.isEnabled = true
            layoutActuatorTest.visibility = View.GONE
            setResultText("Тест исполнительных механизмов завершён.")
        }
    }

    // Базовые установки (0x28 / 0x11)
    private fun toggleBasicSettings() {
        if (basicSettingsJob != null) {
            stopBasicSettingsStream()
            setResultText("Режим базовых установок завершён.")
            return
        }

        val protocol = kwProtocol ?: return
        val wasLiveRunning = liveStreamJob != null
        stopLiveStream()
        layoutActuatorTest.visibility = View.GONE
        layoutAdaptation.visibility = View.GONE

        btnBasicSettings.text = "СТОП БАЗОВЫЕ"
        btnBasicSettings.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#DC2626"))
        setResultText("Вход в режим базовых установок (0x28 / 0x11)...")

        basicSettingsJob = lifecycleScope.launch {
            var activeGroup = 0
            try {
                if (wasLiveRunning) delay(80)
                var initialResult = protocol.enterBasicSettings(0) { }
                var fallbackMsg: String? = null
                if (!initialResult.success && protocol.isSessionActive) {
                    delay(80)
                    val fallbackGroup1 = protocol.enterBasicSettings(1) { }
                    if (fallbackGroup1.success) {
                        activeGroup = 1
                        initialResult = fallbackGroup1
                    } else {
                        fallbackMsg = fallbackGroup1.message
                    }
                }

                if (!initialResult.success) {
                    val details = buildString {
                        append("❌ Не удалось войти в Базовые установки:\\n")
                        append("• Группа 000: \${initialResult.message}\\n")
                        if (!fallbackMsg.isNullOrEmpty()) {
                            append("• Группа 001: $fallbackMsg\\n")
                        }
                        append("\\nУсловия входа для Bosch Mono-Motronic 1.2.3 (1.8 ADZ):\\n")
                        append("1. Для Группы 000 (УОЗ 6°): двигатель ЗАВЕДЁН на холостых, прогрет >80°C, педаль газа отпущена.\\n")
                        append("2. Для Группы 001 (адаптация РХХ/ДПДЗ): зажигание ВКЛ, двигатель ЗАГЛУШЕН, педаль газа не нажата.\\n")
                        append("3. В памяти ЭБУ не должно быть активных ошибок — сначала нажмите «ОШИБКИ (07)» и «СТЕРЕТЬ (05)».")
                    }
                    setResultText(details)
                    return@launch
                }

                var pendingFirstResult: Kw1281Protocol.BasicSettingsResult? = initialResult

                while (isActive && protocol.isSessionActive) {
                    val res = pendingFirstResult ?: protocol.enterBasicSettings(activeGroup) { }
                    pendingFirstResult = null

                    if (!res.success) {
                        setResultText("Базовые установки прерваны: \${res.message}")
                        break
                    }

                    val m = res.measurement
                    val sensorSummary = if (m != null) {
                        buildString {
                            m.rpm?.let { append("• Обороты: $it об/мин\\n") }
                            m.coolantTemp?.let { append("• ДТОЖ: $it °C\\n") }
                            m.throttleAngle?.let { append("• ДПДЗ: %.1f °\\n".format(it)) }
                            m.ignitionTiming?.let { append("• УОЗ: $it\\n") }
                            when {
                                m.lambdaVoltage != null -> append("• Лямбда: %.2f В\\n".format(m.lambdaVoltage))
                                m.lambdaCorrection != null -> append("• Лямбда: %.1f %%\\n".format(m.lambdaCorrection))
                                m.lambdaFactor != null -> append("• Лямбда: %.3f λ\\n".format(m.lambdaFactor))
                            }
                            m.idleSwitchClosed?.let {
                                append("• Концевик ДЗ (F60): \${if (it) "ЗАМКНУТ (ХХ)" else "РАЗОМКНУТ"}\\n")
                            }
                        }
                    } else ""

                    val extraLine = when {
                        m != null && m.rawValues.isNotEmpty() && m.rawValues.size == 10 ->
                            "Байты 000: \${m.rawValues.joinToString(" ") { "%03d".format(it) }}"
                        m != null && m.fields.isNotEmpty() ->
                            "Параметры: \${m.fields.joinToString(" | ") { it.valueText }}"
                        else -> res.message
                    }

                    setResultText("🔧 РЕЖИМ БАЗОВЫХ УСТАНОВОК (Группа %03d) АКТИВЕН!\\n\\n".format(activeGroup) +
                            "• ЭБУ зафиксировал базовый угол опережения зажигания (keep-alive 0x09 приостановлен).\\n" +
                            "• Для регулировки УОЗ 6° до ВМТ проверьте прогрев (>80°C) и работайте стробоскопом по метке маховика.\\n" +
                            (if (sensorSummary.isNotEmpty()) "\\n$sensorSummary" else "") +
                            "• $extraLine\\n\\n" +
                            "Нажмите «СТОП БАЗОВЫЕ» для выхода из режима.")

                    delay(250)
                }
            } catch (t: Throwable) {
                // Остановка по отмене
            } finally {
                basicSettingsJob = null
                protocol.isKeepAlivePaused = false
                lifecycleScope.launch {
                    try {
                        protocol.finishBasicSettings()
                    } catch (_: Throwable) {}
                }
                runOnUiThread {
                    btnBasicSettings.text = "БАЗОВЫЕ (УОЗ 6°)"
                    btnBasicSettings.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#0D9488"))
                }
            }
        }
    }

    private fun stopBasicSettingsStream() {
        basicSettingsJob?.cancel()
        basicSettingsJob = null
        kwProtocol?.isKeepAlivePaused = false
        runOnUiThread {
            btnBasicSettings.text = "БАЗОВЫЕ (УОЗ 6°)"
            btnBasicSettings.backgroundTintList = ColorStateList.valueOf(Color.parseColor("#0D9488"))
        }
    }

    // Блок Адаптации (только Канал 00: 0x21 / 0x2A)
    private fun toggleAdaptationPanel() {
        stopAllBackgroundLoops()
        layoutActuatorTest.visibility = View.GONE
        layoutAdaptation.visibility = if (layoutAdaptation.visibility == View.VISIBLE) View.GONE else View.VISIBLE
    }

    private fun parseAdaptValue(): Int? {
        val v = etAdaptValue.text.toString().trim().toIntOrNull()
        if (v == null || v !in 0..65535) {
            setResultText("Ошибка ввода: значение адаптации должно быть от 0 до 65535.")
            return null
        }
        return v
    }

    private fun setAdaptationButtonsEnabled(enabled: Boolean) {
        btnAdaptRead.isEnabled = enabled
        btnAdaptSave.isEnabled = enabled
    }

    private fun performAdaptationRead() {
        val protocol = kwProtocol ?: return
        val channel = 0

        lifecycleScope.launch {
            stopAllBackgroundLoops()
            setAdaptationButtonsEnabled(false)
            val res = protocol.readAdaptation(channel)
            setAdaptationButtonsEnabled(true)

            if (res.success) {
                etAdaptValue.setText(res.value.toString())
                setResultText("✅ \${res.message}\\n\\n" +
                        "Текущее сохранённое значение канала 00 загружено в поле «Значение».")
            } else {
                setResultText("⚠️ \${res.message}\\n\\n" +
                        "ℹ️ Подсказка: На многих блоках Mono-Motronic и Иммо канал 00 не поддерживает чтение — для сброса адаптаций / привязки ЭБУ введите значение 0 и сразу нажмите «СОХРАНИТЬ».")
            }
        }
    }

    private fun performAdaptationSave() {
        val protocol = kwProtocol ?: return
        val channel = 0
        val value = parseAdaptValue() ?: return

        lifecycleScope.launch {
            stopAllBackgroundLoops()
            setAdaptationButtonsEnabled(false)
            val res = protocol.saveAdaptation(channel, value)
            setAdaptationButtonsEnabled(true)

            if (res.success) {
                val extra = if (selectedEcuAddress == 0x25) {
                    "\\n\\n🔑 ВАЖНО ДЛЯ ИММОБИЛАЙЗЕРА:\\nВыключите зажигание минимум на 30 секунд для завершения привязки ЭБУ к иммобилайзеру."
                } else {
                    "\\n\\n🔄 Сброс выученных адаптаций Mono-Motronic выполнен! После выключения зажигания на 15 сек блок заново обучит холостой ход."
                }
                setResultText("✅ \${res.message}$extra")
            } else {
                setResultText("⚠️ \${res.message}")
            }
        }
    }

    private fun showEcuPassport() {
        val protocol = kwProtocol ?: return
        val isImmo = selectedEcuAddress == 0x25
        val pNum = if (protocol.ecuPartNumber.isNotEmpty()) protocol.ecuPartNumber else (if (isImmo) "1H0 953 257" else "3A0 907 311")
        val comp = if (protocol.ecuComponent.isNotEmpty()) protocol.ecuComponent else (if (isImmo) "IMMOBILIZER VDO V01" else "1.8l R4 MONO 1.2.3 D30")
        val extra = if (protocol.ecuExtra.isNotEmpty()) protocol.ecuExtra else "WSC 01317 / Код 00000"

        setResultText("ПАСПОРТНЫЕ ДАННЫЕ БЛОКА УПРАВЛЕНИЯ:\\n" +
                "• Блок: \${if (isImmo) "Иммобилайзер (0x25)" else "ЭБУ Двигателя (0x01)"}\\n" +
                "• Номер VAG: $pNum\\n" +
                "• Компонент: $comp\\n" +
                "• Кодировка / Дилер: $extra\\n" +
                "• Протокол связи: KWP1281 (скорость \${protocol.negotiatedBaud} бод, 8N1)\\n" +
                "• Автомобиль: VW Vento 1995 1.8 ADZ")
    }

    private fun copyDiagnosticReport() {
        try {
            val reportText = tvResults.text.toString()
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = ClipData.newPlainText("Vento Diagnostic Report", reportText)
            clipboard.setPrimaryClip(clip)
            Toast.makeText(this, "Отчёт скопирован в буфер обмена!", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Не удалось скопировать отчёт", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        stopAllBackgroundLoops()
        if (isReceiverRegistered) {
            try {
                unregisterReceiver(usbReceiver)
            } catch (e: Exception) {}
            isReceiverRegistered = false
        }
        disconnectSession()
    }
}
`
  },
  {
    path: 'app/src/main/res/values/themes.xml',
    filename: 'themes.xml',
    language: 'xml',
    description: 'Тема MaterialComponents для корректного запуска AppCompatActivity',
    content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Material3.Dark" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="colorPrimary">#38BDF8</item>
        <item name="colorPrimaryVariant">#0284C7</item>
        <item name="colorOnPrimary">#FFFFFF</item>
        <item name="colorSecondary">#10B981</item>
        <item name="android:statusBarColor">#090D16</item>
        <item name="android:navigationBarColor">#090D16</item>
        <item name="android:windowBackground">#090D16</item>
    </style>
</resources>
`
  },
  {
    path: 'app/src/main/AndroidManifest.xml',
    filename: 'AndroidManifest.xml',
    language: 'xml',
    description: 'Манифест Android с правами USB Host и фильтром VID 0x0403 (FTDI)',
    content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />

    <uses-feature android:name="android.hardware.usb.host" android:required="false" />

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.Material3.Dark">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="keyboardHidden"
            android:windowSoftInputMode="adjustResize|stateHidden"
            android:theme="@style/Theme.Material3.Dark">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>

            <!-- Auto-launch when KKL USB adapter is plugged in via OTG -->
            <intent-filter>
                <action android:name="android.hardware.usb.action.USB_DEVICE_ATTACHED" />
            </intent-filter>
            <meta-data
                android:name="android.hardware.usb.action.USB_DEVICE_ATTACHED"
                android:resource="@xml/device_filter" />
        </activity>
    </application>

</manifest>
`
  },
  {
    path: 'app/src/main/res/xml/device_filter.xml',
    filename: 'device_filter.xml',
    language: 'xml',
    description: 'USB фильтр VID/PID для чипов FTDI FT232, CH340, CP2102',
    content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <!-- FTDI FT232RL / FT232BL (Классический синий KKL VAG-COM 409.1) -->
    <usb-device vendor-id="1027" product-id="24577" /> <!-- VID 0x0403, PID 0x6001 -->
    <usb-device vendor-id="1027" product-id="24592" /> <!-- VID 0x0403, PID 0x6010 -->
    <usb-device vendor-id="1027" product-id="24596" /> <!-- VID 0x0403, PID 0x6014 -->
    <usb-device vendor-id="1027" product-id="24597" /> <!-- VID 0x0403, PID 0x6015 -->

    <!-- WCH CH340 (Бюджетные KKL кабели) -->
    <usb-device vendor-id="6790" product-id="29987" /> <!-- VID 0x1A86, PID 0x7523 -->

    <!-- Silicon Labs CP2102 -->
    <usb-device vendor-id="4292" product-id="60000" /> <!-- VID 0x10C4, PID 0xEA60 -->
</resources>
`
  },
  {
    path: 'app/build.gradle.kts',
    filename: 'build.gradle.kts',
    language: 'groovy',
    description: 'Сборочный скрипт модуля с быстрой и надежной библиотекой AndroidX и usb-serial-for-android',
    content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.vag.kw1281"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.vag.kw1281"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.2")
    
    // USB Serial драйвер для Android OTG
    implementation("com.github.mik3y:usb-serial-for-android:3.8.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
`
  },
  {
    path: 'settings.gradle.kts',
    filename: 'settings.gradle.kts',
    language: 'groovy',
    description: 'Корневая настройка репозиториев Gradle и JitPack для сборки в GitHub Actions',
    content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        maven { url = java.net.URI("https://jitpack.io") }
    }
}

rootProject.name = "KW1281Diag"
include(":app")
`
  },
  {
    path: 'build.gradle.kts',
    filename: 'build.gradle.kts (root)',
    language: 'groovy',
    description: 'Корневой build.gradle со ссылками на Android Gradle Plugin и Kotlin',
    content: `plugins {
    id("com.android.application") version "8.3.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.23" apply false
}
`
  },
  {
    path: 'gradle/wrapper/gradle-wrapper.properties',
    filename: 'gradle-wrapper.properties',
    language: 'properties',
    description: 'Версия Gradle Wrapper для автоматической загрузки раннером GitHub',
    content: `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.4-bin.zip
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`
  },
  {
    path: 'gradle.properties',
    filename: 'gradle.properties',
    language: 'properties',
    description: 'Настройки памяти JVM и поддержка AndroidX для компилятора',
    content: `org.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.daemon.jvmargs=-Xmx2048m
`
  },
  {
    path: 'app/src/main/res/values/strings.xml',
    filename: 'strings.xml',
    language: 'xml',
    description: 'Название приложения Vento Diagnostic',
    content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">Vento Diagnostic</string>
</resources>
`
  },
  {
    path: 'esp32/esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino',
    filename: 'esp32_kkl_wifi_bridge.ino',
    language: 'cpp',
    description: 'Прошивка ESP32-S3 (USB Host OTG -> Wi-Fi TCP мост для кабеля KKL FT232/CH340/CP2102)',
    content: `/*
 * VAG KWP1281 Wi-Fi <-> USB KKL Bridge для ESP32-S3 SuperMini (Native USB Host OTG)
 * Совместим с Android-приложением "Vento Diagnostic" (VW Vento 1995 1.8 ADZ / Mono-Motronic 1.2.3 + Immo)
 *
 * Особенности платы ESP32-S3 SuperMini:
 *   1. На плате ТОЛЬКО ОДИН разъём USB-C, подключённый напрямую к GPIO19 (D-) и GPIO20 (D+).
 *      Пины GPIO19/GPIO20 НЕ выведены на боковые гребёнки платы!
 *   2. Подключайте USB KKL кабель к порту USB-C платы через:
 *      - USB-C OTG Y-кабель с дополнительным питанием +5В (без пайки), ЛИБО
 *      - USB-C OTG переходник с подачей +5В от DC-DC (12В -> 5.0В) на VBUS кабеля и на пин 5V платы.
 *      (Защитный диод на SuperMini не пускает ток с пина 5V обратно наружу на гнездо USB-C!)
 *   3. Для ПОВТОРНОЙ прошивки зажмите кнопку BOOT, нажмите и отпустите RST, затем отпустите BOOT
 *      (после старта USB Host порт USB-C переходит в режим хоста и COM-порт в ОС скрывается).
 *   4. Отладочная консоль Serial выводится на пины UART0: TX = GPIO43, RX = GPIO44 (115200 бод).
 *
 * Обязательные настройки в Arduino IDE (Tools / Инструменты) для ESP32-S3 SuperMini:
 *   - Board:             "ESP32S3 Dev Module"
 *   - USB Mode:          "Hardware CDC and JTAG"
 *   - USB CDC On Boot:   "Disabled"  <-- КРИТИЧНО! Иначе USB Host не запустится
 *   - Flash Size:        "4MB (32Mb)"
 *   - Flash Mode:        "QIO 80MHz" (если не запускается на вашем экземпляре — выберите "DIO 80MHz")
 *   - PSRAM:             "Disabled"  (защита от циклической перезагрузки на разных ревизиях SuperMini)
 *   - Partition Scheme:  "Default 4MB with spiffs"
 *
 * Подключение со смартфона / 7" Android автомагнитолы:
 *   Wi-Fi сеть (Точка доступа ESP32): SSID = "VENTO-KKL-WIFI", Пароль = "ventokkl"
 *   В приложении (шестерёнка вверху справа -> WI-FI ESP32): IP = 192.168.4.1, Порт = 3333
 */

#include <WiFi.h>
#include <esp_timer.h>
#include "usb/usb_host.h"

// ================= НАСТРОЙКИ WI-FI =================
static const char* AP_SSID = "VENTO-KKL-WIFI";
static const char* AP_PASS = "ventokkl";
static const uint16_t TCP_PORT = 3333;

// При необходимости подключения к внешнему роутеру укажите данные ниже:
static const bool USE_STA_WIFI = false;
static const char* STA_SSID = "YOUR_ROUTER_SSID";
static const char* STA_PASS = "YOUR_ROUTER_PASS";

// ================= БИНАРНЫЙ ПРОТОКОЛ =================
#define PROTO_MAGIC        0xAA
#define CMD_5BAUD_INIT     0x01
#define CMD_TX_DATA        0x02
#define CMD_CLEAR_BUF      0x03
#define CMD_PING_INFO      0x04
#define CMD_KWP_CONNECT    0x05
#define CMD_KWP_RECV_BLOCK 0x06
#define CMD_KWP_SEND_BLOCK 0x07
#define CMD_KWP_CONNECT_ID 0x08
#define CMD_KWP_XFER       0x09

#define RSP_5BAUD_DONE     0x81
#define RSP_RX_DATA        0x82
#define RSP_INFO           0x84
#define RSP_KWP_CONNECT    0x85
#define RSP_KWP_BLOCK      0x86
#define RSP_KWP_SEND_DONE  0x87
#define RSP_KWP_CONNECT_ID 0x88
#define RSP_KWP_XFER       0x89

enum KklChipType {
  CHIP_NONE = 0,
  CHIP_FTDI = 1,   // VID 0x0403
  CHIP_CH340 = 2,  // VID 0x1A86
  CHIP_CP210X = 3  // VID 0x10C4
};

// ================= ГЛОБАЛЬНЫЕ ОБЪЕКТЫ =================
WiFiServer tcpServer(TCP_PORT);
WiFiClient tcpClient;

static usb_host_client_handle_t usbClientHandle = nullptr;
static usb_device_handle_t usbDevHandle = nullptr;
static volatile bool hasNewUsbDev = false;
static volatile uint8_t pendingNewDevAddr = 0;
static volatile bool usbNeedClose = false;
static volatile bool usbDeviceReady = false;

static KklChipType chipType = CHIP_NONE;
static uint16_t usbVid = 0;
static uint16_t usbPid = 0;
static uint8_t claimedIface = 0;
static uint8_t epInAddr = 0;
static uint16_t epInMps = 64;
static uint8_t epOutAddr = 0;

static usb_transfer_t* ctrlTransfer = nullptr;
static usb_transfer_t* rxTransfer = nullptr;
static usb_transfer_t* txTransfer = nullptr;
static SemaphoreHandle_t ctrlSem = nullptr;
static SemaphoreHandle_t txSem = nullptr;
static volatile bool ctrlOk = false;

// Кольцевой буфер приёма UART от KKL кабеля
#define RX_RING_SIZE 2048
static uint8_t rxRing[RX_RING_SIZE];
static volatile uint16_t rxHead = 0;
static volatile uint16_t rxTail = 0;
static portMUX_TYPE rxMux = portMUX_INITIALIZER_UNLOCKED;
static int pushedBackByte = -1;
static volatile bool kwpBlockSessionActive = false;
static uint32_t lastRxBlockEndMs = 0;

static void pushRxBytes(const uint8_t* data, size_t len) {
  if (len == 0) return;
  portENTER_CRITICAL(&rxMux);
  for (size_t i = 0; i < len; i++) {
    uint16_t next = (rxHead + 1) % RX_RING_SIZE;
    if (next != rxTail) {
      rxRing[rxHead] = data[i];
      rxHead = next;
    }
  }
  portEXIT_CRITICAL(&rxMux);
}

static size_t popRxBytes(uint8_t* out, size_t maxLen) {
  size_t count = 0;
  if (pushedBackByte >= 0 && count < maxLen) {
    out[count++] = (uint8_t)pushedBackByte;
    pushedBackByte = -1;
  }
  portENTER_CRITICAL(&rxMux);
  while (rxTail != rxHead && count < maxLen) {
    out[count++] = rxRing[rxTail];
    rxTail = (rxTail + 1) % RX_RING_SIZE;
  }
  portEXIT_CRITICAL(&rxMux);
  return count;
}

static void clearRxRing() {
  pushedBackByte = -1;
  portENTER_CRITICAL(&rxMux);
  rxHead = 0;
  rxTail = 0;
  portEXIT_CRITICAL(&rxMux);
}

// ================= USB CALLBACKS =================
static void onCtrlComplete(usb_transfer_t* transfer) {
  ctrlOk = (transfer->status == USB_TRANSFER_STATUS_COMPLETED);
  if (ctrlSem) xSemaphoreGive(ctrlSem);
}

static void onTxComplete(usb_transfer_t* transfer) {
  if (txSem) xSemaphoreGive(txSem);
}

static void onRxComplete(usb_transfer_t* transfer) {
  if (transfer->status == USB_TRANSFER_STATUS_COMPLETED && transfer->actual_num_bytes > 0) {
    if (chipType == CHIP_FTDI) {
      // FTDI добавляет 2 статусных байта модема в начало каждого Bulk IN пакета
      if (transfer->actual_num_bytes > 2) {
        pushRxBytes(transfer->data_buffer + 2, transfer->actual_num_bytes - 2);
      }
    } else {
      pushRxBytes(transfer->data_buffer, transfer->actual_num_bytes);
    }
  }
  if (usbDeviceReady && usbDevHandle != nullptr && transfer->status != USB_TRANSFER_STATUS_CANCELED) {
    esp_err_t err = usb_host_transfer_submit(transfer);
    if (err != ESP_OK) {
      // Будет перезапущено при следующем переподключении USB
    }
  }
}

static void usbClientEventCallback(const usb_host_client_event_msg_t* event_msg, void* arg) {
  if (event_msg->event == USB_HOST_CLIENT_EVENT_NEW_DEV) {
    pendingNewDevAddr = event_msg->new_dev.address;
    hasNewUsbDev = true;
  } else if (event_msg->event == USB_HOST_CLIENT_EVENT_DEV_GONE) {
    usbDeviceReady = false;
    usbNeedClose = true;
  }
}

// ================= УПРАВЛЕНИЕ ЧИПАМИ USB-KKL =================
static bool sendControlTransfer(
    uint8_t bmRequestType,
    uint8_t bRequest,
    uint16_t wValue,
    uint16_t wIndex,
    const uint8_t* data = nullptr,
    uint16_t wLength = 0) {
  if (!usbDevHandle || !ctrlTransfer || !ctrlSem) return false;
  if (sizeof(usb_setup_packet_t) + wLength > 64) return false;

  xSemaphoreTake(ctrlSem, 0);

  usb_setup_packet_t* setup = (usb_setup_packet_t*)ctrlTransfer->data_buffer;
  setup->bmRequestType = bmRequestType;
  setup->bRequest = bRequest;
  setup->wValue = wValue;
  setup->wIndex = wIndex;
  setup->wLength = wLength;

  if (data != nullptr && wLength > 0) {
    memcpy(ctrlTransfer->data_buffer + sizeof(usb_setup_packet_t), data, wLength);
  }

  ctrlTransfer->device_handle = usbDevHandle;
  ctrlTransfer->bEndpointAddress = 0;
  ctrlTransfer->num_bytes = sizeof(usb_setup_packet_t) + wLength;
  ctrlTransfer->callback = onCtrlComplete;
  ctrlTransfer->context = nullptr;
  ctrlOk = false;

  if (usb_host_transfer_submit_control(usbClientHandle, ctrlTransfer) != ESP_OK) {
    return false;
  }
  if (xSemaphoreTake(ctrlSem, pdMS_TO_TICKS(300)) != pdTRUE) {
    return false;
  }
  return ctrlOk;
}

static bool recvControlTransfer(
    uint8_t bmRequestType,
    uint8_t bRequest,
    uint16_t wValue,
    uint16_t wIndex,
    uint8_t* outData,
    uint16_t wLength) {
  if (!usbDevHandle || !ctrlTransfer || !ctrlSem || !outData || wLength == 0) return false;
  if (sizeof(usb_setup_packet_t) + wLength > 64) return false;

  xSemaphoreTake(ctrlSem, 0);

  usb_setup_packet_t* setup = (usb_setup_packet_t*)ctrlTransfer->data_buffer;
  setup->bmRequestType = bmRequestType;
  setup->bRequest = bRequest;
  setup->wValue = wValue;
  setup->wIndex = wIndex;
  setup->wLength = wLength;

  ctrlTransfer->device_handle = usbDevHandle;
  ctrlTransfer->bEndpointAddress = 0;
  ctrlTransfer->num_bytes = sizeof(usb_setup_packet_t) + wLength;
  ctrlTransfer->callback = onCtrlComplete;
  ctrlTransfer->context = nullptr;
  ctrlOk = false;

  if (usb_host_transfer_submit_control(usbClientHandle, ctrlTransfer) != ESP_OK) {
    return false;
  }
  if (xSemaphoreTake(ctrlSem, pdMS_TO_TICKS(300)) != pdTRUE) {
    return false;
  }
  if (ctrlOk && ctrlTransfer->actual_num_bytes >= sizeof(usb_setup_packet_t) + wLength) {
    memcpy(outData, ctrlTransfer->data_buffer + sizeof(usb_setup_packet_t), wLength);
    return true;
  }
  return false;
}

static bool kklSetBaud(uint16_t baud) {
  if (chipType == CHIP_FTDI) {
    uint16_t wValue = (baud == 10400) ? 0x4120 : 0x4138;
    return sendControlTransfer(0x40, 0x03, wValue, 0x0000);
  } else if (chipType == CHIP_CH340) {
    uint16_t wIndex = (baud == 10400) ? 0xB802 : 0xB202;
    bool ok1 = sendControlTransfer(0x40, 0x9A, 0x1312, wIndex);
    bool ok2 = sendControlTransfer(0x40, 0x9A, 0x0F2C, 0x0008);
    return ok1 && ok2;
  } else if (chipType == CHIP_CP210X) {
    uint32_t b = baud;
    return sendControlTransfer(0x41, 0x1E, 0x0000, 0x0000, (const uint8_t*)&b, 4);
  }
  return false;
}

static bool kklSetBreak(bool breakOn) {
  if (chipType == CHIP_FTDI) {
    uint16_t wValue = breakOn ? 0x4008 : 0x0008;
    return sendControlTransfer(0x40, 0x04, wValue, 0x0001);
  } else if (chipType == CHIP_CH340) {
    // По спецификации Linux ch341.c: старший байт 0x18 = LCR (bit 6 ENABLE_TX),
    // младший байт 0x05 = BREAK (bit 0 = 1 норма, 0 = Break LOW)
    uint8_t breakReg[2] = { 0x01, 0xC3 };
    recvControlTransfer(0xC0, 0x95, 0x1805, 0x0000, breakReg, 2);
    if (breakOn) {
      breakReg[0] &= (uint8_t)~0x01;
      breakReg[1] &= (uint8_t)~0x40;
    } else {
      breakReg[0] |= 0x01;
      breakReg[1] |= 0x40;
    }
    uint16_t wIndex = ((uint16_t)breakReg[1] << 8) | breakReg[0];
    return sendControlTransfer(0x40, 0x9A, 0x1805, wIndex);
  } else if (chipType == CHIP_CP210X) {
    return sendControlTransfer(0x41, 0x05, breakOn ? 1 : 0, 0x0000);
  }
  return false;
}

static bool kklInitUart(uint16_t baud) {
  if (chipType == CHIP_FTDI) {
    sendControlTransfer(0x40, 0x00, 0x0000, 0x0001); // Reset
    kklSetBaud(baud);
    sendControlTransfer(0x40, 0x04, 0x0008, 0x0001); // 8N1, Break OFF
    sendControlTransfer(0x40, 0x01, 0x0303, 0x0001); // DTR=1, RTS=1
    sendControlTransfer(0x40, 0x09, 0x0001, 0x0001); // Latency Timer = 1 мс
    return true;
  } else if (chipType == CHIP_CH340) {
    sendControlTransfer(0x40, 0xA1, 0x0000, 0x0000);
    sendControlTransfer(0x40, 0x9A, 0x2518, 0x00C3); // 8N1 RX+TX enabled
    kklSetBaud(baud);
    sendControlTransfer(0x40, 0xA4, (uint16_t)~((1 << 5) | (1 << 6)), 0x0000); // DTR+RTS active
    kklSetBreak(false);
    return true;
  } else if (chipType == CHIP_CP210X) {
    sendControlTransfer(0x41, 0x00, 0x0001, 0x0000); // UART Enable
    kklSetBaud(baud);
    sendControlTransfer(0x41, 0x03, 0x0800, 0x0000); // 8N1
    sendControlTransfer(0x41, 0x07, 0x0303, 0x0000); // DTR=1, RTS=1
    kklSetBreak(false);
    return true;
  }
  return false;
}

static void kklPurgeBuffers() {
  clearRxRing();
  if (chipType == CHIP_FTDI) {
    sendControlTransfer(0x40, 0x00, 0x0001, 0x0001); // Purge RX
    sendControlTransfer(0x40, 0x00, 0x0002, 0x0001); // Purge TX
  } else if (chipType == CHIP_CP210X) {
    sendControlTransfer(0x41, 0x12, 0x000F, 0x0000); // Purge TX/RX FIFOs
  }
}

static bool kklWriteBytes(const uint8_t* data, size_t len) {
  if (!usbDeviceReady || !usbDevHandle || !txTransfer || !txSem || len == 0 || len > 250) {
    return false;
  }
  if (xSemaphoreTake(txSem, pdMS_TO_TICKS(200)) != pdTRUE) {
    return false;
  }
  memcpy(txTransfer->data_buffer, data, len);
  txTransfer->device_handle = usbDevHandle;
  txTransfer->bEndpointAddress = epOutAddr;
  txTransfer->num_bytes = len;
  txTransfer->callback = onTxComplete;
  txTransfer->context = nullptr;

  esp_err_t err = usb_host_transfer_submit(txTransfer);
  if (err != ESP_OK) {
    xSemaphoreGive(txSem);
    return false;
  }
  return true;
}

// Высокоточная 5-бодовая инициализация (200.0 мс на бит по аппаратному esp_timer)
static bool execute5BaudInit(uint8_t address, uint16_t targetBaud) {
  if (!usbDeviceReady) return false;

  kklInitUart(targetBaud);
  kklSetBreak(false); // Idle HIGH (12В на K-Line)
  delay(250);
  if (!usbDeviceReady) return false;

  const int64_t BIT_US = 200000LL; // 200.0 мс
  int64_t tStart = esp_timer_get_time();

  auto waitDeadline = [&](int stepIndex) -> bool {
    int64_t deadline = tStart + (stepIndex * BIT_US);
    while (esp_timer_get_time() < deadline) {
      if (!usbDeviceReady) return false;
      int64_t remMs = (deadline - esp_timer_get_time()) / 1000LL;
      if (remMs > 8) {
        delay((uint32_t)(remMs - 4));
      }
    }
    return usbDeviceReady;
  };

  // 1. Старт-бит: LOW (Break ON)
  kklSetBreak(true);
  if (!waitDeadline(1)) return false;

  // 2..8. 7 бит адреса (LSB first, 7O1)
  uint8_t parity = 0;
  for (int i = 0; i < 7; i++) {
    uint8_t bit = (address >> i) & 0x01;
    parity ^= bit;
    kklSetBreak(bit == 0);
    if (!waitDeadline(2 + i)) return false;
  }

  // 9. Бит нечётности (Odd parity)
  uint8_t parityBit = (parity != 0) ? 0 : 1;
  kklSetBreak(parityBit == 0);
  if (!waitDeadline(9)) return false;

  // 10. Стоп-бит: HIGH (Break OFF)
  kklSetBreak(false);
  if (!waitDeadline(10)) return false;

  // 11. Сразу после окончания стоп-бита сбрасываем эхо/мусор от Break ДО ответа 0x55 от ЭБУ!
  // НЕ вызываем полный SIO_RESET/0xA1 здесь, чтобы не потерять синхробайт 0x55 на W1 (~25-60 мс).
  if (!usbDeviceReady) return false;
  kklSetBreak(false);
  kklPurgeBuffers();
  delay(5);
  return usbDeviceReady;
}

// ================= ОТКРЫТИЕ / ЗАКРЫТИЕ USB УСТРОЙСТВА =================
static void closeCurrentUsbDevice() {
  usbDeviceReady = false;
  chipType = CHIP_NONE;
  usbVid = 0;
  usbPid = 0;
  if (usbDevHandle != nullptr) {
    if (epInAddr != 0) {
      usb_host_endpoint_halt(usbDevHandle, epInAddr);
      usb_host_endpoint_flush(usbDevHandle, epInAddr);
    }
    if (epOutAddr != 0) {
      usb_host_endpoint_halt(usbDevHandle, epOutAddr);
      usb_host_endpoint_flush(usbDevHandle, epOutAddr);
    }
    usb_host_interface_release(usbClientHandle, usbDevHandle, claimedIface);
    usb_host_device_close(usbClientHandle, usbDevHandle);
    usbDevHandle = nullptr;
  }
  epInAddr = 0;
  epOutAddr = 0;
  if (rxTransfer) {
    usb_host_transfer_free(rxTransfer);
    rxTransfer = nullptr;
  }
  if (txSem) {
    xSemaphoreGive(txSem);
  }
}

static void openNewUsbDevice(uint8_t devAddr) {
  closeCurrentUsbDevice();

  if (usb_host_device_open(usbClientHandle, devAddr, &usbDevHandle) != ESP_OK) {
    return;
  }

  const usb_device_desc_t* devDesc = nullptr;
  if (usb_host_get_device_descriptor(usbDevHandle, &devDesc) != ESP_OK || devDesc == nullptr) {
    closeCurrentUsbDevice();
    return;
  }

  usbVid = devDesc->idVendor;
  usbPid = devDesc->idProduct;

  if (usbVid == 0x0403) chipType = CHIP_FTDI;
  else if (usbVid == 0x1A86) chipType = CHIP_CH340;
  else if (usbVid == 0x10C4) chipType = CHIP_CP210X;
  else {
    Serial.printf("Неподдерживаемое USB устройство: VID=0x%04X PID=0x%04X\\n", usbVid, usbPid);
    closeCurrentUsbDevice();
    return;
  }

  const usb_config_desc_t* configDesc = nullptr;
  if (usb_host_get_active_config_descriptor(usbDevHandle, &configDesc) != ESP_OK || configDesc == nullptr) {
    closeCurrentUsbDevice();
    return;
  }

  epInAddr = 0;
  epOutAddr = 0;
  epInMps = 64;
  claimedIface = 0;
  uint8_t curIface = 0;

  uint16_t offset = 0;
  const uint8_t* raw = (const uint8_t*)configDesc;
  while (offset < configDesc->wTotalLength) {
    uint8_t bLen = raw[offset];
    uint8_t bType = raw[offset + 1];
    if (bLen == 0) break;

    if (bType == USB_B_DESCRIPTOR_TYPE_INTERFACE) {
      const usb_intf_desc_t* intf = (const usb_intf_desc_t*)(raw + offset);
      curIface = intf->bInterfaceNumber;
    } else if (bType == USB_B_DESCRIPTOR_TYPE_ENDPOINT) {
      const usb_ep_desc_t* ep = (const usb_ep_desc_t*)(raw + offset);
      if ((ep->bmAttributes & 0x03) == 0x02) {
        if ((ep->bEndpointAddress & 0x80) != 0 && epInAddr == 0) {
          epInAddr = ep->bEndpointAddress;
          epInMps = ep->wMaxPacketSize;
          claimedIface = curIface;
        } else if ((ep->bEndpointAddress & 0x80) == 0 && epOutAddr == 0) {
          epOutAddr = ep->bEndpointAddress;
        }
      }
    }
    offset += bLen;
  }

  if (epInAddr == 0 || epOutAddr == 0) {
    closeCurrentUsbDevice();
    return;
  }

  if (usb_host_interface_claim(usbClientHandle, usbDevHandle, claimedIface, 0) != ESP_OK) {
    closeCurrentUsbDevice();
    return;
  }

  kklInitUart(9600);
  kklPurgeBuffers();
  usbDeviceReady = true;

  if (usb_host_transfer_alloc(epInMps, 0, &rxTransfer) == ESP_OK) {
    rxTransfer->device_handle = usbDevHandle;
    rxTransfer->bEndpointAddress = epInAddr;
    rxTransfer->num_bytes = epInMps;
    rxTransfer->callback = onRxComplete;
    rxTransfer->context = nullptr;
    usb_host_transfer_submit(rxTransfer);
  }

  Serial.printf("USB KKL подключён! VID=0x%04X PID=0x%04X (chip=%d)\\n", usbVid, usbPid, (int)chipType);
}

// ================= ЗАДАЧИ FREERTOS ДЛЯ USB HOST =================
static void usbHostLibTask(void* arg) {
  while (true) {
    uint32_t eventFlags = 0;
    usb_host_lib_handle_events(portMAX_DELAY, &eventFlags);
  }
}

static void usbClientTask(void* arg) {
  usb_host_client_config_t clientCfg = {
    .is_synchronous = false,
    .max_num_event_msg = 5,
    .async = {
      .client_event_callback = usbClientEventCallback,
      .callback_arg = nullptr
    }
  };
  ESP_ERROR_CHECK(usb_host_client_register(&clientCfg, &usbClientHandle));

  while (true) {
    usb_host_client_handle_events(usbClientHandle, pdMS_TO_TICKS(10));
    if (hasNewUsbDev) {
      hasNewUsbDev = false;
      openNewUsbDevice(pendingNewDevAddr);
    }
    if (usbNeedClose) {
      usbNeedClose = false;
      closeCurrentUsbDevice();
      Serial.println("USB KKL отключён.");
    }
  }
}

// ================= ОТПРАВКА КАДРОВ ПО TCP =================
static void sendTcpInfoResponse() {
  if (!tcpClient || !tcpClient.connected()) return;
  uint8_t rsp[7] = {
    PROTO_MAGIC,
    RSP_INFO,
    (uint8_t)(usbDeviceReady ? 1 : 0),
    (uint8_t)((usbVid >> 8) & 0xFF),
    (uint8_t)(usbVid & 0xFF),
    (uint8_t)((usbPid >> 8) & 0xFF),
    (uint8_t)(usbPid & 0xFF)
  };
  tcpClient.write(rsp, sizeof(rsp));
  tcpClient.flush();
}

static void sendTcp5BaudResponse(bool ok, uint8_t errCode) {
  if (!tcpClient || !tcpClient.connected()) return;
  uint8_t rsp[4] = {
    PROTO_MAGIC,
    RSP_5BAUD_DONE,
    (uint8_t)(ok ? 1 : 0),
    errCode
  };
  tcpClient.write(rsp, sizeof(rsp));
  tcpClient.flush();
}

static int nextRxByteBlocking(uint32_t timeoutMs) {
  if (pushedBackByte >= 0) {
    int b = pushedBackByte;
    pushedBackByte = -1;
    return b;
  }
  uint32_t start = millis();
  while (true) {
    uint8_t b = 0;
    if (popRxBytes(&b, 1) == 1) {
      return (int)b;
    }
    if (!usbDeviceReady || !tcpClient || !tcpClient.connected()) {
      return -1;
    }
    if (millis() - start >= timeoutMs) {
      return -1;
    }
    delay(1);
  }
}

static bool eatTxEcho(uint8_t sentByte, uint32_t timeoutMs) {
  uint32_t start = millis();
  while (true) {
    int32_t rem = (int32_t)timeoutMs - (int32_t)(millis() - start);
    if (rem <= 0) return false;
    int rx = nextRxByteBlocking((uint32_t)rem);
    if (rx < 0) return false;
    if (rx == (int)sentByte) {
      return true;
    }
    // На адаптере без локального эхо уже пришёл байт от ЭБУ — не теряем его
    if (pushedBackByte < 0) {
      pushedBackByte = rx;
    }
    return false;
  }
}

static void sendKwpAckByte(uint8_t rxByte) {
  uint8_t comp = (uint8_t)(rxByte ^ 0xFF);
  delay(2);
  if (kklWriteBytes(&comp, 1)) {
    eatTxEcho(comp, 60);
  }
}

static void handleKwpConnect(uint8_t addr, uint16_t baud) {
  kwpBlockSessionActive = true;
  if (!usbDeviceReady) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 1, 0, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  if (!execute5BaudInit(addr, baud)) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 2, 0, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  uint8_t unexp[12];
  uint8_t unexpCount = 0;
  bool syncFound = false;
  uint32_t syncStart = millis();

  while (millis() - syncStart < 3200) {
    int32_t rem = 3200 - (int32_t)(millis() - syncStart);
    if (rem <= 0) break;
    int b = nextRxByteBlocking((uint32_t)(rem < 200 ? rem : 200));
    if (b == 0x55) {
      syncFound = true;
      break;
    } else if (b >= 0 && unexpCount < sizeof(unexp)) {
      unexp[unexpCount++] = (uint8_t)b;
    }
  }

  if (!syncFound) {
    uint8_t rsp[7 + 12];
    rsp[0] = PROTO_MAGIC;
    rsp[1] = RSP_KWP_CONNECT;
    rsp[2] = 0; // fail
    rsp[3] = 3; // no 0x55 sync
    rsp[4] = 0;
    rsp[5] = 0;
    rsp[6] = unexpCount;
    if (unexpCount > 0) memcpy(&rsp[7], unexp, unexpCount);
    tcpClient.write(rsp, 7 + unexpCount);
    tcpClient.flush();
    return;
  }

  int kb1 = nextRxByteBlocking(1000);
  if (kb1 < 0) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 4, 0, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  int kb2 = nextRxByteBlocking(1000);
  if (kb2 < 0) {
    uint8_t rsp[7] = { PROTO_MAGIC, RSP_KWP_CONNECT, 0, 5, (uint8_t)kb1, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }

  // Строго выдерживаем W4 (25..50 мс) на самой ESP32 без Wi-Fi задержек!
  delay(30);
  uint8_t compKb2 = (uint8_t)(kb2 ^ 0xFF);
  bool wrote = kklWriteBytes(&compKb2, 1);
  bool gotEcho = wrote ? eatTxEcho(compKb2, 80) : false;

  uint8_t rsp[7] = {
    PROTO_MAGIC,
    RSP_KWP_CONNECT,
    1,
    (uint8_t)(gotEcho ? 1 : 0),
    (uint8_t)kb1,
    (uint8_t)kb2,
    0
  };
  tcpClient.write(rsp, sizeof(rsp));
  tcpClient.flush();
}

static uint8_t executeKwpSendBlockOnBus(
    const uint8_t* packet,
    uint8_t totalLen,
    uint32_t w3WaitMs,
    uint8_t* outSentByte,
    uint8_t* outGotEcho,
    uint8_t* outRxCapture,
    uint8_t* outRxCaptureLen) {
  *outSentByte = 0;
  *outGotEcho = 0;
  *outRxCaptureLen = 0;

  if (!usbDeviceReady || totalLen < 3 || totalLen > 64) {
    return 1;
  }

  if (w3WaitMs > 0) delay(w3WaitMs);

  for (uint8_t idx = 0; idx < totalLen; idx++) {
    uint8_t b = packet[idx];
    uint8_t expectedComp = (uint8_t)(b ^ 0xFF);
    bool byteAcked = false;
    uint8_t lastEcho = 0;
    uint8_t cap[8];
    uint8_t capLen = 0;

    for (int attempt = 0; attempt < 4; attempt++) {
      if (!kklWriteBytes(&b, 1)) break;

      uint32_t start = millis();
      bool gotEcho = false;
      capLen = 0;
      while ((millis() - start) < 280) {
        int32_t rem = 280 - (int32_t)(millis() - start);
        if (rem <= 0) break;
        int rx = nextRxByteBlocking((uint32_t)rem);
        if (rx < 0) break;
        if (!gotEcho && rx == (int)b) {
          gotEcho = true;
          continue;
        }
        if (rx == (int)expectedComp) {
          byteAcked = true;
          break;
        }
        if (capLen < sizeof(cap)) {
          cap[capLen++] = (uint8_t)rx;
        }
      }
      lastEcho = gotEcho ? 1 : 0;
      if (byteAcked) {
        delay(2);
        break;
      }
      delay(4);
    }

    if (!byteAcked) {
      *outSentByte = b;
      *outGotEcho = lastEcho;
      *outRxCaptureLen = capLen;
      if (capLen > 0) memcpy(outRxCapture, cap, capLen);
      return (uint8_t)(idx + 10);
    }
  }

  uint8_t endB = 0x03;
  if (kklWriteBytes(&endB, 1)) {
    eatTxEcho(0x03, 60);
  }
  delay(5);
  return 0;
}

static uint8_t recvSingleBlockOnBus(
    uint16_t timeoutMs,
    uint8_t* outPayload,
    uint8_t* outLen,
    uint8_t* outExtra,
    uint8_t* outExtraLen) {
  *outLen = 0;
  *outExtraLen = 0;

  int len = nextRxByteBlocking(timeoutMs);
  if (len < 0) {
    return 2; // timeout waiting block start
  }

  if (len < 3 || len > 60) {
    outExtra[0] = (uint8_t)len;
    uint8_t cnt = 1;
    uint32_t drainStart = millis();
    while (cnt < 12 && (millis() - drainStart) < 80) {
      int extra = nextRxByteBlocking(25);
      if (extra < 0) break;
      outExtra[cnt++] = (uint8_t)extra;
    }
    *outExtraLen = cnt;
    return 3; // unexpected length / sync error
  }

  sendKwpAckByte((uint8_t)len);

  int counter = nextRxByteBlocking(500);
  if (counter < 0) {
    return 4;
  }
  sendKwpAckByte((uint8_t)counter);

  int title = nextRxByteBlocking(500);
  if (title < 0) {
    return 4;
  }
  sendKwpAckByte((uint8_t)title);

  int dataLen = len - 3;
  outPayload[0] = (uint8_t)len;
  outPayload[1] = (uint8_t)counter;
  outPayload[2] = (uint8_t)title;

  for (int i = 0; i < dataLen; i++) {
    int d = nextRxByteBlocking(500);
    if (d < 0) {
      *outLen = (uint8_t)(3 + i);
      return 4;
    }
    outPayload[3 + i] = (uint8_t)d;
    sendKwpAckByte((uint8_t)d);
  }
  *outLen = (uint8_t)len;

  // Конец блока 0x03 (без ACK по стандарту KWP1281)
  int endByte = nextRxByteBlocking(450);
  if (endByte < 0) {
    return 4;
  }
  lastRxBlockEndMs = millis();
  if (endByte != 0x03) {
    outExtra[0] = (uint8_t)endByte;
    *outExtraLen = 1;
    return 6; // unexpected end marker
  }

  return 0;
}

static void handleKwpRecvBlock(uint16_t timeoutMs, uint8_t flags) {
  kwpBlockSessionActive = true;
  uint8_t payload[64];
  uint8_t len = 0;
  uint8_t extra[16];
  uint8_t extraLen = 0;
  uint8_t rxErr = recvSingleBlockOnBus(timeoutMs, payload, &len, extra, &extraLen);

  if (rxErr == 2 || rxErr == 4) {
    uint8_t rsp[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, rxErr, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
    return;
  }
  if (rxErr == 3) {
    uint8_t rsp[4 + 16];
    rsp[0] = PROTO_MAGIC;
    rsp[1] = RSP_KWP_BLOCK;
    rsp[2] = 3;
    rsp[3] = extraLen;
    if (extraLen > 0) memcpy(&rsp[4], extra, extraLen);
    tcpClient.write(rsp, 4 + extraLen);
    tcpClient.flush();
    return;
  }
  if (rxErr == 6) {
    // status=5/6: блок прочитан, но вместо 0x03 пришёл другой байт
    uint8_t totalP = (uint8_t)(1 + len + 4 + extraLen);
    uint8_t hdr[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, 5, totalP };
    uint8_t meta[1] = { len };
    uint8_t errMeta[4] = { 6, (extraLen > 0 ? extra[0] : (uint8_t)0), 0, extraLen };
    tcpClient.write(hdr, 4);
    tcpClient.write(meta, 1);
    tcpClient.write(payload, (size_t)len);
    tcpClient.write(errMeta, 4);
    if (extraLen > 0) tcpClient.write(extra, extraLen);
    tcpClient.flush();
    return;
  }

  uint8_t counter = payload[1];
  uint8_t title = payload[2];

  // Если запрошен быстрый ответ ACK (0x09) и это не завершающий блок 0x09 —
  // отправляем [0x03, counter+1, 0x09] через 8 мс локально на ESP32 без Wi-Fi задержек!
  if ((flags & 0x01) != 0 && title != 0x09) {
    uint8_t ackPkt[3] = { 0x03, (uint8_t)((counter + 1) & 0xFF), 0x09 };
    uint8_t sentB = 0, gotEcho = 0, rxCapLen = 0;
    uint8_t rxCap[8];
    uint8_t sendErr = executeKwpSendBlockOnBus(ackPkt, 3, 8, &sentB, &gotEcho, rxCap, &rxCapLen);
    if (sendErr != 0) {
      // status=5: блок принят, но локальный ACK 0x09 не прошёл
      uint8_t totalP = (uint8_t)(1 + len + 4 + rxCapLen);
      uint8_t hdr[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, 5, totalP };
      uint8_t meta[1] = { len };
      uint8_t errMeta[4] = { sendErr, sentB, gotEcho, rxCapLen };
      tcpClient.write(hdr, 4);
      tcpClient.write(meta, 1);
      tcpClient.write(payload, (size_t)len);
      tcpClient.write(errMeta, 4);
      if (rxCapLen > 0) tcpClient.write(rxCap, rxCapLen);
      tcpClient.flush();
      return;
    }
  } else {
    delay(5);
  }

  uint8_t hdr[4] = { PROTO_MAGIC, RSP_KWP_BLOCK, 1, len };
  tcpClient.write(hdr, 4);
  tcpClient.write(payload, (size_t)len);
  tcpClient.flush();
}

static void handleKwpSendBlock(const uint8_t* packet, uint8_t totalLen) {
  kwpBlockSessionActive = true;
  uint32_t elapsed = millis() - lastRxBlockEndMs;
  uint32_t w3Wait = (elapsed < 5) ? (5 - elapsed) : 0;

  uint8_t sentB = 0, gotEcho = 0, rxCapLen = 0;
  uint8_t rxCap[8];
  uint8_t err = executeKwpSendBlockOnBus(packet, totalLen, w3Wait, &sentB, &gotEcho, rxCap, &rxCapLen);

  if (err == 0) {
    uint8_t rsp[5] = { PROTO_MAGIC, RSP_KWP_SEND_DONE, 1, 0, 0 };
    tcpClient.write(rsp, sizeof(rsp));
    tcpClient.flush();
  } else {
    uint8_t extraLen = (uint8_t)(2 + rxCapLen);
    uint8_t rsp[5 + 10];
    rsp[0] = PROTO_MAGIC;
    rsp[1] = RSP_KWP_SEND_DONE;
    rsp[2] = 0;
    rsp[3] = err;
    rsp[4] = extraLen;
    rsp[5] = sentB;
    rsp[6] = gotEcho;
    if (rxCapLen > 0) memcpy(&rsp[7], rxCap, rxCapLen);
    tcpClient.write(rsp, 5 + extraLen);
    tcpClient.flush();
  }
}

static void sendKwpConnectIdResponse(
    uint8_t status,
    uint8_t codeOrEcho,
    uint8_t kb1,
    uint8_t kb2,
    uint8_t blockFailStage,
    uint8_t numBlocks,
    const uint8_t* blocksBuf,
    size_t blocksPos,
    const uint8_t* extra,
    uint8_t extraLen) {
  uint8_t hdr[8] = {
    PROTO_MAGIC,
    RSP_KWP_CONNECT_ID,
    status,
    codeOrEcho,
    kb1,
    kb2,
    blockFailStage,
    numBlocks
  };
  tcpClient.write(hdr, sizeof(hdr));
  if (blocksPos > 0) {
    tcpClient.write(blocksBuf, blocksPos);
  }
  tcpClient.write(&extraLen, 1);
  if (extraLen > 0) {
    tcpClient.write(extra, extraLen);
  }
  tcpClient.flush();
}

static void handleKwpConnectAndId(uint8_t addr, uint16_t baud) {
  kwpBlockSessionActive = true;
  if (!usbDeviceReady) {
    sendKwpConnectIdResponse(0, 1, 0, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  if (!execute5BaudInit(addr, baud)) {
    sendKwpConnectIdResponse(0, 2, 0, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  uint8_t unexp[12];
  uint8_t unexpCount = 0;
  bool syncFound = false;
  uint32_t syncStart = millis();

  while (millis() - syncStart < 3200) {
    int32_t rem = 3200 - (int32_t)(millis() - syncStart);
    if (rem <= 0) break;
    int b = nextRxByteBlocking((uint32_t)(rem < 200 ? rem : 200));
    if (b == 0x55) {
      syncFound = true;
      break;
    } else if (b >= 0 && unexpCount < sizeof(unexp)) {
      unexp[unexpCount++] = (uint8_t)b;
    }
  }

  if (!syncFound) {
    sendKwpConnectIdResponse(0, 3, 0, 0, 0, 0, nullptr, 0, unexp, unexpCount);
    return;
  }

  int kb1 = nextRxByteBlocking(1000);
  if (kb1 < 0) {
    sendKwpConnectIdResponse(0, 4, 0, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  int kb2 = nextRxByteBlocking(1000);
  if (kb2 < 0) {
    sendKwpConnectIdResponse(0, 5, (uint8_t)kb1, 0, 0, 0, nullptr, 0, nullptr, 0);
    return;
  }

  // Выдерживаем W4 = 30 мс на ESP32 и сразу без Wi-Fi задержек читаем все блоки ID до 0x09!
  delay(30);
  uint8_t compKb2 = (uint8_t)(kb2 ^ 0xFF);
  bool wrote = kklWriteBytes(&compKb2, 1);
  bool gotEcho = wrote ? eatTxEcho(compKb2, 80) : false;

  uint8_t blocksBuf[512];
  size_t blocksPos = 0;
  uint8_t numBlocks = 0;
  uint8_t blockFailStage = 0;
  uint8_t errExtra[20];
  uint8_t errExtraLen = 0;
  bool idDone = false;

  for (int bIdx = 0; bIdx < 10; bIdx++) {
    uint8_t blkPayload[64];
    uint8_t blkLen = 0;
    uint8_t rxExtra[16];
    uint8_t rxExtraLen = 0;
    uint8_t rxErr = recvSingleBlockOnBus(bIdx == 0 ? 1800 : 1500, blkPayload, &blkLen, rxExtra, &rxExtraLen);

    if ((rxErr == 0 || rxErr == 6) && blkLen >= 3 && (blocksPos + 1 + blkLen <= sizeof(blocksBuf))) {
      blocksBuf[blocksPos++] = blkLen;
      memcpy(&blocksBuf[blocksPos], blkPayload, blkLen);
      blocksPos += blkLen;
      numBlocks++;
    }

    if (rxErr != 0) {
      blockFailStage = rxErr;
      errExtraLen = rxExtraLen;
      if (rxExtraLen > 0) memcpy(errExtra, rxExtra, rxExtraLen);
      break;
    }

    uint8_t cnt = blkPayload[1];
    uint8_t title = blkPayload[2];
    if (title == 0x09) {
      idDone = true;
      break;
    }

    uint8_t ackPkt[3] = { 0x03, (uint8_t)((cnt + 1) & 0xFF), 0x09 };
    uint8_t sentB = 0, gotAckEcho = 0, rxCapLen = 0;
    uint8_t rxCap[8];
    uint8_t sendErr = executeKwpSendBlockOnBus(ackPkt, 3, 8, &sentB, &gotAckEcho, rxCap, &rxCapLen);
    if (sendErr != 0) {
      blockFailStage = 5;
      errExtra[0] = sendErr;
      errExtra[1] = sentB;
      errExtra[2] = gotAckEcho;
      if (rxCapLen > 0) memcpy(&errExtra[3], rxCap, rxCapLen);
      errExtraLen = (uint8_t)(3 + rxCapLen);
      break;
    }
  }

  if (!idDone && blockFailStage == 0) {
    blockFailStage = 7;
  }

  sendKwpConnectIdResponse(
    idDone ? 1 : 6,
    (uint8_t)(gotEcho ? 1 : 0),
    (uint8_t)kb1,
    (uint8_t)kb2,
    blockFailStage,
    numBlocks,
    blocksBuf,
    blocksPos,
    errExtra,
    errExtraLen
  );
}

static void handleKwpXfer(uint8_t modeFlags, uint16_t timeoutMs, const uint8_t* packet, uint8_t totalLen) {
  kwpBlockSessionActive = true;
  uint32_t elapsed = millis() - lastRxBlockEndMs;
  uint32_t w3Wait = (elapsed < 5) ? (5 - elapsed) : 0;

  uint8_t sentB = 0, gotEcho = 0, rxCapLen = 0;
  uint8_t rxCap[8];
  uint8_t sendErr = executeKwpSendBlockOnBus(packet, totalLen, w3Wait, &sentB, &gotEcho, rxCap, &rxCapLen);

  uint8_t blocksBuf[600];
  size_t blocksPos = 0;
  uint8_t numBlocks = 0;
  uint8_t failStage = 0;
  uint8_t failCode = 0;
  uint8_t extra[20];
  uint8_t extraLen = 0;

  if (sendErr != 0) {
    failStage = 1;
    failCode = sendErr;
    extra[0] = sentB;
    extra[1] = gotEcho;
    if (rxCapLen > 0) memcpy(&extra[2], rxCap, rxCapLen);
    extraLen = (uint8_t)(2 + rxCapLen);
  } else if ((modeFlags & 0x03) != 0) {
    bool readUntilEnd = (modeFlags & 0x02) != 0;
    int maxBlks = readUntilEnd ? 12 : 1;

    for (int i = 0; i < maxBlks; i++) {
      uint8_t blkPayload[64];
      uint8_t blkLen = 0;
      uint8_t rxExtra[16];
      uint8_t rxExtraLen = 0;
      uint8_t rxErr = recvSingleBlockOnBus(i == 0 ? timeoutMs : 1500, blkPayload, &blkLen, rxExtra, &rxExtraLen);

      if ((rxErr == 0 || rxErr == 6) && blkLen >= 3 && (blocksPos + 1 + blkLen <= sizeof(blocksBuf))) {
        blocksBuf[blocksPos++] = blkLen;
        memcpy(&blocksBuf[blocksPos], blkPayload, blkLen);
        blocksPos += blkLen;
        numBlocks++;
      }

      if (rxErr != 0) {
        failStage = 2;
        failCode = rxErr;
        if (rxExtraLen > 0) memcpy(extra, rxExtra, rxExtraLen);
        extraLen = rxExtraLen;
        break;
      }

      if (!readUntilEnd) {
        break;
      }

      uint8_t cnt = blkPayload[1];
      uint8_t title = blkPayload[2];
      if (title == 0x09 || title == 0x0A) {
        break;
      }

      uint8_t ackPkt[3] = { 0x03, (uint8_t)((cnt + 1) & 0xFF), 0x09 };
      uint8_t ackSentB = 0, ackEcho = 0, ackCapLen = 0;
      uint8_t ackCap[8];
      uint8_t ackErr = executeKwpSendBlockOnBus(ackPkt, 3, 8, &ackSentB, &ackEcho, ackCap, &ackCapLen);
      if (ackErr != 0) {
        failStage = 3;
        failCode = ackErr;
        extra[0] = ackSentB;
        extra[1] = ackEcho;
        if (ackCapLen > 0) memcpy(&extra[2], ackCap, ackCapLen);
        extraLen = (uint8_t)(2 + ackCapLen);
        break;
      }
    }
  }

  uint8_t hdr[6] = {
    PROTO_MAGIC,
    RSP_KWP_XFER,
    (uint8_t)(failStage == 0 ? 1 : 0),
    failStage,
    failCode,
    numBlocks
  };
  tcpClient.write(hdr, sizeof(hdr));
  if (blocksPos > 0) {
    tcpClient.write(blocksBuf, blocksPos);
  }
  tcpClient.write(&extraLen, 1);
  if (extraLen > 0) {
    tcpClient.write(extra, extraLen);
  }
  tcpClient.flush();
}

static void forwardUsbRxToTcp() {
  if (!tcpClient || !tcpClient.connected()) return;
  uint8_t buf[240];
  size_t n = popRxBytes(buf, sizeof(buf));
  if (n > 0) {
    uint8_t hdr[3] = { PROTO_MAGIC, RSP_RX_DATA, (uint8_t)n };
    tcpClient.write(hdr, 3);
    tcpClient.write(buf, n);
    tcpClient.flush();
  }
}

static int readTcpByteBlocking(uint32_t timeoutMs = 200) {
  uint32_t start = millis();
  while (tcpClient.connected()) {
    if (tcpClient.available() > 0) {
      return tcpClient.read();
    }
    if (millis() - start >= timeoutMs) return -1;
    delay(1);
  }
  return -1;
}

static void handleIncomingTcpCommands() {
  while (tcpClient && tcpClient.connected() && tcpClient.available() > 0) {
    int magic = tcpClient.read();
    if (magic != PROTO_MAGIC) continue;

    int cmd = readTcpByteBlocking();
    if (cmd < 0) break;

    switch (cmd) {
      case CMD_5BAUD_INIT: {
        kwpBlockSessionActive = false;
        int addr = readTcpByteBlocking();
        int bHi = readTcpByteBlocking();
        int bLo = readTcpByteBlocking();
        if (addr < 0 || bHi < 0 || bLo < 0) break;

        uint16_t baud = ((uint16_t)(bHi & 0xFF) << 8) | (uint16_t)(bLo & 0xFF);
        if (!usbDeviceReady) {
          sendTcp5BaudResponse(false, 1);
        } else {
          bool ok = execute5BaudInit((uint8_t)addr, baud);
          sendTcp5BaudResponse(ok, ok ? 0 : 3);
        }
        break;
      }

      case CMD_TX_DATA: {
        kwpBlockSessionActive = false;
        int len = readTcpByteBlocking();
        if (len <= 0 || len > 240) break;
        uint8_t txBuf[240];
        bool complete = true;
        for (int i = 0; i < len; i++) {
          int b = readTcpByteBlocking();
          if (b < 0) { complete = false; break; }
          txBuf[i] = (uint8_t)b;
        }
        if (complete && usbDeviceReady) {
          kklWriteBytes(txBuf, (size_t)len);
        }
        break;
      }

      case CMD_CLEAR_BUF: {
        if (usbDeviceReady) kklPurgeBuffers();
        else clearRxRing();
        break;
      }

      case CMD_PING_INFO: {
        sendTcpInfoResponse();
        break;
      }

      case CMD_KWP_CONNECT: {
        int addr = readTcpByteBlocking();
        int bHi = readTcpByteBlocking();
        int bLo = readTcpByteBlocking();
        if (addr < 0 || bHi < 0 || bLo < 0) break;
        uint16_t baud = ((uint16_t)(bHi & 0xFF) << 8) | (uint16_t)(bLo & 0xFF);
        handleKwpConnect((uint8_t)addr, baud);
        break;
      }

      case CMD_KWP_RECV_BLOCK: {
        int tHi = readTcpByteBlocking();
        int tLo = readTcpByteBlocking();
        int flags = readTcpByteBlocking();
        if (tHi < 0 || tLo < 0 || flags < 0) break;
        uint16_t timeoutMs = ((uint16_t)(tHi & 0xFF) << 8) | (uint16_t)(tLo & 0xFF);
        handleKwpRecvBlock(timeoutMs, (uint8_t)flags);
        break;
      }

      case CMD_KWP_SEND_BLOCK: {
        int totalLen = readTcpByteBlocking();
        if (totalLen < 3 || totalLen > 64) break;
        uint8_t pkt[64];
        bool complete = true;
        for (int i = 0; i < totalLen; i++) {
          int b = readTcpByteBlocking();
          if (b < 0) { complete = false; break; }
          pkt[i] = (uint8_t)b;
        }
        if (complete) {
          handleKwpSendBlock(pkt, (uint8_t)totalLen);
        }
        break;
      }

      case CMD_KWP_CONNECT_ID: {
        int addr = readTcpByteBlocking();
        int bHi = readTcpByteBlocking();
        int bLo = readTcpByteBlocking();
        if (addr < 0 || bHi < 0 || bLo < 0) break;
        uint16_t baud = ((uint16_t)(bHi & 0xFF) << 8) | (uint16_t)(bLo & 0xFF);
        handleKwpConnectAndId((uint8_t)addr, baud);
        break;
      }

      case CMD_KWP_XFER: {
        int modeFlags = readTcpByteBlocking();
        int tHi = readTcpByteBlocking();
        int tLo = readTcpByteBlocking();
        int totalLen = readTcpByteBlocking();
        if (modeFlags < 0 || tHi < 0 || tLo < 0 || totalLen < 3 || totalLen > 64) break;
        uint8_t pkt[64];
        bool complete = true;
        for (int i = 0; i < totalLen; i++) {
          int b = readTcpByteBlocking();
          if (b < 0) { complete = false; break; }
          pkt[i] = (uint8_t)b;
        }
        if (complete) {
          uint16_t timeoutMs = ((uint16_t)(tHi & 0xFF) << 8) | (uint16_t)(tLo & 0xFF);
          handleKwpXfer((uint8_t)modeFlags, timeoutMs, pkt, (uint8_t)totalLen);
        }
        break;
      }
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\\n=== VENTO KWP1281 ESP32-S3 SUPERMINI WI-FI BRIDGE ===");

  ctrlSem = xSemaphoreCreateBinary();
  txSem = xSemaphoreCreateBinary();
  xSemaphoreGive(txSem);

  usb_host_config_t hostCfg = {
    .skip_phy_setup = false,
    .intr_flags = ESP_INTR_FLAG_LEVEL1
  };
  esp_err_t hostErr = usb_host_install(&hostCfg);
  if (hostErr != ESP_OK) {
    Serial.printf("ОШИБКА usb_host_install (0x%x)! Проверьте USB CDC On Boot = Disabled!\\n", (int)hostErr);
  } else {
    ESP_ERROR_CHECK(usb_host_transfer_alloc(64, 0, &ctrlTransfer));
    ESP_ERROR_CHECK(usb_host_transfer_alloc(256, 0, &txTransfer));
    xTaskCreatePinnedToCore(usbHostLibTask, "usb_host_lib", 4096, nullptr, 5, nullptr, 0);
    xTaskCreatePinnedToCore(usbClientTask, "usb_client", 4096, nullptr, 5, nullptr, 0);
  }

  WiFi.persistent(false);
  WiFi.disconnect(true, true);
  delay(100);

  if (USE_STA_WIFI) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(STA_SSID, STA_PASS);
    Serial.printf("Подключение к Wi-Fi %s", STA_SSID);
    uint32_t start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 12000) {
      delay(300);
      Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print("IP адрес ESP32-S3 SuperMini: ");
      Serial.println(WiFi.localIP());
    }
  } else {
    WiFi.mode(WIFI_AP);
    delay(100);
    WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
    WiFi.softAP(AP_SSID, AP_PASS, 6, 0, 4);
    WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
      if (event == ARDUINO_EVENT_WIFI_AP_STACONNECTED) {
        Serial.println("Wi-Fi клиент подключился к точке доступа.");
      } else if (event == ARDUINO_EVENT_WIFI_AP_STADISCONNECTED) {
        Serial.println("Wi-Fi клиент отключился от точки доступа.");
      }
    });
    Serial.printf("Точка доступа запущена (канал 6): SSID=%s PASS=%s\\n", AP_SSID, AP_PASS);
    Serial.print("IP адрес моста: ");
    Serial.println(WiFi.softAPIP());
  }

  WiFi.setSleep(false);
  WiFi.setTxPower(WIFI_POWER_15dBm);
  tcpServer.begin();
  tcpServer.setNoDelay(true);
  Serial.printf("TCP сервер KWP1281 слушает порт %u\\n", TCP_PORT);
}

void loop() {
  if (tcpServer.hasClient()) {
#if defined(ESP_ARDUINO_VERSION) && ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 0, 0)
    WiFiClient newClient = tcpServer.accept();
#else
    WiFiClient newClient = tcpServer.available();
#endif
    if (newClient) {
      if (tcpClient && tcpClient.connected()) {
        tcpClient.stop();
      }
      tcpClient = newClient;
      tcpClient.setNoDelay(true);
      kwpBlockSessionActive = false;
      clearRxRing();
      Serial.println("Android клиент подключён по Wi-Fi!");
    }
  }

  if (tcpClient && tcpClient.connected()) {
    handleIncomingTcpCommands();
    if (!kwpBlockSessionActive) {
      forwardUsbRxToTcp();
    }
    if (!tcpClient.available() && rxHead == rxTail && pushedBackByte < 0) {
      delay(1);
    }
  } else if (tcpClient) {
    tcpClient.stop();
    kwpBlockSessionActive = false;
    if (usbDeviceReady) kklSetBreak(false);
    Serial.println("Android клиент отключён.");
    delay(1);
  } else {
    kwpBlockSessionActive = false;
    delay(1);
  }
}
`
  },
  {
    path: 'esp32/schematic.svg',
    filename: 'schematic.svg',
    language: 'xml',
    description: 'Векторная схема подключения ESP32-S3 к USB KKL кабелю, питанию 12В->5В и OBD-II VW Vento',
    content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 770" width="1160" height="770" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace">
  <defs>
    <marker id="arrowBlue" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
      <polygon points="0 0, 10 3.5, 0 7" fill="#38BDF8" />
    </marker>
    <marker id="arrowGreen" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
      <polygon points="0 0, 10 3.5, 0 7" fill="#10B981" />
    </marker>
    <marker id="arrowAmber" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
      <polygon points="0 0, 10 3.5, 0 7" fill="#F59E0B" />
    </marker>
    <marker id="arrowRed" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
      <polygon points="0 0, 10 3.5, 0 7" fill="#EF4444" />
    </marker>
  </defs>

  <!-- Background -->
  <rect width="1160" height="770" fill="#090D16" rx="12" />
  <rect x="16" y="16" width="1128" height="738" fill="none" stroke="#1E293B" stroke-width="2" rx="10" />

  <!-- Title -->
  <text x="580" y="50" text-anchor="middle" fill="#38BDF8" font-size="20" font-weight="bold">СХЕМА ПОДКЛЮЧЕНИЯ: ESP32-S3 SUPERMINI WI-FI ↔ USB KKL ↔ VW VENTO 1995</text>
  <text x="580" y="72" text-anchor="middle" fill="#94A3B8" font-size="13">Единый порт USB-C (GPIO19 D- / GPIO20 D+) • Инжекция +5В на USB VBUS • Точка доступа VENTO-KKL-WIFI (192.168.4.1:3333)</text>

  <!-- BLOCK 1: PHONE / HEAD UNIT -->
  <rect x="38" y="105" width="235" height="235" rx="12" fill="#0F172A" stroke="#38BDF8" stroke-width="2" />
  <text x="155" y="135" text-anchor="middle" fill="#38BDF8" font-size="14" font-weight="bold">ANDROID / МАГНИТОЛА 7"</text>
  <text x="155" y="156" text-anchor="middle" fill="#CBD5E1" font-size="12">Приложение:</text>
  <text x="155" y="175" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="bold">Vento Diagnostic</text>
  <rect x="54" y="192" width="203" height="88" rx="8" fill="#1E293B" stroke="#334155" />
  <text x="155" y="213" text-anchor="middle" fill="#2DD4BF" font-size="12" font-weight="bold">⚙ Настройки → WI-FI (ESP32)</text>
  <text x="155" y="234" text-anchor="middle" fill="#E2E8F0" font-size="11">SSID: VENTO-KKL-WIFI</text>
  <text x="155" y="252" text-anchor="middle" fill="#E2E8F0" font-size="11">Пароль: ventokkl</text>
  <text x="155" y="270" text-anchor="middle" fill="#38BDF8" font-size="11">TCP: 192.168.4.1 : 3333</text>
  <text x="155" y="316" text-anchor="middle" fill="#94A3B8" font-size="11">Протокол KWP1281 поверх TCP</text>

  <!-- WIFI LINK -->
  <line x1="277" y1="220" x2="365" y2="220" stroke="#38BDF8" stroke-width="3" stroke-dasharray="6,5" marker-end="url(#arrowBlue)" />
  <text x="321" y="205" text-anchor="middle" fill="#38BDF8" font-size="12" font-weight="bold">Wi-Fi</text>
  <text x="321" y="241" text-anchor="middle" fill="#94A3B8" font-size="11">2.4 ГГц</text>

  <!-- BLOCK 2: ESP32-S3 SUPERMINI -->
  <rect x="372" y="100" width="318" height="315" rx="12" fill="#0F172A" stroke="#10B981" stroke-width="2" />
  <text x="531" y="128" text-anchor="middle" fill="#10B981" font-size="16" font-weight="bold">ESP32-S3 SUPERMINI</text>
  <text x="531" y="147" text-anchor="middle" fill="#94A3B8" font-size="11">4MB Flash • 1 порт USB-C (GPIO19/20)</text>

  <!-- SuperMini Board Representation -->
  <rect x="392" y="162" width="278" height="170" rx="8" fill="#1E293B" stroke="#334155" />
  <rect x="478" y="156" width="106" height="22" rx="4" fill="#334155" stroke="#64748B" />
  <text x="531" y="171" text-anchor="middle" fill="#F8FAFC" font-size="11" font-weight="bold">USB-C (OTG)</text>

  <text x="410" y="202" fill="#FACC15" font-size="11" font-weight="bold">Кнопки: [BOOT] + [RST]</text>
  <text x="410" y="218" fill="#94A3B8" font-size="10">Зажать BOOT → нажать RST для прошивки</text>

  <line x1="406" y1="229" x2="656" y2="229" stroke="#334155" stroke-width="1" />

  <text x="410" y="248" fill="#FCA5A5" font-size="11" font-weight="bold">Пин 5V</text>
  <text x="654" y="248" text-anchor="end" fill="#FCA5A5" font-size="10">Вход +5В (ток наружу НЕ идёт!)</text>

  <text x="410" y="268" fill="#94A3B8" font-size="11" font-weight="bold">Пин GND</text>
  <text x="654" y="268" text-anchor="end" fill="#94A3B8" font-size="10">Общий минус питания</text>

  <text x="410" y="288" fill="#38BDF8" font-size="11" font-weight="bold">GPIO43 / 44</text>
  <text x="654" y="288" text-anchor="end" fill="#94A3B8" font-size="10">UART0 TX/RX (отладка 115200)</text>

  <text x="410" y="314" fill="#86EFAC" font-size="10" font-weight="bold">ВАЖНО: GPIO19 (D-) и GPIO20 (D+)</text>
  <text x="410" y="327" fill="#CBD5E1" font-size="10">разведены ТОЛЬКО в порт USB-C!</text>

  <text x="531" y="356" text-anchor="middle" fill="#FACC15" font-size="11" font-weight="bold">Arduino: USB CDC On Boot = Disabled</text>
  <text x="531" y="375" text-anchor="middle" fill="#CBD5E1" font-size="11">Flash: 4MB (32Mb) • PSRAM: Disabled</text>
  <text x="531" y="394" text-anchor="middle" fill="#94A3B8" font-size="11">5-бод init 200.0 мс/бит (esp_timer)</text>

  <!-- USB-C OTG + VBUS LINK -> KKL -->
  <line x1="690" y1="196" x2="778" y2="196" stroke="#EF4444" stroke-width="3" />
  <line x1="690" y1="226" x2="778" y2="226" stroke="#E2E8F0" stroke-width="3" />
  <line x1="690" y1="256" x2="778" y2="256" stroke="#22C55E" stroke-width="3" />
  <line x1="690" y1="286" x2="778" y2="286" stroke="#64748B" stroke-width="3" />
  <text x="734" y="182" text-anchor="middle" fill="#CBD5E1" font-size="11" font-weight="bold">USB-C OTG</text>
  <text x="734" y="306" text-anchor="middle" fill="#FCA5A5" font-size="10" font-weight="bold">+5V VBUS</text>

  <!-- BLOCK 3: USB KKL ADAPTER -->
  <rect x="780" y="115" width="342" height="250" rx="12" fill="#0F172A" stroke="#F59E0B" stroke-width="2" />
  <text x="951" y="145" text-anchor="middle" fill="#F59E0B" font-size="15" font-weight="bold">КАБЕЛЬ USB KKL 409.1</text>
  <text x="951" y="165" text-anchor="middle" fill="#CBD5E1" font-size="12">Гнездо USB-A (через OTG Y-кабель / переходник)</text>

  <rect x="800" y="180" width="302" height="114" rx="8" fill="#1E293B" stroke="#334155" />
  <text x="816" y="204" fill="#FCA5A5" font-size="12">Pin 1 (+5V VBUS)</text>
  <text x="1086" y="204" text-anchor="end" fill="#FCA5A5" font-size="11">от +5В (Y-кабель / DC-DC)</text>
  <text x="816" y="230" fill="#F8FAFC" font-size="12">Pin 2 (D- Белый)</text>
  <text x="1086" y="230" text-anchor="end" fill="#94A3B8" font-size="11">к USB-C D- (GPIO19)</text>
  <text x="816" y="256" fill="#86EFAC" font-size="12">Pin 3 (D+ Зелёный)</text>
  <text x="1086" y="256" text-anchor="end" fill="#94A3B8" font-size="11">к USB-C D+ (GPIO20)</text>
  <text x="816" y="282" fill="#94A3B8" font-size="12">Pin 4 (GND Чёрный)</text>
  <text x="1086" y="282" text-anchor="end" fill="#94A3B8" font-size="11">Общая земля</text>

  <text x="951" y="322" text-anchor="middle" fill="#38BDF8" font-size="11" font-weight="bold">Чипы: FTDI FT232 (0x0403) • CH340 • CP2102</text>
  <text x="951" y="343" text-anchor="middle" fill="#94A3B8" font-size="11">Преобразователь 5В UART ↔ 12В K-Line</text>

  <!-- BLOCK 4: POWER DC-DC 12V -> 5V -->
  <rect x="372" y="470" width="318" height="245" rx="12" fill="#0F172A" stroke="#EC4899" stroke-width="2" />
  <text x="531" y="500" text-anchor="middle" fill="#F472B6" font-size="15" font-weight="bold">ПИТАНИЕ 5В (ДЛЯ OTG И ПЛАТЫ)</text>
  <text x="531" y="520" text-anchor="middle" fill="#CBD5E1" font-size="12">Y-кабель от 5В ИЛИ DC-DC 12В→5.0В</text>

  <rect x="392" y="536" width="278" height="122" rx="8" fill="#1E293B" stroke="#334155" />
  <text x="531" y="560" text-anchor="middle" fill="#FDE047" font-size="12" font-weight="bold">ЗАЩИТНЫЙ ДИОД НА SUPERMINI!</text>
  <text x="531" y="582" text-anchor="middle" fill="#E2E8F0" font-size="11">Пин 5V НЕ подаёт питание в порт USB-C.</text>
  <text x="531" y="602" text-anchor="middle" fill="#86EFAC" font-size="11">Вариант А: USB-C OTG Y-кабель (без пайки)</text>
  <text x="531" y="620" text-anchor="middle" fill="#CBD5E1" font-size="11">питает одновременно и плату, и KKL!</text>
  <text x="531" y="642" text-anchor="middle" fill="#FCA5A5" font-size="11">Вариант Б: +5.0В с DC-DC подать на 5V И VBUS</text>
  <text x="531" y="688" text-anchor="middle" fill="#94A3B8" font-size="11">Потребление с KKL кабелем: ~180–250 мА</text>

  <!-- POWER LINE FROM DC-DC TO ESP32 5V/GND & USB VBUS -->
  <line x1="470" y1="470" x2="470" y2="420" stroke="#EF4444" stroke-width="3" marker-end="url(#arrowRed)" />
  <line x1="590" y1="470" x2="590" y2="420" stroke="#64748B" stroke-width="3" />
  <text x="435" y="450" text-anchor="middle" fill="#FCA5A5" font-size="11" font-weight="bold">+5.0В</text>
  <text x="625" y="450" text-anchor="middle" fill="#94A3B8" font-size="11">GND</text>

  <!-- Power feed line to KKL VBUS -->
  <path d="M 690 545 L 734 545 L 734 196" fill="none" stroke="#EF4444" stroke-width="2" stroke-dasharray="5,4" />
  <text x="734" y="410" text-anchor="middle" fill="#FCA5A5" font-size="10" transform="rotate(-90 734 410)">Питание +5В на VBUS KKL</text>

  <!-- BLOCK 5: CAR OBD-II -->
  <rect x="780" y="470" width="342" height="245" rx="12" fill="#0F172A" stroke="#A78BFA" stroke-width="2" />
  <text x="951" y="500" text-anchor="middle" fill="#A78BFA" font-size="15" font-weight="bold">VW VENTO 1995 (OBD-II / 2x2)</text>
  <text x="951" y="520" text-anchor="middle" fill="#CBD5E1" font-size="12">ЭБУ 1.8 ADZ (0x01) + Иммобилайзер (0x25)</text>

  <rect x="800" y="536" width="302" height="122" rx="8" fill="#1E293B" stroke="#334155" />
  <text x="816" y="562" fill="#38BDF8" font-size="12" font-weight="bold">Pin 7 (K-Line)</text>
  <text x="1086" y="562" text-anchor="end" fill="#CBD5E1" font-size="11">серо-белый (KWP1281)</text>
  <text x="816" y="588" fill="#FCA5A5" font-size="12" font-weight="bold">Pin 16 (+12В)</text>
  <text x="1086" y="588" text-anchor="end" fill="#CBD5E1" font-size="11">к KKL + вход DC-DC</text>
  <text x="816" y="614" fill="#94A3B8" font-size="12" font-weight="bold">Pin 4, 5 (GND)</text>
  <text x="1086" y="614" text-anchor="end" fill="#CBD5E1" font-size="11">масса авто и DC-DC</text>
  <text x="816" y="642" fill="#64748B" font-size="11">2x2: Белая (K), Чёрная (+12В / -GND)</text>

  <text x="951" y="688" text-anchor="middle" fill="#10B981" font-size="11" font-weight="bold">Скорость: 5 бод старт → 9600 бод 8N1</text>

  <!-- KKL -> OBD-II CONNECTION -->
  <line x1="951" y1="365" x2="951" y2="464" stroke="#A78BFA" stroke-width="3" marker-end="url(#arrowGreen)" />
  <text x="1025" y="420" text-anchor="middle" fill="#A78BFA" font-size="12" font-weight="bold">OBD-II Вилка</text>

  <!-- OBD-II 12V -> DC-DC POWER -->
  <line x1="780" y1="590" x2="696" y2="590" stroke="#F59E0B" stroke-width="3" marker-end="url(#arrowAmber)" />
  <text x="738" y="576" text-anchor="middle" fill="#FDE047" font-size="11" font-weight="bold">+12V / GND</text>

  <!-- ASSEMBLY NOTES BOX BOTTOM LEFT -->
  <rect x="38" y="365" width="305" height="350" rx="12" fill="#0F172A" stroke="#334155" stroke-width="2" />
  <text x="190" y="395" text-anchor="middle" fill="#38BDF8" font-size="14" font-weight="bold">ПРОШИВКА И СБОРКА SUPERMINI</text>

  <text x="54" y="425" fill="#10B981" font-size="12" font-weight="bold">1. Режим прошивки (Arduino IDE):</text>
  <text x="54" y="445" fill="#CBD5E1" font-size="11">• Зажать BOOT → нажать RST →</text>
  <text x="54" y="461" fill="#CBD5E1" font-size="11">  отпустить BOOT (появится COM)</text>
  <text x="54" y="479" fill="#FDE047" font-size="11">• USB CDC On Boot: Disabled</text>
  <text x="54" y="496" fill="#CBD5E1" font-size="11">• Flash: 4MB • PSRAM: Disabled</text>

  <line x1="54" y1="514" x2="326" y2="514" stroke="#1E293B" stroke-width="1.5" />

  <text x="54" y="540" fill="#38BDF8" font-size="12" font-weight="bold">2. Вариант А (OTG Y-кабель):</text>
  <text x="54" y="560" fill="#CBD5E1" font-size="11">• USB-C штекер → в SuperMini</text>
  <text x="54" y="577" fill="#CBD5E1" font-size="11">• Хвост питания → 5В (повербанк /</text>
  <text x="54" y="593" fill="#CBD5E1" font-size="11">  прикуриватель). Пайка не нужна!</text>

  <line x1="54" y1="612" x2="326" y2="612" stroke="#1E293B" stroke-width="1.5" />

  <text x="54" y="638" fill="#F59E0B" font-size="12" font-weight="bold">3. Вариант Б (DC-DC от OBD-II):</text>
  <text x="54" y="658" fill="#CBD5E1" font-size="11">• Настроить выход ровно на 5.00В</text>
  <text x="54" y="676" fill="#FCA5A5" font-size="11">• +5В подать на 5V пин И на</text>
  <text x="54" y="693" fill="#FCA5A5" font-size="11">  красный провод VBUS OTG-хвоста</text>
</svg>
`
  },
  {
    path: 'esp32/WIRING_AND_ASSEMBLY.md',
    filename: 'WIRING_AND_ASSEMBLY.md',
    language: 'markdown',
    description: 'Детальная распиновка, нюансы питания VBUS и 2 варианта сборки ESP32-S3 моста',
    content: `# Схема и детальная сборка ESP32-S3 SuperMini Wi-Fi ↔ USB KKL моста

Полное руководство по аппаратной сборке, питанию USB-шины и подключению к автомобилю **VW Vento 1995 (1.8 ADZ, Mono-Motronic 1.2.3 + Иммобилайзер 1H0 953 257)** на базе **ESP32-S3 SuperMini**.

> Графическая схема соединений: [\`schematic.svg\`](./schematic.svg).  
> Подробная методика прошивки Arduino IDE и распиновка SuperMini: [\`ESP32_S3_SUPERMINI_GUIDE.md\`](./ESP32_S3_SUPERMINI_GUIDE.md).

---

## 1. Список необходимых компонентов

| Компонент | Рекомендация / Модель | Назначение |
|---|---|---|
| **Микроконтроллер** | **ESP32-S3 SuperMini** *(основной вариант)* или другой ESP32-S3 | Встроенный **USB-OTG Host** (\`GPIO19\`/\`GPIO20\`) и Wi-Fi 2.4 ГГц |
| **Диагностический кабель** | **KKL VAG-COM 409.1 USB** (чипы **FT232RL**, **CH340** или **CP2102**) | Преобразователь USB ↔ K-Line 12В (KWP1281) |
| **Питание +5В** | Повербанк / USB-адаптер в прикуриватель **ЛИБО** модуль DC-DC \`12V → 5V\` (\`Mini360\` / \`LM2596\`) | Питание платы ESP32-S3 SuperMini и микросхемы FT232/CH340 (~200 мА) |
| **Подключение KKL к порту USB-C** | **USB-C OTG Y-кабель** с доп. питанием **ЛИБО** штекер USB-C OTG + розетка **USB-A Female** | На ESP32-S3 SuperMini линии \`GPIO19\`/\`GPIO20\` выведены **только в порт USB-C** |
| **Переходник 2x2 (если нужен)** | Кабель \`2x2 VAG → OBD-II 16-pin\` | Только для ранних Vento/Golf 3 без 16-пинового разъёма у пепельницы |

---

## 2. Критически важная особенность питания USB-OTG на ESP32-S3 SuperMini

На плате **ESP32-S3 SuperMini** установлен **один порт USB-C** и защитный диод на линии питания:
- Если подать \`+5В\` только на боковой контакт **\`5V\`** платы, диод **НЕ пропускает питание обратно наружу** в гнездо USB-C на подключённый KKL кабель!
- В результате светодиод на USB KKL кабеле (и чип FT232/CH340) **не получает +5В** и ESP32 не видит кабель.
- Кроме того, контакты **\`GPIO19 (D-)\`** и **\`GPIO20 (D+)\`** не выведены на боковые штырьки SuperMini — поэтому KKL подключается **через разъём USB-C** платы (либо подпаивается в разрыв кабеля USB-C OTG).

---

## 3. Вариант А: Сборка без пайки (USB-C OTG Y-разветвитель)

Оптимальный и самый надёжный способ для **ESP32-S3 SuperMini**:

\`\`\`text
[Повербанк / Прикуриватель 5В] ──(питание USB)──┐
                                                 ├──► [USB-C OTG Y-кабель] ──► Порт [USB-C] на ESP32-S3 SuperMini
[USB KKL кабель 409.1] ──────────(USB-A)─────────┘                                        │
                                                                                    Wi-Fi (192.168.4.1:3333)
                                                                                          ▼
                                                                              [Телефон / Магнитола 7"]
\`\`\`

1. Вставьте штекер **USB-C** от **OTG Y-кабеля с доп. питанием** в порт **USB-C** платы **ESP32-S3 SuperMini**.
2. В гнездо **USB-A** вставьте кабель KKL 409.1.
3. На вход питания Y-кабеля подайте +5В от прикуривателя или повербанка — одновременно запитаются и ESP32-S3 SuperMini, и USB-часть KKL кабеля.

---

## 4. Вариант Б: Компактная сборка с пайкой (питание прямо от авто 12В)

Удобно убрать всё в небольшой корпус рядом с OBD-II (никаких внешних зарядок не требуется):

### Таблица соединений

| Откуда | Контакт / Цвет | Куда подключать | Примечание |
|---|---|---|---|
| **USB-A Female** (розетка для KKL) | Pin 1 — **VBUS** (Красный) | Выход **\`+5.0V\`** DC-DC + пин **\`5V\`** SuperMini | Разрыв красного провода на OTG-хвосте! |
| **USB-A Female** (розетка для KKL) | Pin 2 — **D-** (Белый) | Через штекер **USB-C OTG** → в порт **USB-C** платы (\`GPIO19\`) | На боковых пинах SuperMini его нет |
| **USB-A Female** (розетка для KKL) | Pin 3 — **D+** (Зелёный) | Через штекер **USB-C OTG** → в порт **USB-C** платы (\`GPIO20\`) | На боковых пинах SuperMini его нет |
| **USB-A Female** (розетка для KKL) | Pin 4 — **GND** (Чёрный) | Пин **\`GND\`** на SuperMini + **\`GND\`** DC-DC | Общая земля |
| **DC-DC 12В→5В** (вход IN+) | \`+12V IN\` | **OBD-II Pin 16** (+12В АКБ, красно-белый) | Через предохранитель 0.5–1А |
| **DC-DC 12В→5В** (вход IN-) | \`GND IN\` | **OBD-II Pin 4 / 5** (масса, коричневый) | Общая масса автомобиля |
| **DC-DC 12В→5В** (выход OUT+) | \`+5.0V OUT\` | Пин **\`5V\`** на SuperMini + USB-A Pin 1 (\`VBUS\`) | Выставить ровно \`5.00V\` мультиметром! |

> **Внимание при настройке DC-DC (\`Mini360\` / \`LM2596\`)**:
> Перед подключением к ESP32-S3 SuperMini подайте 12В на вход DC-DC и подстроечным резистором выставьте на выходе ровно **5.00 В** (допустимо \`4.85–5.10 В\`). Никогда не подавайте 5В на пин **\`3V3\`** — это выведет ESP32 из строя!

---

## 5. Проверка распиновки OBD-II / 2x2 на VW Vento 1995

- **Разъём OBD-II (16 pin)** — справа от пепельницы под заглушкой:
  - **Pin 4, 5**: \`GND\` (масса)
  - **Pin 7**: \`K-Line\` (диагностика ЭБУ \`0x01\` и Иммобилайзера \`0x25\`)
  - **Pin 16**: \`+12V\` (постоянное питание АКБ)
- **Разъём 2x2** (на ранних выпусках около регуляторов печки):
  - **Чёрная фишка**: \`-\` (GND) и \`+\` (+12V)
  - **Белая фишка**: \`K\` (K-Line → Pin 7 OBD-II) и \`L\` (на 1.8 ADZ обычно не используется)
`
  },
  {
    path: 'esp32/README.md',
    filename: 'esp32/README.md',
    language: 'markdown',
    description: 'Инструкция по прошивке и подключению ESP32-S3 Wi-Fi моста к KKL кабелю',
    content: `# ESP32-S3 SuperMini Wi-Fi ↔ USB KKL Мост для Vento Diagnostic

Готовая прошивка, электрическая схема и пошаговая инструкция по прошивке и сборке беспроводного диагностического адаптера на плате **ESP32-S3 SuperMini + USB KKL 409.1** для автомобиля **VW Vento 1995 1.8 ADZ (Bosch Mono-Motronic 1.2.3 + Иммобилайзер 1H0 953 257)**.

## Состав папки \`esp32/\`

- [\`ESP32_S3_SUPERMINI_GUIDE.md\`](./ESP32_S3_SUPERMINI_GUIDE.md) — **полное руководство для ESP32-S3 SuperMini**: распиновка, детальная методика прошивки (\`BOOT+RST\`, настройки Arduino IDE), схемы подключения и поиск неисправностей.
- [\`esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino\`](./esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino) — прошивка для ESP32-S3 SuperMini (встроенный USB Host OTG, поддержка **FTDI FT232**, **CH340** и **CP2102**, микросекундный 5-бод старт \`200.0 мс/бит\`, Wi-Fi точка доступа \`192.168.4.1:3333\`).
- [\`schematic.svg\`](./schematic.svg) — векторная схема подключения ESP32-S3 SuperMini (порт USB-C OTG, инжекция +5В VBUS, DC-DC \`12В→5В\`, OBD-II и Android/магнитола 7").
- [\`WIRING_AND_ASSEMBLY.md\`](./WIRING_AND_ASSEMBLY.md) — краткая памятка по вариантам сборки.

---

## Быстрый старт для ESP32-S3 SuperMini

1. **Прошивка в Arduino IDE 2.x**:
   - Установите пакет плат **esp32** от Espressif Systems (\`2.0.14+\` или \`3.x\`).
   - Откройте \`esp32/esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino\`.
   - Зажмите **\`BOOT\`**, нажмите и отпустите **\`RST\`**, отпустите **\`BOOT\`** — плата появится как COM-порт.
   - Настройки **Tools (Инструменты)**:
     - **Board**: \`ESP32S3 Dev Module\`
     - **USB Mode**: \`Hardware CDC and JTAG\`
     - **USB CDC On Boot**: **\`Disabled\`** *(обязательно!)*
     - **Flash Size**: **\`4MB (32Mb)\`**
     - **Flash Mode**: \`QIO 80MHz\` (или \`DIO 80MHz\`)
     - **PSRAM**: **\`Disabled\`**
   - Нажмите **Upload**, после загрузки нажмите **\`RST\`** на плате.
   - *Либо скачайте готовые \`.bin\` из GitHub Actions* (артефакт \`esp32-s3-supermini-kkl-bin\`: \`*.merged.bin\` по адресу \`0x0\` или раздельные \`bootloader\`/\`partitions\`/\`ino.bin\`).

2. **Подключение USB KKL кабеля**:
   - На ESP32-S3 SuperMini контакты \`GPIO19\`/\`GPIO20\` выведены **только в порт USB-C**, а диод защиты не пропускает питание \`+5В\` с пина \`5V\` обратно в гнездо USB-C.
   - Поэтому подключайте KKL кабель либо через **USB-C OTG Y-кабель с доп. питанием +5В** (без пайки), либо через короткий OTG-переходник с подачей \`+5.0В\` от DC-DC (\`12В → 5В\`) одновременно на пин \`5V\` платы и на контакт \`+5V (VBUS)\` кабеля KKL.

3. **Подключение в Vento Diagnostic**:
   - Подключитесь к Wi-Fi сети **\`VENTO-KKL-WIFI\`** (пароль: **\`ventokkl\`**).
   - В приложении нажмите на иконку **шестерёнки (⚙)** вверху справа → выберите **\`WI-FI (ESP32)\`** (\`192.168.4.1 : 3333\`) → **\`СОХРАНИТЬ\`**.
   - Выберите блок **\`ДВИГАТЕЛЬ (01)\`** или **\`ИММОБИЛАЙЗЕР (25)\`** и нажмите **\`ПОДКЛЮЧИТЬ ЭБУ\`**.

Подробная инструкция и все схемы приведены в [\`ESP32_S3_SUPERMINI_GUIDE.md\`](./ESP32_S3_SUPERMINI_GUIDE.md).
`
  },
  {
    path: 'README.md',
    filename: 'README.md',
    language: 'markdown',
    description: 'Пошаговое руководство по автоматической сборке APK и прошивки ESP32 (.bin) через GitHub Actions',
    content: `# VAG KW1281 Android Diagnostic App
### Для VW Vento 1995 1.8 ADZ / Mono-Motronic 1.2.3 (3A0 907 311)

## 🚀 Как собрать APK и прошивку ESP32-S3 (.bin) на GitHub:
1. **Создайте репозиторий на GitHub**:
   - Нажмите **New repository** (например, с именем \`kw1281-vento-android\`).
2. **Загрузите файлы проекта**:
   - Распакуйте скачанный из этого приложения ZIP-архив.
   - Загрузите все папки и файлы (включая папку \`.github/\`) в репозиторий через Git или кнопку **Add file -> Upload files**.
3. **Автоматический запуск сборки**:
   - Перейдите во вкладку **Actions** в репозитории на GitHub.
   - Воркфлоу **"Build Android APK & ESP32-S3 Firmware (KW1281 Diag)"** запустится автоматически (соберёт одновременно и Android APK, и \`.bin\` для ESP32-S3 SuperMini).
   - Также вы можете в любой момент нажать кнопку **"Run workflow"** вручную.
4. **Скачивание готовых файлов**:
   - Через 1–2 минуты сборка завершится с зелёной отметкой ✅.
   - Нажмите на название завершённого запуска во вкладке Actions и прокрутите вниз к блоку **Artifacts**:
     - **\`vento-kw1281-debug.apk\`** — прямая ссылка на установочный \`.apk\` для телефона / 7" магнитолы.
     - **\`esp32_kkl_wifi_bridge.ino.merged.bin\`** — прямая ссылка на единый \`.bin\` файл для прошивки ESP32-S3 SuperMini с адреса \`0x0\`.
     - **\`esp32-s3-supermini-kkl-bin\`** — полный архив с раздельными файлами (\`bootloader.bin\`, \`partitions.bin\`, \`ino.bin\`, \`merged.bin\` и \`FLASH_INFO.txt\`).

## 📱 Подключение к автомобилю VW Vento 1995:
1. Вставьте адаптер KKL USB FT232 в диагностический разъём автомобиля (OBD-II или переходник 2x2).
2. Подключите адаптер к телефону через переходник USB-OTG.
3. Включите зажигание (заводить мотор не обязательно).
4. Подтвердите доступ к USB в появившемся окне Android.
5. Нажмите «Подключить к ЭБУ».
`
  },
  {
    path: 'app/src/main/res/layout/dialog_settings.xml',
    filename: 'dialog_settings.xml',
    language: 'xml',
    description: 'Подменю настроек подключения (USB/Wi-Fi ESP32) и режима экрана (телефон / 7" автомагнитола)',
    content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="#090D16"
    android:padding="12dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="10dp">

        <TextView
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:text="НАСТРОЙКИ ПОДКЛЮЧЕНИЯ И ЭКРАНА"
            android:textColor="#38BDF8"
            android:textSize="15sp"
            android:textStyle="bold"
            android:typeface="monospace" />
    </LinearLayout>

    <ScrollView
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:layout_marginBottom="10dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="vertical">

            <!-- Section 1: Transport Mode -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:background="#0F172A"
                android:padding="12dp"
                android:layout_marginBottom="10dp">

                <TextView
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="1. СПОСОБ ПОДКЛЮЧЕНИЯ К АВТО"
                    android:textColor="#E2E8F0"
                    android:textSize="12sp"
                    android:textStyle="bold"
                    android:layout_marginBottom="8dp" />

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginBottom="8dp">

                    <Button
                        android:id="@+id/btnSetUsb"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="USB OTG КАБЕЛЬ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#0F766E"
                        android:textColor="#FFFFFF" />

                    <Button
                        android:id="@+id/btnSetWifi"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="WI-FI (ESP32)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#334155"
                        android:textColor="#94A3B8" />
                </LinearLayout>

                <TextView
                    android:id="@+id/tvSetTransportHint"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Прямое подключение USB KKL кабеля (FT232/CH340) к телефону или автомагнитоле."
                    android:textColor="#94A3B8"
                    android:textSize="11sp"
                    android:layout_marginBottom="6dp" />

                <LinearLayout
                    android:id="@+id/layoutSetWifiFields"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="vertical"
                    android:background="#1E293B"
                    android:padding="10dp"
                    android:visibility="gone">

                    <TextView
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:text="Сеть ESP32-S3: VENTO-KKL-WIFI (пароль: ventokkl)"
                        android:textColor="#38BDF8"
                        android:textSize="11sp"
                        android:textStyle="bold"
                        android:layout_marginBottom="8dp" />

                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:baselineAligned="false"
                        android:gravity="center_vertical">

                        <TextView
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="IP:"
                            android:textColor="#CBD5E1"
                            android:textSize="12sp"
                            android:textStyle="bold"
                            android:layout_marginEnd="6dp" />

                        <EditText
                            android:id="@+id/etSetWifiHost"
                            android:layout_width="0dp"
                            android:layout_height="44dp"
                            android:layout_weight="1"
                            android:background="#0F172A"
                            android:paddingStart="10dp"
                            android:paddingEnd="10dp"
                            android:text="192.168.4.1"
                            android:hint="192.168.4.1"
                            android:textColor="#FFFFFF"
                            android:textColorHint="#64748B"
                            android:textSize="13sp"
                            android:typeface="monospace"
                            android:inputType="textUri"
                            android:maxLines="1"
                            android:layout_marginEnd="8dp" />

                        <TextView
                            android:layout_width="wrap_content"
                            android:layout_height="wrap_content"
                            android:text="Порт:"
                            android:textColor="#CBD5E1"
                            android:textSize="12sp"
                            android:textStyle="bold"
                            android:layout_marginEnd="6dp" />

                        <EditText
                            android:id="@+id/etSetWifiPort"
                            android:layout_width="82dp"
                            android:layout_height="44dp"
                            android:background="#0F172A"
                            android:gravity="center"
                            android:text="3333"
                            android:hint="3333"
                            android:textColor="#38BDF8"
                            android:textColorHint="#64748B"
                            android:textSize="13sp"
                            android:typeface="monospace"
                            android:inputType="number"
                            android:maxLength="5"
                            android:maxLines="1" />
                    </LinearLayout>
                </LinearLayout>
            </LinearLayout>

            <!-- Section 2: Screen Orientation & Car Head Unit Mode -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:background="#0F172A"
                android:padding="12dp">

                <TextView
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="2. РЕЖИМ ЭКРАНА (ТЕЛЕФОН / АВТОМАГНИТОЛА 7&quot;)"
                    android:textColor="#E2E8F0"
                    android:textSize="12sp"
                    android:textStyle="bold"
                    android:layout_marginBottom="8dp" />

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginBottom="8dp">

                    <Button
                        android:id="@+id/btnOrientAuto"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="3dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="4dp"
                        android:paddingEnd="4dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:breakStrategy="simple"
                        android:hyphenationFrequency="none"
                        android:maxLines="2"
                        android:text="АВТО\\n(ПО ЭКРАНУ)"
                        android:textSize="11sp"
                        android:textStyle="bold"
                        android:backgroundTint="#0284C7"
                        android:textColor="#FFFFFF" />

                    <Button
                        android:id="@+id/btnOrientLandscape"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="3dp"
                        android:layout_marginEnd="3dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="4dp"
                        android:paddingEnd="4dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:breakStrategy="simple"
                        android:hyphenationFrequency="none"
                        android:maxLines="2"
                        android:text="МАГНИТОЛА\\n7&quot; (ГОР.)"
                        android:textSize="11sp"
                        android:textStyle="bold"
                        android:backgroundTint="#334155"
                        android:textColor="#94A3B8" />

                    <Button
                        android:id="@+id/btnOrientPortrait"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="3dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="4dp"
                        android:paddingEnd="4dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:breakStrategy="simple"
                        android:hyphenationFrequency="none"
                        android:maxLines="2"
                        android:text="ТЕЛЕФОН\\n(ВЕРТ.)"
                        android:textSize="11sp"
                        android:textStyle="bold"
                        android:backgroundTint="#334155"
                        android:textColor="#94A3B8" />
                </LinearLayout>

                <TextView
                    android:id="@+id/tvOrientHint"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Авто: смартфон фиксируется вертикально, 7&quot; автомагнитола — горизонтально с двухколоночным экраном."
                    android:textColor="#94A3B8"
                    android:textSize="11sp"
                    android:layout_marginBottom="10dp" />

                <CheckBox
                    android:id="@+id/cbKeepScreenOn"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Не отключать экран во время диагностики"
                    android:textColor="#F1F5F9"
                    android:textSize="12sp"
                    android:checked="true" />
            </LinearLayout>
        </LinearLayout>
    </ScrollView>

    <!-- Footer Buttons -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:baselineAligned="false">

        <Button
            android:id="@+id/btnSettingsCancel"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginEnd="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="ОТМЕНА"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#334155"
            android:textColor="#E2E8F0" />

        <Button
            android:id="@+id/btnSettingsSave"
            android:layout_width="0dp"
            android:layout_height="54dp"
            android:layout_weight="1"
            android:layout_marginStart="4dp"
            android:minHeight="0dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="6dp"
            android:paddingEnd="6dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:gravity="center"
            android:textAlignment="center"
            android:letterSpacing="0.02"
            android:maxLines="2"
            android:text="СОХРАНИТЬ"
            android:textSize="12sp"
            android:textStyle="bold"
            android:backgroundTint="#10B981"
            android:textColor="#FFFFFF" />
    </LinearLayout>
</LinearLayout>
`
  },
  {
    path: 'app/src/main/res/layout-land/activity_main.xml',
    filename: 'layout-land/activity_main.xml',
    language: 'xml',
    description: 'Двухколоночная альбомная разметка главного экрана для 7" Android автомагнитол',
    content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="#090D16"
    android:padding="10dp">

    <!-- Compact Top Header for 7" Head Unit / Landscape -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:layout_marginBottom="8dp">

        <ImageView
            android:layout_width="38dp"
            android:layout_height="38dp"
            android:src="@drawable/ic_launcher"
            android:layout_marginEnd="10dp"
            android:contentDescription="VW Vento" />

        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:orientation="vertical">

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="VENTO DIAGNOSTIC"
                android:textColor="#38BDF8"
                android:textSize="17sp"
                android:textStyle="bold"
                android:typeface="monospace" />

            <TextView
                android:id="@+id/tvSubtitle"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="VW Vento 1995 1.8 ADZ • KWP1281"
                android:textColor="#94A3B8"
                android:textSize="11sp" />
        </LinearLayout>

        <TextView
            android:id="@+id/tvTransportBadge"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:layout_marginEnd="6dp"
            android:text="USB OTG"
            android:textColor="#2DD4BF"
            android:background="#0F172A"
            android:paddingStart="9dp"
            android:paddingEnd="9dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:textSize="11sp"
            android:textStyle="bold"
            android:typeface="monospace" />

        <TextView
            android:id="@+id/tvBaudBadge"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="9600 бод"
            android:textColor="#38BDF8"
            android:background="#1E293B"
            android:paddingStart="9dp"
            android:paddingEnd="9dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:textSize="11sp"
            android:textStyle="bold"
            android:typeface="monospace" />

        <ImageButton
            android:id="@+id/btnOpenSettings"
            android:layout_width="36dp"
            android:layout_height="36dp"
            android:layout_marginStart="6dp"
            android:background="@drawable/bg_icon_button"
            android:src="@drawable/ic_settings_gear"
            android:padding="7dp"
            android:scaleType="fitCenter"
            android:contentDescription="Настройки" />
    </LinearLayout>

    <!-- 2-Column Body: Left Control Pad + Right Status & Diagnostic Results -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="horizontal"
        android:baselineAligned="false">

        <!-- Left Column: Scrollable ECU Tabs & Action Buttons -->
        <ScrollView
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1.02"
            android:layout_marginEnd="8dp"
            android:fillViewport="true">

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical">

                <!-- ECU Module Switcher Tabs -->
                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginBottom="6dp">

                    <Button
                        android:id="@+id/btnTabEngine"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="4dp"
                        android:paddingEnd="4dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:breakStrategy="simple"
                        android:hyphenationFrequency="none"
                        android:maxLines="2"
                        android:text="ДВИГАТЕЛЬ (01)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#0284C7"
                        android:textColor="#FFFFFF" />

                    <Button
                        android:id="@+id/btnTabImmo"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="4dp"
                        android:paddingEnd="4dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:breakStrategy="simple"
                        android:hyphenationFrequency="none"
                        android:maxLines="2"
                        android:text="ИММОБИЛАЙЗЕР (25)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#334155"
                        android:textColor="#94A3B8" />
                </LinearLayout>

                <!-- Row 1: Connect ECU -->
                <Button
                    android:id="@+id/btnConnectEcu"
                    android:layout_width="match_parent"
                    android:layout_height="54dp"
                    android:layout_marginBottom="6dp"
                    android:minHeight="0dp"
                    android:insetTop="0dp"
                    android:insetBottom="0dp"
                    android:paddingStart="6dp"
                    android:paddingEnd="6dp"
                    android:paddingTop="4dp"
                    android:paddingBottom="4dp"
                    android:gravity="center"
                    android:textAlignment="center"
                    android:letterSpacing="0.02"
                    android:maxLines="2"
                    android:text="ПОДКЛЮЧИТЬ ЭБУ"
                    android:textSize="12sp"
                    android:textStyle="bold"
                    android:backgroundTint="#10B981"
                    android:textColor="#FFFFFF" />

                <!-- Row 2: DTC Faults -->
                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginBottom="6dp">

                    <Button
                        android:id="@+id/btnReadFaults"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="ОШИБКИ (07)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#F59E0B"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />

                    <Button
                        android:id="@+id/btnClearFaults"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="СТЕРЕТЬ (05)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#EF4444"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />
                </LinearLayout>

                <!-- Row 3: Live Data & Actuator Test -->
                <LinearLayout
                    android:id="@+id/rowEngineDiagnostics"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginBottom="6dp">

                    <Button
                        android:id="@+id/btnMeasuring"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="ИЗМЕРЕНИЯ (08)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#8B5CF6"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />

                    <Button
                        android:id="@+id/btnActuatorStart"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="ИСПОЛНИТЕЛИ (04)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#7C3AED"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />
                </LinearLayout>

                <!-- Row 4: Basic Settings & Adaptation -->
                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginBottom="6dp">

                    <Button
                        android:id="@+id/btnBasicSettings"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="БАЗОВЫЕ (УОЗ 6°)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#0D9488"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />

                    <Button
                        android:id="@+id/btnAdaptationOpen"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="АДАПТАЦИЯ (10)"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#2563EB"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />
                </LinearLayout>

                <!-- Row 5: ECU Passport & Share Report -->
                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false">

                    <Button
                        android:id="@+id/btnEcuPassport"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="ПАСПОРТ ЭБУ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#475569"
                        android:textColor="#FFFFFF"
                        android:enabled="false" />

                    <Button
                        android:id="@+id/btnShareReport"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="КОПИРОВАТЬ ОТЧЁТ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#1E293B"
                        android:textColor="#38BDF8" />
                </LinearLayout>
            </LinearLayout>
        </ScrollView>

        <!-- Right Column: Status, Contextual Panels & Diagnostic Results -->
        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1.15"
            android:orientation="vertical">

            <!-- Status Card -->
            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:background="#1E293B"
                android:padding="9dp"
                android:layout_marginBottom="6dp">

                <TextView
                    android:id="@+id/tvStatus"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Статус: Ожидание подключения к ЭБУ"
                    android:textColor="#FFFFFF"
                    android:textSize="13sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/tvDeviceInfo"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Блок: Bosch Mono-Motronic 1.2.3 (3A0 907 311)"
                    android:textColor="#38BDF8"
                    android:textSize="11sp"
                    android:layout_marginTop="2dp" />
            </LinearLayout>

            <!-- Immobilizer Status Card -->
            <LinearLayout
                android:id="@+id/layoutImmoStatus"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:background="#0F172A"
                android:padding="9dp"
                android:layout_marginBottom="6dp"
                android:visibility="gone">

                <TextView
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="СОСТОЯНИЕ ИММОБИЛАЙЗЕРА (1H0 953 257):"
                    android:textColor="#38BDF8"
                    android:textSize="12sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/tvImmoKeyStatus"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="• Транспондер ключа: Ожидание опроса..."
                    android:textColor="#CBD5E1"
                    android:textSize="11sp"
                    android:layout_marginTop="2dp" />

                <TextView
                    android:id="@+id/tvImmoStartStatus"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="• Разрешение пуска двигателя: Не проверено"
                    android:textColor="#CBD5E1"
                    android:textSize="11sp"
                    android:layout_marginTop="2dp" />

                <TextView
                    android:id="@+id/tvImmoKeyCount"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="• Ключей обучено в памяти: ---"
                    android:textColor="#CBD5E1"
                    android:textSize="11sp"
                    android:layout_marginTop="2dp" />
            </LinearLayout>

            <!-- Actuator Test Controls Card -->
            <LinearLayout
                android:id="@+id/layoutActuatorTest"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:background="#1E1B4B"
                android:padding="9dp"
                android:layout_marginBottom="6dp"
                android:visibility="gone">

                <TextView
                    android:id="@+id/tvActuatorTitle"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="ТЕСТ ИСПОЛНИТЕЛЬНЫХ МЕХАНИЗМОВ (0x04)"
                    android:textColor="#A78BFA"
                    android:textSize="12sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/tvActuatorDesc"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Запуск теста..."
                    android:textColor="#FFFFFF"
                    android:textSize="12sp"
                    android:layout_marginTop="3dp" />

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false"
                    android:layout_marginTop="6dp">

                    <Button
                        android:id="@+id/btnActuatorNext"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="СЛЕДУЮЩИЙ ТЕСТ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#7C3AED"
                        android:textColor="#FFFFFF" />

                    <Button
                        android:id="@+id/btnActuatorStop"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="ЗАВЕРШИТЬ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#EF4444"
                        android:textColor="#FFFFFF" />
                </LinearLayout>
            </LinearLayout>

            <!-- Adaptation Controls Card -->
            <LinearLayout
                android:id="@+id/layoutAdaptation"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:background="#172554"
                android:padding="9dp"
                android:layout_marginBottom="6dp"
                android:visibility="gone">

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:gravity="center_vertical">

                    <TextView
                        android:layout_width="0dp"
                        android:layout_height="wrap_content"
                        android:layout_weight="1"
                        android:text="АДАПТАЦИЯ БЛОКА (KWP1281)"
                        android:textColor="#60A5FA"
                        android:textSize="12sp"
                        android:textStyle="bold" />

                    <Button
                        android:id="@+id/btnAdaptClose"
                        android:layout_width="wrap_content"
                        android:layout_height="34dp"
                        android:minHeight="0dp"
                        android:minWidth="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="12dp"
                        android:paddingEnd="12dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:maxLines="1"
                        android:text="Закрыть"
                        android:textSize="11sp"
                        android:backgroundTint="#1E293B"
                        android:textColor="#94A3B8" />
                </LinearLayout>

                <TextView
                    android:id="@+id/tvAdaptHint"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:text="Канал 00: сброс выученных адаптаций / привязка ЭБУ"
                    android:textColor="#CBD5E1"
                    android:textSize="11sp"
                    android:layout_marginTop="2dp"
                    android:layout_marginBottom="6dp" />

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:gravity="center_vertical"
                    android:layout_marginBottom="6dp">

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="40dp"
                        android:gravity="center"
                        android:background="#0F172A"
                        android:paddingStart="10dp"
                        android:paddingEnd="10dp"
                        android:text="Канал: 00"
                        android:textColor="#38BDF8"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:layout_marginEnd="8dp" />

                    <TextView
                        android:layout_width="wrap_content"
                        android:layout_height="wrap_content"
                        android:text="Значение:"
                        android:textColor="#FFFFFF"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:layout_marginEnd="6dp" />

                    <EditText
                        android:id="@+id/etAdaptValue"
                        android:layout_width="0dp"
                        android:layout_height="40dp"
                        android:layout_weight="1"
                        android:background="#0F172A"
                        android:text="0"
                        android:textColor="#10B981"
                        android:textSize="14sp"
                        android:textStyle="bold"
                        android:gravity="center"
                        android:inputType="number"
                        android:maxLength="5" />
                </LinearLayout>

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="horizontal"
                    android:baselineAligned="false">

                    <Button
                        android:id="@+id/btnAdaptRead"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginEnd="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="ЧИТАТЬ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#0284C7"
                        android:textColor="#FFFFFF" />

                    <Button
                        android:id="@+id/btnAdaptSave"
                        android:layout_width="0dp"
                        android:layout_height="54dp"
                        android:layout_weight="1"
                        android:layout_marginStart="4dp"
                        android:minHeight="0dp"
                        android:insetTop="0dp"
                        android:insetBottom="0dp"
                        android:paddingStart="6dp"
                        android:paddingEnd="6dp"
                        android:paddingTop="4dp"
                        android:paddingBottom="4dp"
                        android:gravity="center"
                        android:textAlignment="center"
                        android:letterSpacing="0.02"
                        android:maxLines="2"
                        android:text="СОХРАНИТЬ"
                        android:textSize="12sp"
                        android:textStyle="bold"
                        android:backgroundTint="#10B981"
                        android:textColor="#FFFFFF" />
                </LinearLayout>
            </LinearLayout>

            <!-- Diagnostic Results Display -->
            <ScrollView
                android:id="@+id/scrollViewResults"
                android:layout_width="match_parent"
                android:layout_height="0dp"
                android:layout_weight="1"
                android:background="#020617"
                android:padding="10dp">

                <TextView
                    android:id="@+id/tvResults"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:textColor="#F1F5F9"
                    android:textSize="12sp"
                    android:lineSpacingExtra="3dp"
                    android:text="Подключите USB KKL адаптер или выберите Wi-Fi (ESP32) по иконке шестерёнки вверху справа, включите зажигание и нажмите «ПОДКЛЮЧИТЬ ЭБУ»." />
            </ScrollView>
        </LinearLayout>
    </LinearLayout>

</LinearLayout>
`
  },
  {
    path: 'app/src/main/res/layout-land/dialog_measuring.xml',
    filename: 'layout-land/dialog_measuring.xml',
    language: 'xml',
    description: 'Альбомная разметка окна измерений и осциллограммы для 7" Android автомагнитол',
    content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="#090D16">

    <!-- Top Window Bar -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical"
        android:background="#0F172A"
        android:paddingStart="12dp"
        android:paddingEnd="10dp"
        android:paddingTop="6dp"
        android:paddingBottom="6dp">

        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"
            android:layout_marginEnd="8dp"
            android:orientation="horizontal"
            android:gravity="center_vertical">

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="ИЗМЕРЕНИЯ ЭБУ (08)"
                android:textColor="#38BDF8"
                android:textSize="14sp"
                android:maxLines="1"
                android:textStyle="bold"
                android:typeface="monospace"
                android:layout_marginEnd="12dp" />

            <TextView
                android:id="@+id/tvMeasStatus"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:maxLines="1"
                android:ellipsize="end"
                android:text="Подготовка опроса датчиков..."
                android:textColor="#94A3B8"
                android:textSize="12sp" />
        </LinearLayout>

        <Button
            android:id="@+id/btnToggleScope"
            android:layout_width="wrap_content"
            android:layout_height="40dp"
            android:layout_marginEnd="6dp"
            android:minHeight="0dp"
            android:minWidth="86dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="10dp"
            android:paddingEnd="10dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:maxLines="1"
            android:text="СКРЫТЬ"
            android:textSize="11sp"
            android:textStyle="bold"
            android:backgroundTint="#0284C7"
            android:textColor="#FFFFFF" />

        <Button
            android:id="@+id/btnCloseMeas"
            android:layout_width="wrap_content"
            android:layout_height="40dp"
            android:minHeight="0dp"
            android:minWidth="86dp"
            android:insetTop="0dp"
            android:insetBottom="0dp"
            android:paddingStart="10dp"
            android:paddingEnd="10dp"
            android:paddingTop="4dp"
            android:paddingBottom="4dp"
            android:maxLines="1"
            android:text="ЗАКРЫТЬ"
            android:textSize="11sp"
            android:textStyle="bold"
            android:backgroundTint="#DC2626"
            android:textColor="#FFFFFF" />
    </LinearLayout>

    <!-- 2-Column Body for 7" Head Unit: Left Full-Height Oscilloscope + Right Sensor Grid -->
    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="0dp"
        android:layout_weight="1"
        android:orientation="horizontal"
        android:baselineAligned="false">

        <!-- Left Pane: Full-Height Oscilloscope Panel -->
        <LinearLayout
            android:id="@+id/layoutOscilloscopePanel"
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1.15"
            android:orientation="vertical"
            android:background="#0B1120"
            android:padding="8dp">

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal"
                android:gravity="center_vertical"
                android:layout_marginBottom="4dp">

                <TextView
                    android:id="@+id/tvScopeCount"
                    android:layout_width="0dp"
                    android:layout_height="wrap_content"
                    android:layout_weight="1"
                    android:maxLines="1"
                    android:text="ОСЦИЛЛОГРАММА (2 кан.)"
                    android:textColor="#E2E8F0"
                    android:textSize="11sp"
                    android:textStyle="bold" />

                <Button
                    android:id="@+id/btnScopeWindow"
                    android:layout_width="wrap_content"
                    android:layout_height="34dp"
                    android:minHeight="0dp"
                    android:minWidth="52dp"
                    android:insetTop="0dp"
                    android:insetBottom="0dp"
                    android:paddingStart="8dp"
                    android:paddingEnd="8dp"
                    android:paddingTop="2dp"
                    android:paddingBottom="2dp"
                    android:maxLines="1"
                    android:layout_marginEnd="4dp"
                    android:text="30с"
                    android:textSize="10sp"
                    android:textStyle="bold"
                    android:backgroundTint="#1E293B"
                    android:textColor="#38BDF8" />

                <Button
                    android:id="@+id/btnScopePause"
                    android:layout_width="wrap_content"
                    android:layout_height="34dp"
                    android:minHeight="0dp"
                    android:minWidth="56dp"
                    android:insetTop="0dp"
                    android:insetBottom="0dp"
                    android:paddingStart="8dp"
                    android:paddingEnd="8dp"
                    android:paddingTop="2dp"
                    android:paddingBottom="2dp"
                    android:maxLines="1"
                    android:layout_marginEnd="4dp"
                    android:text="ПАУЗА"
                    android:textSize="10sp"
                    android:textStyle="bold"
                    android:backgroundTint="#334155"
                    android:textColor="#FFFFFF" />

                <Button
                    android:id="@+id/btnScopeClear"
                    android:layout_width="wrap_content"
                    android:layout_height="34dp"
                    android:minHeight="0dp"
                    android:minWidth="56dp"
                    android:insetTop="0dp"
                    android:insetBottom="0dp"
                    android:paddingStart="8dp"
                    android:paddingEnd="8dp"
                    android:paddingTop="2dp"
                    android:paddingBottom="2dp"
                    android:maxLines="1"
                    android:text="СБРОС"
                    android:textSize="10sp"
                    android:textStyle="bold"
                    android:backgroundTint="#334155"
                    android:textColor="#CBD5E1" />
            </LinearLayout>

            <com.vag.kw1281.OscilloscopeView
                android:id="@+id/oscilloscopeView"
                android:layout_width="match_parent"
                android:layout_height="0dp"
                android:layout_weight="1" />
        </LinearLayout>

        <!-- Right Pane: Sensor Hint + Scrollable 2-Column Sensor Grid + Raw Groups -->
        <LinearLayout
            android:layout_width="0dp"
            android:layout_height="match_parent"
            android:layout_weight="1"
            android:orientation="vertical">

            <TextView
                android:id="@+id/tvMeasHint"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:background="#172554"
                android:paddingStart="8dp"
                android:paddingEnd="8dp"
                android:paddingTop="4dp"
                android:paddingBottom="4dp"
                android:text="Нажмите на датчик, чтобы добавить/убрать с графика"
                android:textColor="#93C5FD"
                android:textSize="11sp"
                android:gravity="center" />

            <ScrollView
                android:layout_width="match_parent"
                android:layout_height="0dp"
                android:layout_weight="1"
                android:padding="6dp">

                <LinearLayout
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:orientation="vertical">

                    <!-- Row 1: RPM + Coolant Temp -->
                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:baselineAligned="false"
                        android:layout_marginBottom="6dp">

                        <LinearLayout
                            android:id="@+id/cardRpm"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginEnd="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="ОБОРОТЫ (G40)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeRpm"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="НА ГРАФИКЕ"
                                    android:textColor="#38BDF8"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasRpm"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#38BDF8"
                                android:textSize="20sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="об/мин"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>

                        <LinearLayout
                            android:id="@+id/cardTemp"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginStart="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="ДТОЖ (G62)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeTemp"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasTemp"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#F59E0B"
                                android:textSize="20sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="°C охлажд. жидк."
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>
                    </LinearLayout>

                    <!-- Row 2: Lambda + Throttle Angle -->
                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:baselineAligned="false"
                        android:layout_marginBottom="6dp">

                        <LinearLayout
                            android:id="@+id/cardLambda"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginEnd="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="ЛЯМБДА (G39)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeLambda"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="НА ГРАФИКЕ"
                                    android:textColor="#10B981"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasLambda"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#10B981"
                                android:textSize="20sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:id="@+id/tvMeasLambdaUnit"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="Вольт"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>

                        <LinearLayout
                            android:id="@+id/cardThrottle"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginStart="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="ДПДЗ (G69)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeThrottle"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasThrottle"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#EC4899"
                                android:textSize="20sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="угол дросселя °"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>
                    </LinearLayout>

                    <!-- Row 3: Battery + Injection Time -->
                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:baselineAligned="false"
                        android:layout_marginBottom="6dp">

                        <LinearLayout
                            android:id="@+id/cardBattery"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginEnd="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="НАПРЯЖЕНИЕ АКБ"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeBattery"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasBattery"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#A78BFA"
                                android:textSize="19sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="Вольт (бортовая сеть)"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>

                        <LinearLayout
                            android:id="@+id/cardInj"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginStart="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="ВПРЫСК (N30)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeInj"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasInj"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#2DD4BF"
                                android:textSize="19sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="мс длительность"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>
                    </LinearLayout>

                    <!-- Row 4: Air Temp G42 + Ignition Timing -->
                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:baselineAligned="false"
                        android:layout_marginBottom="6dp">

                        <LinearLayout
                            android:id="@+id/cardAirTemp"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginEnd="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="ДТВВ (G42)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeAirTemp"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasAirTemp"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#FB923C"
                                android:textSize="19sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="°C воздух на впуске"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>

                        <LinearLayout
                            android:id="@+id/cardTiming"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginStart="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="УОЗ ЗАЖИГАНИЯ"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeTiming"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasTiming"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#FACC15"
                                android:textSize="17sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="угол опережения °"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>
                    </LinearLayout>

                    <!-- Row 5: Engine Load + F60 Idle Switch -->
                    <LinearLayout
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:orientation="horizontal"
                        android:baselineAligned="false"
                        android:layout_marginBottom="6dp">

                        <LinearLayout
                            android:id="@+id/cardLoad"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginEnd="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="НАГРУЗКА"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeLoad"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasLoad"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#60A5FA"
                                android:textSize="19sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="% расчётная"
                                android:textColor="#64748B"
                                android:textSize="10sp" />
                        </LinearLayout>

                        <LinearLayout
                            android:id="@+id/cardIdleSwitch"
                            android:layout_width="0dp"
                            android:layout_height="match_parent"
                            android:layout_weight="1"
                            android:layout_marginStart="3dp"
                            android:orientation="vertical"
                            android:background="#1E293B"
                            android:padding="8dp"
                            android:clickable="true"
                            android:focusable="true">

                            <LinearLayout
                                android:layout_width="match_parent"
                                android:layout_height="wrap_content"
                                android:orientation="horizontal"
                                android:gravity="center_vertical">

                                <TextView
                                    android:layout_width="0dp"
                                    android:layout_height="wrap_content"
                                    android:layout_weight="1"
                                    android:text="КОНЦЕВИК ДЗ (F60)"
                                    android:textColor="#94A3B8"
                                    android:textSize="10sp"
                                    android:textStyle="bold" />

                                <TextView
                                    android:id="@+id/tvBadgeIdleSwitch"
                                    android:layout_width="wrap_content"
                                    android:layout_height="wrap_content"
                                    android:text="+ график"
                                    android:textColor="#64748B"
                                    android:textSize="9sp"
                                    android:textStyle="bold" />
                            </LinearLayout>

                            <TextView
                                android:id="@+id/tvMeasIdleSwitch"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="---"
                                android:textColor="#34D399"
                                android:textSize="15sp"
                                android:textStyle="bold"
                                android:typeface="monospace"
                                android:layout_marginTop="2dp" />

                            <TextView
                                android:id="@+id/tvMeasMode"
                                android:layout_width="wrap_content"
                                android:layout_height="wrap_content"
                                android:text="Режим: ---"
                                android:textColor="#64748B"
                                android:textSize="10sp"
                                android:layout_marginTop="2dp" />
                        </LinearLayout>
                    </LinearLayout>

                    <!-- Raw Groups / Debug Details -->
                    <TextView
                        android:id="@+id/tvMeasRawGroups"
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:background="#020617"
                        android:padding="8dp"
                        android:text="Ожидание первых данных от ЭБУ..."
                        android:textColor="#CBD5E1"
                        android:textSize="10sp"
                        android:typeface="monospace"
                        android:lineSpacingExtra="2dp" />
                </LinearLayout>
            </ScrollView>
        </LinearLayout>
    </LinearLayout>

</LinearLayout>
`
  },
  {
    path: 'app/src/main/res/drawable/ic_settings_gear.xml',
    filename: 'ic_settings_gear.xml',
    language: 'xml',
    description: 'Векторная иконка шестерёнки настроек в шапке',
    content: `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#CBD5E1"
        android:pathData="M19.14,12.94c0.04,-0.3 0.06,-0.61 0.06,-0.94c0,-0.32 -0.02,-0.64 -0.07,-0.94l2.03,-1.58c0.18,-0.14 0.23,-0.41 0.12,-0.61l-1.92,-3.32c-0.12,-0.22 -0.37,-0.29 -0.59,-0.22l-2.39,0.96c-0.5,-0.38 -1.03,-0.7 -1.62,-0.94L14.4,2.81c-0.04,-0.24 -0.24,-0.41 -0.48,-0.41h-3.84c-0.24,0 -0.43,0.17 -0.47,0.41L9.25,5.35C8.66,5.59 8.12,5.92 7.63,6.29L5.24,5.33c-0.22,-0.08 -0.47,0 -0.59,0.22L2.74,8.87C2.62,9.08 2.66,9.34 2.86,9.48l2.03,1.58C4.84,11.36 4.8,11.69 4.8,12s0.02,0.64 0.07,0.94l-2.03,1.58c-0.18,0.14 -0.23,0.41 -0.12,0.61l1.92,3.32c0.12,0.22 0.37,0.29 0.59,0.22l2.39,-0.96c0.5,0.38 1.03,0.7 1.62,0.94l0.36,2.54c0.05,0.24 0.24,0.41 0.48,0.41h3.84c0.24,0 0.44,-0.17 0.47,-0.41l0.36,-2.54c0.59,-0.24 1.13,-0.56 1.62,-0.94l2.39,0.96c0.22,0.08 0.47,0 0.59,-0.22l1.92,-3.32c0.12,-0.22 0.07,-0.47 -0.12,-0.61L19.14,12.94zM12,15.6c-1.98,0 -3.6,-1.62 -3.6,-3.6s1.62,-3.6 3.6,-3.6s3.6,1.62 3.6,3.6S13.98,15.6 12,15.6z" />
</vector>
`
  },
  {
    path: 'app/src/main/res/drawable/bg_icon_button.xml',
    filename: 'bg_icon_button.xml',
    language: 'xml',
    description: 'Фон кнопки-иконки настроек',
    content: `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android"
    android:shape="rectangle">
    <solid android:color="#1E293B" />
    <stroke
        android:width="1dp"
        android:color="#334155" />
    <corners android:radius="8dp" />
</shape>
`
  },
  {
    path: 'esp32/ESP32_S3_SUPERMINI_GUIDE.md',
    filename: 'ESP32_S3_SUPERMINI_GUIDE.md',
    language: 'markdown',
    description: 'Детальное описание ESP32-S3 SuperMini, методика прошивки и схема подключения',
    content: `# ESP32-S3 SuperMini: Детальное описание, методика прошивки и схема подключения

Полное руководство по прошивке, питанию и сборке беспроводного диагностического моста **Wi-Fi (ESP32-S3 SuperMini) ↔ USB KKL 409.1** для автомобиля **VW Vento 1995 (1.8 ADZ, ЭБУ Mono-Motronic 1.2.3 + Иммобилайзер 1H0 953 257)** и работы с Android-приложением **Vento Diagnostic** (смартфон или 7" автомагнитола).

> Прошивка находится в [\`esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino\`](./esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino), векторная схема соединений — в [\`schematic.svg\`](./schematic.svg).

---

## 1. Аппаратные особенности платы ESP32-S3 SuperMini

Перед сборкой важно учитывать **три ключевые особенности** именно платы **ESP32-S3 SuperMini** (по сравнению с полноразмерной DevKitC-1):

1. **На плате только ОДИН разъём USB-C (нет отдельного порта UART/COM)**  
   Встроенный порт **USB-C** подключён напрямую к линиям **\`GPIO19 (USB D-)\`** и **\`GPIO20 (USB D+)\`** кристалла ESP32-S3.  
   > **Важно:** на боковых гребёнках (пинах) платы **ESP32-S3 SuperMini** контакты \`GPIO19\` и \`GPIO20\` **НЕ выведены**! Подключение USB KKL кабеля выполняется через сам разъём **USB-C** платы (через OTG Y-кабель или штекер USB-C OTG).

2. **Диод защиты от обратного тока на шине \`5V\` ↔ \`USB-C VBUS\`**  
   Если подать питание \`+5В\` только на боковой пин **\`5V\`**, напряжение **НЕ выйдет наружу** через гнездо USB-C на подключённый KKL-кабель (светодиод на KKL не загорится, чип FT232/CH340 не запустится).  
   Поэтому \`+5В\` обязательно нужно подавать **на линию \`VBUS\` разъёма USB KKL кабеля** (через Y-разветвитель или параллельно от преобразователя \`12В → 5В\` одновременно на \`5V\` платы и на \`Pin 1\` розетки USB-A).

3. **После прошивки COM-порт платы в Windows исчезает — это норма**  
   Так как прошивка переводит единственный порт USB-C в режим **USB Host** (чтобы управлять кабелем KKL), после запуска кода плата больше не определяется компьютером как COM-порт.  
   Для **повторной перепрошивки** необходимо вручную перевести плату в режим загрузчика кнопками **\`BOOT\` + \`RST\`** (см. шаг 2.4 ниже).

### Распиновка контактов ESP32-S3 SuperMini (вид сверху, USB-C сверху)

\`\`\`text
                ┌────[ USB-C (GPIO19/20) ]────┐
                │   [BOOT]          [RST]     │
    GPIO 0  (0) │ o                         o │ 5V   (вход питания +5В)
    GPIO 1  (1) │ o                         o │ GND  (общая земля)
    GPIO 2  (2) │ o                         o │ 3V3  (выход 3.3В, 5В НЕ ПОДАВАТЬ!)
    GPIO 3  (3) │ o                         o │ GPIO 43 (UART0 TX — отладка 115200)
    GPIO 4  (4) │ o      ESP32-S3           o │ GPIO 44 (UART0 RX — отладка 115200)
    GPIO 5  (5) │ o      SuperMini          o │ GPIO 13
    GPIO 6  (6) │ o                         o │ GPIO 12
    GPIO 7  (7) │ o                         o │ GPIO 11
    GPIO 8  (8) │ o                         o │ GPIO 10
    GPIO 9  (9) │ o                         o │ GPIO 9 / RGB LED (GPIO48 на плате)
                └─────────────────────────────┘
   * GPIO19 (D-) и GPIO20 (D+) разведены ТОЛЬКО внутри на разъём USB-C!
\`\`\`

---

## 2. Методика прошивки ESP32-S3 SuperMini (Arduino IDE 2.x)

### Шаг 2.1. Установка среды и ядра ESP32
1. Скачайте и установите **Arduino IDE 2.x** с официального сайта \`arduino.cc\`.
2. Откройте **File → Preferences** (*Файл → Настройки*).
3. В поле **Additional Boards Manager URLs** (*Дополнительные ссылки для Менеджера плат*) вставьте:
   \`\`\`text
   https://espressif.github.io/arduino-esp32/package_esp32_index.json
   \`\`\`
4. Откройте **Tools → Board → Boards Manager** (*Инструменты → Плата → Менеджер плат*), найдите **\`esp32\`** от **Espressif Systems** и установите актуальную версию (**\`2.0.14+\`** или **\`3.x\`**).
5. Дополнительные библиотеки устанавливать **НЕ нужно** — скетч использует только встроенные модули \`WiFi.h\`, \`esp_timer.h\` и \`usb/usb_host.h\`.

### Шаг 2.2. Вход платы в режим прошивки (Bootloader)
1. Подключите **ESP32-S3 SuperMini** к компьютеру обычным кабелем **USB-C ↔ USB-A** (с передачей данных, не только для зарядки!).
2. Если плата новая или уже прошита прошивкой USB Host, переведите её в режим загрузчика:
   - Зажмите и **удерживайте кнопку \`BOOT\`** на плате ESP32-S3 SuperMini.
   - Кратко нажмите и отпустите кнопку **\`RST\`** (Reset), **не отпуская \`BOOT\`** *(либо удерживайте \`BOOT\` в момент втыкания кабеля USB-C в ПК)*.
   - Через 1 секунду отпустите кнопку **\`BOOT\`**.
3. В Windows (в *Диспетчере устройств*) появится устройство **\`USB JTAG/serial debug unit\`** и новый **\`COM\`-порт**.

### Шаг 2.3. Обязательные настройки в меню Tools (Инструменты)

Откройте файл **\`esp32/esp32_kkl_wifi_bridge/esp32_kkl_wifi_bridge.ino\`** и выставите параметры **строго по таблице**:

| Параметр в меню Tools | Значение для ESP32-S3 SuperMini | Почему это важно |
|---|---|---|
| **Board** | \`ESP32S3 Dev Module\` | Активирует архитектуру ESP32-S3 с USB Host |
| **USB Mode** | **\`Hardware CDC and JTAG\`** | Не занимает контроллер USB-OTG под эмулятор Serial |
| **USB CDC On Boot** | **\`Disabled\`** *(ОБЯЗАТЕЛЬНО!)* | При \`Enabled\` ядро Arduino блокирует USB PHY и \`usb_host_install()\` не запустится |
| **Flash Size** | **\`4MB (32Mb)\`** | Стандартный объём памяти ESP32-S3 SuperMini |
| **Flash Mode** | \`QIO 80MHz\` *(или \`DIO 80MHz\`)* | Если после прошивки плата циклически перезагружается — смените на \`DIO 80MHz\` |
| **PSRAM** | **\`Disabled\`** | Скетчу PSRAM не нужен; защищает от сбоя на платах без PSRAM / Quad-PSRAM |
| **Partition Scheme** | \`Default 4MB with spiffs\` | Штатная таблица разделов под 4 МБ Flash |
| **Upload Speed** | \`921600\` (или \`460800\`) | Скорость записи прошивки |
| **Port** | Ваш \`COMx\` порт платы | Появляется в режиме загрузчика |

### Шаг 2.4. Загрузка прошивки и проверка
1. Нажмите кнопку **Upload (→ Загрузить)** в Arduino IDE.
2. Дождитесь завершения компиляции и надписи:
   \`Hash of data verified. Leaving... Hard resetting via RTS pin...\`
3. **Нажмите кнопку \`RST\` на плате SuperMini** (или переподключите питание), чтобы плата вышла из режима загрузчика и запустила прошивку.
4. **Как проверить без кабеля (по Wi-Fi)**:
   Через 2–3 секунды на смартфоне или ноутбуке в списке Wi-Fi появится сеть:
   - **SSID:** \`VENTO-KKL-WIFI\`
   - **Пароль:** \`ventokkl\`
5. *(Опционально) Отладочный лог через UART0*:  
   Если нужен Serial-монитор на ПК после старта USB Host, подключите внешний USB-TTL адаптер к пинам **\`GPIO43 (TX → RX адаптера)\`**, **\`GPIO44 (RX → TX адаптера)\`** и **\`GND\`** на скорости **115200 бод**. Там вы увидите сообщения:
   \`\`\`text
   === VENTO KWP1281 ESP32-S3 SUPERMINI WI-FI BRIDGE ===
   Точка доступа запущена: SSID=VENTO-KKL-WIFI PASS=ventokkl
   IP адрес моста: 192.168.4.1
   TCP сервер KWP1281 слушает порт 3333
   USB KKL подключён! VID=0x0403 PID=0x6001 (chip=1)
   \`\`\`

### Альтернатива: готовые файлы \`.bin\` из GitHub Actions (без Arduino IDE)
При загрузке проекта на GitHub воркфлоу \`.github/workflows/build-apk.yml\` автоматически компилирует готовый набор бинарных файлов в артефакт **\`esp32-s3-supermini-kkl-bin\`**:
- **\`esp32_kkl_wifi_bridge.ino.merged.bin\`** — единый образ для прошивки по адресу **\`0x0\`** (через ESP Web Tool / браузер или \`esptool --chip esp32s3 write_flash 0x0 esp32_kkl_wifi_bridge.ino.merged.bin\`).
- Либо три раздельных файла (для Espressif Flash Download Tool):
  - \`esp32_kkl_wifi_bridge.ino.bootloader.bin\` → **\`0x0\`**
  - \`esp32_kkl_wifi_bridge.ino.partitions.bin\` → **\`0x8000\`**
  - \`esp32_kkl_wifi_bridge.ino.bin\` → **\`0x10000\`**

Перед прошивкой \`.bin\` обязательно переведите плату в загрузчик (**\`BOOT\`** + **\`RST\`**), а после записи нажмите **\`RST\`**.

---

## 3. Необходимые компоненты для сборки

| Компонент | Описание |
|---|---|
| **ESP32-S3 SuperMini** | Прошитая скетчем \`esp32_kkl_wifi_bridge.ino\` |
| **Кабель USB KKL 409.1** | Синий (или чёрный) VAG-COM KKL на чипе **FTDI FT232RL/RQ**, **CH340** или **CP2102** |
| **Питание +5В (выберите вариант)** | **Вариант А:** USB-C OTG Y-кабель с хвостом доп. питания + повербанк/прикуриватель 5В.<br>**Вариант Б:** DC-DC понижающий модуль \`12В → 5.0В\` (\`Mini360\` или \`LM2596\`) + кабель/штекер USB-C OTG и розетка USB-A Female |
| **Переходник VAG 2x2 → OBD-II** | Только для ранних VW Vento (до ~1994 г.) с двумя 2-пиновыми разъёмами возле пепельницы |

---

## 4. Схема подключения (два варианта сборки)

> Векторная схема в графическом виде: [\`schematic.svg\`](./schematic.svg).

### Вариант А: Без пайки — через USB-C OTG Y-разветвитель (рекомендуется для быстрого старта)

Вы просто соединяете готовые разъёмы — никаких паяльных работ не требуется:

\`\`\`text
[Прикуриватель 5В / Повербанк] ──(USB-A питание +5В)──┐
                                                      ├──► [USB-C OTG Y-кабель] ──► Разъём [USB-C] на ESP32-S3 SuperMini
[Кабель USB KKL 409.1] ──────────(USB-A папа)─────────┘                                         │
        │                                                                                 Wi-Fi 2.4 ГГц
        ▼ (OBD-II 16-pin / 2x2)                                                        VENTO-KKL-WIFI (192.168.4.1:3333)
[VW Vento 1995: Pin 7 K-Line, Pin 16 +12V, Pin 4/5 GND]                                         ▼
                                                                                     [Телефон / Магнитола 7"]
\`\`\`

**Порядок подключения:**
1. Вставьте штекер **USB-C** от OTG Y-кабеля в порт **USB-C** платы **ESP32-S3 SuperMini**.
2. В гнездо **USB-A (OTG/Data)** вставьте диагностический кабель **USB KKL 409.1**.
3. Хвост питания Y-кабеля подключите к адаптеру 5В в прикуривателе или повербанку (не менее \`5В / 0.5А\`).
4. Вставьте разъём OBD-II KKL кабеля в диагностическую колодку VW Vento. Светодиод на KKL кабеле должен загореться!

---

### Вариант Б: Компактная сборка с питанием от OBD-II 12В (без повербанка и прикуривателя)

Этот вариант полностью автономен: весь адаптер питается от штатного **\`+12В\` (Pin 16)** разъёма OBD-II автомобиля через компактный преобразователь \`12В → 5.0В\` (\`Mini360\`).

\`\`\`text
  OBD-II АВТОМОБИЛЯ                DC-DC 12В → 5.0В                РАЗЪЁМ USB-A (KKL)          ESP32-S3 SuperMini
 ┌──────────────────┐            ┌──────────────────┐            ┌────────────────────┐        ┌───────────────────┐
 │ Pin 16 (+12V) ───┼───────────►│ IN+         OUT+ ├─────┬─────►│ Pin 1 (+5V, красн.)│        │                   │
 │                  │            │     Mini360      │     └─────►├────────────────────┼────────► 5V (пин питания)  │
 │ Pin 4/5 (GND) ───┼───────────►│ IN-         OUT- ├─────┬─────►│ Pin 4 (GND, чёрн.) │        │                   │
 │                  │            └──────────────────┘     └─────►├────────────────────┼────────► GND (общая земля) │
 │ Pin 7 (K-Line) ──┼──► в KKL                                   │                    │        │                   │
 └──────────────────┘                                            │ Pin 2 (D-, белый)  ├────────► USB-C D- (GPIO19) │
                                                                 │ Pin 3 (D+, зелён.) ├────────► USB-C D+ (GPIO20) │
                                                                 └────────────────────┘        └───────────────────┘
\`\`\`

**Критически важные правила для Варианта Б:**
1. **Сначала настройте DC-DC мультиметром!** Подайте на вход \`IN+/IN-\` 12В и подстроечным резистором установите на выходе ровно **\`5.00 В\`** (допустимо \`4.85–5.10 В\`) ДО подключения платы ESP32-S3 SuperMini.
2. **Не подключайте +5В на контакт \`3V3\`!** Питание 5В подаётся только на пин **\`5V\`** (или на контакт \`VBUS\` USB-C).
3. **Питание \`+5В\` должно идти в ДВЕ точки**:
   - на пин **\`5V\`** платы ESP32-S3 SuperMini;
   - на контакт **Pin 1 (\`VBUS\` красный)** розетки USB-A (куда вставляется KKL кабель).
4. **Линии данных \`D-\` и \`D+\`** подключаются к единственному порту **USB-C** платы SuperMini (через короткий кабель-переходник USB-C OTG: красный провод питания разрезается со стороны USB-A мамы и подключается к выходу \`+5.0V\` DC-DC, а белый \`D-\`, зелёный \`D+\` и чёрный \`GND\` остаются соединёнными с USB-C штекером!).
5. Если вы вскрываете кабель USB-C OTG / паяете провода: оставляйте длину проводников \`D+\`/\`D-\` не длиннее 10–15 см и скрутите их между собой витой парой.

---

## 5. Проверка распиновки диагностического разъёма VW Vento 1995

- **Разъём OBD-II (16-pin)** — находится справа от пепельницы под сдвижной пластиковой крышкой:
  - **Pin 4, 5**: Масса (\`GND\`, коричневый провод)
  - **Pin 7**: Линия диагностики **\`K-Line\`** (серо-белый провод — сюда выходят и ЭБУ двигателя \`0x01\`, и Иммобилайзер \`0x25\`)
  - **Pin 16**: Питание \`+12V\` (красно-белый провод)
- **Разъём VAG 2x2** (ранние Vento):
  - **Чёрная фишка**: \`-\` масса, \`+\` питание +12V
  - **Белая фишка**: \`K\` (K-Line), \`L\` (на Mono-Motronic 1.2.3 обычно не используется)

---

## 6. Подключение в приложении Vento Diagnostic

1. Включите зажигание автомобиля (приборная панель светится).
2. На смартфоне или 7" автомагнитоле подключитесь к Wi-Fi сети **\`VENTO-KKL-WIFI\`** (пароль: **\`ventokkl\`**).  
   *Если Android сообщит «Подключено без доступа к интернету» — обязательно подтвердите **«Остаться в сети» / «Использовать»**.*
3. Запустите **Vento Diagnostic** → нажмите иконку **шестерёнки (⚙)** в правом верхнем углу.
4. Выберите способ подключения **\`WI-FI (ESP32)\`**, оставьте IP **\`192.168.4.1\`** и порт **\`3333\`**, нажмите **\`СОХРАНИТЬ\`**.
5. Выберите блок **\`ДВИГАТЕЛЬ (01)\`** или **\`ИММОБИЛАЙЗЕР (25)\`** и нажмите **\`ПОДКЛЮЧИТЬ ЭБУ\`**.

---

## 7. Частые проблемы и их решение

| Симптом | Причина | Как исправить |
|---|---|---|
| **Плата не видится как COM-порт при повторной прошивке** | Запущена прошивка USB Host, и порт USB-C занят режимом хоста | Зажмите **\`BOOT\`**, нажмите **\`RST\`**, отпустите **\`BOOT\`** — плата войдёт в загрузчик и появится COM-порт |
| **После прошивки плата уходит в перезагрузку / нет сети \`VENTO-KKL-WIFI\`** | Неверно выбраны \`Flash Size\`, \`PSRAM\` или \`USB CDC On Boot = Enabled\` | Перепрошейте с параметрами: \`Flash Size: 4MB\`, \`PSRAM: Disabled\`, \`USB CDC On Boot: Disabled\`, \`USB Mode: Hardware CDC and JTAG\` |
| **Приложение пишет \`ESP32: USB KKL не подключён\`** | KKL кабель не получает питание \`+5В\` через USB-C (защитный диод SuperMini) или перепутаны \`D+\`/\`D-\` | Используйте USB-C OTG **Y-кабель** с доп. питанием или подайте +5.0В от DC-DC напрямую на \`Pin 1\` розетки USB-A. Проверьте, что кабель поддерживает данные OTG (а не только зарядку) |
| **Телефон не подключается к \`192.168.4.1:3333\`** | Мобильный интернет 4G/LTE перехватывает трафик локальной Wi-Fi сети | Нажмите «Использовать сеть без интернета» во всплывающем окне Android или временно отключите мобильную передачу данных |
| **Пишет \`Блок не отвечает\`, но USB KKL определился** | Выключено зажигание или нет контакта на \`Pin 7 (K-Line)\` | Включите зажигание, проверьте светодиод на кабеле KKL (+12В на Pin 16) и целостность провода K-Line / W-Line иммобилайзера |
`
  }
];

export async function createAndroidProjectZip(): Promise<Blob> {
  const zip = new JSZip();

  ANDROID_PROJECT_FILES.forEach((file) => {
    zip.file(file.path, file.content);
  });

  try {
    const iconRes = await fetch('/vento_icon.png');
    if (iconRes.ok) {
      const iconBlob = await iconRes.blob();
      zip.file('app/src/main/res/drawable/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-mdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-hdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-xhdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-xxhdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', iconBlob);
    }
  } catch (err) {
    console.warn('Could not bundle icon into ZIP', err);
  }

  return await zip.generateAsync({ type: 'blob' });
}
