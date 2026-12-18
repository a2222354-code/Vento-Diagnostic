package com.vag.kw1281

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
