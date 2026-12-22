package com.coinfloat.app

import com.coinfloat.app.market.HttpClients
import com.coinfloat.app.sync.SecureAuthStore
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class TokenCallLimitTest {

    @Test
    fun theTokenExchangeHasALimitForTheWholeCall() {
        assertEquals(SecureAuthStore.TOKEN_CALL_LIMIT_MS.toInt(), SecureAuthStore.tokenClient(HttpClients.shared).callTimeoutMillis)
        // the shared client alone has none
        assertEquals(0, HttpClients.shared.callTimeoutMillis)
    }

    @Test
    fun aServerThatNeverAnswersIsGivenUpOnInTime() {
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            // accepts the connection and then says nothing, like a connection that died without a word
            val holder = thread(isDaemon = true) { runCatching { server.accept().use { Thread.sleep(10_000) } } }
            // per-read limit far longer than the call's: only the call limit can end it
            val base = OkHttpClient.Builder().readTimeout(30, TimeUnit.SECONDS).build()
            val http = SecureAuthStore.tokenClient(base, limitMs = 300L)
            val req = Request.Builder().url("http://127.0.0.1:${server.localPort}/token")
                .post(FormBody.Builder().add("grant_type", "refresh_token").build()).build()
            val started = System.nanoTime()
            try {
                http.newCall(req).execute().close()
                fail("no answer came, the call cannot have worked")
            } catch (_: IOException) {
                // the timeout: refreshToken turns it into a network error (no sign-out)
            }
            val tookMs = (System.nanoTime() - started) / 1_000_000
            assertTrue("took $tookMs ms", tookMs < 5_000)
            holder.interrupt()
        }
    }
}
