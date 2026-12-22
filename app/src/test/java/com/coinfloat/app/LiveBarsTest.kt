package com.coinfloat.app

import com.coinfloat.app.alerts.Bar
import com.coinfloat.app.alerts.LiveBars
import com.coinfloat.app.alerts.LiveBars.Gate
import org.junit.Assert.assertEquals
import org.junit.Test

class LiveBarsTest {
    private val m = 60_000L
    private fun bar(t: Long) = Bar(t, 1.0, 1.0, 1.0, 1.0, 1.0, 0.5)

    @Test fun waitsWhileTheHistoryLoads() {
        // after two hours with the screen off: the closed candles end two hours ago and a reload is under way
        assertEquals(Gate.SKIP, LiveBars.gate(0L, 120 * m, m, weekly = false, loading = true, lastGapOpen = 120 * m))
        // the same gap once the reload is done and it is still there (a market closed for the weekend): check
        assertEquals(Gate.EVAL, LiveBars.gate(0L, 120 * m, m, weekly = false, loading = false, lastGapOpen = 120 * m))
    }

    @Test fun loadsOncePerGap() {
        assertEquals(Gate.LOAD, LiveBars.gate(0L, 120 * m, m, weekly = false, loading = false, lastGapOpen = -1L))
        assertEquals(Gate.EVAL, LiveBars.gate(119 * m, 120 * m, m, weekly = false, loading = false, lastGapOpen = -1L))
        assertEquals(Gate.EVAL, LiveBars.gate(0L, 7 * 1440 * m, 7 * 1440 * m, weekly = true, loading = false, lastGapOpen = -1L))
        assertEquals(Gate.SKIP, LiveBars.gate(120 * m, 120 * m, m, weekly = false, loading = false, lastGapOpen = -1L))
    }

    @Test fun aMissingHistoryIsLoadedAgain() {
        assertEquals(Gate.LOAD, LiveBars.gate(null, 120 * m, m, weekly = false, loading = false, lastGapOpen = -1L))
    }

    @Test fun aSocketThatStaysSilentIsReconnectedLessAndLessOften() {
        val base = 120_000L
        assertEquals(base, LiveBars.silenceLimit(0, base))
        assertEquals(2 * base, LiveBars.silenceLimit(1, base))
        assertEquals(8 * base, LiveBars.silenceLimit(3, base))
        assertEquals(30 * m, LiveBars.silenceLimit(10, base))          // never more than half an hour
    }

    @Test fun aCandleThatClosedDuringTheDownloadIsKept() {
        val fetched = (0L..58L).map { bar(it * m) }                    // up to 11:58, the forming 11:59 was dropped
        val current = (0L..59L).map { bar(it * m) }                    // 11:59 closed while the download ran
        assertEquals(59 * m, LiveBars.merge(fetched, current).last().openTime)
        assertEquals(60, LiveBars.merge(fetched, current).size)
        // stale candles from before a gap never come back
        assertEquals(fetched, LiveBars.merge(fetched, (0L..10L).map { bar(it * m) }))
        assertEquals(500, LiveBars.merge((0L until 500L).map { bar(it * m) }, listOf(bar(500 * m))).size)
        assertEquals(current, LiveBars.merge(emptyList(), current))
    }
}
