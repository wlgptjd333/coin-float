package com.coinfloat.app.overlay

/** The price box against the screen's left and right sides. */
object EdgeSnap {
    /** Where a box dropped at [x] snaps to: flush against a side when it is within [snap] of it, else null (it stays). */
    fun drop(x: Int, viewW: Int, screenW: Int, snap: Int): Int? {
        val target = when {
            x < snap -> 0
            screenW - (x + viewW) < snap -> (screenW - viewW).coerceAtLeast(0)
            else -> return null
        }
        return target.takeIf { it != x }
    }

    /**
     * The box changed width from [oldW] to [newW] (a price with one more digit, another coin, a longer 24 h change). The
     * window is placed by its left edge, so a box snapped flush against the right side moved off it when it got narrower,
     * and Android pushed it back inside when it got wider while its saved x stayed the old one. A box that touched the
     * right side keeps touching it; any other box keeps its x. Null when nothing moves.
     */
    fun keepRight(x: Int, oldW: Int, newW: Int, screenW: Int): Int? {
        if (oldW <= 0 || newW <= 0 || oldW == newW) return null
        if (x + oldW != screenW) return null
        return (screenW - newW).coerceAtLeast(0).takeIf { it != x }
    }
}
