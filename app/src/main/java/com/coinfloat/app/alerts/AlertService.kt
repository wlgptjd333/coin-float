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
            // First run: start from the unified 8-rule proven combination (scalping + 7y swing) on BTC and ETH.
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
            // heads-up: a 5m volume burst, the moment it happens (real-time pager)
            AlertRule(id = "$id-vol5m", symbol = s, interval = "5m", kind = "vol", mult = 4.0, vlen = 20, minBody = 0.2, live = true),
            // fastest bounce candidate: violent 3m low flush that was absorbed (highs omitted: no short edge)
            AlertRule(id = "$id-exh3m", symbol = s, interval = "3m", kind = "exh", mult = 2.0, vlen = 20, range = 1.2, wick = 0.4, up = false, down = true),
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
        val rules = AlertStore(context).rules().filter { it.on }
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pending(context)
        if (rules.isEmpty()) { am.cancel(pi); return }
        val now = System.currentTimeMillis()
        val at = rules.minOf { AlertTime.nextClose(it.interval, now) } + SETTLE_MS
        try {
            if (canExact(context)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
        Log.d(TAG, "next check in ${(at - now) / 1000}s for ${rules.size} rules")
    }

    fun canExact(context: Context): Boolean {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
    }

    private fun pending(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context, 7301, Intent(context, AlertReceiver::class.java).setAction(ACTION_CHECK),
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

    /** Closed candles only (the forming one is dropped). Cancellable so BroadcastReceiver timeouts abort promptly. */
    suspend fun fetchBars(symbol: String, interval: String, now: Long): List<Bar> {
        when (com.coinfloat.app.market.Exchange.of(symbol)) {
            com.coinfloat.app.market.Exchange.HYPERLIQUID -> return fetchHyperliquidBars(symbol, interval, now)
            com.coinfloat.app.market.Exchange.VARIATIONAL -> throw IllegalStateException("Variational publishes no candles")
            else -> Unit
        }
        val url = "https://fapi.binance.com/fapi/v1/klines?symbol=$symbol&interval=$interval&limit=${BARS + 1}"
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
    private suspend fun fetchHyperliquidBars(symbol: String, interval: String, now: Long): List<Bar> {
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
        val rows = hl.parseCandles(hl.post(hl.candleSnapshotBody(coin, iv, now - hl.intervalMs(iv) * (BARS + 1), now), http))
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
        val store = AlertStore(context)
        val rules = store.rules().filter { it.on }
        if (rules.isEmpty()) return
        val now = System.currentTimeMillis()
        val snapshot = store.state()
        // rules whose interval closed a candle they have not seen yet, grouped so each chart is fetched once
        val due = rules.filter { r -> (snapshot.optJSONObject(r.id)?.optLong("last", 0L) ?: 0L) < AlertTime.lastClosedOpen(r.interval, now) }
        if (due.isEmpty()) return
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
        // the live monitor may have sent something meanwhile: read the state again and hold the lock while checking
        val events = ArrayList<AlertEvent>()
        synchronized(AlertStore.LOCK) { checkDue(store, due, fetched, now, events) }
        if (events.isNotEmpty()) events.forEach { AlertNotifier.post(context, it) }
    }

    private fun checkDue(store: AlertStore, due: List<AlertRule>, fetched: Map<Pair<String, String>, List<Bar>?>, now: Long, events: ArrayList<AlertEvent>) {
        val state = store.state()
        val disable = HashSet<String>()
        val latestById = store.rules().filter { it.on }.associateBy { it.id }     // re-read latest params & one-shot disables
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
            else bars.indices.filter { bars[it].openTime > seen }.takeLast(MAX_CATCHUP)
            for (k in fresh) {
                val sig = evaluate(r, bars.subList(0, k + 1)) ?: continue
                if ((0 until sent.length()).any { sent.optString(it) == sig.key }) continue
                sent.put(sig.key)
                while (sent.length() > 20) sent.remove(0)
                events += AlertEvent(r.id, r.symbol, r.interval, sig.candleTime, now, sig.title, sig.detail, sig.marker, sig.dir)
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
        val detail = e.detail + "\n" + candleLabel(e)
        val pi = PendingIntent.getActivity(context, id, tap, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("${if (e.live) "⚡" else ""}$base ${label(e.interval)} · ${e.title}")
            .setContentText(e.detail)
            .setStyle(NotificationCompat.BigTextStyle().bigText(detail))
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

    /** "10/17 14:15 봉 마감" - which candle the alert is about, so it can be found on the chart (the 🔔 sits on that candle). */
    fun candleLabel(e: AlertEvent): String {
        val f = java.text.SimpleDateFormat(if (e.interval == "1d" || e.interval == "1w") "M/d" else "M/d HH:mm", java.util.Locale.KOREA)
        if (e.live) {
            val t = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.KOREA).format(java.util.Date(e.at))
            return "⚡ 실시간 · ${f.format(java.util.Date(e.candleTime))} 봉 진행 중 ($t, ${label(e.interval)})"
        }
        return "${f.format(java.util.Date(e.candleTime))} 봉 마감 (${label(e.interval)})"
    }

    fun label(interval: String) = when {
        interval.endsWith("m") -> interval.dropLast(1) + "분"
        interval.endsWith("h") -> interval.dropLast(1) + "시간"
        interval == "1d" -> "일봉"
        interval == "1w" -> "주봉"
        else -> interval
    }
}
