package com.coinfloat.app.alerts

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** One closed candle as the alert engine sees it (prices and volumes as doubles, taker buy volume for the CVD). */
data class Bar(
    val openTime: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double,
    val volume: Double,
    val takerBuy: Double
)

/**
 * What fired: the candle it fired on (always the newest closed one, the one the notification is about), a short title
 * for the notification and a line of detail. `dir` is 1 for a bullish signal, -1 for a bearish one, 0 for neither;
 * `refTime` is the earlier candle the signal is about (a divergence's pivot), 0 when there is none.
 */
data class Signal(
    val candleTime: Long, val key: String, val title: String, val detail: String, val marker: String,
    val dir: Int = 0, val refTime: Long = 0,
    /** One short line for the notification (the detail stays for the history); empty: the detail's first part. */
    val brief: String = ""
) {
    val notifyText: String get() = brief.ifEmpty { shortLine(detail) }

    companion object {
        /** The detail's first line, without a closing "(...)" and with at most two " · " parts. */
        fun shortLine(detail: String): String =
            detail.substringBefore('\n').replace(Regex("""\s*\([^()]*\)$"""), "").split(" · ").take(2).joinToString(" · ")
    }
}

/**
 * Indicator math and the conditions, written like Pine's built-ins so the results match TradingView:
 * RSI (Wilder's RMA seeded with an SMA), EMA seeded with an SMA, MACD 12/26/9, pivots as ta.pivothigh / ta.pivotlow.
 * Every function works on closed candles only; index n - 1 is the candle that just closed.
 */
object AlertEngine {

    fun sma(src: DoubleArray, len: Int): DoubleArray {
        val out = DoubleArray(src.size) { Double.NaN }
        var sum = 0.0
        for (i in src.indices) {
            sum += src[i]
            if (i >= len) sum -= src[i - len]
            if (i >= len - 1) out[i] = sum / len
        }
        return out
    }

    fun ema(src: DoubleArray, len: Int): DoubleArray {
        val out = DoubleArray(src.size) { Double.NaN }
        val a = 2.0 / (len + 1)
        var started = false
        var sum = 0.0
        var count = 0
        for (i in src.indices) {
            val v = src[i]
            if (v.isNaN()) continue
            if (!started) {
                sum += v; count++
                if (count == len) { out[i] = sum / len; started = true }
            } else out[i] = out[i - 1] + a * (v - out[i - 1])
        }
        return out
    }

    fun rsi(close: DoubleArray, len: Int): DoubleArray {
        val out = DoubleArray(close.size) { Double.NaN }
        var g = 0.0
        var l = 0.0
        for (i in 1 until close.size) {
            val ch = close[i] - close[i - 1]
            val up = max(ch, 0.0)
            val dn = max(-ch, 0.0)
            if (i <= len) { g += up; l += dn; if (i == len) { g /= len; l /= len } }
            else { g = (g * (len - 1) + up) / len; l = (l * (len - 1) + dn) / len }
            if (i >= len) out[i] = if (l == 0.0) 100.0 else if (g == 0.0) 0.0 else 100.0 - 100.0 / (1.0 + g / l)
        }
        return out
    }

    /** MACD line (fast EMA - slow EMA) and its signal EMA. */
    fun macd(close: DoubleArray, fast: Int = 12, slow: Int = 26, signal: Int = 9): Pair<DoubleArray, DoubleArray> {
        val f = ema(close, fast)
        val s = ema(close, slow)
        val line = DoubleArray(close.size) { if (f[it].isNaN() || s[it].isNaN()) Double.NaN else f[it] - s[it] }
        return line to ema(line, signal)
    }

    /** Cumulative volume delta from the candles' taker buy volume (exact aggressor data, not an estimate). */
    fun cvd(bars: List<Bar>): DoubleArray {
        val out = DoubleArray(bars.size)
        var acc = 0.0
        for (i in bars.indices) { acc += 2 * bars[i].takerBuy - bars[i].volume; out[i] = acc }
        return out
    }

    /**
     * ta.pivotlow / ta.pivothigh: is bar p strictly the lowest (highest) of [p - left, p + right]? Ties on the left count,
     * like Pine. Any NaN in that window (indicator warm-up) means no pivot: it would otherwise be judged from fewer bars.
     */
    fun isPivot(src: DoubleArray, p: Int, left: Int, right: Int, high: Boolean): Boolean {
        if (p - left < 0 || p + right >= src.size) return false
        for (i in p - left..p + right) if (src[i].isNaN()) return false
        val v = src[p]
        for (i in p - left..p + right) {
            if (i == p) continue
            if (high) { if (if (i < p) src[i] > v else src[i] >= v) return false }
            else { if (if (i < p) src[i] < v else src[i] <= v) return false }
        }
        return true
    }

    enum class Source { RSI, MACD, CVD, VOLUME }

    /**
     * Divergence confirmed on the newest closed candle: the pivot is `right` bars back (it needs those bars to be a
     * pivot), compared with the previous pivot of the same kind 5..60 bars before it, like TradingView's
     * "RSI Divergence" script. Regular: price makes a new extreme and the oscillator does not. Hidden: the opposite.
     * Volume: price pivots, a new high (low) on less volume than the previous one.
     */
    fun divergence(
        bars: List<Bar>, source: Source, regular: Boolean, hidden: Boolean, bull: Boolean, bear: Boolean,
        left: Int = 5, right: Int = 3, minGap: Int = 5, maxGap: Int = 60
    ): Signal? {
        val n = bars.size
        val p = n - 1 - right
        if (p - left < 1) return null
        val close = DoubleArray(n) { bars[it].close }
        val lows = DoubleArray(n) { bars[it].low }
        val highs = DoubleArray(n) { bars[it].high }
        val osc: DoubleArray = when (source) {
            Source.RSI -> rsi(close, 14)
            Source.MACD -> macd(close).first
            Source.CVD -> cvd(bars)
            Source.VOLUME -> DoubleArray(n) { bars[it].volume }
        }
        val name = when (source) { Source.RSI -> "RSI"; Source.MACD -> "MACD"; Source.CVD -> "CVD"; Source.VOLUME -> "거래량" }
        // pivots: on the oscillator, or on price for the volume divergence
        fun pivotSrcLow() = if (source == Source.VOLUME) lows else osc
        fun pivotSrcHigh() = if (source == Source.VOLUME) highs else osc
        fun prevPivot(src: DoubleArray, high: Boolean): Int {
            for (q in p - minGap downTo max(left, p - maxGap)) if (isPivot(src, q, left, right, high)) return q
            return -1
        }
        if (bull && isPivot(pivotSrcLow(), p, left, right, false)) {
            val q = prevPivot(pivotSrcLow(), false)
            if (q >= 0) {
                val priceLL = lows[p] < lows[q]
                val oscHL = osc[p] > osc[q]
                val hit = when {
                    source == Source.VOLUME -> if (regular && priceLL && osc[p] < osc[q]) "일반" else null
                    regular && priceLL && oscHL -> "일반"
                    hidden && !priceLL && lows[p] > lows[q] && osc[p] < osc[q] -> "히든"
                    else -> null
                }
                val bullText = if (source == Source.VOLUME) "가격 저점 하락 · 거래량 감소"
                    else "가격 저점 ${if (priceLL) "하락" else "상승"} · $name 저점 ${if (oscHL) "상승" else "하락"}"
                if (hit != null) return Signal(
                    bars[n - 1].openTime, "div-bull-${bars[q].openTime}-${bars[p].openTime}",
                    "$name${if (hit == "히든") " 히든" else ""} 상승 다이버전스",
                    bullText, "$name↑", dir = 1, refTime = bars[p].openTime, brief = bullText
                )
            }
        }
        if (bear && isPivot(pivotSrcHigh(), p, left, right, true)) {
            val q = prevPivot(pivotSrcHigh(), true)
            if (q >= 0) {
                val priceHH = highs[p] > highs[q]
                val oscLH = osc[p] < osc[q]
                val hit = when {
                    source == Source.VOLUME -> if (regular && priceHH && oscLH) "일반" else null
                    regular && priceHH && oscLH -> "일반"
                    hidden && !priceHH && highs[p] < highs[q] && osc[p] > osc[q] -> "히든"
                    else -> null
                }
                val bearText = if (source == Source.VOLUME) "가격 고점 상승 · 거래량 감소"
                    else "가격 고점 ${if (priceHH) "상승" else "하락"} · $name 고점 ${if (oscLH) "하락" else "상승"}"
                if (hit != null) return Signal(
                    bars[n - 1].openTime, "div-bear-${bars[q].openTime}-${bars[p].openTime}",
                    "$name${if (hit == "히든") " 히든" else ""} 하락 다이버전스",
                    bearText, "$name↓", dir = -1, refTime = bars[p].openTime, brief = bearText
                )
            }
        }
        return null
    }

    /**
     * The newest closed candle traded at least `mult` times the average volume of the `len` candles before it (RVOL).
     * `up` / `down` limit it to green / red candles; `minBody` (percent of the open, 0 = off) drops spikes whose body
     * is smaller than that: big volume with no price move is absorption or a doji, not a breakout.
     */
    fun volumeSpike(
        bars: List<Bar>, mult: Double, len: Int = 20, up: Boolean = true, down: Boolean = true, minBody: Double = 0.0
    ): Signal? {
        val n = bars.size
        if (n < len + 1) return null
        var sum = 0.0
        for (i in n - 1 - len until n - 1) sum += bars[i].volume
        val avg = sum / len
        val last = bars[n - 1]
        if (avg <= 0 || last.volume < mult * avg) return null
        val green = last.close >= last.open
        if (green && !up || !green && !down) return null
        val body = if (last.open > 0) abs(last.close - last.open) / last.open * 100 else 0.0
        if (minBody > 0 && body < minBody) return null
        val ratio = last.volume / avg
        val move = "${if (green) "+" else "-"}${fmt2(body)}%"
        return Signal(last.openTime, "vol-${last.openTime}", "거래량 ${fmt1(ratio)}배",
            "${if (green) "양봉" else "음봉"} $move · 직전 ${len}봉 평균 대비 ${fmt1(ratio)}배", "V×${fmt1(ratio)}", dir = if (green) 1 else -1,
            brief = "$move · ${fmtP(last.close)}")
    }

    private fun barDeltaPct(b: Bar): Double = if (b.volume > 0.0) (2.0 * b.takerBuy - b.volume) / b.volume else 0.0

    /**
     * Causal 10th and 90th percentile of bar delta% over previous bars [max(0, n - 1 - maxWindow), n - 1).
     * Returns null when fewer than 30 prior bars exist or delta has no variance (e.g. Hyperliquid's synthetic 50/50 takerBuy).
     */
    private fun deltaQuantiles(bars: List<Bar>, maxWindow: Int = 300): Pair<Double, Double>? {
        val end = bars.size - 1
        val start = max(0, end - maxWindow)
        val count = end - start
        if (count < 30) return null
        val arr = DoubleArray(count) { barDeltaPct(bars[start + it]) }
        arr.sort()
        val lo10 = arr[(count - 1) * 10 / 100]
        val hi90 = arr[(count - 1) * 90 / 100]
        if (hi90 <= lo10 + 1e-6) return null
        return lo10 to hi90
    }

    private fun rsi14Last(bars: List<Bar>): Double {
        if (bars.size < 15) return Double.NaN
        return rsi(DoubleArray(bars.size) { bars[it].close }, 14)[bars.lastIndex]
    }

    /**
     * Exhaustion (capitulation) for counter-trend entries: the newest closed candle traded at least `mult` times the
     * average volume of the `len` candles before it, was at least `minRange` percent tall, made a new low (high) of those
     * candles, and closed at least `wick` (share of its range) back off that extreme: the forced selling (buying) hit and
     * was absorbed. A flush to a new low is a bullish signal (a bounce candidate), a blow-off to a new high a bearish one.
     * Optional `rsiFilter` requires RSI(14) < 35 for lows (> 65 for highs) — verified 62~71% win rate on 12h/1d.
     * Only on closed candles: the wick that defines it exists only once the candle is done.
     */
    fun exhaustion(
        bars: List<Bar>, mult: Double, minRange: Double, wick: Double, low: Boolean, high: Boolean, len: Int = 20,
        rsiFilter: Boolean = false
    ): Signal? {
        val n = bars.size
        if (n < len + 1) return null
        var sum = 0.0
        var hi = Double.NEGATIVE_INFINITY
        var lo = Double.POSITIVE_INFINITY
        for (i in n - 1 - len until n - 1) { sum += bars[i].volume; hi = max(hi, bars[i].high); lo = min(lo, bars[i].low) }
        val avg = sum / len
        val last = bars[n - 1]
        val rng = last.high - last.low
        if (avg <= 0 || rng <= 0 || last.volume < mult * avg || last.open <= 0 || rng / last.open * 100 < minRange) return null
        val r14 = if (rsiFilter) rsi14Last(bars) else Double.NaN
        val ratio = last.volume / avg
        val back = if (low) (last.close - last.low) / rng else 0.0
        // with both sides on, a low that fails the RSI check still leaves the high side to look at
        if (low && last.low < lo && back >= wick && (!rsiFilter || (!r14.isNaN() && r14 < 35.0))) {
            val rsiNote = if (rsiFilter) " · RSI ${Math.round(r14)}" else ""
            return Signal(last.openTime, "exh-low-${last.openTime}", "저점 소진",
                "거래량 평균의 ${fmt1(ratio)}배로 ${len}봉 신저가 ${fmtP(last.low)} 찍고 꼬리 ${Math.round(back * 100)}% 회복해 ${fmtP(last.close)}에서 마감$rsiNote",
                "소진↑", dir = 1, brief = "${fmtP(last.low)} 찍고 ${Math.round(back * 100)}% 반등")
        }
        val down = if (high) (last.high - last.close) / rng else 0.0
        if (high && last.high > hi && down >= wick) {
            if (rsiFilter && (r14.isNaN() || r14 <= 65.0)) return null
            val rsiNote = if (rsiFilter) " · RSI ${Math.round(r14)}" else ""
            return Signal(last.openTime, "exh-high-${last.openTime}", "고점 소진",
                "거래량 평균의 ${fmt1(ratio)}배로 ${len}봉 신고가 ${fmtP(last.high)} 찍고 꼬리 ${Math.round(down * 100)}% 밀려 ${fmtP(last.close)}에서 마감$rsiNote",
                "소진↓", dir = -1, brief = "${fmtP(last.high)} 찍고 ${Math.round(down * 100)}% 반락")
        }
        return null
    }

    /**
     * Delta Climax ("sc"): 20-bar extreme + climax volume (>= mult x avg) + causal top/bottom 10% taker delta%.
     * 7-year 8-coin backtest showed BOTH sides are bullish (dir = 1):
     *  - High side ("매수 폭발 돌파 · 롱", Buy Thrust): never short this zone — flipping it to LONG yielded +5.71% / 2d
     *    (68.5% win, ±1 ATR 66.7%) on 12h with RSI > 70, and ±1 ATR 65.9% on 4h BTC/ETH.
     *  - Low side ("SC 투매 반등 · 롱", Sell Climax): panic capitulation + RSI < 30 yielded +1.19% / 2d (67.4% win) on 12h.
     */
    fun climax(
        bars: List<Bar>, mult: Double = 2.0, low: Boolean = true, high: Boolean = true, len: Int = 20,
        rsiFilter: Boolean = true, emaFilter: Boolean = false, deltaWindow: Int = 300
    ): Signal? {
        val n = bars.size
        if (n < max(len + 1, 31)) return null
        val (lo10, hi90) = deltaQuantiles(bars, deltaWindow) ?: return null
        var sum = 0.0
        var hi = Double.NEGATIVE_INFINITY
        var lo = Double.POSITIVE_INFINITY
        for (i in n - 1 - len until n - 1) {
            sum += bars[i].volume
            hi = max(hi, bars[i].high)
            lo = min(lo, bars[i].low)
        }
        val avg = sum / len
        val last = bars[n - 1]
        if (avg <= 0.0 || last.volume < mult * avg) return null
        val dp = barDeltaPct(last)
        val ratio = last.volume / avg
        val r14 = if (rsiFilter) rsi14Last(bars) else Double.NaN
        val trend = if (emaFilter) ema200Trend(bars) else Double.NaN
        // When emaFilter is enabled, fail closed if < 200 closed bars are available (matches edge.js).
        val emaOk = !emaFilter || (!trend.isNaN() && last.close > trend)
        val emaNote = if (emaFilter && !trend.isNaN()) " · EMA200 위" else ""

        if (high && last.high > hi && dp > 0.0 && dp >= hi90) {
            if (rsiFilter && (r14.isNaN() || r14 <= 70.0)) return null
            if (!emaOk) return null
            val rsiNote = if (rsiFilter) " · RSI ${Math.round(r14)}" else ""
            return Signal(
                last.openTime, "sc-buy-${last.openTime}",
                "매수 폭발",
                "델타 상위 10%(+${Math.round(dp * 100)}%) · 거래량 ${fmt1(ratio)}배로 ${len}봉 신고가 ${fmtP(last.high)} 돌파$rsiNote$emaNote",
                "매수폭발↑", dir = 1, brief = "신고가 ${fmtP(last.high)} · 거래량 ${fmt1(ratio)}배"
            )
        }
        if (low && last.low < lo && dp < 0.0 && dp <= lo10) {
            if (rsiFilter && (r14.isNaN() || r14 >= 30.0)) return null
            if (!emaOk) return null
            val rsiNote = if (rsiFilter) " · RSI ${Math.round(r14)}" else ""
            return Signal(
                last.openTime, "sc-sell-${last.openTime}",
                "투매",
                "델타 하위 10%(${Math.round(dp * 100)}%) · 거래량 ${fmt1(ratio)}배로 ${len}봉 신저가 ${fmtP(last.low)} 투매$rsiNote$emaNote",
                "SC↑", dir = 1, brief = "신저가 ${fmtP(last.low)} · 거래량 ${fmt1(ratio)}배"
            )
        }
        return null
    }

    private fun ema200Trend(bars: List<Bar>): Double {
        if (bars.size < 200) return Double.NaN
        return ema(DoubleArray(bars.size) { bars[it].close }, 200)[bars.lastIndex]
    }

    /** Close beyond the highest high (lowest low) of the `len` candles before it, when the candle before had not broken out. */
    fun breakout(
        bars: List<Bar>, len: Int, up: Boolean, down: Boolean, volMult: Double = 0.0,
        emaFilter: Boolean = false, deltaFilter: Boolean = false, deltaWindow: Int = 300
    ): Signal? {
        val n = bars.size
        if (n < len + 2) return null
        val last = bars[n - 1]
        val prev = bars[n - 2]
        var hi = Double.NEGATIVE_INFINITY
        var lo = Double.POSITIVE_INFINITY
        for (i in n - 1 - len until n - 1) { hi = max(hi, bars[i].high); lo = min(lo, bars[i].low) }
        if (volMult > 0) {
            // Fixed 20-bar volume average matches the 7-year brk50 backtest (edge.js) regardless of breakout len.
            val vLen = min(20, n - 1)
            var sum = 0.0
            for (i in n - 1 - vLen until n - 1) sum += bars[i].volume
            val avg = sum / vLen
            if (avg <= 0.0 || last.volume < volMult * avg) return null
        }
        val trend = if (emaFilter) ema200Trend(bars) else Double.NaN
        if (emaFilter && trend.isNaN()) return null
        val dq = if (deltaFilter) deltaQuantiles(bars, deltaWindow) ?: return null else null
        val dp = if (deltaFilter) barDeltaPct(last) else 0.0
        // the candle before must not have broken out already (beyond the range that came before it)
        var hiPrev = Double.NEGATIVE_INFINITY
        var loPrev = Double.POSITIVE_INFINITY
        for (i in n - 2 - len until n - 2) { if (i < 0) continue; hiPrev = max(hiPrev, bars[i].high); loPrev = min(loPrev, bars[i].low) }
        if (up && last.close > hi && prev.close <= hiPrev && (!emaFilter || last.close > trend)) {
            if (dq != null && !(dp > 0.0 && dp >= dq.second)) return null
            val extra = (if (emaFilter) " · EMA200 순방향" else "") + (if (dq != null) " · 델타 상위 10%" else "")
            return Signal(last.openTime, "brk-up-${last.openTime}", "${len}봉 최고가 돌파", "직전 ${len}봉 최고가 ${fmtP(hi)} 위에서 마감$extra", "돌파↑", dir = 1, brief = "${fmtP(hi)} 위에서 마감")
        }
        if (down && last.close < lo && prev.close >= loPrev && (!emaFilter || last.close < trend)) {
            if (dq != null && !(dp < 0.0 && dp <= dq.first)) return null
            val extra = (if (emaFilter) " · EMA200 순방향" else "") + (if (dq != null) " · 델타 하위 10%" else "")
            return Signal(last.openTime, "brk-dn-${last.openTime}", "${len}봉 최저가 이탈", "직전 ${len}봉 최저가 ${fmtP(lo)} 아래에서 마감$extra", "이탈↓", dir = -1, brief = "${fmtP(lo)} 아래에서 마감")
        }
        return null
    }

    /**
     * A price level or a line drawn on the chart: (t1, p1) - (t2, p2), times in ms, extended both ways; a horizontal line
     * has p1 == p2. Fires when the newest close is on the other side of the line than the close before it.
     * `from` / `to` (ms, 0 = no end) keep it to the part that is drawn: a ray runs only one way from its start, a
     * horizontal ray only right of its point. Both candles of the cross have to open inside.
     */
    fun lineCross(bars: List<Bar>, t1: Long, p1: Double, t2: Long, p2: Double, intervalMs: Long, up: Boolean, down: Boolean, label: String, log: Boolean = false, emaFilter: Boolean = false,
                  from: Long = 0L, to: Long = 0L): Signal? {
        val n = bars.size
        if (n < 2) return null
        if (from > 0L && bars[n - 2].openTime < from) return null
        if (to > 0L && bars[n - 1].openTime > to) return null
        fun at(t: Long): Double = when {
            t1 == t2 || p1 == p2 -> p1
            log && p1 > 0.0 && p2 > 0.0 -> p1 * Math.pow(p2 / p1, (t - t1).toDouble() / (t2 - t1).toDouble())
            else -> p1 + (p2 - p1) * (t - t1).toDouble() / (t2 - t1).toDouble()
        }
        val last = bars[n - 1]
        val prev = bars[n - 2]
        // Evaluate at candle openTime to align 1:1 with chart.js trendline anchor coordinates (xOf(a.time)).
        val lNow = at(last.openTime)
        val lPrev = at(prev.openTime)
        if (!lNow.isFinite() || !lPrev.isFinite()) return null
        val trend = if (emaFilter) ema200Trend(bars) else Double.NaN
        if (emaFilter && trend.isNaN()) return null
        if (up && prev.close <= lPrev && last.close > lNow && (!emaFilter || last.close > trend)) {
            val extra = if (emaFilter) " · EMA200 순방향" else ""
            return Signal(last.openTime, "line-up-${last.openTime}", "$label 돌파", "${fmtP(lNow)} 위에서 마감$extra", "선↑", dir = 1, brief = "${fmtP(lNow)} 위에서 마감")
        }
        if (down && prev.close >= lPrev && last.close < lNow && (!emaFilter || last.close < trend)) {
            val extra = if (emaFilter) " · EMA200 순방향" else ""
            return Signal(last.openTime, "line-dn-${last.openTime}", "$label 이탈", "${fmtP(lNow)} 아래에서 마감$extra", "선↓", dir = -1, brief = "${fmtP(lNow)} 아래에서 마감")
        }
        return null
    }

    /**
     * A drawn line's name in its alert title. A horizontal line's label used to carry its price ("수평선 60,600"), which
     * the body already shows: a trailing number is dropped. Unnamed: "가격" (horizontal) or "추세선". alerts.js lineName.
     */
    fun lineName(label: String, flat: Boolean): String =
        (if (flat) label.replace(Regex("""(^|\s+)[\d.,]+$"""), "") else label).ifEmpty { if (flat) "가격" else "추세선" }

    /**
     * Bollinger bands like ta.bb: SMA and the population standard deviation of the closes. The deviation is worked
     * out only from index [from] on (NaN before it), with the same sums in the same order as for the whole series.
     */
    fun bollinger(close: DoubleArray, len: Int, mult: Double, mid: DoubleArray = sma(close, len), from: Int = 0): Pair<DoubleArray, DoubleArray> {
        val up = DoubleArray(close.size) { Double.NaN }
        val lo = DoubleArray(close.size) { Double.NaN }
        for (i in max(0, from) until close.size) {
            if (mid[i].isNaN()) continue
            var sq = 0.0
            for (j in i - len + 1..i) { val d = close[j] - mid[i]; sq += d * d }
            val sd = Math.sqrt(sq / len)
            up[i] = mid[i] + mult * sd; lo[i] = mid[i] - mult * sd
        }
        return up to lo
    }

    private fun crossUp(a0: Double, a1: Double, b0: Double, b1: Double) = !a0.isNaN() && !a1.isNaN() && !b0.isNaN() && !b1.isNaN() && a0 <= b0 && a1 > b1
    private fun crossDn(a0: Double, a1: Double, b0: Double, b1: Double) = !a0.isNaN() && !a1.isNaN() && !b0.isNaN() && !b1.isNaN() && a0 >= b0 && a1 < b1

    /**
     * Indicator conditions on the newest closed candle (like TradingView's ta.crossover / ta.crossunder):
     * rsi: RSI(len) across `lvl`; pma: close across an MA(len); mama: MA(len) across MA(len2) (golden / dead cross);
     * macd: MACD line across its signal; macd0: MACD line across zero; bb: close beyond the Bollinger band (len, bbm).
     */
    fun indicatorCross(
        bars: List<Bar>, cond: String, up: Boolean, down: Boolean,
        len: Int = 14, lvl: Double = 70.0, len2: Int = 50, useEma: Boolean = true, bbm: Double = 2.0
    ): Signal? {
        val n = bars.size
        if (n < 3) return null
        val close = DoubleArray(n) { bars[it].close }
        val a = n - 2
        val z = n - 1
        val t = bars[z].openTime
        fun avg(len: Int) = if (useEma) ema(close, len) else sma(close, len)
        val maName = if (useEma) "EMA" else "SMA"
        when (cond) {
            "rsi" -> {
                val r = rsi(close, len)
                if (up && crossUp(r[a], r[z], lvl, lvl)) return Signal(t, "rsi-up-$t", "RSI ${fmtP(lvl)} 돌파", "RSI ${fmt1(r[a])} → ${fmt1(r[z])}", "RSI↑", dir = 1, brief = "${fmt1(r[a])} → ${fmt1(r[z])}")
                if (down && crossDn(r[a], r[z], lvl, lvl)) return Signal(t, "rsi-dn-$t", "RSI ${fmtP(lvl)} 이탈", "RSI ${fmt1(r[a])} → ${fmt1(r[z])}", "RSI↓", dir = -1, brief = "${fmt1(r[a])} → ${fmt1(r[z])}")
            }
            "pma" -> {
                val m = avg(len)
                if (up && crossUp(close[a], close[z], m[a], m[z])) return Signal(t, "pma-up-$t", "$maName$len 돌파", "$maName$len ${fmtP(m[z])} 위에서 마감", "$maName↑", dir = 1, brief = "${fmtP(m[z])} 위에서 마감")
                if (down && crossDn(close[a], close[z], m[a], m[z])) return Signal(t, "pma-dn-$t", "$maName$len 이탈", "$maName$len ${fmtP(m[z])} 아래에서 마감", "$maName↓", dir = -1, brief = "${fmtP(m[z])} 아래에서 마감")
            }
            "mama" -> {
                val f = avg(len)
                val s = avg(len2)
                if (up && crossUp(f[a], f[z], s[a], s[z])) return Signal(t, "mama-up-$t", "골든 크로스", "$maName$len ${fmtP(f[z])} · $maName$len2 ${fmtP(s[z])}", "골든", dir = 1, brief = "$maName$len · $maName$len2 · ${fmtP(f[z])}")
                if (down && crossDn(f[a], f[z], s[a], s[z])) return Signal(t, "mama-dn-$t", "데드 크로스", "$maName$len ${fmtP(f[z])} · $maName$len2 ${fmtP(s[z])}", "데드", dir = -1, brief = "$maName$len · $maName$len2 · ${fmtP(f[z])}")
            }
            "macd", "macd0" -> {
                val (m, sg) = macd(close)
                val ref = if (cond == "macd") sg else DoubleArray(n) { 0.0 }
                val what = if (cond == "macd") "시그널" else "0선"
                if (up && crossUp(m[a], m[z], ref[a], ref[z])) return Signal(t, "$cond-up-$t", "MACD $what 돌파", "MACD ${fmtP(m[z])}", "MACD↑", dir = 1)
                if (down && crossDn(m[a], m[z], ref[a], ref[z])) return Signal(t, "$cond-dn-$t", "MACD $what 이탈", "MACD ${fmtP(m[z])}", "MACD↓", dir = -1)
            }
            "bb" -> {
                val (u, l) = bollinger(close, len, bbm, from = a)
                if (up && crossUp(close[a], close[z], u[a], u[z])) return Signal(t, "bb-up-$t", "볼린저 밴드 돌파", "상단 ${fmtP(u[z])} 위에서 마감", "BB↑", dir = 1)
                if (down && crossDn(close[a], close[z], l[a], l[z])) return Signal(t, "bb-dn-$t", "볼린저 밴드 이탈", "하단 ${fmtP(l[z])} 아래에서 마감", "BB↓", dir = -1)
            }
            "bbsq" -> {
                if (n < max(len, 100) + 2) return null
                val mid = sma(close, len)
                val (u, l) = bollinger(close, len, bbm, mid, max(0, a - 99))
                val curW = if (!mid[a].isNaN() && mid[a] > 0) (u[a] - l[a]) / mid[a] else Double.NaN
                if (curW.isNaN()) return null
                var below = 0
                var valid = 0
                for (i in max(0, a - 99)..a) {
                    if (!mid[i].isNaN() && mid[i] > 0 && !u[i].isNaN()) {
                        valid++
                        if ((u[i] - l[i]) / mid[i] <= curW) below++
                    }
                }
                if (valid < 50 || below.toDouble() / valid > 0.25) return null
                var volSum = 0.0
                for (i in max(0, z - 20) until z) volSum += bars[i].volume
                val avgVol = volSum / min(20, z)
                if (avgVol <= 0 || bars[z].volume < 1.5 * avgVol) return null
                if (up && crossUp(close[a], close[z], u[a], u[z])) return Signal(t, "bbsq-up-$t", "볼린저 스퀴즈 돌파", "변동성 수축 후 거래량 동반 상단 ${fmtP(u[z])} 위에서 마감", "스퀴즈↑", dir = 1, brief = "상단 ${fmtP(u[z])} 위에서 마감")
                if (down && crossDn(close[a], close[z], l[a], l[z])) return Signal(t, "bbsq-dn-$t", "볼린저 스퀴즈 이탈", "변동성 수축 후 거래량 동반 하단 ${fmtP(l[z])} 아래에서 마감", "스퀴즈↓", dir = -1, brief = "하단 ${fmtP(l[z])} 아래에서 마감")
            }
        }
        return null
    }

    // Rounded from the exact value of the double, as the web's toFixed does: String.format on a plain Double rounds its
    // shortest decimal form half up, so 3456.35 (really 3456.349999...) read 3,456.4 in the app and 3,456.3 on the web.
    private fun exact(v: Double): Any = if (v.isFinite()) java.math.BigDecimal(v) else v
    fun fmt1(v: Double) = String.format(java.util.Locale.US, "%.1f", exact(v))
    fun fmt2(v: Double) = String.format(java.util.Locale.US, "%.2f", exact(v))
    fun fmtP(v: Double): String {
        val a = abs(v)
        val dec = when { a >= 1000 -> 1; a >= 1 -> 3; a >= 0.01 -> 5; else -> 8 }
        return String.format(java.util.Locale.US, "%,.${dec}f", exact(v)).trimEnd('0').trimEnd('.')
    }
}
