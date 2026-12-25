package com.coinfloat.app.ui

import java.math.BigDecimal

/** The chart header's 24 h range: low and high as shown, and where the live price sits between them (0 low, 1 high). */
internal data class DayRange(val low: BigDecimal, val high: BigDecimal, val position: Float)

/**
 * [low] and [high] come from the 24 h snapshot, which is up to 30 s old; a live [price] past either end is that end
 * now (the rolling 24 h window always holds the last trade), so the range widens to it. Before, a breakout showed a
 * 24 h high below the price beside it, while the chart page's own bar (live 24 h stream) showed the new high.
 * Null when the snapshot has no range (Hyperliquid reports none) or there is no price yet.
 */
internal fun dayRange(low: Float, high: Float, price: BigDecimal?): DayRange? {
    if (price == null || price.signum() <= 0 || !low.isFinite() || !high.isFinite() || !(low > 0f) || !(high > low)) return null
    val lo = low.toBigDecimal().min(price)
    val hi = high.toBigDecimal().max(price)
    val pos = ((price.toDouble() - lo.toDouble()) / (hi.toDouble() - lo.toDouble())).toFloat().coerceIn(0f, 1f)
    return DayRange(lo, hi, pos)
}
