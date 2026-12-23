package com.coinfloat.app.market

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppDemandChangeTest {

    // what setAppActive stores for a screen's list
    private fun stored(list: List<String>) = list.map { it.uppercase() }.toSet()

    @Test
    fun aListWithTheSameCoinTwiceIsNoChangeTheSecondTime() {
        val list = listOf("BTCUSDT", "ETHUSDT", "btcusdt", "ETHUSDT")
        val before = stored(list)
        // before, the list's size (4) against the stored set's (2) counted as a change on every call
        assertFalse(MarketDataRepository.appDemandChanged(true, true, before, stored(list)))
    }

    @Test
    fun realChangesStillCount() {
        val before = stored(listOf("BTCUSDT", "ETHUSDT"))
        assertTrue(MarketDataRepository.appDemandChanged(true, true, before, stored(listOf("BTCUSDT"))))
        assertTrue(MarketDataRepository.appDemandChanged(true, true, before, stored(listOf("BTCUSDT", "ETHUSDT", "SOLUSDT"))))
        assertTrue(MarketDataRepository.appDemandChanged(true, false, before, before))
        assertTrue(MarketDataRepository.appDemandChanged(false, true, emptySet(), emptySet()))
        assertFalse(MarketDataRepository.appDemandChanged(false, false, emptySet(), emptySet()))
    }
}
