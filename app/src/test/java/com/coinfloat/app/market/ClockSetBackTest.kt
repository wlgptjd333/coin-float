package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ClockSetBackTest {
    private val day = SymbolInfoCache.MAX_AGE_MS
    private val now = 100L * day

    @Test
    fun aTimeAheadOfNowIsOld() {
        assertTrue(ageWithin(now - 1, now, 1_000L))
        assertTrue(ageWithin(now, now, 1_000L))
        assertFalse(ageWithin(now - 1_000L, now, 1_000L))
        // before: now - at was negative, so it stayed "fresh" until the clock reached it again
        assertFalse(ageWithin(now + 1, now, 1_000L))
        assertFalse(ageWithin(now + 30 * day, now, 1_000L))
    }

    @Test
    fun aSymbolListSavedBeforeTheClockWentBackIsRenewed() {
        // the list was downloaded while the clock was a month ahead: it was kept as fresh for that month
        assertTrue(MarketDataRepository.venueNeedsLoad(true, now + 30 * day, null, now, refreshStale = true))
        // and a failed try made then held every retry back for that month, with no list at all
        assertTrue(MarketDataRepository.venueNeedsLoad(false, null, now + 30 * day, now, refreshStale = true))
        // a recent failure still waits
        assertFalse(MarketDataRepository.venueNeedsLoad(false, null, now - 1_000L, now, refreshStale = true))
    }

    @Test
    fun aWatchlistRowFetchedInTheFutureIsDueAgain() {
        val due = MarketDataRepository.watchlistTickersDue(
            listOf("BTCUSDT", "ETHUSDT"), mapOf("BTCUSDT" to now + day, "ETHUSDT" to now - 1_000L), emptyMap(), now, 60_000L
        )
        assertEquals(listOf("BTCUSDT"), due)
    }
}
