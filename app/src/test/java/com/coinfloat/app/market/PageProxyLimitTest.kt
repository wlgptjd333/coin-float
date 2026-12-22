package com.coinfloat.app.market

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class PageProxyLimitTest {

    @Test
    fun theWholeCallEndsWhenThePageGivesUp() {
        // before: no limit for the whole call; only per-step ones (8 s connect, 15 s per read)
        val http = HttpClients.pageProxyClient(HttpClients.shared)
        assertEquals(HttpClients.PAGE_PROXY_LIMIT_MS.toInt(), http.callTimeoutMillis)
        assertEquals(25_000, http.callTimeoutMillis)                     // inst.js cbFetch: setTimeout(..., 25000)
        assertEquals(15_000, http.readTimeoutMillis)
        assertFalse(http.followRedirects)
        assertFalse(http.followSslRedirects)
    }

    @Test
    fun anAnswerThatTricklesInIsGivenUpOn() {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            // headers at once, then one byte of body now and then: each read is well inside the read limit
            val holder = thread(isDaemon = true) {
                runCatching {
                    server.accept().use { s ->
                        val out = s.getOutputStream()
                        out.write("HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n".toByteArray()); out.flush()
                        repeat(100) { out.write('['.code); out.flush(); Thread.sleep(100) }
                    }
                }
            }
            // the proxy's client with a shorter call limit, so the test does not wait 25 s
            val http = HttpClients.pageProxyClient(OkHttpClient()).newBuilder().callTimeout(400, TimeUnit.MILLISECONDS).build()
            val started = System.nanoTime()
            try {
                http.newCall(Request.Builder().url("http://127.0.0.1:${server.localPort}/c").build()).execute().use { it.body?.string() }
                fail("the body never finished")
            } catch (_: IOException) {
            }
            val tookMs = (System.nanoTime() - started) / 1_000_000
            assertTrue("took $tookMs ms", tookMs < 5_000)
            holder.interrupt()
        }
    }
}
