package com.coinfloat.app.overlay

import kotlin.math.max

/**
 * Where the floating mini chart's candles stand. Every candle gets the slot of a full chart, so a coin with only a few
 * candles (a new listing, a long interval) shows them at their usual width next to the price axis. Before, the visible
 * candles shared the whole width: one candle was a block across 70% of the chart, three were a third of it each.
 */
object CandleGeometry {
    /** Candles that fit [chartW] at [minSlot] each, at least 8. */
    fun fit(chartW: Float, minSlot: Float): Int = max(8, (chartW / minSlot).toInt())

    /** Width of one candle's slot. */
    fun slot(chartW: Float, fit: Int): Float = chartW / fit

    /** Left edge of the first of [count] visible candles: they end at the right edge of the candle area. */
    fun firstLeft(padLeft: Float, chartW: Float, count: Int, slot: Float): Float = padLeft + chartW - count * slot

    /** Index (0 until [count]) of the visible candle under [x]; left of the first candle is the first one. */
    fun indexAt(x: Float, firstLeft: Float, slot: Float, count: Int): Int {
        val i = (x - firstLeft) / slot
        return if (i < 0f) 0 else i.toInt().coerceIn(0, count - 1)
    }

    /**
     * Text scale of the price axis labels: 1 while the widest label and its [gap] fit the axis's widest allowed size
     * [maxPad], else smaller so they still do (not below [MIN_TEXT_SCALE]). Before, a long label (0.0021234 on a 160 dp
     * chart) ran past the right edge and lost its last digit.
     */
    fun axisTextScale(labelW: Float, gap: Float, maxPad: Float): Float =
        if (labelW <= 0f || labelW + gap <= maxPad) 1f else ((maxPad - gap) / labelW).coerceIn(MIN_TEXT_SCALE, 1f)

    const val MIN_TEXT_SCALE = 0.7f

    /** True when an axis label centred at [labelY] ([labelHalf] above and below) stays clear of a [badgeH] tall badge. */
    fun clearOfBadge(labelY: Float, badgeY: Float, badgeH: Float, labelHalf: Float): Boolean =
        kotlin.math.abs(labelY - badgeY) >= badgeH / 2f + labelHalf
}
