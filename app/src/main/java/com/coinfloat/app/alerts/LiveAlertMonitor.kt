package com.coinfloat.app.alerts

import android.content.Context
import android.util.Log
import com.coinfloat.app.market.Exchange
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Real-time alerts. Rules marked `live` are checked on the candle that is still forming, the moment the condition is
 * met, instead of a few seconds after the candle closes. Volume spikes fire as soon as the running volume passes the
 * threshold, breakouts and line crosses as soon as the price is through, indicator crosses as soon as the forming value
 * crosses (TradingView's "once per bar"). Each fires at most once per candle; the close check of [AlertRunner] uses the
 * same keys, so a rule never notifies twice for one candle.
 *
 * A socket needs a running process, so this runs inside the floating window's foreground service. Without it the same
 * rules are still checked at every close by [AlertScheduler]. One Binance combined stream and one Hyperliquid socket
 * carry the candles of every (symbol, interval) a live rule uses; nothing is open while there are no live rules.
 */
/**
 * The decisions of [LiveAlertMonitor] about its closed candles, kept pure so they can be tested without sockets.
 */
internal object LiveBars {
    enum class Gate { SKIP, LOAD, EVAL }

    /**
     * What to do with a forming candle: wait while the history is loading (after unlock or a reconnect the closed
     * candles can be hours old, and checking the new candle against them gives false alerts), load the history when it
     * is missing or a candle is missing (once per gap: a market can be closed for the weekend), otherwise check.
     * [lastGapOpen] is the gap whose download succeeded: after a failed one the closed candles are still old.
     */
    fun gate(closedLastOpen: Long?, barOpen: Long, intervalMs: Long, weekly: Boolean, loading: Boolean, lastGapOpen: Long): Gate = when {
        loading -> Gate.SKIP
        closedLastOpen == null -> Gate.LOAD
        closedLastOpen >= barOpen -> Gate.SKIP
        barOpen - closedLastOpen != intervalMs && !weekly && lastGapOpen != barOpen -> Gate.LOAD
        else -> Gate.EVAL
    }

    /**
     * Whether a closed candle opening at [barOpen] may be appended after the newest closed one ([lastOpen]): only the
     * next candle, any later one for a weekly feed (as in [gate]: Hyperliquid's weeks open on Thursdays), or the candle
     * after a gap whose download succeeded ([acceptedGap], the market was closed). After a failed download the history is
     * still old, and appending would leave a hole that [gate] no longer sees.
     */
    fun follows(lastOpen: Long?, barOpen: Long, intervalMs: Long, weekly: Boolean, acceptedGap: Long): Boolean =
        lastOpen != null && barOpen > lastOpen && (barOpen - lastOpen == intervalMs || weekly || barOpen == acceptedGap)

    /**
     * Whether a LOAD of [gate] for a gap starts a download now: the first try for a gap at once, a retry of the same gap
     * (the download failed) at most every [retryMs], so a venue that keeps failing is not asked every 0.7 s.
     */
    fun loadNow(barOpen: Long, triedGapOpen: Long, now: Long, lastLoad: Long, retryMs: Long): Boolean =
        barOpen != triedGapOpen || now < lastLoad || now - lastLoad >= retryMs

    /** A live signal still to be booked: not the one this feed already booked for the rule. */
    fun unbooked(booked: String?, key: String): Boolean = booked != key

    /**
     * How long a venue's socket may stay silent before it is reconnected: [base] at first, doubling with every silent
     * reconnect in a row (a coin delisted from the futures stream is accepted but never sends), up to half an hour.
     * A candle frame brings it back to [base].
     */
    fun silenceLimit(strikes: Int, base: Long): Long = (base shl strikes.coerceIn(0, 4)).coerceAtMost(30 * 60_000L)

    /**
     * Whether a frame carries a candle. Only these reset the backoff: Hyperliquid also sends subscription acks, errors
     * and pongs, and a server that acks and then closes was reconnected (with a history download) every 3 s.
     */
    fun isData(isHl: Boolean, o: JSONObject): Boolean =
        if (isHl) o.optString("channel") == "candle" && o.optJSONObject("data") != null
        else o.optJSONObject("data")?.optJSONObject("k") != null

    /**
     * A downloaded history together with the candles that closed while it was on its way (the download drops the
     * forming candle; if that one closed meanwhile it is kept, not lost until the next reload).
     */
    fun merge(fetched: List<Bar>, current: List<Bar>, max: Int = 500): List<Bar> {
        if (fetched.isEmpty()) return current
        val lastOpen = fetched.last().openTime
        val newer = current.filter { it.openTime > lastOpen }
        return if (newer.isEmpty()) fetched else (fetched + newer).takeLast(max)
    }
}

object LiveAlertMonitor {
    private const val TAG = "LiveAlerts"
    private const val EVAL_MS = 700L                 // a forming candle updates every 250 ms; checking more often adds nothing
    // OkHttp's pings find dead sockets; this only catches a socket that is open but silent (a quiet coin can be silent
    // for a while, so it is generous)
    private const val SILENCE_MS = 120_000L
    private const val HISTORY_GAP_MS = 5_000L        // a missing candle refetches the history at most this often
    private const val HISTORY_RETRY_MS = 60_000L     // a history download that failed is tried again at most this often
    private const val HL_WS = "wss://api.hyperliquid.xyz/ws"
    private const val BN_WS = "wss://fstream.binance.com/market/stream?streams="
    private const val PREFS_SCREEN_OFF = "liveScreenOff"
    private const val PREFS_SCREEN_OFF_V177 = "liveScreenOffOffV177"   // the default-off step ran

    private val http = com.coinfloat.app.market.HttpClients.shared.newBuilder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()
    private val altHttp = http.newBuilder().dns(com.coinfloat.app.market.AlternateDns).build()

    /** Candles of one (symbol, interval): closed ones plus the one forming now. */
    private class Feed(val symbol: String, val interval: String) {
        val lock = Any()
        @Volatile var closed: List<Bar> = emptyList()
        @Volatile var forming: Bar? = null
        @Volatile var lastEval = 0L
        @Volatile var loading = false
        @Volatile var lastLoad = 0L
        @Volatile var lastGapOpen = -1L                 // the gap whose download succeeded (see LiveBars.gate)
        @Volatile var gapTry = -1L                      // the gap whose download was started last
        // per rule, the signal already booked: while it keeps holding on the forming candle (every 0.7 s) the store is
        // not locked and its JSON not parsed again just to find it sent
        val booked = java.util.concurrent.ConcurrentHashMap<String, String>()
        @Volatile var hlCoin: String? = if (Exchange.of(symbol) == Exchange.HYPERLIQUID) LiveAlertMonitor.resolveHlCoin(symbol) else null
    }

    private var app: Context? = null
    private var scope: CoroutineScope? = null
    private val feeds = java.util.concurrent.ConcurrentHashMap<Pair<String, String>, Feed>()
    // the live rules, read once per change instead of on every check (the store parses JSON)
    @Volatile private var rules: List<AlertRule> = emptyList()
    @Volatile private var bnSocket: WebSocket? = null
    @Volatile private var hlSocket: WebSocket? = null
    private val bnGen = java.util.concurrent.atomic.AtomicInteger(0)
    private val hlGen = java.util.concurrent.atomic.AtomicInteger(0)
    @Volatile private var bnRetryMs = 3_000L
    @Volatile private var hlRetryMs = 3_000L
    private var bnRetryJob: Job? = null
    private var hlRetryJob: Job? = null
    private var bnOpenTimer: Job? = null
    private var hlOpenTimer: Job? = null
    @Volatile private var bnOpenedAt = 0L
    @Volatile private var hlOpenedAt = 0L
    @Volatile private var bnLastMsg = 0L
    @Volatile private var hlLastMsg = 0L
    @Volatile private var bnSilent = 0                  // silent reconnects in a row (see LiveBars.silenceLimit)
    @Volatile private var hlSilent = 0
    private var watchdog: Job? = null
    private var screenOn = true
    @Volatile private var paused = false
    @Volatile private var waitingForNetwork = false
    @Volatile private var bnRegionHold = false
    @Volatile var running = false
        private set

    /**
     * Keep watching while the screen is off (costs battery: the candle streams keep the radio awake). Default off since
     * 1.77.0 (user, 2026-12-09): the one-time step below also turns it off where it had been left on, once; switching it
     * on again afterwards is kept. With it off, live rules are still checked at every candle close.
     */
    fun screenOffAllowed(context: Context): Boolean {
        val p = context.applicationContext.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)
        if (!p.getBoolean(PREFS_SCREEN_OFF_V177, false)) {
            p.edit().putBoolean(PREFS_SCREEN_OFF, false).putBoolean(PREFS_SCREEN_OFF_V177, true).apply()
            return false
        }
        return p.getBoolean(PREFS_SCREEN_OFF, false)
    }

    fun setScreenOffAllowed(context: Context, on: Boolean) {
        context.applicationContext.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE).edit().putBoolean(PREFS_SCREEN_OFF, on).putBoolean(PREFS_SCREEN_OFF_V177, true).apply()
        syncPause()
    }

    @Synchronized
    fun start(context: Context) {
        app = context.applicationContext
        BarCache.init(context)
        if (scope == null) scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        running = true
        refresh(context)
    }

    @Synchronized
    fun stop() {
        running = false
        paused = false
        waitingForNetwork = false
        bnRegionHold = false
        bnRetryMs = 3_000L
        hlRetryMs = 3_000L
        bnSilent = 0
        hlSilent = 0
        closeSockets()
        feeds.clear()
        rules = emptyList()
        watchdog?.cancel(); watchdog = null
        scope?.cancel(); scope = null
    }

    /** Screen on / off from the service: with the screen off and watching not allowed, the sockets close until it is on. */
    @Synchronized
    fun setScreenOn(on: Boolean) {
        screenOn = on
        syncPause()
    }

    @Synchronized
    private fun syncPause() {
        val ctx = app ?: return
        val pause = !screenOn && !screenOffAllowed(ctx)
        if (pause == paused) return
        paused = pause
        if (!running || feeds.isEmpty()) return
        if (pause) { Log.d(TAG, "screen off: paused"); watchdog?.cancel(); watchdog = null; closeSockets() }
        else { Log.d(TAG, "resumed"); bnRetryMs = 3_000L; hlRetryMs = 3_000L; feeds.values.forEach { it.forming = null; loadHistory(it, force = true) }; openSockets(); ensureWatchdog() }
    }

    /** The default network changed (Wi-Fi <-> mobile): the old sockets would hang until a ping times out. */
    @Synchronized
    fun reconnectNow() {
        if (!running || paused || feeds.isEmpty()) return
        waitingForNetwork = false
        bnRegionHold = false
        bnRetryMs = 3_000L
        hlRetryMs = 3_000L
        reconnect()
    }

    /** Same network returned after an outage: wake sockets that parked while offline. */
    @Synchronized
    fun resumeAfterNetwork() {
        if (waitingForNetwork) reconnectNow()
    }

    /** Rules changed (or the service started): follow the set of live rules. */
    @Synchronized
    fun refresh(context: Context) {
        if (!running) return
        val wasHeld = bnRegionHold
        bnRegionHold = false
        val ctx = context.applicationContext
        app = ctx
        rules = liveRules(ctx)                                   // new thresholds take effect even when the feeds stay the same
        feeds.values.forEach { it.booked.clear() }             // an edit can clear a rule's sent signals
        val wanted = rules.map { it.symbol to it.interval }.toSet()
        if (wanted == feeds.keys) {
            if (wasHeld && !paused && bnSocket == null && feeds.values.any { it.hlCoin == null }) {
                bnRetryMs = 3_000L
                bnSilent = 0
                openBinanceSocket()
                ensureWatchdog()
            }
            return
        }
        closeSockets()
        feeds.keys.retainAll(wanted)
        wanted.forEach { k -> if (!feeds.containsKey(k)) feeds[k] = Feed(k.first, k.second) }
        if (feeds.isEmpty()) { watchdog?.cancel(); watchdog = null; Log.d(TAG, "no live rules"); return }
        Log.d(TAG, "watching ${feeds.keys}")
        paused = !screenOn && !screenOffAllowed(ctx)
        if (paused) { watchdog?.cancel(); watchdog = null; return }     // no sockets to watch until the screen is on
        feeds.values.forEach { loadHistory(it, force = true) }
        openSockets()
        ensureWatchdog()
    }

    private fun ensureWatchdog() {
        if (watchdog?.isActive == true) return
        watchdog = scope?.launch {
            var ticks = 0
            while (isActive) {
                delay(10_000L)
                if (!paused) {
                    val now = System.currentTimeMillis()
                    if (bnSocket != null && now - bnLastMsg > LiveBars.silenceLimit(bnSilent, SILENCE_MS)) { bnSilent++; reconnectVenue(isHl = false) }
                    if (hlSocket != null && now - hlLastMsg > LiveBars.silenceLimit(hlSilent, SILENCE_MS)) { hlSilent++; reconnectVenue(isHl = true) }
                }
                // Hyperliquid closes sockets that send nothing for a minute; it wants its own ping message (its pong
                // also counts as a message for the silence check)
                if (++ticks % 2 == 0) hlSocket?.send("{\"method\":\"ping\"}")
            }
        }
    }

    /** Live rules this monitor can serve (divergences need confirmed pivots). */
    fun liveRules(context: Context): List<AlertRule> = AlertStore(context).activeRules().filter {
        it.live && it.kind != "div" && it.kind != "exh" && it.kind != "sc" &&
            (Exchange.of(it.symbol) != Exchange.HYPERLIQUID || it.interval in com.coinfloat.app.market.HyperliquidClient.INTERVALS)
    }

    @Synchronized
    private fun reconnect() {
        if (!running || paused || feeds.isEmpty()) return
        Log.d(TAG, "reconnecting")
        closeSockets()
        feeds.values.forEach { it.forming = null; loadHistory(it, force = true) }      // fill what closed while it was down
        openSockets()
    }

    /**
     * [current]: the socket generation a retry was for. Checked under the lock, because a retry that passed its check just
     * before a reconnect opened a new socket would otherwise tear that one down.
     */
    @Synchronized
    private fun reconnectVenue(isHl: Boolean, current: (() -> Boolean)? = null) {
        if (!running || paused || feeds.isEmpty()) return
        if (current != null && !current()) return
        Log.d(TAG, "reconnecting ${if (isHl) "Hyperliquid" else "Binance"}")
        if (isHl) {
            closeHyperliquidSocket()
            feeds.values.filter { it.hlCoin != null }.forEach { it.forming = null; loadHistory(it, force = true) }
            openHyperliquidSocket()
        } else {
            closeBinanceSocket()
            feeds.values.filter { it.hlCoin == null }.forEach { it.forming = null; loadHistory(it, force = true) }
            openBinanceSocket()
        }
    }

    /** After a failure: try again per venue with independent backoff (3 s .. 1 min), so one venue outage never storms the other. */
    private fun retryLater(isHl: Boolean, current: () -> Boolean, minDelayMs: Long = 0L) {
        synchronized(this) {
            if (!running || paused || !current()) return
            if (com.coinfloat.app.market.NetworkGate.offline) {
                waitingForNetwork = true
                if (isHl) closeHyperliquidSocket() else closeBinanceSocket()
                return
            }
            val wait: Long
            if (isHl) {
                val nextGen = hlGen.incrementAndGet()
                hlOpenTimer?.cancel(); hlOpenTimer = null
                hlOpenedAt = 0L
                hlSocket?.cancel(); hlSocket = null
                wait = maxOf(hlRetryMs, minDelayMs)
                hlRetryMs = (hlRetryMs * 2).coerceAtMost(60_000L)
                hlRetryJob?.cancel()
                hlRetryJob = scope?.launch { delay(wait); reconnectVenue(isHl = true) { nextGen == hlGen.get() } }
            } else {
                val nextGen = bnGen.incrementAndGet()
                bnOpenTimer?.cancel(); bnOpenTimer = null
                bnOpenedAt = 0L
                bnSocket?.cancel(); bnSocket = null
                wait = maxOf(bnRetryMs, minDelayMs)
                bnRetryMs = (bnRetryMs * 2).coerceAtMost(60_000L)
                bnRetryJob?.cancel()
                bnRetryJob = scope?.launch { delay(wait); reconnectVenue(isHl = false) { nextGen == bnGen.get() } }
            }
        }
    }

    private fun closeBinanceSocket() {
        bnGen.incrementAndGet()
        bnRetryJob?.cancel(); bnRetryJob = null
        bnOpenTimer?.cancel(); bnOpenTimer = null
        bnOpenedAt = 0L
        bnSocket?.cancel(); bnSocket = null
    }

    private fun closeHyperliquidSocket() {
        hlGen.incrementAndGet()
        hlRetryJob?.cancel(); hlRetryJob = null
        hlOpenTimer?.cancel(); hlOpenTimer = null
        hlOpenedAt = 0L
        hlSocket?.cancel(); hlSocket = null
    }

    private fun closeSockets() {
        closeBinanceSocket()
        closeHyperliquidSocket()
    }

    /** [gapOpen]: the forming candle after a gap; it counts as handled only once the download succeeds. */
    private fun loadHistory(f: Feed, force: Boolean = false, gapOpen: Long? = null) {
        val now = System.currentTimeMillis()
        synchronized(f.lock) {
            if (f.loading || (!force && now - f.lastLoad in 0 until HISTORY_GAP_MS)) return
            f.loading = true
            f.lastLoad = now
        }
        scope?.launch {
            try {
                val bars = AlertRunner.fetchBars(f.symbol, f.interval, System.currentTimeMillis())
                if (bars.isNotEmpty()) synchronized(f.lock) {
                    f.closed = LiveBars.merge(bars, f.closed)
                    if (gapOpen != null) f.lastGapOpen = gapOpen
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "history ${f.symbol} ${f.interval}: ${e.message}")
            } finally {
                synchronized(f.lock) { f.loading = false }
            }
        } ?: synchronized(f.lock) { f.loading = false }
    }

    private fun openSockets() {
        openBinanceSocket()
        openHyperliquidSocket()
    }

    private fun openBinanceSocket() {
        val bn = feeds.values.filter { it.hlCoin == null }
        val sc = scope ?: return
        if (bn.isEmpty() || bnRegionHold) return
        if (com.coinfloat.app.market.NetworkGate.offline) { waitingForNetwork = true; return }
        bnLastMsg = System.currentTimeMillis()
        bnOpenedAt = 0L
        val gen = bnGen.incrementAndGet()
        val streams = bn.joinToString("/") { it.symbol.lowercase() + "@kline_" + it.interval }
        val req = Request.Builder().url(BN_WS + streams).build()
        val wsListener = listener(isHl = false, current = { gen == bnGen.get() }) { text ->
            val o = JSONObject(text)
            if (!LiveBars.isData(isHl = false, o)) return@listener false
            val d = o.getJSONObject("data")
            val k = d.getJSONObject("k")
            val f = feeds[d.optString("s") to k.optString("i")] ?: return@listener false
            val bar = Bar(k.getLong("t"), k.getString("o").toDouble(), k.getString("h").toDouble(), k.getString("l").toDouble(),
                k.getString("c").toDouble(), k.getString("v").toDouble(), k.getString("V").toDouble())
            onCandle(f, bar, k.optBoolean("x"))
            true
        }
        bnSocket = com.coinfloat.app.market.SocketRace.open(sc, wsListener) { i, l ->
            (if (i == 1) altHttp else http).newWebSocket(req, l)
        }
        bnOpenTimer?.cancel()
        bnOpenTimer = sc.launch {
            delay(com.coinfloat.app.market.Reconnect.OPEN_LIMIT_MS)
            if (gen == bnGen.get() && bnOpenedAt == 0L) {
                Log.w(TAG, "Binance live alert socket did not open in time: retrying")
                retryLater(isHl = false, current = { gen == bnGen.get() })
            }
        }
    }

    private fun openHyperliquidSocket() {
        val hl = feeds.values.filter { it.hlCoin != null }
        val sc = scope ?: return
        if (hl.isEmpty()) return
        if (com.coinfloat.app.market.NetworkGate.offline) { waitingForNetwork = true; return }
        hlLastMsg = System.currentTimeMillis()
        hlOpenedAt = 0L
        val gen = hlGen.incrementAndGet()
        val req = Request.Builder().url(HL_WS).build()
        val wsListener = object : WebSocketListener() {
            val inner = listener(isHl = true, current = { gen == hlGen.get() }) { text ->
                val o = JSONObject(text)
                if (!LiveBars.isData(isHl = true, o)) return@listener false
                val d = o.getJSONObject("data")
                val f = hl.firstOrNull { it.hlCoin == d.optString("s") && it.interval == d.optString("i") } ?: return@listener false
                val v = d.optString("v").toDoubleOrNull() ?: 0.0
                onCandle(f, Bar(d.getLong("t"), d.getString("o").toDouble(), d.getString("h").toDouble(), d.getString("l").toDouble(),
                    d.getString("c").toDouble(), v, v / 2), false)
                true
            }
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (gen != hlGen.get()) return
                hl.forEach { f ->
                    webSocket.send(JSONObject().put("method", "subscribe").put("subscription",
                        JSONObject().put("type", "candle").put("coin", f.hlCoin).put("interval", f.interval)).toString())
                }
                inner.onOpen(webSocket, response)
            }
            override fun onMessage(webSocket: WebSocket, text: String) = inner.onMessage(webSocket, text)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = inner.onFailure(webSocket, t, response)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = inner.onClosing(webSocket, code, reason)
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = inner.onClosed(webSocket, code, reason)
        }
        hlSocket = com.coinfloat.app.market.SocketRace.open(sc, wsListener) { i, l ->
            (if (i == 1) altHttp else http).newWebSocket(req, l)
        }
        hlOpenTimer?.cancel()
        hlOpenTimer = sc.launch {
            delay(com.coinfloat.app.market.Reconnect.OPEN_LIMIT_MS)
            if (gen == hlGen.get() && hlOpenedAt == 0L) {
                Log.w(TAG, "Hyperliquid live alert socket did not open in time: retrying")
                retryLater(isHl = true, current = { gen == hlGen.get() })
            }
        }
    }

    /** [handle] answers whether the frame was a candle it used; only those reset the backoff (see LiveBars.isData). */
    private fun listener(isHl: Boolean, current: () -> Boolean, handle: (String) -> Boolean) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            if (!current()) return
            val now = System.currentTimeMillis()
            if (isHl) {
                hlOpenedAt = now; hlLastMsg = now
                hlOpenTimer?.cancel(); hlOpenTimer = null
            } else {
                bnOpenedAt = now; bnLastMsg = now
                bnOpenTimer?.cancel(); bnOpenTimer = null
            }
        }
        override fun onMessage(webSocket: WebSocket, text: String) {
            if (!current()) return
            // any frame shows the socket is alive (Hyperliquid's pong too); only a candle shows it is useful
            if (isHl) hlLastMsg = System.currentTimeMillis() else bnLastMsg = System.currentTimeMillis()
            val data = try { handle(text) } catch (e: Exception) { Log.w(TAG, "bad message: ${e.message}"); false }
            if (!data) return
            if (isHl) {
                hlRetryMs = 3_000L
                hlSilent = 0
            } else {
                bnRetryMs = 3_000L
                bnSilent = 0
            }
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (!current()) return
            Log.w(TAG, "socket failed: ${t.message}")
            if (!isHl && com.coinfloat.app.market.BinanceFuturesClient.isRegionBlock(response?.code)) {
                synchronized(this@LiveAlertMonitor) { bnRegionHold = true; closeBinanceSocket() }
                return
            }
            val minDelay = com.coinfloat.app.market.RateLimitGate.retryAfterMs(response?.code, response?.header("Retry-After"))
            retryLater(isHl, current, minDelay)
        }
        // The exchange closes the socket (Binance after 24 hours, maintenance): answer the close so OkHttp finishes it and
        // onClosed reconnects. Without the answer it stayed half closed until a ping failed, up to 40 s with no alerts.
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (!current()) return
            retryLater(isHl, current)
        }
    }

    /** A candle update: roll the forming candle into the closed list when a new one starts, then check (throttled). */
    private fun onCandle(f: Feed, bar: Bar, isClosed: Boolean) {
        val prev = f.forming
        if (prev != null && bar.openTime > prev.openTime) appendClosed(f, prev)
        if (isClosed) { appendClosed(f, bar); f.forming = null; return }       // the close check of AlertRunner covers it
        f.forming = bar
        val now = System.currentTimeMillis()
        if (now - f.lastEval in 0 until EVAL_MS) return
        f.lastEval = now
        val closed = f.closed
        // A gap may be missed candles OR a legitimate weekend/holiday closure (TradFi/HIP-3). Refresh history once per gap.
        when (LiveBars.gate(closed.lastOrNull()?.openTime, bar.openTime, AlertTime.length(f.interval), f.interval == "1w", f.loading, f.lastGapOpen)) {
            LiveBars.Gate.SKIP -> return
            LiveBars.Gate.LOAD -> {
                if (closed.isEmpty()) {
                    // the first download failed: try again now and then, the socket alone never brings the history
                    if (now - f.lastLoad !in 0 until HISTORY_RETRY_MS) loadHistory(f, force = true)
                } else if (LiveBars.loadNow(bar.openTime, f.gapTry, now, f.lastLoad, HISTORY_RETRY_MS)) {
                    f.gapTry = bar.openTime
                    loadHistory(f, force = true, gapOpen = bar.openTime)
                }
                return
            }
            LiveBars.Gate.EVAL -> Unit
        }
        // Zero-copy view over (closed + forming bar) — avoids copying 500 Bar refs every 700ms
        val view = object : AbstractList<Bar>() {
            override val size: Int get() = closed.size + 1
            override fun get(index: Int): Bar = if (index < closed.size) closed[index] else bar
        }
        evaluate(f, view)
    }

    private fun appendClosed(f: Feed, bar: Bar) {
        synchronized(f.lock) {
            val c = f.closed
            // an empty list (the first download failed) or a hole: wait for the download, which brings this candle too
            if (!LiveBars.follows(c.lastOrNull()?.openTime, bar.openTime, AlertTime.length(f.interval), f.interval == "1w", f.lastGapOpen)) return
            f.closed = (if (c.size >= 500) c.drop(c.size - 499) else c) + bar
        }
    }

    private fun evaluate(f: Feed, bars: List<Bar>) {
        val ctx = app ?: return
        val mine = this.rules.filter { it.symbol == f.symbol && it.interval == f.interval }
        if (mine.isEmpty()) return
        val fired = ArrayList<Pair<AlertRule, Signal>>()
        for (r in mine) {
            val sig = runCatching { AlertRunner.evaluate(r, bars) }.getOrNull() ?: continue
            fired += r to sig
        }
        val fresh = fired.filter { LiveBars.unbooked(f.booked[it.first.id], it.second.key) }
        if (fresh.isEmpty()) return
        val now = System.currentTimeMillis()
        val events = ArrayList<AlertEvent>()
        var disabled = false
        synchronized(AlertStore.LOCK) {
            val store = AlertStore(ctx)
            val state = store.state()
            val disable = HashSet<String>()
            // a one-shot rule the close check used up, or a rule edited while it was checked (the next check uses the new settings)
            val stored = store.activeRules().associateBy { it.id }
            for ((r, sig) in fresh) {
                if (stored[r.id] != r) continue
                val st = state.optJSONObject(r.id) ?: JSONObject()
                val sent = st.optJSONArray("keys") ?: JSONArray()
                f.booked[r.id] = sig.key
                if ((0 until sent.length()).any { sent.optString(it) == sig.key }) continue
                sent.put(sig.key)
                while (sent.length() > 20) sent.remove(0)
                st.put("keys", sent)
                state.put(r.id, st)
                events += AlertEvent(r.id, r.symbol, r.interval, sig.candleTime, now, sig.title, liveDetail(sig.brief), sig.dir, live = true)
                if (r.once) disable += r.id
            }
            if (events.isEmpty()) return
            store.saveState(state)
            if (disable.isNotEmpty()) {
                store.saveRules(store.rules().map { if (it.id in disable) it.copy(on = false) else it })
                disabled = true
            }
            store.addHistory(events)
        }
        events.forEach { AlertNotifier.post(ctx, it) }
        Log.d(TAG, "fired ${events.map { it.title }}")
        if (disabled) scope?.launch { refresh(ctx); AlertScheduler.schedule(ctx) }
    }

    /** The engine describes a closed candle ("... 위에서 마감"); a live signal is about the price right now. */
    fun liveDetail(text: String) = text.replace("에서 마감", "에서 거래 중")

    /** Re-resolves Hyperliquid coin casing (e.g. KPEPE -> kPEPE) once the venue listing arrives after cold start. */
    @Synchronized
    fun onListingLoaded() {
        if (!running || feeds.isEmpty()) return
        var changed = false
        for (f in feeds.values) {
            if (Exchange.of(f.symbol) != Exchange.HYPERLIQUID) continue
            val resolved = resolveHlCoin(f.symbol)
            if (f.hlCoin != resolved) {
                f.hlCoin = resolved
                f.forming = null
                changed = true
            }
        }
        if (changed && !paused) reconnectVenue(isHl = true)
    }

    private fun resolveHlCoin(symbol: String): String {
        val hl = com.coinfloat.app.market.HyperliquidClient
        return com.coinfloat.app.market.MarketDataRepository.getInstance().getSymbolInfo(symbol)?.pair ?: hl.guessCoin(symbol)
    }
}
