package com.coinfloat.app.overlay

/** Where the mini chart opens: below the price box, else above it, else beside it, so it does not cover the box. */
object MiniChartPlacement {
    fun place(
        boxX: Int, boxY: Int, boxW: Int, boxH: Int,
        chartW: Int, chartH: Int,
        screenW: Int, screenH: Int,
        gap: Int, margin: Int, bottomMargin: Int
    ): Pair<Int, Int> {
        val maxX = (screenW - chartW - margin).coerceAtLeast(margin)
        val maxY = (screenH - chartH - bottomMargin).coerceAtLeast(margin)
        val x = boxX.coerceIn(margin, maxX)
        val below = boxY + boxH + gap
        if (below <= maxY) return x to below
        val above = boxY - chartH - gap
        if (above >= margin) return x to above
        val y = boxY.coerceIn(margin, maxY)
        val right = boxX + boxW + gap
        if (right <= maxX) return right to y
        val left = boxX - chartW - gap
        if (left >= margin) return left to y
        return x to y
    }
}
