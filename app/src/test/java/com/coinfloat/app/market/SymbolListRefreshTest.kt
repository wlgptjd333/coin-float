package com.coinfloat.app.market

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SymbolListRefreshTest {

    private val day = SymbolInfoCache.MAX_AGE_MS
    private val now = 100L * day

    private fun needs(loaded: Boolean, freshAt: Long?, failedAt: Long? = null, refresh: Boolean = true) =
        MarketDataRepository.venueNeedsLoad(loaded, freshAt, failedAt, now, refresh)

    @Test
    fun aListNotLoadedYetIsLoaded() {
        assertTrue(needs(loaded = false, freshAt = null))
        assertTrue(needs(loaded = false, freshAt = null, refresh = false))      // the alert checks' lookup too
    }

    @Test
    fun aFreshListIsKept() {
        assertFalse(needs(loaded = true, freshAt = now - day + 1))
    }

    @Test
    fun aDayOldListIsRenewedEvenThoughItIsLoaded() {
        // before: once loaded, a list was never downloaded again while the process lived (weeks behind the window)
        assertTrue(needs(loaded = true, freshAt = now - day))
        assertTrue(needs(loaded = true, freshAt = now - 30 * day))
    }

    @Test
    fun backgroundLookupsNeverRenew() {
        assertFalse(needs(loaded = true, freshAt = now - 30 * day, refresh = false))
    }

    @Test
    fun aFailedTryWaitsBeforeTheNext() {
        assertFalse(needs(loaded = true, freshAt = now - 2 * day, failedAt = now - 1_000L))
        assertFalse(needs(loaded = false, freshAt = null, failedAt = now - MarketDataRepository.VENUE_RETRY_MS + 1))
        assertTrue(needs(loaded = true, freshAt = now - 2 * day, failedAt = now - MarketDataRepository.VENUE_RETRY_MS))
    }
}
