package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RadarFundingKeepTest {

    @Test
    fun aFailedFundingDownloadKeepsTheFundingRows() {
        var now = 1_000_000L
        val kept = Expiring<Map<String, Double>>(MarketDataRepository.RADAR_FUNDING_KEEP_MS) { now }
        val tickers = mapOf(
            "BTCUSDT" to MarketTicker("BTCUSDT", 95000.0, 1.0, 5_000_000_000.0),
            "PEPEUSDT" to MarketTicker("PEPEUSDT", 0.000018, 2.0, 500_000_000.0)
        )
        val funding = mapOf("PEPEUSDT" to 0.085)
        kept.put(funding)
        // 5 minutes later the funding download fails (a 429, a timeout). Before: the radar was worked out with no funding
        // rates and its funding row vanished until the next refresh
        now += 5 * 60_000L
        val items = computeRadarItems(tickers, MarketDataRepository.radarFunding(null, kept.get()))
        assertEquals(listOf("PEPEUSDT"), items.map { it.symbol })
        // new rates win; rates older than the keep time are not used
        assertEquals(mapOf("PEPEUSDT" to -0.05), MarketDataRepository.radarFunding(mapOf("PEPEUSDT" to -0.05), kept.get()))
        now += MarketDataRepository.RADAR_FUNDING_KEEP_MS
        assertNull(kept.get())
        assertEquals(emptyMap<String, Double>(), MarketDataRepository.radarFunding(null, kept.get()))
    }
}
