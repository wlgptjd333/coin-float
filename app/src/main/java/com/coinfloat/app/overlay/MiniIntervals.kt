package com.coinfloat.app.overlay

import com.coinfloat.app.ui.ChartInterval
import kotlin.math.max
import kotlin.math.min

/** The floating mini chart's interval chips, and which one a saved interval opens on. */
object MiniIntervals {
    val CHIPS = listOf("1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d")

    /** "15m" → "15분": the same words as the chart page and the settings. */
    fun label(interval: String): String = interval.dropLast(1) + when (interval.last()) {
        'm' -> "분"
        'h' -> "시간"
        else -> "일"
    }

    /**
     * The chip a saved interval opens on. A settings file or another device can carry an interval the mini chart has no
     * chip for ("2h", "1w"): the chart opened at it with no chip lit, and the settings row showed none picked either.
     * Now it opens on the nearest chip in proportion (the shorter on a tie): 2h → 1h, 6h / 8h → 4h, 12h / 3d / 1w / 1M →
     * 1d. An unknown value opens on the default.
     */
    fun chipFor(interval: String?): String {
        val v = ChartInterval.normalize(interval)
        if (v in CHIPS) return v
        val ms = durationMs(v)
        if (ms <= 0L) return ChartInterval.DEFAULT
        var best = CHIPS[0]
        var bestRatio = Double.MAX_VALUE
        for (chip in CHIPS) {
            val c = durationMs(chip)
            val ratio = max(c, ms).toDouble() / min(c, ms)
            if (ratio < bestRatio) { best = chip; bestRatio = ratio }   // strictly smaller: a tie keeps the shorter chip
        }
        return best
    }

    private fun durationMs(interval: String): Long {
        val n = interval.dropLast(1).toLongOrNull() ?: return 0L
        return when (interval.last()) {
            'm' -> n * 60_000L
            'h' -> n * 3_600_000L
            'd' -> n * 86_400_000L
            'w' -> n * 604_800_000L
            'M' -> n * 2_592_000_000L
            else -> 0L
        }
    }
}
