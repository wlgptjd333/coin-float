package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

class RestCallLimitTest {

    @Test
    fun exchangeRestCallsHaveAWholeCallLimit() {
        // before: none, only per-step limits (connect 10 s, each read 10-15 s)
        assertEquals(60_000, HttpClients.REST_CALL_LIMIT_MS.toInt())
        assertEquals(60_000, HttpClients.rest.callTimeoutMillis)
        assertEquals(60_000, HyperliquidClient.restClient.callTimeoutMillis)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val bn = BinanceFuturesClient(scope)
            assertEquals(60_000, bn.restHttp.callTimeoutMillis)
            assertEquals(10_000, bn.restHttp.readTimeoutMillis)
            // before: REST went through the socket's client, which pings every 20 s; OkHttp pings a pooled HTTP/2
            // connection at that interval until it is evicted, 5 minutes after the last call
            assertEquals(0, bn.restHttp.pingIntervalMillis)
            assertEquals(20_000, bn.httpClient.pingIntervalMillis)
            assertEquals(0, HyperliquidClient.restClient.pingIntervalMillis)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun aShorterLimitKeepsTheBaseClientsOwnSteps() {
        // the coin logos (CoinIcons): 8 s per step as before, and now 20 s for the whole download
        val base = HttpClients.shared.newBuilder().connectTimeout(8, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(8, java.util.concurrent.TimeUnit.SECONDS).build()
        val icons = HttpClients.restClient(base, 20_000L)
        assertEquals(20_000, icons.callTimeoutMillis)
        assertEquals(8_000, icons.connectTimeoutMillis)
        assertEquals(8_000, icons.readTimeoutMillis)
    }

    @Test
    fun aTricklingAnswerIsGivenUpOnAwaited() {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            // headers at once, then a byte now and then: each read is well inside the read limit
            val holder = thread(isDaemon = true) {
                runCatching {
                    server.accept().use { s ->
                        val out = s.getOutputStream()
                        out.write("HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n".toByteArray()); out.flush()
                        repeat(100) { out.write('['.code); out.flush(); Thread.sleep(100) }
                    }
                }
            }
            // the same client with a shorter limit, so the test does not wait a minute
            val http = HttpClients.restClient(OkHttpClient(), limitMs = 400L)
            val started = System.nanoTime()
            try {
                runBlocking {
                    // the market clients read the body after await(), as here
                    http.newCall(Request.Builder().url("http://127.0.0.1:${server.localPort}/fapi/v1/ticker/24hr").build())
                        .await().use { it.body?.string() }
                }
                fail("the body never finished")
            } catch (_: IOException) {
            }
            val tookMs = (System.nanoTime() - started) / 1_000_000
            assertTrue("took $tookMs ms", tookMs < 5_000)
            holder.interrupt()
        }
    }
}
