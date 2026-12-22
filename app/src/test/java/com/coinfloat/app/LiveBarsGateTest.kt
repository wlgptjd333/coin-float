package com.coinfloat.app

import com.coinfloat.app.alerts.LiveBars
import com.coinfloat.app.alerts.LiveBars.Gate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveBarsGateTest {
    private val m = 60_000L
    private val retry = 60_000L

    @Test fun aFailedDownloadKeepsTheGapClosed() {
        // the closed candles end two hours ago; the download for the 120th minute failed, so lastGapOpen stays unset
        val gap = 120 * m
        assertEquals(Gate.LOAD, LiveBars.gate(0L, gap, m, weekly = false, loading = false, lastGapOpen = -1L))
        // a second failure: still no check against the old candles
        assertEquals(Gate.LOAD, LiveBars.gate(0L, gap, m, weekly = false, loading = false, lastGapOpen = -1L))
        // the download succeeded and the gap is still there (market closed): check
        assertEquals(Gate.EVAL, LiveBars.gate(0L, gap, m, weekly = false, loading = false, lastGapOpen = gap))
    }

    @Test fun aGapIsLoadedAtOnceAndRetriedSlowly() {
        val gap = 120 * m
        val now = 1_000_000_000L
        // a new gap: download now even if the last download was a moment ago
        assertTrue(LiveBars.loadNow(gap, triedGapOpen = -1L, now = now, lastLoad = now - 1_000L, retryMs = retry))
        // the same gap after a failed download: wait
        assertFalse(LiveBars.loadNow(gap, triedGapOpen = gap, now = now, lastLoad = now - 1_000L, retryMs = retry))
        // ... until the retry time has passed
        assertTrue(LiveBars.loadNow(gap, triedGapOpen = gap, now = now, lastLoad = now - retry, retryMs = retry))
    }
}
