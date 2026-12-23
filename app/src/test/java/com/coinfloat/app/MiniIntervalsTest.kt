package com.coinfloat.app

import com.coinfloat.app.overlay.MiniIntervals
import com.coinfloat.app.ui.ChartInterval
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MiniIntervalsTest {

    @Test
    fun aChipOpensOnItself() {
        MiniIntervals.CHIPS.forEach { assertEquals(it, MiniIntervals.chipFor(it)) }
    }

    @Test
    fun anIntervalWithoutAChipOpensOnTheNearestOne() {
        assertEquals("1h", MiniIntervals.chipFor("2h"))      // halfway between 1h and 4h: the shorter
        assertEquals("4h", MiniIntervals.chipFor("6h"))
        assertEquals("4h", MiniIntervals.chipFor("8h"))
        assertEquals("1d", MiniIntervals.chipFor("12h"))
        assertEquals("1d", MiniIntervals.chipFor("3d"))
        assertEquals("1d", MiniIntervals.chipFor("1w"))
        assertEquals("1d", MiniIntervals.chipFor("1M"))      // the month, not the minute
        assertEquals("1m", MiniIntervals.chipFor("1m"))
    }

    @Test
    fun everyIntervalTheSettingsAcceptOpensOnAChip() {
        listOf("1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1M").forEach {
            assertTrue(it, MiniIntervals.chipFor(it) in MiniIntervals.CHIPS)
        }
    }

    @Test
    fun anUnknownOrOddlyWrittenValueStillOpensOnAChip() {
        assertEquals(ChartInterval.DEFAULT, MiniIntervals.chipFor(null))
        assertEquals(ChartInterval.DEFAULT, MiniIntervals.chipFor(""))
        assertEquals(ChartInterval.DEFAULT, MiniIntervals.chipFor("7m"))
        assertEquals("1h", MiniIntervals.chipFor(" 1H "))
        assertEquals("1d", MiniIntervals.chipFor("1W"))
    }

    @Test
    fun `chips are named in words, like the chart page`() {
        assertEquals(listOf("1분", "3분", "5분", "15분", "30분", "1시간", "4시간", "1일"), MiniIntervals.CHIPS.map(MiniIntervals::label))
    }
}
