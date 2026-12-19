package com.coinfloat.app.alerts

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
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Rules, per-rule progress and the fired history, in one small SharedPreferences file. */
class AlertStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)

    fun rules(): List<AlertRule> {
        if (prefs.contains("rules")) return AlertRule.listFromJson(prefs.getString("rules", "[]"))
        synchronized(LOCK) {
            if (prefs.contains("rules")) return AlertRule.listFromJson(prefs.getString("rules", "[]"))
            // First run: the one built-in profile (alerts.js BUILTIN_ALERT_PROFILES[0]) on BTC and ETH.
            // Mark already-closed candles as seen so 4h/1d rules don't fire stale pre-install notifications.
            val defaults = defaultRules("BTCUSDT") + defaultRules("ETHUSDT")
            saveRules(defaults)
            val now = System.currentTimeMillis()
            val st = state()
            defaults.forEach { r ->
                if (!st.has(r.id)) {
                    st.put(r.id, JSONObject().put("last", AlertTime.lastClosedOpen(r.interval, now)))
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
    /** The one switch for every alert (1.92.0): off, nothing is scheduled, no socket opens, the rules keep their own switches. */
    var enabled: Boolean
        get() = prefs.getBoolean("enabled", true)
        set(on) {
            synchronized(LOCK) {
                if (on && !enabled) {
                    // back on: only candles that close from now on count (no burst of alerts for what happened meanwhile)
                    val now = System.currentTimeMillis()
                    val st = state()
                    rules().forEach { r -> st.put(r.id, (st.optJSONObject(r.id) ?: JSONObject()).put("last", AlertTime.lastClosedOpen(r.interval, now))) }
                    saveState(st)
                }
                prefs.edit().putBoolean("enabled", on).apply()
            }
        }

    /** The rules that are switched on, none while [enabled] is off. */
    fun activeRules(): List<AlertRule> = if (enabled) rules().filter { it.on } else emptyList()

    fun saveRules(list: List<AlertRule>) {
        val a = JSONArray(); list.take(AlertRule.MAX_RULES).forEach { a.put(it.toJson()) }
        prefs.edit().putString("rules", a.toString()).apply()
        // progress of rules that are gone is dropped
        val keep = list.map { it.id }.toSet()
        val st = state(); st.keys().asSequence().toList().filter { it !in keep }.forEach { st.remove(it) }
        prefs.edit().putString("state", st.toString()).apply()
    }

    /** Per rule: "last" = open time of the newest candle checked, "keys" = signals already sent (divergences repeat otherwise). */
    fun state(): JSONObject = runCatching { JSONObject(prefs.getString("state", "{}") ?: "{}") }.getOrDefault(JSONObject())
    fun saveState(o: JSONObject) { prefs.edit().putString("state", o.toString()).apply() }

    fun history(): List<AlertEvent> = runCatching {
        val a = JSONArray(prefs.getString("history", "[]"))
        (0 until a.length()).map { AlertEvent.fromJson(a.getJSONObject(it)) }
    }.getOrDefault(emptyList())
    fun addHistory(events: List<AlertEvent>) {
        val all = (events + history()).take(MAX_HISTORY)
        val a = JSONArray(); all.forEach { a.put(it.toJson()) }
        prefs.edit().putString("history", a.toString()).apply()
    }
    fun clearHistory() { synchronized(LOCK) { prefs.edit().putString("history", "[]").apply() } }

    companion object {
        const val MAX_HISTORY = 100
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

    fun schedule(context: Context) {
        val rules = AlertStore(context).activeRules()
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pending(context, 7301)
        val soft = pending(context, 7302)
        if (rules.isEmpty()) { am.cancel(pi); am.cancel(soft); return }
        val now = System.currentTimeMillis()
        val intervals = rules.map { it.interval }.toSet()
        val batchMs = AlertBatch.activeMs(context)
        val at = (AlertBatch.nextWake(intervals, now, batchMs) ?: return) + SETTLE_MS
        val everyClose = (AlertBatch.nextWake(intervals, now, 0L) ?: return) + SETTLE_MS
        try {
            if (canExact(context)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
        // Batching with the screen off: also a plain alarm at the next close that does not wake the phone. It goes off
        // as soon as the phone is awake anyway (the screen is turned on), so the short rules are back on their own
        // closes right away instead of at the next batch boundary.
        if (everyClose < at) am.set(AlarmManager.RTC, everyClose, soft) else am.cancel(soft)
        Log.d(TAG, "next check in ${(at - now) / 1000}s for ${rules.size} rules" + if (batchMs > 0) " (screen off, batch ${batchMs / 60_000}m)" else "")
    }

    fun canExact(context: Context): Boolean {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
    }

    private fun pending(context: Context, code: Int): PendingIntent = PendingIntent.getBroadcast(
        context, code, Intent(context, AlertReceiver::class.java).setAction(ACTION_CHECK),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
}

class AlertReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> { AlertScheduler.schedule(app); return }
        }
        val done = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try { withTimeoutOrNull(8_000L) { AlertRunner.run(app) } }
            catch (e: Exception) { Log.e("AlertReceiver", "check failed", e) }
            finally { AlertScheduler.schedule(app); done.finish() }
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
    private const val MAX_CATCHUP = 6

    /**
     * The newest [BARS] closed candles (the forming one is dropped). Only the candles that closed since the last check
     * are downloaded when [BarCache] has the rest; otherwise the full history. Cancellable so BroadcastReceiver timeouts
     * abort promptly.
     */
    suspend fun fetchBars(symbol: String, interval: String, now: Long): List<Bar> {
        if (com.coinfloat.app.market.Exchange.of(symbol) == com.coinfloat.app.market.Exchange.VARIATIONAL) {
            throw IllegalStateException("Variational publishes no candles")
        }
        val cached = BarCache.get(symbol, interval)
        val tail = BarCache.tailLimit(cached, interval, now, BARS)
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
        val url = "https://fapi.binance.com/fapi/v1/klines?symbol=$symbol&interval=$interval&limit=$limit"
        com.coinfloat.app.market.awaitCall(http.newCall(Request.Builder().url(url).get().build())).use { r ->
            if (!r.isSuccessful) throw IllegalStateException("HTTP ${r.code}")
            val a = JSONArray(r.body?.string() ?: "[]")
            val cur = AlertTime.currentOpen(interval, now)
            return (0 until a.length()).map { a.getJSONArray(it) }.filter { it.getLong(0) < cur }.map {
                Bar(it.getLong(0), it.getString(1).toDouble(), it.getString(2).toDouble(), it.getString(3).toDouble(),
                    it.getString(4).toDouble(), it.getString(5).toDouble(), it.getString(9).toDouble())
            }
        }
    }

    // Hyperliquid candles have no taker-buy volume: half of it, so CVD-based rules see no imbalance rather than a wrong one.
    private suspend fun fetchHyperliquidBars(symbol: String, interval: String, now: Long, limit: Int): List<Bar> {
        val hl = com.coinfloat.app.market.HyperliquidClient
        val repo = com.coinfloat.app.market.MarketDataRepository.getInstance()
        if (repo.getSymbolInfo(symbol) == null) {
            try {
                withTimeoutOrNull(3_000L) { repo.loadHyperliquidInfoIfNeeded() }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {}
        }
        val coin = repo.getSymbolInfo(symbol)?.pair ?: hl.guessCoin(symbol)
        if (interval !in hl.INTERVALS) throw IllegalStateException("Hyperliquid has no $interval candles")
        val iv = interval
        val rows = hl.parseCandles(hl.post(hl.candleSnapshotBody(coin, iv, now - hl.intervalMs(iv) * limit, now), http))
        val cur = AlertTime.currentOpen(interval, now)
        return rows.filter { it[0].toLong() < cur }.map { Bar(it[0].toLong(), it[1], it[2], it[3], it[4], it[5], it[5] / 2) }
    }

    /** Signals of one rule on the newest closed candle. */
    fun evaluate(rule: AlertRule, bars: List<Bar>): Signal? = when (rule.kind) {
        "vol" -> AlertEngine.volumeSpike(bars, rule.mult, rule.vlen, rule.up, rule.down, rule.minBody)
        "div" -> AlertEngine.divergence(
            bars,
            when (rule.src) { "macd" -> AlertEngine.Source.MACD; "cvd" -> AlertEngine.Source.CVD; "vol" -> AlertEngine.Source.VOLUME; else -> AlertEngine.Source.RSI },
            regular = rule.reg, hidden = rule.hid, bull = rule.up, bear = rule.down, right = rule.right
        )
        "brk" -> AlertEngine.breakout(bars, rule.len, rule.up, rule.down, rule.volMult, rule.emaFilter, rule.deltaFilter)
        "exh" -> AlertEngine.exhaustion(bars, rule.mult, rule.range, rule.wick, low = rule.down, high = rule.up, len = rule.vlen, rsiFilter = rule.rsiFilter)
        "sc" -> AlertEngine.climax(bars, rule.mult, low = rule.down, high = rule.up, len = rule.vlen, rsiFilter = rule.rsiFilter, emaFilter = rule.emaFilter)
        "ind" -> AlertEngine.indicatorCross(bars, rule.cond, rule.up, rule.down, rule.len, rule.lvl, rule.len2, rule.ma != "sma", rule.bbm)
        "line" -> AlertEngine.lineCross(bars, rule.t1, rule.p1, rule.t2, rule.p2, AlertTime.length(rule.interval), rule.up, rule.down,
            rule.label.ifEmpty { if (rule.p1 == rule.p2) AlertEngine.fmtP(rule.p1) else "추세선" }, rule.log, rule.emaFilter)
        else -> null
    }

    suspend fun run(context: Context) {
        BarCache.init(context)
        val store = AlertStore(context)
        val rules = store.activeRules()
        if (rules.isEmpty()) return
        val now = System.currentTimeMillis()
        val snapshot = store.state()
        // rules whose interval closed a candle they have not seen yet, grouped so each chart is fetched once
        val unseen = rules.filter { r -> (snapshot.optJSONObject(r.id)?.optLong("last", 0L) ?: 0L) < AlertTime.lastClosedOpen(r.interval, now) }
        // screen off: rules on short candles only once a batch boundary has passed (see AlertBatch)
        val batchMs = AlertBatch.activeMs(context)
        val lastShort = AlertBatch.lastShortCheck(context)
        val shortTurn = batchMs <= 0 || AlertBatch.boundaryPassed(lastShort, now, batchMs)
        val due = if (shortTurn) unseen else unseen.filter { !AlertBatch.batched(it.interval, batchMs) }
        val periodMs = AlertBatch.minutes(context) * 60_000L
        val markShort = shortTurn && rules.any { AlertBatch.batched(it.interval, periodMs) }
        if (due.isEmpty()) { if (markShort) AlertBatch.setLastShortCheck(context, now); return }
        val groups = due.groupBy { it.symbol to it.interval }
        val fetched = kotlinx.coroutines.coroutineScope {
            groups.keys.map { k ->
                async {
                    k to try {
                        fetchBars(k.first, k.second, now)
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        null
                    }
                }
            }.awaitAll()
        }.toMap()
        // A batched chart that failed to download keeps the turn open: the next wake-up tries again, and the check that
        // succeeds looks back to this one (coverMs) instead of only one period, so its candles are not dropped.
        if (markShort && due.none { AlertBatch.batched(it.interval, periodMs) && fetched[it.symbol to it.interval] == null }) {
            AlertBatch.setLastShortCheck(context, now)
        }
        val coverMs = AlertBatch.coverFor(lastShort, now, batchMs, periodMs)
        // the live monitor may have sent something meanwhile: read the state again and hold the lock while checking
        val events = ArrayList<AlertEvent>()
        synchronized(AlertStore.LOCK) { checkDue(store, due, fetched, now, events, coverMs) }
        if (events.isNotEmpty()) events.forEach { AlertNotifier.post(context, it) }
    }

    private fun checkDue(store: AlertStore, due: List<AlertRule>, fetched: Map<Pair<String, String>, List<Bar>?>, now: Long, events: ArrayList<AlertEvent>, coverMs: Long) {
        val state = store.state()
        val disable = HashSet<String>()
        val latestById = store.activeRules().associateBy { it.id }     // re-read latest params & one-shot disables
        for (orig in due) {
            val r = latestById[orig.id] ?: continue
            if (r.symbol != orig.symbol || r.interval != orig.interval) continue
            val bars = fetched[r.symbol to r.interval] ?: continue        // network down: try again at the next close
            if (bars.isEmpty()) continue
            val st = state.optJSONObject(r.id) ?: JSONObject()
            val sent = st.optJSONArray("keys") ?: JSONArray()
            val seen = st.optLong("last", 0L)
            // Every closed candle the rule has not seen is checked as it stood when it closed (an alarm that came late,
            // after the phone dozed through a candle or two, still catches what happened), oldest first.
            val fresh = if (seen <= 0L) listOf(bars.lastIndex)
            else bars.indices.filter { bars[it].openTime > seen }.takeLast(AlertBatch.catchUp(r.interval, coverMs, MAX_CATCHUP))
            for (k in fresh) {
                val sig = evaluate(r, bars.subList(0, k + 1)) ?: continue
                if ((0 until sent.length()).any { sent.optString(it) == sig.key }) continue
                sent.put(sig.key)
                while (sent.length() > 20) sent.remove(0)
                events += AlertEvent(r.id, r.symbol, r.interval, sig.candleTime, now, sig.title, sig.detail, sig.marker, sig.dir, brief = sig.notifyText)
                if (r.once) { disable += r.id; break }
            }
            st.put("last", bars.last().openTime)
            st.put("keys", sent)
            state.put(r.id, st)
        }
        store.saveState(state)
        if (disable.isNotEmpty()) store.saveRules(store.rules().map { if (it.id in disable) it.copy(on = false) else it })
        if (events.isNotEmpty()) store.addHistory(events)
    }
}

object AlertNotifier {
    const val CHANNEL_ID = "coinfloat_alerts"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "차트 알람", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "거래량 급증 · 다이버전스 · 돌파 알람"
        })
    }

    fun post(context: Context, e: AlertEvent) {
        ensureChannel(context)
        val base = com.coinfloat.app.market.Exchange.baseOf(e.symbol)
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
            .setContentTitle("${if (e.live) "⚡" else ""}$base ${label(e.interval)} · ${e.title}")
            // one short line, like any other app's notification; the full detail is in the history on the chart
            .setContentText(notifyText(e))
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

    fun notifyText(e: AlertEvent): String =
        e.brief.ifEmpty { Signal.shortLine(e.detail) }

    fun label(interval: String) = when {
        interval.endsWith("m") -> interval.dropLast(1) + "분"
        interval.endsWith("h") -> interval.dropLast(1) + "시간"
        interval == "1d" -> "일봉"
        interval == "1w" -> "주봉"
        else -> interval
    }
}
