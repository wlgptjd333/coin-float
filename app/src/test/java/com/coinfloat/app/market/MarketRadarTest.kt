package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarketRadarTest {

    @Test
    fun picksFundingExtremeAndRelativeStrengthAndWeakness() {
        val tickers = mapOf(
            "BTCUSDT" to MarketTicker("BTCUSDT", 95000.0, 1.0, 5_000_000_000.0),
            "ETHUSDT" to MarketTicker("ETHUSDT", 3200.0, 1.5, 2_000_000_000.0),
            "SOLUSDT" to MarketTicker("SOLUSDT", 210.0, 9.2, 800_000_000.0),
            "DOGEUSDT" to MarketTicker("DOGEUSDT", 0.32, -6.5, 600_000_000.0),
            "PEPEUSDT" to MarketTicker("PEPEUSDT", 0.000018, 2.0, 500_000_000.0),
            "TINYUSDT" to MarketTicker("TINYUSDT", 0.1, 40.0, 1_000_000.0) // illiquid -> ignored
        )
        val funding = mapOf(
            "BTCUSDT" to 0.01,
            "PEPEUSDT" to 0.085,
            "TINYUSDT" to -0.25
        )

        val items = computeRadarItems(tickers, funding)
        assertEquals(3, items.size)
        assertEquals("PEPEUSDT", items[0].symbol)
        assertTrue(items[0].tag.contains("펀딩비"))
        assertEquals("SOLUSDT", items[1].symbol)
        assertTrue(items[1].tag.contains("강세"))
        assertEquals("DOGEUSDT", items[2].symbol)
        assertTrue(items[2].tag.contains("약세"))
    }

    @Test
    fun ignoresNonBinanceAndIlliquidContracts() {
        val tickers = mapOf(
            "HL-SOL" to MarketTicker("HL-SOL", 210.0, 25.0, 900_000_000.0),
            "TINYUSDT" to MarketTicker("TINYUSDT", 1.0, 30.0, 5_000_000.0)
        )
        val items = computeRadarItems(tickers, mapOf("TINYUSDT" to 0.2))
        assertTrue(items.isEmpty())
    }

    @Test
    fun nonFiniteFiguresFromTheFeedAreLeftOut() {
        // "NaN".toDoubleOrNull() is NaN, and maxByOrNull takes NaN as the largest: the strongest slot went to it and
        // stayed empty; an infinite funding rate was shown as "+Infinity%"
        val tickers = mapOf(
            "BTCUSDT" to MarketTicker("BTCUSDT", 95000.0, 1.0, 5_000_000_000.0),
            "BADUSDT" to MarketTicker("BADUSDT", 1.0, Double.NaN, 900_000_000.0),
            "SOLUSDT" to MarketTicker("SOLUSDT", 210.0, 9.2, 800_000_000.0),
            "DOGEUSDT" to MarketTicker("DOGEUSDT", 0.32, -6.5, 600_000_000.0)
        )
        val funding = mapOf("BADUSDT" to Double.POSITIVE_INFINITY, "DOGEUSDT" to Double.NaN)
        val items = computeRadarItems(tickers, funding)
        assertEquals(listOf("SOLUSDT", "DOGEUSDT"), items.map { it.symbol })
        assertTrue(items.none { "NaN" in it.value || "Infinity" in it.value })
        // a BTC change that is not a number is taken as unknown (0), as when it is missing
        val noBtc = computeRadarItems(tickers + ("BTCUSDT" to MarketTicker("BTCUSDT", 95000.0, Double.NaN, 5_000_000_000.0)), emptyMap())
        assertEquals(listOf("SOLUSDT", "DOGEUSDT"), noBtc.map { it.symbol })
    }
}
