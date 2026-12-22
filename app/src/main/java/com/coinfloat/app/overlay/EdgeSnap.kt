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

    /**
     * The screen changed width from [oldScreenW] to [newScreenW] (a rotation, a foldable opening). The window is placed by
     * its left edge, so a box flush against the right side of a portrait screen stood in the middle of the landscape one.
     * A box that touched the right side touches the new one; any other box keeps its x. Null when nothing moves.
     */
    fun onNewScreen(x: Int, viewW: Int, oldScreenW: Int, newScreenW: Int, pulledInside: Boolean = false): Int? {
        // a box only pulled against the side (saved further right on a wider screen) is not flush: it goes back to its
        // saved spot instead, and that spot is not overwritten
        if (pulledInside || viewW <= 0 || oldScreenW == newScreenW || x + viewW != oldScreenW) return null
        return (newScreenW - viewW).coerceAtLeast(0).takeIf { it != x }
    }

    /**
     * True when the box stands at [x] although it is saved at [savedX]: saved on a wider screen (landscape), it was pulled
     * inside this one, so it may touch the right side without having been put there. Before, such a box counted as
     * flush: turned back to landscape it went to the right side instead of its saved spot, and a width change in portrait
     * saved the pulled-in x over the saved one.
     */
    fun pulledInside(savedX: Int, x: Int): Boolean = savedX >= 0 && x != savedX

    /**
     * A box gets its first width, [viewW], at the saved [savedX]. Only x is saved, not the screen it was saved on, so a
     * box flush against the right side of the portrait screen stood in the middle of the landscape one when it was first
     * shown there (the service restarted, or the box was hidden while the screen turned). It counts as flush when it was
     * flush when it was last taken off the screen ([wasFlush]), or when it touches the right side of the other
     * orientation's screen, [otherScreenW] (the same display turned: its height). Then it goes flush against the right side
     * of this screen. Null when it is not flush or never saved.
     */
    fun onFirstLayout(savedX: Int, viewW: Int, screenW: Int, otherScreenW: Int, wasFlush: Boolean): Int? {
        if (savedX < 0 || viewW <= 0) return null
        val flush = wasFlush || (otherScreenW != screenW && savedX + viewW == otherScreenW)
        return if (flush) (screenW - viewW).coerceAtLeast(0) else null
    }
}
