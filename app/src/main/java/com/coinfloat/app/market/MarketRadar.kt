package com.coinfloat.app.market

import java.util.Locale
import kotlin.math.abs

/** One anomaly surfaced on the Home screen's 3-row Market Radar card. */
data class RadarItem(
    val symbol: String,
    val tag: String,
    val value: String,
    val positive: Boolean?
)

private const val RADAR_MIN_QUOTE_VOL = 30_000_000.0

/**
 * Picks up to 3 liquid Binance USDT anomalies (funding extremes + strongest/weakest relative to BTC).
 * Pure function so it can be unit-tested without network access.
 */
internal fun computeRadarItems(
    tickers: Map<String, MarketTicker>,
    fundingPct: Map<String, Double>
): List<RadarItem> {
    // Finite figures only, like the market list (rankMarket): "NaN" and "Infinity" from the feed parse as numbers. A NaN
    // change counts as the largest in maxByOrNull, so it took the strongest slot and hid the real leader (the slot then
    // stayed empty), and an infinite funding rate was shown as "+Infinity%".
    val liquid = tickers.values.filter {
        Exchange.of(it.symbol) == Exchange.BINANCE &&
            it.symbol.endsWith("USDT") &&
            it.quoteVolume >= RADAR_MIN_QUOTE_VOL
    }.map { if (it.changePercent?.isFinite() == false) it.copy(changePercent = null) else it }
    if (liquid.isEmpty()) return emptyList()

    val out = ArrayList<RadarItem>(3)
    val used = HashSet<String>()

    // 1. Most extreme funding rate (|rate| >= 0.03%) — backed by turn.js 4h funding extreme edge
    val fundCandidates = liquid.mapNotNull { t ->
        val r = fundingPct[t.symbol]?.takeIf { it.isFinite() } ?: return@mapNotNull null
        t.symbol to r
    }.sortedByDescending { abs(it.second) }

    fundCandidates.firstOrNull { abs(it.second) >= 0.03 }?.let { (sym, rate) ->
        used.add(sym)
        val overheated = rate > 0
        out.add(
            RadarItem(
                symbol = sym,
                tag = if (overheated) "펀딩비 높음 · 롱 쏠림" else "펀딩비 낮음 · 숏 쏠림",
                value = String.format(Locale.US, "%+.3f%%", rate),
                positive = !overheated
            )
        )
    }

    val btcChange = tickers["BTCUSDT"]?.changePercent?.takeIf { it.isFinite() } ?: 0.0
    val rel = liquid.filter { it.symbol != "BTCUSDT" && it.changePercent != null && it.symbol !in used }

    // 2. Strongest relative strength vs BTC (+4%p or more ahead of BTC)
    rel.maxByOrNull { (it.changePercent ?: 0.0) - btcChange }?.let { t ->
        val ch = t.changePercent ?: return@let
        if (ch - btcChange >= 4.0) {
            used.add(t.symbol)
            out.add(
                RadarItem(
                    symbol = t.symbol,
                    tag = "BTC 대비 강세",
                    value = String.format(Locale.US, if (ch >= 0) "▲ %.1f%%" else "▼ %.1f%%", abs(ch)),
                    positive = ch >= 0
                )
            )
        }
    }

    // 3. Weakest relative to BTC (-4%p or more behind BTC)
    rel.filter { it.symbol !in used }.minByOrNull { (it.changePercent ?: 0.0) - btcChange }?.let { t ->
        val ch = t.changePercent ?: return@let
        if (ch - btcChange <= -4.0) {
            used.add(t.symbol)
            out.add(
                RadarItem(
                    symbol = t.symbol,
                    tag = "BTC 대비 약세",
                    value = String.format(Locale.US, if (ch >= 0) "▲ %.1f%%" else "▼ %.1f%%", abs(ch)),
                    positive = ch >= 0
                )
            )
        }
    }

    // Fill remaining slot (if any) with the next notable funding extreme (|rate| >= 0.02%)
    if (out.size < 3) {
        fundCandidates.firstOrNull { it.first !in used && abs(it.second) >= 0.02 }?.let { (sym, rate) ->
            used.add(sym)
            val overheated = rate > 0
            out.add(
                RadarItem(
                    symbol = sym,
                    tag = if (overheated) "펀딩비 높음 · 롱 쏠림" else "펀딩비 낮음 · 숏 쏠림",
                    value = String.format(Locale.US, "%+.3f%%", rate),
                    positive = !overheated
                )
            )
        }
    }

    return out
}
