package com.coinfloat.app

import com.coinfloat.app.sync.SecureAuthStore
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class TokenOfflineTest {

    private fun payload(e: Exception) = JSONObject(SecureAuthStore.failurePayload(e))

    @Test
    fun aLostConnectionIsMarkedOfflineForThePage() {
        // no name lookup, refused, a read or the whole call running out of time: all "no connection" to cloud.js
        for (e in listOf(UnknownHostException("securetoken.googleapis.com"), ConnectException("refused"),
            SocketTimeoutException("timeout"), InterruptedIOException("timeout"))) {
            val j = payload(e)
            assertTrue(e.toString(), j.getBoolean("offline"))
            assertFalse("never signs the user out", j.getBoolean("invalid"))
        }
    }

    @Test
    fun anythingElseIsAPlainFailure() {
        val j = payload(IllegalStateException("bad"))
        assertFalse(j.getBoolean("offline"))
        assertFalse(j.getBoolean("invalid"))
    }
}
