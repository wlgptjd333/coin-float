package com.coinfloat.app.market

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Single shared OkHttpClient base so every market feed, alert runner, icon loader, and chart bridge
 * reuses one Dispatcher thread pool, ConnectionPool, and TLS session cache.
 */
object HttpClients {
    val shared: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()
    }
}

/**
 * Reconnect pacing shared by the market sockets: 1 s, 2 s, 4 s ... 30 s with each failed try. A socket that opened only
 * starts the count over once it has stayed up for [STABLE_MS]; a server that accepts the connection and drops it at once
 * (too many connections, a subscription it refuses, a socket that stays silent) is then tried less and less often
 * instead of every second around the clock.
 */
object Reconnect {
    private val DELAYS_MS = longArrayOf(1000L, 2000L, 4000L, 8000L, 16000L, 30000L)
    const val STABLE_MS = 60_000L

    fun delayMs(attempt: Int): Long = DELAYS_MS[attempt.coerceIn(0, DELAYS_MS.size - 1)]

    /** The attempt count after a socket opened at [openedAt] (0 when it never opened) dropped at [now]. */
    fun attemptAfterDrop(attempt: Int, openedAt: Long, now: Long): Int =
        if (openedAt > 0L && now - openedAt >= STABLE_MS) 0 else attempt
}

/** Suspends on an OkHttp [Call] and cancels the underlying socket immediately if the coroutine is cancelled. */
suspend fun awaitCall(call: Call): Response = call.await()

/** Suspends on an OkHttp [Call] and cancels the underlying socket immediately if the coroutine is cancelled. */
suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { runCatching { cancel() } }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
            if (cont.isActive) cont.resumeWithException(e)
        }

        override fun onResponse(call: Call, response: Response) {
            if (cont.isActive) {
                cont.resume(response)
            } else {
                response.close()
            }
        }
    })
}
