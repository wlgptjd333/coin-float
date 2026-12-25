package com.coinfloat.app.market

import java.util.Locale
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** One anomaly surfaced on the Home screen's 3-row Market Radar card. */
data class RadarItem(
    val symbol: String,
    val tag: String,
    val value: String,
    val positive: Boolean?
)

private const val RADAR_MIN_QUOTE_VOL = 30_000_000.0

/** The gap to BTC's 24 h change (percentage points) from which a coin counts as strong or weak. */
private const val RADAR_REL_GAP = 4.0

/** The smallest funding rate (either way) the radar lists as crowded, the same as the home card's last slot. */
private const val RADAR_CROWDED = 0.02

/** The liquid Binance USDT coins the radar looks at; [isCoin] leaves out the stock, metal and currency contracts. */
private fun radarMarkets(tickers: Map<String, MarketTicker>, isCoin: (String) -> Boolean): List<MarketTicker> =
    // Finite figures only, like the market list (rankMarket): "NaN" and "Infinity" from the feed parse as numbers. A NaN
    // change counts as the largest in maxByOrNull, so it took the strongest slot and hid the real leader (the slot then
    // stayed empty), and an infinite funding rate was shown as "+Infinity%".
    tickers.values.filter {
        Exchange.of(it.symbol) == Exchange.BINANCE &&
            it.symbol.endsWith("USDT") &&
            it.quoteVolume >= RADAR_MIN_QUOTE_VOL &&
            isCoin(it.symbol)
    }.map { if (it.changePercent?.isFinite() == false) it.copy(changePercent = null) else it }

/** One coin of the full radar: its 24 h change, that change minus BTC's, and its funding rate (all in %). */
data class RadarCoin(val symbol: String, val change: Double?, val vsBtc: Double?, val funding: Double?)

/** The full radar screen, worked out from the same download as the home card's three rows. */
data class RadarBoard(
    val total: Int,
    val up: Int,
    val down: Int,
    /** Funding far to one side, the most extreme first. */
    val crowded: List<RadarCoin>,
    val strong: List<RadarCoin>,
    val weak: List<RadarCoin>,
    /** Rising while the funding rate is negative, or falling while it is high. */
    val contrary: List<RadarCoin>
)

/** Null while there is no liquid coin to look at. Pure, like [computeRadarItems]. */
internal fun computeRadarBoard(
    tickers: Map<String, MarketTicker>,
    fundingPct: Map<String, Double>,
    limit: Int = 10,
    isCoin: (String) -> Boolean = { true }
): RadarBoard? {
    val btc = tickers["BTCUSDT"]?.changePercent?.takeIf { it.isFinite() } ?: 0.0
    val coins = radarMarkets(tickers, isCoin).map { t ->
        RadarCoin(t.symbol, t.changePercent, t.changePercent?.minus(btc), fundingPct[t.symbol]?.takeIf { it.isFinite() })
    }
    if (coins.isEmpty()) return null
    val rel = coins.filter { it.symbol != "BTCUSDT" && it.vsBtc != null }
    val byFunding = coins.filter { it.funding != null }.sortedByDescending { abs(it.funding!!) }
    return RadarBoard(
        total = coins.count { it.change != null },
        up = coins.count { (it.change ?: 0.0) > 0 },
        down = coins.count { (it.change ?: 0.0) < 0 },
        crowded = byFunding.filter { abs(it.funding!!) >= RADAR_CROWDED }.take(limit),
        strong = rel.filter { it.vsBtc!! >= RADAR_REL_GAP }.sortedByDescending { it.vsBtc }.take(limit),
        weak = rel.filter { it.vsBtc!! <= -RADAR_REL_GAP }.sortedBy { it.vsBtc }.take(limit),
        // the usual rate is +0.01 %, so a fall needs a rate clearly above it, a rise only one below zero
        contrary = byFunding.filter {
            val ch = it.change ?: return@filter false
            ch >= 2.0 && it.funding!! <= -0.01 || ch <= -2.0 && it.funding!! >= RADAR_CROWDED
        }.take(limit)
    )
}

/** A coin's place on the round radar: the middle is BTC, [x] and [y] run from -1 to 1 (y down, as on screen). */
data class RadarDot(val coin: RadarCoin, val x: Float, val y: Float, val strong: Boolean)

/**
 * The strongest coins on the upper half and the weakest on the lower. The distance from the middle is the gap to BTC (square
 * root, so one runaway coin does not push the rest into the middle); the angle carries no meaning, it only keeps the coins
 * apart: near and far ones take turns.
 */
internal fun radarDots(board: RadarBoard, perSide: Int = 6): List<RadarDot> {
    val strong = board.strong.take(perSide)
    val weak = board.weak.take(perSide)
    val far = (strong + weak).maxOfOrNull { abs(it.vsBtc ?: 0.0) }?.takeIf { it > 0 } ?: return emptyList()
    fun place(list: List<RadarCoin>, up: Boolean): List<RadarDot> {
        val half = (list.size + 1) / 2
        val order = (0 until half).flatMap { listOfNotNull(list[it], list.getOrNull(it + half)) }
        return order.mapIndexed { i, c ->
            val r = sqrt(abs(c.vsBtc ?: 0.0) / far).coerceIn(0.35, 1.0)
            val a = Math.PI * (i + 0.5) / order.size
            RadarDot(c, (-cos(a) * r).toFloat(), ((if (up) -1 else 1) * sin(a) * r).toFloat(), up)
        }
    }
    return place(strong, true) + place(weak, false)
}

/**
 * Picks up to 3 liquid Binance USDT anomalies (funding extremes + strongest/weakest relative to BTC).
 * Pure function so it can be unit-tested without network access.
 */
internal fun computeRadarItems(
    tickers: Map<String, MarketTicker>,
    fundingPct: Map<String, Double>,
    isCoin: (String) -> Boolean = { true }
): List<RadarItem> {
    val liquid = radarMarkets(tickers, isCoin)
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
        if (ch - btcChange >= RADAR_REL_GAP) {
            used.add(t.symbol)
            val shown = kotlin.math.round(ch * 10.0) / 10.0
            val up = shown >= 0.0
            out.add(
                RadarItem(
                    symbol = t.symbol,
                    tag = "BTC 대비 강세",
                    value = String.format(Locale.US, if (up) "▲ %.1f%%" else "▼ %.1f%%", abs(shown)),
                    positive = up
                )
            )
        }
    }

    // 3. Weakest relative to BTC (-4%p or more behind BTC)
    rel.filter { it.symbol !in used }.minByOrNull { (it.changePercent ?: 0.0) - btcChange }?.let { t ->
        val ch = t.changePercent ?: return@let
        if (ch - btcChange <= -RADAR_REL_GAP) {
            used.add(t.symbol)
            val shown = kotlin.math.round(ch * 10.0) / 10.0
            val up = shown >= 0.0
            out.add(
                RadarItem(
                    symbol = t.symbol,
                    tag = "BTC 대비 약세",
                    value = String.format(Locale.US, if (up) "▲ %.1f%%" else "▼ %.1f%%", abs(shown)),
                    positive = up
                )
            )
        }
    }

    // Fill remaining slot (if any) with the next notable funding extreme (|rate| >= 0.02%)
    if (out.size < 3) {
        fundCandidates.firstOrNull { it.first !in used && abs(it.second) >= RADAR_CROWDED }?.let { (sym, rate) ->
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
