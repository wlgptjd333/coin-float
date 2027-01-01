package com.coinfloat.app.alerts

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.coinfloat.app.MainActivity
import com.coinfloat.app.R
import com.coinfloat.app.ui.SettingsViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Rules, per-rule progress and the fired history, in one small SharedPreferences file. */
class AlertStore(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)
    // The history in its own file: in cf_alerts every check's state write rewrote and synced it too (100 alerts, about
    // 50 KB, at each of the ~100 checks a day with the screen off); now that write is a few KB.
    private val hist = app.getSharedPreferences(HISTORY_PREFS, Context.MODE_PRIVATE)

    fun rules(): List<AlertRule> {
        if (prefs.contains("rules")) return AlertRule.listFromJson(prefs.getString("rules", "[]"))
        synchronized(LOCK) {
            if (prefs.contains("rules")) return AlertRule.listFromJson(prefs.getString("rules", "[]"))
            // First run: the built-in minimalist profile (alerts.js BUILTIN_ALERT_PROFILES[0]) on BTC only.
            // Mark already-closed candles as seen so 4h/1d rules don't fire stale pre-install notifications.
            val defaults = defaultRules("BTCUSDT")
            saveRules(defaults)
            val now = System.currentTimeMillis()
            val st = state()
            defaults.forEach { r ->
                if (!st.has(r.id)) {
                    st.put(r.id, JSONObject().put("last", AlertTime.lastClosedOpen(AlertTime.key(r.symbol, r.interval), now)))
                }
            }
            saveState(st)
            return defaults
        }
    }

    private fun defaultRules(symbol: String): List<AlertRule> {
        val s = symbol.uppercase()
        val id = "def-${s.lowercase()}"
        return listOf(
            // "look now": a 5m volume burst with a real move, at the close (no live socket). 2026-06..11: the next 15 min were
            // among the busiest 10 % 64 % (BTC) / 53 % (ETH) of the time, 2.0 / 3.8 a day (results-2026-12-17-vola.txt).
            // No 3m rule: about once in 5 days for both coins, and a check every 3 min while the screen is on.
            AlertRule(id = "$id-vol5m", symbol = s, interval = "5m", kind = "vol", mult = 3.0, vlen = 20, minBody = 0.4),
            // "look now" too: a 15m candle that moved 1 %. 2025-01..2026-11: about 3 times a week, the next hour moves 3.3x an
            // ordinary hour, and 72 % of them are not sent by the 5m volume rule above (results-2026-12-23-move.txt)
            AlertRule(id = "$id-move15m", symbol = s, interval = "15m", kind = "move", minBody = 1.0),
            // bounce candidate: 15m low flush absorbed at close
            AlertRule(id = "$id-exh15m", symbol = s, interval = "15m", kind = "exh", mult = 3.0, vlen = 20, range = 0.8, wick = 0.4, up = false, down = true),
            // S-tier #1: 4h 50-bar breakout confirmed by volume + EMA200 direction
            AlertRule(id = "$id-brk4h", symbol = s, interval = "4h", kind = "brk", len = 50, volMult = 1.5, up = true, down = true, emaFilter = true),
            // A-tier (majors): 4h Bollinger squeeze breakout
            AlertRule(id = "$id-bbsq4h", symbol = s, interval = "4h", kind = "ind", cond = "bbsq", len = 20, bbm = 2.0, up = true, down = true),
            // S-tier: 4h 4x volume continuation
            AlertRule(id = "$id-vol4h", symbol = s, interval = "4h", kind = "vol", mult = 4.0, vlen = 20, minBody = 0.2, up = true, down = true),
            // S-tier: 1d 20-bar breakout + EMA200 direction
            AlertRule(id = "$id-brk1d", symbol = s, interval = "1d", kind = "brk", len = 20, volMult = 0.0, up = true, down = true, emaFilter = true),
            // S-tier: 1d RSI hidden divergence (trend continuation)
            AlertRule(id = "$id-hdiv1d", symbol = s, interval = "1d", kind = "div", src = "rsi", reg = false, hid = true, right = 3, up = true, down = true)
        )
    }
    /** The one switch for every alert: defaults to off on fresh installs (opt-in) so Doze is never woken unasked. */
    var enabled: Boolean
        get() = prefs.getBoolean("enabled", false)
        set(on) {
            synchronized(LOCK) {
                if (on && !enabled) skipPastCandles()
                prefs.edit().putBoolean("enabled", on).apply()
            }
        }

    /**
     * The alert settings travel with Android's backup, and with them the run state: the newest candle each rule saw, the
     * last screen-off check, a planned repeat. On a new phone (or a reinstall) that state is days old, and the first check
     * sent up to six old candles per rule as new alerts. A file in the never-backed-up folder tells a restore apart: when
     * it is missing but rules are there, only candles that close from now on count.
     */
    fun settleRestore() {
        val marker = java.io.File(app.noBackupFilesDir, "alerts_here")
        if (marker.exists()) return
        synchronized(LOCK) {
            if (marker.exists()) return
            // the marker first: when it can't be written (storage full) the skip is left out, or every check skipped every
            // candle for good; the worst case is now one check of old candles
            runCatching { marker.createNewFile() }
            if (!marker.exists()) return
            if (AlertCursor.restored(false, prefs.contains("rules"))) {
                skipPastCandles()
                prefs.edit().remove("lastShortCheck").remove("retryAt").remove("retryCount").remove("retryCandle").commit()
            }
        }
    }

    /** Back on: only candles that close from now on count (no burst of alerts for what happened meanwhile). */
    private fun skipPastCandles() {
        val now = System.currentTimeMillis()
        val st = state()
        rules().forEach { r -> st.put(r.id, (st.optJSONObject(r.id) ?: JSONObject()).put("last", AlertTime.lastClosedOpen(AlertTime.key(r.symbol, r.interval), now))) }
        saveState(st)
    }

    /**
     * The rules that are switched on: none while [enabled] is off, and none while notifications can't reach the user
     * (permission, the app's or the alert channel's switch) unless [checkMuted]: checking then only woke the phone and
     * downloaded candles for alerts nobody could see.
     */
    fun activeRules(): List<AlertRule> =
        if (enabled && (checkMuted || AlertNotifier.reachable(app))) rules().filter {
            it.on && (com.coinfloat.app.market.Exchange.of(it.symbol) != com.coinfloat.app.market.Exchange.HYPERLIQUID ||
                it.interval in com.coinfloat.app.market.HyperliquidClient.INTERVALS)
        } else emptyList()

    /** Checks are paused for notifications that can't reach the user. */
    val mutedPaused: Boolean get() = prefs.getBoolean("mutedPause", false)

    /** "알림 꺼져도 확인": keep checking (history, ticker) while notifications are off. Off by default. */
    var checkMuted: Boolean
        get() = prefs.getBoolean("checkMuted", false)
        set(on) {
            synchronized(LOCK) {
                val muted = !AlertNotifier.reachable(app)
                if (!on && checkMuted && muted) prefs.edit().putBoolean("mutedPause", true).apply()
                // switched on during a pause: the candles of the pause would fill the list at once
                if (on && prefs.getBoolean("mutedPause", false)) { skipPastCandles(); prefs.edit().remove("mutedPause").apply() }
                prefs.edit().putBoolean("checkMuted", on).apply()
            }
        }

    /**
     * Checking stopped while notifications were off: once they are back, only candles that close from then on count, as
     * after the main switch (no burst of the alerts of the pause).
     */
    fun settleMuted() {
        val quick = AlertCursor.mutedStep(muted = enabled && !checkMuted && !AlertNotifier.reachable(app), paused = prefs.getBoolean("mutedPause", false))
        if (quick == 0) return
        synchronized(LOCK) {
            val step = AlertCursor.mutedStep(muted = enabled && !checkMuted && !AlertNotifier.reachable(app), paused = prefs.getBoolean("mutedPause", false))
            if (step == 0) return
            if (step > 0) prefs.edit().putBoolean("mutedPause", true).apply()
            else { skipPastCandles(); prefs.edit().remove("mutedPause").apply() }
        }
    }

    fun saveRules(list: List<AlertRule>, sync: Boolean = false) {
        val a = JSONArray(); list.take(AlertRule.MAX_RULES).forEach { a.put(it.toJson()) }
        val keep = list.map { it.id }.toSet()
        val st = state(); st.keys().asSequence().toList().filter { it !in keep }.forEach { st.remove(it) }
        write(prefs.edit().putString("rules", a.toString()).putString("state", st.toString()), sync)
    }

    /** Per rule: "last" = open time of the newest candle checked, "keys" = signals already sent (divergences repeat otherwise). */
    fun state(): JSONObject = runCatching { JSONObject(prefs.getString("state", "{}") ?: "{}") }.getOrDefault(JSONObject())
    fun saveState(o: JSONObject, sync: Boolean = false) { write(prefs.edit().putString("state", o.toString()), sync) }

    fun history(): List<AlertEvent> = runCatching {
        moveHistory()
        val a = JSONArray(hist.getString("history", "[]"))
        (0 until a.length()).map { AlertEvent.fromJson(a.getJSONObject(it)) }
    }.getOrDefault(emptyList())
    fun addHistory(events: List<AlertEvent>, sync: Boolean = false) {
        // newest first, as on the web: a catch-up check books several candles of one rule at the same moment
        val all = (newestFirst(events) + history()).take(MAX_HISTORY)
        val a = JSONArray(); all.forEach { a.put(it.toJson()) }
        write(hist.edit().putString("history", a.toString()), sync)
    }
    fun clearHistory() { synchronized(LOCK) { moveHistory(); hist.edit().putString("history", "[]").apply() } }

    /** Up to 1.99.80 the history was kept in cf_alerts: moved once, and taken out of there. */
    @SuppressLint("ApplySharedPref")
    private fun moveHistory() {
        if (!prefs.contains("history")) return
        synchronized(LOCK) {
            val old = prefs.getString("history", null) ?: return
            if (!hist.contains("history")) hist.edit().putString("history", old).commit()
            prefs.edit().remove("history").commit()
        }
    }

    @SuppressLint("ApplySharedPref")
    private fun write(ed: android.content.SharedPreferences.Editor, sync: Boolean) {
        if (sync) ed.commit() else ed.apply()
    }

    companion object {
        const val MAX_HISTORY = 100
        const val HISTORY_PREFS = "cf_alerts_history"
        fun newestFirst(events: List<AlertEvent>): List<AlertEvent> =
            events.sortedWith(compareByDescending<AlertEvent> { it.at }.thenByDescending { it.candleTime })
        /** The close check and the live monitor both read-modify-write the state and history. */
        val LOCK = Any()
    }
}

/**
 * Wakes up when a candle of any alert's interval closes (AlarmManager; no service runs in between, so it costs almost
 * nothing), fetches the closed candles of the symbols that are due, checks every rule and posts a notification per hit.
 */
object AlertScheduler {
    private const val TAG = "AlertScheduler"
    private const val SETTLE_MS = 2_500L          // Binance needs a moment after the close to serve the final candle
    const val ACTION_CHECK = "com.coinfloat.app.action.ALERT_CHECK"

    /**
     * The app's or the alert channel's notifications were switched on or off in the system settings: checks pause or go
     * on at once (see AlertStore.activeRules), also when the app is not opened afterwards.
     */
    const val NOTIFY_STATE_APP = "android.app.action.APP_BLOCK_STATE_CHANGED"
    const val NOTIFY_STATE_CHANNEL = "android.app.action.NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED"

    /**
     * Broadcasts after which the next check is planned again (declared for AlertReceiver in the manifest). TIME_SET: the
     * alarms are absolute times, so a clock that was set back by hours (by hand, or the network fixing a wrong clock)
     * left the next check hours late. A time zone change needs nothing, everything is UTC.
     */
    val RESCHEDULE_ACTIONS = setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED,
        NOTIFY_STATE_APP, NOTIFY_STATE_CHANNEL)


    fun schedule(context: Context) {
        AlertStore(context).settleRestore()
        val st = AlertStore(context)
        st.settleMuted()
        val rules = st.activeRules()
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pending(context, 7301)
        val soft = pending(context, 7302, soft = true)
        if (rules.isEmpty()) {
            am.cancel(pi)
            // Android 8 sends no broadcast when notifications are switched on again: a plain hourly alarm that never wakes
            // the phone looks again, so the paused checks go on without the app being opened
            if (AlertBatch.probeWhileMuted(Build.VERSION.SDK_INT, st.mutedPaused)) am.set(AlarmManager.RTC, System.currentTimeMillis() + AlertBatch.PROBE_MS, soft)
            else am.cancel(soft)
            return
        }
        val now = System.currentTimeMillis()
        val intervals = rules.map { AlertTime.key(it.symbol, it.interval) }.toSet()
        val batchMs = AlertBatch.activeMs(context)
        val settle = AlertBatch.settleMs(SETTLE_MS, AlertBatch.clockAhead(context))
        val everyClose = AlertBatch.wakeAt(intervals, now, 0L, settle) ?: return
        val planned = AlertBatch.wakeAt(intervals, now, batchMs, settle) ?: return
        // a check that came back without its candle is repeated soon (AlertRetry), not a whole candle later
        val at = AlertRetry.pending(context, now)?.let { minOf(it, planned) } ?: planned
        wakeAt(context, am, at, pi)
        // Batching with the screen off: also a plain alarm at the next close that does not wake the phone. It goes off
        // as soon as the phone is awake anyway (the screen is turned on), so the short rules are back on their own
        // closes right away instead of at the next batch boundary.
        if (everyClose < at) am.set(AlarmManager.RTC, everyClose, soft) else am.cancel(soft)
        Log.d(TAG, "next check in ${(at - now) / 1000}s for ${rules.size} rules" + if (batchMs > 0) " (screen off, batch ${batchMs / 60_000}m)" else "")
    }

    /**
     * On time when battery use is "unrestricted": Android lets apps on that list set exact alarms without
     * SCHEDULE_EXACT_ALARM (a permission Play restricts, so it is not declared). Otherwise Android picks the moment and a
     * 5 minute candle can be reported minutes late.
     */
    @SuppressLint("MissingPermission", "ScheduleExactAlarm")
    private fun wakeAt(context: Context, am: AlarmManager, at: Long, pi: PendingIntent) {
        val free = runCatching {
            (context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isIgnoringBatteryOptimizations(context.packageName)
        }.getOrDefault(false)
        if (free || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            try { am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); return } catch (_: SecurityException) { /* not allowed after all */ }
        }
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, AlertBatch.inexactHop(System.currentTimeMillis(), at), pi)
    }

    private fun pending(context: Context, code: Int, soft: Boolean = false): PendingIntent = PendingIntent.getBroadcast(
        context, code, Intent(context, AlertReceiver::class.java).setAction(ACTION_CHECK).putExtra(EXTRA_SOFT, soft),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    const val EXTRA_SOFT = "soft"

    /**
     * The plain alarm at the next close is there for a screen that is on again; delivered with the screen still off (on
     * any other wake-up of the phone, often starting the app's process for it) it only plans again, because the batch
     * rules found nothing due there anyway.
     */
    fun softOnly(soft: Boolean, screenOn: Boolean): Boolean = soft && !screenOn
}

class AlertReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        when (intent.action) {
            in AlertScheduler.RESCHEDULE_ACTIONS -> {
                AlertScheduler.schedule(app)
                if (intent.action == AlertScheduler.NOTIFY_STATE_APP || intent.action == AlertScheduler.NOTIFY_STATE_CHANNEL) LiveAlertMonitor.refresh(app)
                return
            }
        }
        if (AlertScheduler.softOnly(intent.getBooleanExtra(AlertScheduler.EXTRA_SOFT, false), AlertBatch.screenOn(app))) {
            AlertScheduler.schedule(app); return
        }
        val done = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                // a check cut off by the receiver's time limit (a slow network) saved nothing: looked at again shortly
                if (withTimeoutOrNull(8_000L) { AlertRunner.run(app); true } == null) {
                    com.coinfloat.app.market.HttpClients.dropIdle()          // the repeat opens a fresh connection
                    AlertRetry.timedOut(app, System.currentTimeMillis())
                }
            }
            catch (e: Exception) { Log.e("AlertReceiver", "check failed", e) }
            finally {
                try { AlertScheduler.schedule(app) } finally { done.finish() }
            }
        }
    }
}

object AlertRunner {
    private val http = com.coinfloat.app.market.HttpClients.shared.newBuilder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.SECONDS)
        .callTimeout(6, TimeUnit.SECONDS)
        .build()
    private const val BARS = 500
    private const val HL_INFO = "https://api.hyperliquid.xyz/info"
    private val JSON = "application/json".toMediaType()
    private const val MAX_CATCHUP = 6
    private const val MAX_GAP = 48                     // as the web (WEB_CATCHUP)
    private const val FIRST_ALONE_MS = 1_500L

    /** How far the phone's clock ran ahead of the exchange's at the last answer (ms, < 0 behind); null if not measured. */
    /** The phone's lead seen by this run's downloads (the lowest; Long.MAX_VALUE = none), downloads run in parallel. */
    private val lead = java.util.concurrent.atomic.AtomicLong(Long.MAX_VALUE)
    val clockAhead: Long? get() = lead.get().takeIf { it != Long.MAX_VALUE }
    /**
     * Measured when the answer's headers arrived, half the round trip back (not after reading a 500-candle body, which
     * on a slow network looked like a lead of seconds); the lowest of a run's downloads counts, the one least delayed.
     */
    private fun noteClock(r: okhttp3.Response, server: Long?) {
        val lead = AlertBatch.clockLead(r.sentRequestAtMillis, r.receivedResponseAtMillis, server) ?: return
        this.lead.accumulateAndGet(lead) { a, b -> minOf(a, b) }
    }

    /**
     * The newest [BARS] closed candles (the forming one is dropped). Only the candles that closed since the last check
     * are downloaded when [BarCache] has the rest; otherwise the full history. Cancellable so BroadcastReceiver timeouts
     * abort promptly.
     */
    suspend fun fetchBars(symbol: String, interval: String, now: Long): List<Bar> {
        val cached = BarCache.get(symbol, interval)
        val tail = BarCache.tailLimit(cached, AlertTime.key(symbol, interval), now, BARS)
        if (cached != null && tail != null) {
            val merged = BarCache.merge(cached, download(symbol, interval, now, tail), BARS)
            if (merged != null) { BarCache.put(symbol, interval, merged); return merged }
        }
        val bars = download(symbol, interval, now, BARS + 1)
        if (bars.isNotEmpty()) BarCache.put(symbol, interval, bars)
        return bars
    }

    /** The newest [limit] candles, the forming one included in the count but dropped from the result. */
    private suspend fun download(symbol: String, interval: String, now: Long, limit: Int): List<Bar> {
        if (com.coinfloat.app.market.Exchange.of(symbol) == com.coinfloat.app.market.Exchange.HYPERLIQUID) {
            return fetchHyperliquidBars(symbol, interval, now, limit)
        }
        val gate = com.coinfloat.app.market.HttpClients.binanceRest
        gate.check()
        val url = "https://fapi.binance.com/fapi/v1/klines?symbol=$symbol&interval=$interval&limit=$limit"
        try {
            com.coinfloat.app.market.awaitCall(http.newCall(Request.Builder().url(url).get().build())).use { r ->
                gate.note(r.code, r.header("Retry-After"))
                if (!r.isSuccessful) throw IllegalStateException("HTTP ${r.code}")
                val a = JSONArray(r.body?.string() ?: "[]")
                val server = r.headers.getDate("Date")?.time
                noteClock(r, server)
                val cur = AlertTime.closedCut(AlertTime.key(symbol, interval), now, server)
                return (0 until a.length()).map { a.getJSONArray(it) }.filter { it.getLong(0) < cur }.map {
                    Bar(it.getLong(0), it.getString(1).toDouble(), it.getString(2).toDouble(), it.getString(3).toDouble(),
                        it.getString(4).toDouble(), it.getString(5).toDouble(), it.getString(9).toDouble())
                }
            }
        } catch (e: java.io.IOException) {
            com.coinfloat.app.market.HttpClients.noteFailure(e)
            throw e
        }
    }

    // Hyperliquid candles have no taker-buy volume: half of it, so CVD-based rules see no imbalance rather than a wrong one.
    private suspend fun fetchHyperliquidBars(symbol: String, interval: String, now: Long, limit: Int): List<Bar> {
        val hl = com.coinfloat.app.market.HyperliquidClient
        if (interval !in hl.INTERVALS) throw IllegalStateException("Hyperliquid has no $interval candles")
        val repo = com.coinfloat.app.market.MarketDataRepository.getInstance()
        if (repo.getSymbolInfo(symbol) == null) {
            try {
                withTimeoutOrNull(3_000L) { repo.loadHyperliquidInfoIfNeeded() }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {}
        }
        val coin = repo.getSymbolInfo(symbol)?.pair ?: hl.guessCoin(symbol)
        val iv = interval
        // the exchange's clock decides what has closed, as for Binance: with a phone clock a few seconds fast the check
        // ran before the real close and took the forming candle for a closed one (and never checked it again)
        val hlGate = com.coinfloat.app.market.HttpClients.hyperliquidRest
        hlGate.check()
        val req = Request.Builder().url(HL_INFO).post(hl.candleSnapshotBody(coin, iv, now - hl.intervalMs(iv) * limit, now).toRequestBody(JSON)).build()
        val (body, serverNow) = try {
            com.coinfloat.app.market.awaitCall(http.newCall(req)).use { r ->
                hlGate.note(r.code, r.header("Retry-After"))
                if (!r.isSuccessful) throw IllegalStateException("Hyperliquid HTTP ${r.code}")
                noteClock(r, r.headers.getDate("Date")?.time)
                (r.body?.string() ?: "[]") to r.headers.getDate("Date")?.time
            }
        } catch (e: java.io.IOException) {
            com.coinfloat.app.market.HttpClients.noteFailure(e)
            throw e
        }
        val rows = hl.parseCandles(body)
        val cur = AlertTime.closedCut(AlertTime.key(symbol, interval), now, serverNow)
        return rows.filter { it[0].toLong() < cur }.map { Bar(it[0].toLong(), it[1], it[2], it[3], it[4], it[5], it[5] / 2) }
    }

    private fun deltaWindow(interval: String): Int = when (interval) { "1d" -> 150; "12h" -> 200; else -> 300 }

    /** Signals of one rule on the newest closed candle. */
    fun evaluate(rule: AlertRule, bars: List<Bar>): Signal? = when (rule.kind) {
        "vol" -> AlertEngine.volumeSpike(bars, rule.mult, rule.vlen, rule.up, rule.down, rule.minBody)
        "move" -> AlertEngine.priceMove(bars, rule.minBody, rule.up, rule.down)
        "div" -> AlertEngine.divergence(
            bars,
            when (rule.src) { "macd" -> AlertEngine.Source.MACD; "cvd" -> AlertEngine.Source.CVD; "vol" -> AlertEngine.Source.VOLUME; else -> AlertEngine.Source.RSI },
            regular = rule.reg, hidden = rule.hid, bull = rule.up, bear = rule.down, right = rule.right
        )
        "brk" -> AlertEngine.breakout(bars, rule.len, rule.up, rule.down, rule.volMult, rule.emaFilter, rule.deltaFilter, deltaWindow(rule.interval))
        "exh" -> AlertEngine.exhaustion(bars, rule.mult, rule.range, rule.wick, low = rule.down, high = rule.up, len = rule.vlen, rsiFilter = rule.rsiFilter)
        "sc" -> AlertEngine.climax(bars, rule.mult, low = rule.down, high = rule.up, len = rule.vlen, rsiFilter = rule.rsiFilter, emaFilter = rule.emaFilter, deltaWindow = deltaWindow(rule.interval))
        "ind" -> AlertEngine.indicatorCross(bars, rule.cond, rule.up, rule.down, rule.len, rule.lvl, rule.len2, rule.ma != "sma", rule.bbm)
        "line" -> AlertEngine.lineCross(bars, rule.t1, rule.p1, rule.t2, rule.p2, rule.up, rule.down,
            AlertEngine.lineName(rule.label, rule.p1 == rule.p2), rule.log, rule.emaFilter, from = rule.from, to = rule.to)
        else -> null
    }

    private val runMutex = Mutex()

    suspend fun run(context: Context) {
        runMutex.withLock {
            runLocked(context)
        }
    }

    private suspend fun runLocked(context: Context) {
        BarCache.init(context)
        val store = AlertStore(context)
        store.settleRestore()
        store.settleMuted()
        val rules = store.activeRules()
        // nothing to check: a repeat planned for a candle that has since been settled (an edit, the switch off and on)
        // would otherwise stay stored and stop the next miss from being repeated (AlertRetry.missedBefore)
        if (rules.isEmpty()) { AlertRetry.update(context, System.currentTimeMillis(), emptyList()); return }
        val now = System.currentTimeMillis()
        lead.set(Long.MAX_VALUE)
        val snapshot = store.state()
        // rules whose interval closed a candle they have not seen yet, grouped so each chart is fetched once
        val unseen = rules.filter { r ->
            val k = AlertTime.key(r.symbol, r.interval)
            AlertCursor.seen(snapshot.optJSONObject(r.id)?.optLong("last", 0L) ?: 0L, k, now) < AlertTime.lastClosedOpen(k, now)
        }
        // screen off: rules on short candles only once a batch boundary has passed (see AlertBatch)
        val batchMs = AlertBatch.activeMs(context)
        val lastShort = AlertBatch.lastShortCheck(context)
        val shortTurn = batchMs <= 0 || AlertBatch.boundaryPassed(lastShort, now, batchMs)
        val due = if (shortTurn) unseen else unseen.filter { !AlertBatch.batched(it.interval, batchMs) }
        val periodMs = AlertBatch.minutes(context) * 60_000L
        val markShort = shortTurn && rules.any { AlertBatch.batched(it.interval, periodMs) }
        if (due.isEmpty()) {
            if (markShort) AlertBatch.setLastShortCheck(context, now)
            if (unseen.isEmpty()) AlertRetry.update(context, now, emptyList())
            return
        }
        val groups = due.groupBy { it.symbol to it.interval }
        val fetchOne: suspend (Pair<String, String>) -> List<Bar>? = { k ->
            try {
                withTimeoutOrNull(5_500L) { fetchBars(k.first, k.second, now) }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        }
        // Binance answers over HTTP/2 (measured): charts started together on a cold process each opened their own TLS
        // connection, and all but one were thrown away. The first goes alone (up to 1.5 s); the rest share its connection.
        val keys = groups.keys.toList()
        val fetched = kotlinx.coroutines.coroutineScope {
            val first = async { keys.first() to fetchOne(keys.first()) }
            if (keys.size > 1) withTimeoutOrNull(FIRST_ALONE_MS) { first.join() }
            (listOf(first) + keys.drop(1).map { k -> async { k to fetchOne(k) } }).awaitAll()
        }.toMap()
        // a download that got no answer leaves its (HTTP/2) connection in the pool, and the repeat 30 s later went over
        // the same dead connection; with the screen off nothing else needs it before it would idle out, and a server
        // closing it minutes later only wakes the radio once more
        if (AlertBatch.dropConnections(anyFailed = fetched.values.any { it == null }, screenOn = AlertBatch.screenOn(context)))
            com.coinfloat.app.market.HttpClients.dropIdle()
        AlertRetry.update(context, now, due.mapNotNull { r ->
            val last = AlertTime.lastClosedOpen(AlertTime.key(r.symbol, r.interval), now)
            val bars = fetched[r.symbol to r.interval]
            if (bars != null && bars.isNotEmpty() && bars.last().openTime >= last) null
            else AlertRetry.Miss(last, AlertTime.length(r.interval), answered = bars != null)
        })
        // A batched chart that failed to download keeps the turn open: the next wake-up tries again, and the check that
        // succeeds looks back to this one (coverMs) instead of only one period, so its candles are not dropped.
        if (markShort && AlertBatch.shortTurnDone(
                fetchedOk = due.none { AlertBatch.batched(it.interval, periodMs) && fetched[it.symbol to it.interval] == null },
                retryPending = AlertRetry.pending(context, now) != null)) {
            AlertBatch.setLastShortCheck(context, now)
        }
        val coverMs = AlertBatch.coverFor(lastShort, now, batchMs, periodMs)
        // Evaluate outside AlertStore.LOCK with cooperative cancellation, then merge & commit synchronously before finish().
        val events = ArrayList<AlertEvent>()
        val disabled = checkDue(store, due, fetched, now, events, coverMs)
        clockAhead?.let { AlertBatch.setClockAhead(context, it) }
        if (events.isNotEmpty()) events.forEach { AlertNotifier.post(context, it) }
        if (AlertCursor.needsLiveRefresh(disabled, due)) LiveAlertMonitor.refresh(context)
    }

    private data class RuleResult(val rule: AlertRule, val lastOpen: Long, val hits: List<Signal>, val disableOnce: Boolean)

    /** Checks the due rules, books what fired; the ids of one-shot rules it switched off. */
    private suspend fun checkDue(store: AlertStore, due: List<AlertRule>, fetched: Map<Pair<String, String>, List<Bar>?>, now: Long, events: ArrayList<AlertEvent>, coverMs: Long): Set<String> {
        val (initState, latestById) = synchronized(AlertStore.LOCK) { store.state() to store.activeRules().associateBy { it.id } }
        val computed = ArrayList<RuleResult>()
        for (orig in due) {
            currentCoroutineContext().ensureActive()
            val r = latestById[orig.id] ?: continue
            if (r.symbol != orig.symbol || r.interval != orig.interval) continue
            val bars = fetched[r.symbol to r.interval] ?: continue
            if (bars.isEmpty()) continue
            val seen = AlertCursor.seen(initState.optJSONObject(r.id)?.optLong("last", 0L) ?: 0L, AlertTime.key(r.symbol, r.interval), now)
            val fresh = if (seen <= 0L) listOf(bars.lastIndex)
            else bars.indices.filter { bars[it].openTime > seen }.takeLast(AlertBatch.catchUpSince(r.interval, coverMs, MAX_CATCHUP, seen, now, MAX_GAP))
            val hits = ArrayList<Signal>()
            var disableOnce = false
            val sentKeys = initState.optJSONObject(r.id)?.optJSONArray("keys")
            for (k in fresh) {
                currentCoroutineContext().ensureActive()
                // one rule whose check throws must not stop the others (the live monitor guards it the same way)
                val sig = runCatching { evaluate(r, bars.subList(0, k + 1)) }.getOrNull() ?: continue
                // a signal already sent (live, on the candle still open at the last check) is no hit: a one-shot rule
                // stopped at it and never looked at the newer candles, whose real signal was then lost
                if (AlertCursor.sent(sentKeys, sig.key)) continue
                hits += sig
                if (r.once) { disableOnce = true; break }
            }
            computed += RuleResult(r, bars.last().openTime, hits, disableOnce)
        }
        if (computed.isEmpty()) return emptySet()
        return synchronized(AlertStore.LOCK) {
            val state = store.state()
            val disable = HashSet<String>()
            val currentById = store.activeRules().associateBy { it.id }
            for (res in computed) {
                val r = currentById[res.rule.id] ?: continue
                // edited while it was being checked (a new price, kind or threshold): no alert from the replaced settings
                if (r != res.rule) continue
                val st = state.optJSONObject(r.id) ?: JSONObject()
                val sent = st.optJSONArray("keys") ?: JSONArray()
                for (sig in res.hits) {
                    if ((0 until sent.length()).any { sent.optString(it) == sig.key }) continue
                    sent.put(sig.key)
                    while (sent.length() > 20) sent.remove(0)
                    events += AlertEvent(r.id, r.symbol, r.interval, sig.candleTime, now, sig.title, sig.brief, sig.dir)
                    if (res.disableOnce) { disable += r.id; break }
                }
                st.put("last", maxOf(AlertCursor.seen(st.optLong("last", 0L), AlertTime.key(r.symbol, r.interval), now), res.lastOpen))
                st.put("keys", sent)
                state.put(r.id, st)
            }
            store.saveState(state, sync = true)
            if (disable.isNotEmpty()) store.saveRules(store.rules().map { if (it.id in disable) it.copy(on = false) else it }, sync = true)
            if (events.isNotEmpty()) store.addHistory(events, sync = true)
            disable
        }
    }
}

object AlertNotifier {
    const val CHANNEL_ID = "coinfloat_alerts"

    /**
     * Alerts can reach the user: notifications are allowed for the app and the alert channel was not switched off on its
     * own (a long press on one alert, "turn off this category"). Before, only the app switch was read, so a blocked
     * channel showed no warning and every alert went nowhere. 0 = NotificationManager.IMPORTANCE_NONE.
     */
    fun canNotify(appEnabled: Boolean, channelImportance: Int?): Boolean = appEnabled && channelImportance != 0

    /** The app's alerts can reach the user now. */
    fun reachable(context: Context): Boolean = runCatching {
        val nmc = androidx.core.app.NotificationManagerCompat.from(context)
        canNotify(nmc.areNotificationsEnabled(), nmc.getNotificationChannel(CHANNEL_ID)?.importance)
    }.getOrDefault(true)

    /** Whether only the alert channel is off (the app's notifications are on): its own settings page is the one to open. */
    fun onlyChannelOff(appEnabled: Boolean, channelImportance: Int?): Boolean = appEnabled && channelImportance == 0

    fun ensureChannel(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "차트 알람", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "거래량 급증 · 다이버전스 · 돌파 알람"
        })
    }

    fun post(context: Context, e: AlertEvent) {
        ensureChannel(context)
        val tap = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(MainActivity.EXTRA_TARGET_TAB, SettingsViewModel.TAB_CHART)
            putExtra(MainActivity.EXTRA_TARGET_SYMBOL, e.symbol)
            putExtra(MainActivity.EXTRA_TARGET_INTERVAL, e.interval)
        }
        val id = (e.ruleId + e.candleTime).hashCode()
        val pi = PendingIntent.getActivity(context, id, tap, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(contentTitle(e))
            .setContentText(contentText(e))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setWhen(e.at)
            .build()
        // without the notification permission nothing shows; the alert is still in the history list on the chart
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) return
        runCatching { NotificationManagerCompat.from(context).notify(id, n) }
    }

    /** "BTC 5분 · 거래량 4.5배" over "+0.52% · 96,821.2"; the list on the chart shows the same (alerts.js eventTitle / eventText). */
    fun contentTitle(e: AlertEvent): String =
        "${com.coinfloat.app.market.Exchange.baseOf(e.symbol)} ${label(e.interval)} · ${e.title}"

    /** The one line; an alert on a candle still forming starts with "마감 전". */
    fun contentText(e: AlertEvent): String =
        listOf(if (e.live) "마감 전" else "", e.brief).filter { it.isNotEmpty() }.joinToString(" · ")

    /** The interval as the alert form's picker names it (alerts.js IV_LABEL): 5분, 4시간, 일봉. */
    fun label(interval: String) = when {
        interval == "1d" -> "일봉"
        interval == "1w" -> "주봉"
        interval.endsWith("m") -> interval.dropLast(1) + "분"
        interval.endsWith("h") -> interval.dropLast(1) + "시간"
        else -> interval
    }
}
