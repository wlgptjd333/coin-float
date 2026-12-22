package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HyperliquidSendOrderTest {
    private class FakeSocket : WebSocket {
        val sent = mutableListOf<String>()
        override fun request(): Request = Request.Builder().url("https://api.hyperliquid.xyz/ws").build()
        override fun queueSize(): Long = 0L
        override fun send(text: String): Boolean = sent.add(text)
        override fun send(bytes: ByteString): Boolean = false
        override fun close(code: Int, reason: String?): Boolean = true
        override fun cancel() {}
    }

    private fun opened(ws: WebSocket) = Response.Builder().request(ws.request()).protocol(Protocol.HTTP_1_1)
        .code(101).message("Switching Protocols").build()

    /** Each message as "method type coin". */
    private fun read(sent: List<String>) = sent.map {
        val o = JSONObject(it)
        val s = o.getJSONObject("subscription")
        o.getString("method") + " " + s.getString("type") + " " + s.getString("coin")
    }

    @Test
    fun changesMadeBeforeTheSocketOpensWaitForItsSubscriptions() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val hl = HyperliquidClient(scope)
        val ws = FakeSocket()
        var listener: WebSocketListener? = null
        hl.openSocket = { l -> listener = l; ws }
        try {
            hl.connect(listOf("HL-BTC"))
            hl.updateSubscriptions(listOf("HL-ETH"))
            hl.setCandleStream("HL-ETH", "5m")
            // before: "unsubscribe BTC", "subscribe ETH" and the candle went into OkHttp's queue here, ahead of onOpen's
            // own subscriptions, so a removal could go out before the subscribe it undid and the coin kept streaming
            assertTrue(ws.sent.isEmpty())
            listener!!.onOpen(ws, opened(ws))
            assertEquals(listOf("subscribe activeAssetCtx ETH", "subscribe candle ETH"), read(ws.sent))

            ws.sent.clear()
            hl.updateSubscriptions(listOf("HL-BTC"))
            hl.setCandleStream(null, null)
            assertEquals(listOf("unsubscribe activeAssetCtx ETH", "subscribe activeAssetCtx BTC", "unsubscribe candle ETH"), read(ws.sent))
            assertEquals(setOf("HL-BTC"), hl.sentCoins.keys)
        } finally {
            hl.pause()
            scope.cancel()
        }
    }
}
