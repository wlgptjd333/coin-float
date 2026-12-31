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
        var cancelled = false
        override fun cancel() { cancelled = true }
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

    // Right after the phone was turned on: the first try hangs, the next one goes through.
    @Test
    fun aSocketThatDoesNotOpenIsReplacedInSeconds() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val bn = BinanceFuturesClient(scope)
        val hl = HyperliquidClient(scope)
        val bnSockets = java.util.concurrent.CopyOnWriteArrayList<FakeSocket>()
        val hlSockets = java.util.concurrent.CopyOnWriteArrayList<FakeSocket>()
        bn.openSocket = { _, _ -> FakeSocket("https://fstream.binance.com/market/stream").also { bnSockets.add(it) } }
        hl.openSocket = { _ -> FakeSocket("https://api.hyperliquid.xyz/ws").also { hlSockets.add(it) } }
        try {
            bn.connect(listOf("BTCUSDT"))
            hl.connect(listOf("HL-BTC"))
            Thread.sleep(Reconnect.openLimitMs(0) + 2_500)      // the limit, then the first backoff step (1 to 1.5 s)
            assertEquals(2, bnSockets.size)
            assertEquals(2, hlSockets.size)
            assertTrue(bnSockets[0].cancelled)
            assertTrue(hlSockets[0].cancelled)
            assertFalse(bnSockets[1].cancelled)
        } finally {
            bn.pause()
            hl.pause()
            scope.cancel()
        }
    }
}
