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
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException
import java.net.UnknownHostException

// Robolectric: the clients log through android.util.Log, which the plain JVM test classpath leaves unimplemented
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class NetworkWaitTest {
    private class FakeSocket(private val url: String) : WebSocket {
        override fun request(): Request = Request.Builder().url(url).build()
        override fun queueSize(): Long = 0L
        override fun send(text: String): Boolean = true
        override fun send(bytes: ByteString): Boolean = false
        override fun close(code: Int, reason: String?): Boolean = true
        override fun cancel() {}
    }

    private fun opened(ws: WebSocket) = Response.Builder().request(ws.request()).protocol(Protocol.HTTP_1_1)
        .code(101).message("Switching Protocols").build()

    @After
    fun online() {
        NetworkGate.reset()
    }

    @Test
    fun aNetworkAfterNoneIsReportedOnce() {
        assertFalse(NetworkGate.available())                // the first report with a network up: nothing waited
        NetworkGate.lost()
        assertTrue(NetworkGate.offline)
        assertTrue(NetworkGate.available())                 // a pulse waiting for it starts now
        assertFalse(NetworkGate.offline)
        assertFalse(NetworkGate.available())                // a switch from one network to another: no kick
    }

    @Test
    fun aBinanceSocketWaitsForANetworkInsteadOfRetrying() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val bn = BinanceFuturesClient(scope)
        val sockets = mutableListOf<FakeSocket>()
        val listeners = mutableListOf<WebSocketListener>()
        bn.openSocket = { _, l -> listeners.add(l); FakeSocket("https://fstream.binance.com/market/stream").also { sockets.add(it) } }
        try {
            bn.connect(listOf("BTCUSDT"))
            listeners[0].onOpen(sockets[0], opened(sockets[0]))
            NetworkGate.lost()                     // the default network went away
            listeners[0].onFailure(sockets[0], IOException("Software caused connection abort"), null)
            // before: a new socket every 1, 2, 4 ... 30 s, each one a DNS lookup that could only fail
            assertTrue(bn.waitsForNetwork)
            assertEquals(ConnectionState.RECONNECTING, bn.connectionState.value)
            Thread.sleep(1_700)                             // past the first backoff step (1 s + up to 0.5 s)
            assertEquals(1, sockets.size)
            NetworkGate.reset()
            bn.resumeAfterNetwork()
            assertEquals(2, sockets.size)
            assertFalse(bn.waitsForNetwork)
            bn.resumeAfterNetwork()                         // not waiting: nothing to do
            assertEquals(2, sockets.size)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun aBinanceConnectWithNoNetworkOpensNoSocket() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val bn = BinanceFuturesClient(scope)
        var opens = 0
        bn.openSocket = { _, _ -> opens++; FakeSocket("https://fstream.binance.com/market/stream") }
        try {
            NetworkGate.lost()
            bn.connect(listOf("BTCUSDT"))                   // the screen came on with no network
            assertEquals(0, opens)
            assertTrue(bn.waitsForNetwork)
            bn.pause()                                      // screen off: nothing waits any more
            assertFalse(bn.waitsForNetwork)
            NetworkGate.reset()
            bn.resumeAfterNetwork()
            assertEquals(0, opens)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun aBinanceSocketWithANetworkKeepsItsBackoff() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val bn = BinanceFuturesClient(scope)
        val listeners = mutableListOf<WebSocketListener>()
        val sockets = mutableListOf<FakeSocket>()
        bn.openSocket = { _, l -> listeners.add(l); FakeSocket("https://fstream.binance.com/market/stream").also { sockets.add(it) } }
        try {
            bn.connect(listOf("BTCUSDT"))
            // a network exists but the server cannot be reached: the usual retry stands
            listeners[0].onFailure(sockets[0], UnknownHostException("fstream.binance.com"), null)
            assertFalse(bn.waitsForNetwork)
            Thread.sleep(1_700)
            assertEquals(2, sockets.size)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun aHyperliquidSocketWaitsForANetworkInsteadOfRetrying() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val hl = HyperliquidClient(scope)
        val sockets = mutableListOf<FakeSocket>()
        val listeners = mutableListOf<WebSocketListener>()
        hl.openSocket = { l -> listeners.add(l); FakeSocket("https://api.hyperliquid.xyz/ws").also { sockets.add(it) } }
        try {
            hl.connect(listOf("HL-BTC"))
            listeners[0].onOpen(sockets[0], opened(sockets[0]))
            NetworkGate.lost()
            listeners[0].onFailure(sockets[0], IOException("reset"), null)
            assertTrue(hl.waitsForNetwork)
            Thread.sleep(1_700)
            assertEquals(1, sockets.size)
            NetworkGate.reset()
            hl.resumeAfterNetwork()
            assertEquals(2, sockets.size)
            assertFalse(hl.waitsForNetwork)
        } finally {
            hl.pause()
            scope.cancel()
        }
    }
}
