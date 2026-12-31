package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.Dns
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.net.Inet4Address
import java.net.InetAddress

/**
 * How long a connection usually takes to open on this network, measured from the ones that did, and from it how long to
 * wait before a second one is started next to it: the smoothed time plus four times its deviation, TCP's own rule for
 * "this should have been answered by now" (RFC 6298). A fast network gets its second try sooner, a slow one is not sent
 * extra connections it does not need.
 */
class ConnectPace {
    private var smoothed = 0.0
    private var deviation = 0.0

    @Synchronized
    fun note(openMs: Long) {
        val ms = openMs.coerceIn(1L, 60_000L).toDouble()
        if (smoothed == 0.0) {
            smoothed = ms
            deviation = ms / 2
        } else {
            deviation = 0.75 * deviation + 0.25 * kotlin.math.abs(smoothed - ms)
            smoothed = 0.875 * smoothed + 0.125 * ms
        }
    }

    @Synchronized
    fun hedgeMs(): Long = if (smoothed == 0.0) FIRST_MS else (smoothed + 4 * deviation).toLong().coerceIn(MIN_MS, MAX_MS)

    /** Another network: what was measured says nothing about it. */
    @Synchronized
    fun reset() {
        smoothed = 0.0
        deviation = 0.0
    }

    companion object {
        const val FIRST_MS = 1_500L
        const val MIN_MS = 800L
        const val MAX_MS = 5_000L
        val sockets = ConnectPace()
    }
}

/**
 * The server's addresses in another order: the other address family first (IPv6 set up but not working is the usual
 * dead first address), else the next address. OkHttp tries them one after the other, 10 s each.
 */
object AlternateDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> = reorder(Dns.SYSTEM.lookup(hostname))

    fun reorder(all: List<InetAddress>): List<InetAddress> {
        if (all.size < 2) return all
        val v4 = all.first() is Inet4Address
        val (same, other) = all.partition { (it is Inet4Address) == v4 }
        return if (other.isNotEmpty()) other + same else all.drop(1) + all.first()
    }
}

/**
 * One WebSocket for the caller, opened by up to [MAX] connections: when the first has not opened after [hedgeMs], a
 * second starts next to it, and a third after twice that again. The first to open is the socket and the others are dropped.
 * The first one is never given up for being slow, so a slow line loses nothing, and one that hangs (its packets lost
 * while the phone's network was waking up, a dead address) costs a second or two instead of 10.
 */
class SocketRace private constructor(
    private val scope: CoroutineScope,
    private val hedgeMs: Long,
    private val pace: ConnectPace?,
    private val open: (Int, WebSocketListener) -> WebSocket,
    private val listener: WebSocketListener
) : WebSocket {
    private val lock = Any()
    private val running = HashMap<Int, WebSocket?>()
    private var started = 0
    private var winner = -1
    private var winning: WebSocket? = null
    private var closed = false
    private var timer: Job? = null

    private fun start() {
        val i: Int
        synchronized(lock) {
            if (closed || winner >= 0 || started >= MAX) return
            i = started++
            running[i] = null
        }
        val ws = open(i, Contender(i, System.nanoTime()))
        val late = synchronized(lock) {
            if (running.containsKey(i)) running[i] = ws
            closed || (winner >= 0 && winner != i)
        }
        if (late) runCatching { ws.cancel() }
    }

    private fun startTimer() {
        val job = scope.launch {
            delay(hedgeMs)
            start()
            delay(hedgeMs * 2)
            start()
        }
        val over = synchronized(lock) { timer = job; closed || winner >= 0 }
        if (over) job.cancel()
    }

    private inner class Contender(private val i: Int, private val startedAt: Long) : WebSocketListener() {
        private fun won() = synchronized(lock) { winner == i && !closed }

        override fun onOpen(webSocket: WebSocket, response: Response) {
            val losers: List<WebSocket>
            synchronized(lock) {
                if (closed || winner >= 0) {
                    runCatching { webSocket.cancel() }
                    return
                }
                winner = i
                winning = webSocket
                losers = running.filterKeys { it != i }.values.filterNotNull()
                running.clear()
                timer?.cancel()
            }
            pace?.note((System.nanoTime() - startedAt) / 1_000_000L)
            losers.forEach { runCatching { it.cancel() } }
            listener.onOpen(webSocket, response)
        }

        override fun onMessage(webSocket: WebSocket, text: String) { if (won()) listener.onMessage(webSocket, text) }
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) { if (won()) listener.onMessage(webSocket, bytes) }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { if (won()) listener.onClosing(webSocket, code, reason) }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { if (won()) listener.onClosed(webSocket, code, reason) }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val rest: List<WebSocket>
            synchronized(lock) {
                if (closed || (winner >= 0 && winner != i)) return
                running.remove(i)
                // the server answered and refused (429, 451): another connection gets the same answer
                if (winner < 0 && response == null && running.isNotEmpty()) return
                closed = true
                timer?.cancel()
                rest = running.values.filterNotNull()
                running.clear()
            }
            rest.forEach { runCatching { it.cancel() } }
            listener.onFailure(webSocket, t, response)
        }
    }

    private fun end(): WebSocket? {
        val rest: List<WebSocket>
        val won: WebSocket?
        synchronized(lock) {
            if (winner < 0) closed = true
            timer?.cancel()
            rest = running.values.filterNotNull()
            running.clear()
            won = winning
        }
        rest.forEach { runCatching { it.cancel() } }       // not open yet: a close would let the handshake go on
        return won
    }

    override fun request(): Request = synchronized(lock) { winning }?.request() ?: Request.Builder().url("https://localhost/").build()
    override fun queueSize(): Long = synchronized(lock) { winning }?.queueSize() ?: 0L
    override fun send(text: String): Boolean = synchronized(lock) { winning }?.send(text) ?: false
    override fun send(bytes: ByteString): Boolean = synchronized(lock) { winning }?.send(bytes) ?: false
    override fun close(code: Int, reason: String?): Boolean = end()?.close(code, reason) ?: true
    override fun cancel() { end()?.cancel() }

    companion object {
        const val MAX = 3

        fun open(
            scope: CoroutineScope,
            listener: WebSocketListener,
            pace: ConnectPace? = ConnectPace.sockets,
            hedgeMs: Long = pace?.hedgeMs() ?: ConnectPace.FIRST_MS,
            open: (Int, WebSocketListener) -> WebSocket
        ): WebSocket = SocketRace(scope, hedgeMs, pace, open, listener).also { it.start(); it.startTimer() }
    }
}
