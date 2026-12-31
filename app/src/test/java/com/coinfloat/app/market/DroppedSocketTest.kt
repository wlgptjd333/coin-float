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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException

// Robolectric: the clients log through android.util.Log, which the plain JVM test classpath leaves unimplemented
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class DroppedSocketTest {
    private class FakeSocket(private val url: String) : WebSocket {
        val sent = mutableListOf<String>()
        override fun request(): Request = Request.Builder().url(url).build()
        override fun queueSize(): Long = 0L
        override fun send(text: String): Boolean = sent.add(text)
        override fun send(bytes: ByteString): Boolean = false
        override fun close(code: Int, reason: String?): Boolean = true
        override fun cancel() {}
    }

    private fun opened(ws: WebSocket) = Response.Builder().request(ws.request()).protocol(Protocol.HTTP_1_1)
        .code(101).message("Switching Protocols").build()

    @Test
    fun aBinanceSocketThatFailedStopsItsWatchdog() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val bn = BinanceFuturesClient(scope)
        val sockets = mutableListOf<FakeSocket>()
        val listeners = mutableListOf<WebSocketListener>()
        bn.openSocket = { _, l -> listeners.add(l); FakeSocket("https://fstream.binance.com/market/stream").also { sockets.add(it) } }
        try {
            bn.connect(listOf("BTCUSDT"))
            listeners[0].onOpen(sockets[0], opened(sockets[0]))
            assertTrue(bn.watchdogRunning)
            listeners[0].onFailure(sockets[0], IOException("Software caused connection abort"), null)
            // before: the dead socket stayed attached with its watchdog running until the reconnect; after 15 s it
            // re-sent the subscriptions into it and after 25 s gave up on it again, putting the reconnect off
            assertFalse(bn.watchdogRunning)
            assertEquals(ConnectionState.RECONNECTING, bn.connectionState.value)
            // and a change meanwhile waits for the new socket's own subscriptions
            bn.updateSubscriptions(listOf("ETHUSDT"))
            assertEquals(1, sockets[0].sent.size)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun aClosedBinanceSocketStopsItsWatchdog() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val bn = BinanceFuturesClient(scope)
        val ws = FakeSocket("https://fstream.binance.com/market/stream")
        var listener: WebSocketListener? = null
        bn.openSocket = { _, l -> listener = l; ws }
        try {
            bn.connect(listOf("BTCUSDT"))
            listener!!.onOpen(ws, opened(ws))
            listener!!.onClosed(ws, 1001, "going away")       // Binance's 24 h limit
            assertFalse(bn.watchdogRunning)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun aHyperliquidSocketThatFailedStopsPinging() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val hl = HyperliquidClient(scope)
        val ws = FakeSocket("https://api.hyperliquid.xyz/ws")
        var listener: WebSocketListener? = null
        hl.openSocket = { l -> listener = l; ws }
        try {
            hl.connect(listOf("HL-BTC"))
            listener!!.onOpen(ws, opened(ws))
            assertTrue(hl.pingRunning)
            listener!!.onFailure(ws, IOException("reset"), null)
            // before: it kept pinging the dead socket every 30 s and, after 75 s of quiet, rescheduled the reconnect
            assertFalse(hl.pingRunning)
        } finally {
            hl.pause()
            scope.cancel()
        }
    }

    // The phone slept and the connection died without a word: a coin opened now got no price until the silence check, 25 s on.
    @Test
    fun aSocketThatDoesNotAnswerASubscriptionIsReplaced() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val dead = BinanceFuturesClient(scope)
        val alive = BinanceFuturesClient(scope)
        val sockets = java.util.concurrent.CopyOnWriteArrayList<FakeSocket>()
        val aliveSockets = java.util.concurrent.CopyOnWriteArrayList<FakeSocket>()
        val listeners = java.util.concurrent.CopyOnWriteArrayList<WebSocketListener>()
        dead.openSocket = { _, l -> listeners.add(l); FakeSocket("https://fstream.binance.com/market/stream").also { sockets.add(it) } }
        var aliveListener: WebSocketListener? = null
        alive.openSocket = { _, l -> aliveListener = l; FakeSocket("https://fstream.binance.com/market/stream").also { aliveSockets.add(it) } }
        try {
            dead.connect(listOf("BTCUSDT"))
            listeners[0].onOpen(sockets[0], opened(sockets[0]))
            alive.connect(listOf("BTCUSDT"))
            aliveListener!!.onOpen(aliveSockets[0], opened(aliveSockets[0]))
            Thread.sleep(400)                                   // past the least gap between two sends
            dead.updateSubscriptions(listOf("ETHUSDT"))
            alive.updateSubscriptions(listOf("ETHUSDT"))
            Thread.sleep(400)
            aliveListener!!.onMessage(aliveSockets[0], """{"result":null,"id":2}""")
            Thread.sleep(3_300)
            assertEquals(2, sockets.size)
            assertEquals(1, aliveSockets.size)
        } finally {
            dead.pause()
            alive.pause()
            scope.cancel()
        }
    }
}
