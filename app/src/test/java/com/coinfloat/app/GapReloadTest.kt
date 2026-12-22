package com.coinfloat.app

import com.coinfloat.app.overlay.GapReload
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class GapReloadTest {
    @Test fun aGapLoadsAtOnce() {
        val g = GapReload()
        assertNotEquals(0, g.request(1_000L, gap = true))
    }

    @Test fun liveDataWithoutAGapLoadsNothing() {
        val g = GapReload()
        assertEquals(0, g.request(1_000L))
        assertEquals(0, g.request(200_000L))
    }

    @Test fun aGapSeenWhileTheBackOnScreenLoadRunsLoadsAfterThatLoadFails() {
        val g = GapReload()
        val forced = g.request(1_000L, force = true)
        assertNotEquals(0, forced)
        assertEquals(0, g.request(1_500L, gap = true))      // the forced load is still running
        assertEquals(0, g.request(1_750L))
        g.finished(forced, ok = false)                      // the network was not up yet
        val retry = g.request(2_000L)                       // the next live candle
        assertNotEquals(0, retry)
        g.finished(retry, ok = false)
        assertEquals(0, g.request(2_250L))                  // once: no storm while loads keep failing
        assertEquals(0, g.request(200_000L))
    }

    @Test fun aLoadThatWorksCoversAGapSeenWhileItRan() {
        val g = GapReload()
        val forced = g.request(1_000L, force = true)
        assertEquals(0, g.request(1_500L, gap = true))
        g.finished(forced, ok = true)
        assertEquals(0, g.request(2_000L))
    }

    @Test fun aGapDuringTheMinuteLoadsWhenTheMinuteIsOver() {
        val g = GapReload()
        val first = g.request(0L + 1, gap = true)
        g.finished(first, ok = true)
        assertEquals(0, g.request(30_000L, gap = true))     // held off, remembered
        assertEquals(0, g.request(60_000L))
        assertNotEquals(0, g.request(60_001L))              // the minute is over
        assertEquals(0, g.request(60_250L))
    }

    @Test fun nothingRemembersAGapWhenNoLiveDataComes() {
        val g = GapReload()
        val first = g.request(1L, gap = true)
        assertEquals(0, g.request(1_000L, gap = true))
        g.finished(first, ok = false)
        // offline: no live data, so no request and no load; the first live data afterwards loads once
        assertNotEquals(0, g.request(120_000L))
        assertEquals(0, g.request(120_250L))
    }

    @Test fun aForcedLoadDoesNotHoldOffTheNextGap() {
        val g = GapReload()
        val forced = g.request(1_000L, force = true)
        g.finished(forced, ok = false)
        assertNotEquals(0, g.request(1_500L, gap = true))
    }

    @Test fun aCancelledLoadForgetsTheGapAndIgnoresItsLateEnd() {
        val g = GapReload()
        val old = g.request(1_000L, force = true)
        assertEquals(0, g.request(1_500L, gap = true))
        g.reset()                                           // another coin, the chart hidden, a full load
        assertEquals(0, g.request(1_750L))
        val next = g.request(200_000L, gap = true)
        assertNotEquals(0, next)
        g.finished(old, ok = true)                          // the old load's end arrives late
        assertEquals(0, g.request(200_250L, gap = true))    // the new one still counts as running
        g.finished(next, ok = false)
        assertEquals(0, g.request(200_500L))                // held off a minute after the new one started
        assertNotEquals(0, g.request(260_001L))
    }
}
