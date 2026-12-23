package com.coinfloat.app

import com.coinfloat.app.overlay.ChartLoadRetry
import org.junit.Assert.assertEquals
import org.junit.Test

class ChartLoadRetryTest {
    @Test fun waitsLongerAfterEachFailureUpToAMinute() {
        assertEquals(listOf(3_000L, 6_000L, 12_000L, 24_000L, 48_000L, 60_000L, 60_000L),
            (0..6).map { ChartLoadRetry.delayMs(it) })
    }

    @Test fun nothingToRetryWhileLoadsWork() {
        val r = ChartLoadRetry()
        assertEquals(-1, r.onLiveData())
    }

    @Test fun liveDataAfterAFailureRetriesAtOnceOnlyOnce() {
        val r = ChartLoadRetry()
        r.failed(0)
        assertEquals(1, r.onLiveData())
        assertEquals(-1, r.onLiveData())      // the next candle 0.25 s later does not ask again
        r.failed(1)                           // that try failed too (a rate limit): the normal wait goes on
        assertEquals(-1, r.onLiveData())
    }

    @Test fun aWorkingLoadOrANewCoinStartsOver() {
        val r = ChartLoadRetry()
        r.failed(3)
        assertEquals(4, r.onLiveData())
        r.reset()
        assertEquals(-1, r.onLiveData())
        r.failed(0)
        assertEquals(1, r.onLiveData())
    }

    @Test fun candlesFromTheRefreshDropTheDueRetry() {
        val r = ChartLoadRetry()
        assertEquals(false, r.recovered())    // no failure: nothing to cancel
        r.failed(2)
        assertEquals(true, r.recovered())     // the retry after failure 2 is cancelled
        assertEquals(-1, r.onLiveData())      // and live data does not load again
        assertEquals(false, r.recovered())
    }
}
