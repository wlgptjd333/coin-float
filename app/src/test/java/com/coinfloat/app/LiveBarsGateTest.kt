package com.coinfloat.app

import com.coinfloat.app.alerts.LiveBars
import com.coinfloat.app.alerts.LiveBars.Gate
import org.json.JSONObject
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

    @Test fun aClosedCandleIsAppendedOnlyWithoutAHole() {
        val last = 100 * m
        // the next candle follows; the same or an older one does not
        assertTrue(LiveBars.follows(last, last + m, m, weekly = false, acceptedGap = -1L))
        assertFalse(LiveBars.follows(last, last, m, weekly = false, acceptedGap = -1L))
        assertFalse(LiveBars.follows(last, last - m, m, weekly = false, acceptedGap = -1L))
        // the download for the gap failed: the candle after the hole is not appended
        assertFalse(LiveBars.follows(last, last + 20 * m, m, weekly = false, acceptedGap = -1L))
        // a download for another gap succeeded earlier: still a hole
        assertFalse(LiveBars.follows(last, last + 20 * m, m, weekly = false, acceptedGap = last + 5 * m))
        // the download for this gap succeeded and the gap is still there (market closed): appended
        assertTrue(LiveBars.follows(last, last + 20 * m, m, weekly = false, acceptedGap = last + 20 * m))
        // no history yet (the first download failed): nothing is appended
        assertFalse(LiveBars.follows(null, last, m, weekly = false, acceptedGap = last))
    }

    @Test fun weeklyCandlesFollowAsTheGateChecksThem() {
        val w = 7 * 24 * 60 * m
        // Hyperliquid's Thursday weeks against the Monday clock: the gate checks them, so they are appended too
        assertEquals(Gate.EVAL, LiveBars.gate(0L, w + 3 * 24 * 60 * m, w, weekly = true, loading = false, lastGapOpen = -1L))
        assertTrue(LiveBars.follows(0L, w + 3 * 24 * 60 * m, w, weekly = true, acceptedGap = -1L))
        assertFalse(LiveBars.follows(w, w, w, weekly = true, acceptedGap = -1L))
    }

    @Test fun onlyCandleFramesCountAsData() {
        assertTrue(LiveBars.isData(isHl = true, JSONObject("{\"channel\":\"candle\",\"data\":{\"s\":\"BTC\",\"i\":\"1m\"}}")))
        // an ack, a pong and an error do not reset the backoff
        assertFalse(LiveBars.isData(isHl = true, JSONObject("{\"channel\":\"subscriptionResponse\",\"data\":{\"method\":\"subscribe\"}}")))
        assertFalse(LiveBars.isData(isHl = true, JSONObject("{\"channel\":\"pong\"}")))
        assertFalse(LiveBars.isData(isHl = true, JSONObject("{\"channel\":\"error\",\"data\":\"bad coin\"}")))
        assertTrue(LiveBars.isData(isHl = false, JSONObject("{\"stream\":\"btcusdt@kline_1m\",\"data\":{\"s\":\"BTCUSDT\",\"k\":{\"i\":\"1m\"}}}")))
        assertFalse(LiveBars.isData(isHl = false, JSONObject("{\"result\":null,\"id\":1}")))
    }

    @Test fun aSignalAlreadyBookedIsNotLookedUpAgain() {
        // the same signal on the next 0.7 s tick: no store read
        assertFalse(com.coinfloat.app.alerts.LiveBars.unbooked("vol-100", "vol-100"))
        // a new candle's signal, or nothing booked yet (after an edit the list is cleared)
        assertTrue(com.coinfloat.app.alerts.LiveBars.unbooked("vol-100", "vol-200"))
        assertTrue(com.coinfloat.app.alerts.LiveBars.unbooked(null, "vol-100"))
    }
}
