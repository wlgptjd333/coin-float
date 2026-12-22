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
import java.net.ProtocolException

// Robolectric: the client logs through android.util.Log
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class RegionHoldTest {
    private class FakeSocket : WebSocket {
        override fun request(): Request = Request.Builder().url("https://fstream.binance.com/market/stream").build()
        override fun queueSize(): Long = 0L
        override fun send(text: String): Boolean = true
        override fun send(bytes: ByteString): Boolean = false
        override fun close(code: Int, reason: String?): Boolean = true
        override fun cancel() {}
    }

    private fun refused(ws: WebSocket) = Response.Builder().request(ws.request()).protocol(Protocol.HTTP_1_1)
        .code(451).message("Unavailable For Legal Reasons").build()

    private fun setUp(scope: CoroutineScope): Pair<BinanceFuturesClient, MutableList<WebSocketListener>> {
        val bn = BinanceFuturesClient(scope)
        val listeners = mutableListOf<WebSocketListener>()
        bn.openSocket = { _, l -> listeners.add(l); FakeSocket() }
        bn.connect(listOf("BTCUSDT"))
        val ws = FakeSocket()
        listeners[0].onFailure(ws, ProtocolException("Expected HTTP 101 response but was '451'"), refused(ws))
        return bn to listeners
    }

    @Test
    fun aRefusedRegionIsNotAskedAgainOnEveryScreenChange() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val (bn, listeners) = setUp(scope)
        try {
            assertTrue(bn.regionBlocked.value)
            assertTrue(bn.heldByRegion)
            assertEquals(ConnectionState.DISCONNECTED, bn.connectionState.value)
            // before: each of these (tab, coin, screen on) opened a new socket that Binance refused again
            bn.connect(listOf("BTCUSDT", "ETHUSDT"))
            bn.pause()
            bn.connect(listOf("BTCUSDT"))
            assertEquals(1, listeners.size)
            assertTrue(bn.regionBlocked.value)            // the notice stays
            assertEquals(ConnectionState.DISCONNECTED, bn.connectionState.value)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun anotherNetworkTriesAgain() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val (bn, listeners) = setUp(scope)
        try {
            bn.reconnectNow()
            assertEquals(2, listeners.size)
            assertFalse(bn.heldByRegion)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun theAppComingBackTriesOnceAgain() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val (bn, listeners) = setUp(scope)
        try {
            bn.retryAfterRegionBlock()
            assertEquals(2, listeners.size)
            bn.retryAfterRegionBlock()                 // no hold: nothing more
            assertEquals(2, listeners.size)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun theAppComingBackWithNothingWantedOpensNothingButLetsTheNextConnectThrough() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val (bn, listeners) = setUp(scope)
        try {
            bn.pause()
            bn.retryAfterRegionBlock()
            assertEquals(1, listeners.size)
            bn.connect(listOf("BTCUSDT"))
            assertEquals(2, listeners.size)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }

    @Test
    fun aRestAnswerFromBinanceOpensTheHeldSocket() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val (bn, listeners) = setUp(scope)
        try {
            bn.noteHttp(451)                          // still refused: stays held
            assertEquals(1, listeners.size)
            bn.noteHttp(200)
            assertFalse(bn.regionBlocked.value)
            assertEquals(2, listeners.size)
            assertFalse(bn.heldByRegion)
        } finally {
            bn.pause()
            scope.cancel()
        }
    }
}
