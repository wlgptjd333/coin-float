package com.coinfloat.app

import com.coinfloat.app.overlay.MiniChartPlacement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MiniChartPlacementTest {
    private fun place(boxX: Int, boxY: Int, sw: Int, sh: Int) = MiniChartPlacement.place(boxX, boxY, 80, 30, 274, 283, sw, sh, 6, 8, 16)

    @Test fun belowTheBox() = assertEquals(24 to 156, place(24, 120, 412, 915))
    @Test fun aboveWhenThereIsNoRoomBelow() = assertEquals(24 to 511, place(24, 800, 412, 915))

    @Test fun besideTheBoxInLandscape() {
        assertEquals(110 to 113, place(24, 150, 915, 412))
        val (x, y) = place(835, 150, 915, 412)      // box at the right edge: chart on its left
        assertEquals(555, x)
        assertEquals(113, y)
    }

    @Test fun staysOnTheScreenWhenNothingFits() {
        val (x, y) = place(100, 150, 300, 320)
        assertTrue(x == 18 && y == 21)
    }
}
