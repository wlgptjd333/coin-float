package com.coinfloat.app.alerts

import org.json.JSONArray
import org.json.JSONObject

/**
 * An alert the user set on the chart. Kinds:
 *  - "vol"  volume of a closed candle >= mult x the average of the previous `vlen` (20); optionally only green / red
 *           candles (up / down) and only with a body of at least `minBody` percent
 *  - "move" a closed candle that moved at least `minBody` percent from its open (up / down)
 *  - "div"  divergence (src: rsi | macd | cvd | vol; reg / hid; bull / bear)
 *  - "brk"  close beyond the highest high / lowest low of the previous `len` candles
 *  - "line" close across a price level or a line drawn on the chart (t1, p1, t2, p2)
 *  - "exh"  exhaustion for counter-trend entries: climax volume (mult), a candle at least range percent tall that made
 *           a new low (down) / high (up) and closed wick of its range back off it; optionally RSI(14) extreme (rsiFilter)
 *  - "sc"   delta climax: new 20-bar high/low + climax volume (mult) + causal top/bottom 10% taker delta%;
 *           high side ("매수 폭발 돌파") flips to LONG (never short this zone), low side ("SC 투매") is bounce LONG
 */
data class AlertRule(
    val id: String,
    val symbol: String,
    val interval: String,
    val kind: String,
    val on: Boolean = true,
    val once: Boolean = false,
    val mult: Double = 3.0,
    val src: String = "rsi",
    val reg: Boolean = true,
    val hid: Boolean = false,
    val up: Boolean = true,
    val down: Boolean = true,
    val len: Int = 20,
    val right: Int = 3,
    val volMult: Double = 0.0,
    val t1: Long = 0, val p1: Double = 0.0, val t2: Long = 0, val p2: Double = 0.0,
    val log: Boolean = false,
    // "line": the part of the drawing that is there, ms (0 = no end): a ray from / up to its start, a horizontal ray from its point
    val from: Long = 0,
    val to: Long = 0,
    val label: String = "",
    val drawing: String = "",
    // "ind": an indicator condition (cond: rsi | pma | mama | macd | macd0 | bb | bbsq)
    val cond: String = "rsi",
    val lvl: Double = 70.0,
    val len2: Int = 50,
    val ma: String = "ema",
    val bbm: Double = 2.0,
    // "vol": average length and the smallest candle body (percent) that counts; "move": the move (percent) that fires
    val vlen: Int = 20,
    val minBody: Double = 0.0,
    // also check the forming candle and notify the moment the condition is met (LiveAlertMonitor), not only at the close
    val live: Boolean = false,
    // "exh": smallest candle height (percent of the open) and how far back off the extreme it has to close (share of the range)
    val range: Double = 0.4,
    val wick: Double = 0.4,
    // "brk" / "line" / "sc": filter signals to agree with EMA(200) direction
    val emaFilter: Boolean = false,
    // "exh" / "sc": require RSI(14) extreme (exh: <35 low / >65 high; sc: <30 low / >70 high)
    val rsiFilter: Boolean = false,
    // "brk": require extreme bar delta% (top 10% for breakout up / bottom 10% for breakdown down)
    val deltaFilter: Boolean = false
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("symbol", symbol); put("interval", interval); put("kind", kind); put("on", on); put("once", once)
        put("mult", mult); put("src", src); put("reg", reg); put("hid", hid); put("up", up); put("down", down)
        put("len", len); put("right", right); put("volMult", volMult)
        put("t1", t1); put("p1", p1); put("t2", t2); put("p2", p2); put("log", log); put("from", from); put("to", to); put("label", label); put("drawing", drawing)
        put("cond", cond); put("lvl", lvl); put("len2", len2); put("ma", ma); put("bbm", bbm)
        put("vlen", vlen); put("minBody", minBody); put("live", live)
        put("range", range); put("wick", wick); put("emaFilter", emaFilter)
        put("rsiFilter", rsiFilter); put("deltaFilter", deltaFilter)
    }

    companion object {
        val KINDS = setOf("vol", "move", "div", "brk", "line", "ind", "exh", "sc")
        val CONDS = setOf("rsi", "pma", "mama", "macd", "macd0", "bb", "bbsq")
        val SOURCES = setOf("rsi", "macd", "cvd", "vol")
        private val SYMBOL = Regex("^[A-Z0-9][A-Z0-9-]{1,39}$")

        /** Rules come from the chart page: anything malformed is dropped, numbers are clamped. */
        fun fromJson(o: JSONObject): AlertRule? {
            val symbol = o.optString("symbol").uppercase()
            val interval = o.optString("interval")
            val kind = o.optString("kind")
            // "VAR-" keys: Variational, removed in 1.99.49
            if (!SYMBOL.matches(symbol) || symbol.startsWith("VAR-") || !AlertTime.supported(interval) || kind !in KINDS) return null
            val id = o.optString("id").filter { it.isLetterOrDigit() || it == '-' }.take(40).ifEmpty { return null }
            val p1 = o.optDouble("p1", 0.0)
            val p2 = o.optDouble("p2", p1)
            val t1 = o.optLong("t1", 0)
            val t2 = o.optLong("t2", 0)
            if (kind == "line" && !(p1 > 0 && p2 > 0 && p1.isFinite() && p2.isFinite())) return null
            return AlertRule(
                id = id, symbol = symbol, interval = interval, kind = kind,
                on = o.optBoolean("on", true), once = o.optBoolean("once", false),
                mult = o.optDouble("mult", 3.0).let { if (it.isFinite()) it.coerceIn(1.2, 50.0) else 3.0 },
                src = o.optString("src", "rsi").takeIf { it in SOURCES } ?: "rsi",
                reg = o.optBoolean("reg", true), hid = o.optBoolean("hid", false),
                up = o.optBoolean("up", true), down = o.optBoolean("down", true),
                len = o.optInt("len", 20).coerceIn(2, 400), right = o.optInt("right", 3).coerceIn(1, 10),
                volMult = o.optDouble("volMult", 0.0).let { if (it.isFinite()) it.coerceIn(0.0, 20.0) else 0.0 },
                t1 = t1, p1 = p1, t2 = t2, p2 = p2,
                log = o.optBoolean("log", false) && kind == "line",
                from = if (kind == "line") o.optLong("from", 0).coerceAtLeast(0L) else 0L,
                to = if (kind == "line") o.optLong("to", 0).coerceAtLeast(0L) else 0L,
                label = o.optString("label").take(40), drawing = o.optString("drawing").take(40),
                cond = o.optString("cond", "rsi").takeIf { it in CONDS } ?: "rsi",
                lvl = o.optDouble("lvl", 70.0).let { if (it.isFinite()) it.coerceIn(0.0, 100.0) else 70.0 },
                len2 = o.optInt("len2", 50).coerceIn(2, 400), ma = if (o.optString("ma") == "sma") "sma" else "ema",
                bbm = o.optDouble("bbm", 2.0).let { if (it.isFinite()) it.coerceIn(0.5, 5.0) else 2.0 },
                vlen = o.optInt("vlen", 20).coerceIn(5, 200),
                // "move" reads its percent from minBody: at least 0.1, or every candle would fire
                minBody = if (kind == "move") o.optDouble("minBody", 1.0).let { if (it.isFinite()) it.coerceIn(0.1, 10.0) else 1.0 }
                    else o.optDouble("minBody", 0.0).let { if (it.isFinite()) it.coerceIn(0.0, 10.0) else 0.0 },
                live = o.optBoolean("live", false) && kind != "div" && kind != "exh" && kind != "sc",
                range = o.optDouble("range", 0.4).let { if (it.isFinite()) it.coerceIn(0.1, 20.0) else 0.4 },
                wick = o.optDouble("wick", 0.4).let { if (it.isFinite()) it.coerceIn(0.1, 0.9) else 0.4 },
                emaFilter = o.optBoolean("emaFilter", false) && (kind == "brk" || kind == "sc" || (kind == "line" && p1 != p2 && t1 != t2)),
                rsiFilter = o.optBoolean("rsiFilter", false) && (kind == "exh" || kind == "sc"),
                deltaFilter = o.optBoolean("deltaFilter", false) && kind == "brk"
            )
        }

        fun listFromJson(text: String?): List<AlertRule> = runCatching {
            val a = JSONArray(text ?: "[]")
            (0 until a.length()).mapNotNull { a.optJSONObject(it)?.let(::fromJson) }.take(MAX_RULES)
        }.getOrDefault(emptyList())

        const val MAX_RULES = 100
    }
}

/** A fired alert, kept for the history list and the chart markers; `brief` is the one line under its title. */
data class AlertEvent(
    val ruleId: String, val symbol: String, val interval: String, val candleTime: Long, val at: Long,
    val title: String, val brief: String, val dir: Int = 0,
    // fired on the forming candle (real-time), before it closed
    val live: Boolean = false
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ruleId", ruleId); put("symbol", symbol); put("interval", interval); put("t", candleTime); put("at", at)
        put("title", title); put("brief", brief); put("dir", dir); put("live", live)
    }

    companion object {
        fun fromJson(o: JSONObject) = AlertEvent(
            o.optString("ruleId"), o.optString("symbol"), o.optString("interval"), o.optLong("t"), o.optLong("at"),
            o.optString("title"), o.optString("brief").ifEmpty { oldBrief(o.optString("detail")) }, o.optInt("dir", 0),
            o.optBoolean("live", false)
        )

        /** Events from before 1.92.0 kept only a long detail: its first line, without a closing "(...)", two " · " parts at most. */
        fun oldBrief(detail: String): String =
            detail.substringBefore('\n').replace(Regex("""\s*\([^()]*\)$"""), "").split(" · ").take(2).joinToString(" · ")
    }
}

/** Candle boundaries of the intervals alerts support (Binance futures candles are aligned to UTC). */
object AlertTime {
    /** Hyperliquid's weekly candles open on Thursdays (weeks counted from 1970-01-01), Binance's on Mondays. */
    private const val WEEK_EPOCH = "1w@epoch"
    private val ms = mapOf(
        "1m" to 60_000L, "3m" to 180_000L, "5m" to 300_000L, "15m" to 900_000L, "30m" to 1_800_000L,
        "1h" to 3_600_000L, "2h" to 7_200_000L, "4h" to 14_400_000L, "6h" to 21_600_000L, "8h" to 28_800_000L, "12h" to 43_200_000L,
        "1d" to 86_400_000L, "1w" to 604_800_000L, WEEK_EPOCH to 604_800_000L
    )

    /** The interval as the clock functions here take it: a Hyperliquid weekly rule has its own week. */
    fun key(symbol: String, interval: String): String =
        if (interval == "1w" && symbol.startsWith("HL-", ignoreCase = true)) WEEK_EPOCH else interval
    private const val MONDAY = 4 * 86_400_000L          // 1970-01-01 was a Thursday; weekly candles open on Mondays

    fun supported(interval: String) = interval in ms
    fun length(interval: String): Long = ms[interval] ?: 60_000L

    /** Open time of the candle that is forming at `now`. */
    fun currentOpen(interval: String, now: Long): Long {
        val len = length(interval)
        return if (interval == "1w") Math.floorDiv(now - MONDAY, len) * len + MONDAY else Math.floorDiv(now, len) * len
    }

    /** Open time of the newest closed candle at `now`. */
    fun lastClosedOpen(interval: String, now: Long) = currentOpen(interval, now) - length(interval)

    fun nextClose(interval: String, now: Long) = currentOpen(interval, now) + length(interval)

    /**
     * Candles that open before this have closed: by the exchange's clock ([serverNow], from its Date header) when there is
     * one, else by the phone's. A phone clock that runs fast must not make the forming candle count as closed.
     */
    fun closedCut(interval: String, phoneNow: Long, serverNow: Long?) = currentOpen(interval, serverNow ?: phoneNow)
}

/** How a rule's saved state ("last" candle checked, "keys" of the signals already sent) follows edits and checks. */
object AlertCursor {
    /** Checking paused for muted notifications: 1 = start the pause, -1 = end it (skip its candles), 0 = nothing. */
    fun mutedStep(muted: Boolean, paused: Boolean): Int = when { muted && !paused -> 1; !muted && paused -> -1; else -> 0 }

    /** [key] is among the signal keys already sent for a rule. */
    fun sent(keys: org.json.JSONArray?, key: String): Boolean =
        keys != null && (0 until keys.length()).any { keys.optString(it) == key }

    /**
     * The state of a rule that is new, switched on again or edited: checking starts at the newest closed candle ([last]).
     * The signals already sent are kept while the rule watches the same coin, interval and kind ([keepKeys]): a live
     * alert that rang on the forming candle was sent again by the close check after any edit.
     */
    fun reset(prev: JSONObject?, last: Long, keepKeys: Boolean): JSONObject {
        val o = JSONObject().put("last", last)
        val keys = prev?.optJSONArray("keys")
        if (keepKeys && keys != null) o.put("keys", keys)
        return o
    }

    /** The alert settings came back from a backup (rules are there, the never-backed-up marker is not). */
    fun restored(markerExists: Boolean, hasRules: Boolean): Boolean = !markerExists && hasRules

    /**
     * The newest candle a rule has seen ("last"), as far as it can be: a candle that has not even opened yet means the
     * clock was set back after it was stored, and the rule would stay silent until real time caught up. It counts as
     * the newest closed candle. The forming candle itself is kept (a phone a few seconds slow can store it from the
     * exchange's clock).
     */
    fun seen(seen: Long, interval: String, now: Long): Long =
        if (seen > AlertTime.currentOpen(interval, now)) AlertTime.lastClosedOpen(interval, now) else seen

    /** Same chart and kind; for a line alert also the same line (a moved line's crossing is a new signal). */
    fun sameTarget(a: AlertRule?, b: AlertRule): Boolean = a != null && a.symbol == b.symbol && a.interval == b.interval && a.kind == b.kind &&
        (b.kind != "line" || (a.t1 == b.t1 && a.p1 == b.p1 && a.t2 == b.t2 && a.p2 == b.p2))

    /** A one-shot rule that the close check switched off was also watched live: the live monitor has to let it go. */
    fun needsLiveRefresh(disabled: Set<String>, rules: List<AlertRule>): Boolean = rules.any { it.id in disabled && it.live }
}
