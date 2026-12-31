package com.coinfloat.app.market

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
    /** Binance's REST API (fapi): one gate for every caller in the app. */
    val binanceRest = RateLimitGate()

    /** Hyperliquid's info API. */
    val hyperliquidRest = RateLimitGate()

    val shared: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()
    }

    /**
     * Closes the REST connections nobody is using (every client shares one pool; open sockets stay). On a thread of its
     * own: closing one writes a last message to it, which Android does not allow on the main thread.
     */
    fun dropIdle() {
        shared.dispatcher.executorService.execute { runCatching { shared.connectionPool.evictAll() } }
    }

    /**
     * After a request that got no answer: the connection it went over is dead, but OkHttp keeps it for the next request,
     * which then fails the same way 10 s later. The connection leaves the pool as soon as the failed call lets go of it.
     */
    fun noteFailure(e: Throwable) {
        if (e is java.io.InterruptedIOException) dropIdle()
    }

    /**
     * The longest one exchange REST call may take, name lookup to last byte. OkHttp's own limits are per step (connect
     * 10 s, each read 10-15 s), so an answer that trickled in (a weak signal, a captive portal) kept the call going for
     * minutes, and with it the lock it was made under: the market list, the radar, the symbol list and a Hyperliquid
     * group's 24 h stats each wait for the one download in flight, so every screen that asked for them waited too.
     * Generous for the largest answer (exchangeInfo, about 1 MB, gzipped on the way); a list that fails keeps its disk copy.
     */
    const val REST_CALL_LIMIT_MS = 60_000L

    fun restClient(base: OkHttpClient, limitMs: Long = REST_CALL_LIMIT_MS): OkHttpClient =
        base.newBuilder().callTimeout(limitMs, TimeUnit.MILLISECONDS).build()

    /** The client for exchange REST calls (see [REST_CALL_LIMIT_MS]). */
    val rest: OkHttpClient by lazy { restClient(shared) }

    /** How long the chart page waits for a request it hands the app (inst.js cbFetch): it gives up after this. */
    const val PAGE_PROXY_LIMIT_MS = 25_000L

    /**
     * The client for the chart page's Coinbase requests (only the page's allowed URL, no redirects). OkHttp's own limits
     * are per step (connect 8 s, each read 15 s), so an answer that trickled in kept the call, a connection and a thread
     * busy for minutes after the page had given up and thrown the answer away; the whole call now ends when the page does.
     */
    fun pageProxyClient(base: OkHttpClient): OkHttpClient = base.newBuilder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .callTimeout(PAGE_PROXY_LIMIT_MS, TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()
}

/**
 * Whether the system reports no default network at all (airplane mode, no signal). Set only by the floating window's
 * service, which listens for network changes and wakes the sockets when one comes up
 * ([MarketDataRepository.resumeAfterNetwork]); false whenever nobody listens, so a socket then keeps its own retries.
 * While it is set a socket waits instead of retrying: every try (a name lookup that could only fail, then the next 1-30 s
 * backoff step) woke the app about twice a minute for as long as the screen stayed on without a network.
 */
object NetworkGate {
    private val none = java.util.concurrent.atomic.AtomicBoolean(false)

    val offline: Boolean get() = none.get()

    /** The system reports no default network (none when the service started, or the last one went away). */
    fun lost() = none.set(true)

    /** A default network is up. True when there was none before: what waited for one can go now. */
    fun available(): Boolean = none.getAndSet(false)

    /** Nobody listens to network changes any more: a socket goes back to its own retries. */
    fun reset() = none.set(false)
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

    /**
     * How long a try may take to open before the backoff starts, handshakes included. A hanging connection is covered by
     * the ones started next to it ([SocketRace]); this only ends a try in which none of them got through.
     */
    const val OPEN_LIMIT_MS = 15_000L

    /** The attempt count after a socket opened at [openedAt] (0 when it never opened) dropped at [now]. */
    fun attemptAfterDrop(attempt: Int, openedAt: Long, now: Long): Int =
        if (openedAt > 0L && now - openedAt >= STABLE_MS) 0 else attempt

    /**
     * The attempt count after a socket opened at [openedAt] was given up for saying nothing since [lastMessageAt]: it was
     * of use only until then. Counting to the moment it was given up made every silent socket look stable (the silence
     * limit itself can be longer than [STABLE_MS]) and started the backoff over each time.
     */
    fun attemptAfterSilence(attempt: Int, openedAt: Long, lastMessageAt: Long): Int =
        attemptAfterDrop(attempt, openedAt, lastMessageAt)
}

/**
 * Holds calls to one API after it answered "too many requests". Binance answers 429 when its per-IP limit is used up
 * (a carrier's shared IP counts everyone behind it) and bans the IP with 418, for minutes up to days, when the calls keep
 * coming; both answers carry Retry-After in seconds. Until then calls fail at once without touching the network.
 */
class RateLimitGate(private val clock: () -> Long = { System.currentTimeMillis() }) {
    @Volatile
    private var hold: Pair<Long, Long>? = null

    fun remainingMs(): Long {
        val h = hold ?: return 0L
        val now = clock()
        return if (now in h.first until h.second) h.second - now else 0L
    }

    /** Records an answer; only 429 and 418 close the gate. */
    fun note(code: Int, retryAfter: String?) {
        val wait = retryAfterMs(code, retryAfter)
        if (wait <= 0L) return
        val now = clock()
        val next = now + wait
        val cur = hold
        val curUntil = if (cur != null && now in cur.first until cur.second) cur.second else Long.MIN_VALUE
        if (next > curUntil) hold = now to next
    }

    /** Throws [RateLimitedException] while the gate is closed. */
    fun check() {
        val left = remainingMs()
        if (left > 0L) throw RateLimitedException(left)
    }

    companion object {
        const val DEFAULT_WAIT_MS = 60_000L
        const val MAX_WAIT_MS = 3L * 24 * 3_600_000L

        /** How long to wait after an answer: 0 unless it is 429 or 418; Retry-After in seconds, else a minute. */
        fun retryAfterMs(code: Int?, retryAfter: String?): Long {
            if (code != 429 && code != 418) return 0L
            val seconds = retryAfter?.trim()?.toLongOrNull()
            return if (seconds != null && seconds >= 0L) (seconds * 1000L).coerceIn(1_000L, MAX_WAIT_MS) else DEFAULT_WAIT_MS
        }
    }
}

class RateLimitedException(val waitMs: Long) : IOException("Rate limited for ${waitMs / 1000} s more")

/**
 * Whether something done at [at] is less than [maxAgeMs] old at [now]. A time after [now] (the clock was set back since,
 * by hand or by a network time correction) counts as old: `now - at < maxAgeMs` took it as fresh until the clock caught
 * up again, which could keep a list or a snapshot from refreshing, or a failed download from being retried, for days.
 */
fun ageWithin(at: Long, now: Long, maxAgeMs: Long): Boolean = now - at in 0 until maxAgeMs

/** A value that is good for [maxAgeMs] after it was put (things that rarely change, asked for often). */
class Expiring<T : Any>(private val maxAgeMs: Long, private val clock: () -> Long = { System.currentTimeMillis() }) {
    @Volatile
    private var entry: Pair<Long, T>? = null

    fun get(): T? = entry?.takeIf { clock() - it.first in 0 until maxAgeMs }?.second

    fun put(value: T) {
        entry = clock() to value
    }
}

/**
 * One download shared by everyone who asks for it within [maxAgeMs]: callers that arrive while it runs wait for it
 * instead of starting their own, and a caller right after it gets the same answer. A failed or cancelled download, or
 * an answer [keep] refuses (an empty list), is not kept; the next caller tries again.
 */
class SharedFetch<T : Any>(
    maxAgeMs: Long,
    private val keep: (T) -> Boolean = { true },
    clock: () -> Long = { System.currentTimeMillis() }
) {
    private val last = Expiring<T>(maxAgeMs, clock)
    private val running = Mutex()

    suspend fun get(load: suspend () -> T): T {
        last.get()?.let { return it }
        return running.withLock { last.get() ?: load().also { if (keep(it)) last.put(it) } }
    }
}

/**
 * Keys whose last try failed, so that a caller asked again and again (rows of a list scrolling past) leaves the network
 * alone for [retryMs] before the next try.
 */
class RecentFailures(private val retryMs: Long, private val clock: () -> Long = { System.currentTimeMillis() }) {
    private val failedAt = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /** Whether [key] failed less than [retryMs] ago (a clock set back does not count). */
    fun blocked(key: String): Boolean {
        val at = failedAt[key] ?: return false
        if (clock() - at in 0 until retryMs) return true
        failedAt.remove(key, at)
        return false
    }

    fun failed(key: String) {
        failedAt[key] = clock()
    }

    fun succeeded(key: String) {
        failedAt.remove(key)
    }
}

/** Suspends on an OkHttp [Call] and cancels the underlying socket immediately if the coroutine is cancelled. */
suspend fun awaitCall(call: Call): Response = call.await()

/** Suspends on an OkHttp [Call] and cancels the underlying socket immediately if the coroutine is cancelled. */
@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { runCatching { cancel() } }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
            if (cont.isActive) cont.resumeWithException(e)
        }

        override fun onResponse(call: Call, response: Response) {
            // A cancellation that lands after the response arrived but before the coroutine ran again (a timeout, a
            // symbol switch, a closed screen) drops the value: the handler closes the response then, or its pooled
            // connection would leak (OkHttp's "A connection was leaked" warning).
            if (cont.isActive) {
                cont.resume(response) { response.close() }
            } else {
                response.close()
            }
        }
    })
}
