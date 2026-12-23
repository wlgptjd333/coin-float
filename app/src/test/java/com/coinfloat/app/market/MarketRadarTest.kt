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

    private fun t(s: String, ch: Double?, vol: Double = 100_000_000.0) = s to MarketTicker(s, 1.0, ch, vol)

    @Test
    fun boardSortsCoinsIntoItsLists() {
        val tickers = mapOf(
            t("BTCUSDT", 1.0), t("AUSDT", 6.0), t("BUSDT", 12.0), t("CUSDT", -4.0), t("DUSDT", 0.0), t("EUSDT", null),
            t("TSLAUSDT", 30.0), t("TINYUSDT", 50.0, 1_000.0)
        )
        val funding = mapOf("AUSDT" to -0.03, "BUSDT" to 0.05, "CUSDT" to 0.04, "DUSDT" to 0.01, "EUSDT" to Double.NaN)
        val b = computeRadarBoard(tickers, funding, isCoin = { it != "TSLAUSDT" })!!
        // the thermometer: coins with a figure, neither the stock, the illiquid one nor the one without a change
        assertEquals(listOf(5, 3, 1), listOf(b.total, b.up, b.down))
        assertEquals(listOf("BUSDT", "CUSDT", "AUSDT"), b.crowded.map { it.symbol })
        assertEquals(listOf("BUSDT", "AUSDT"), b.strong.map { it.symbol })
        assertEquals(listOf("CUSDT"), b.weak.map { it.symbol })
        // C falls while longs crowd in, A rises on negative funding; B rises with its longs, so it is no contrarian
        assertEquals(listOf("CUSDT", "AUSDT"), b.contrary.map { it.symbol })
        assertTrue(computeRadarItems(tickers, funding, isCoin = { it != "TSLAUSDT" }).none { it.symbol == "TSLAUSDT" })
        assertEquals(null, computeRadarBoard(emptyMap(), emptyMap()))
    }

    @Test
    fun dotsKeepStrongAboveAndTheFurthestOnTheEdge() {
        val tickers = mapOf(t("BTCUSDT", 0.0)) +
            (1..9).associate { t("U${it}USDT", 4.0 + it) } + (1..3).associate { t("D${it}USDT", -5.0 * it) }
        val dots = radarDots(computeRadarBoard(tickers, emptyMap())!!)
        assertEquals(9, dots.size) // 6 of the strong ones, all 3 weak ones
        assertTrue(dots.all { it.strong == it.y < 0f })
        val far = dots.maxByOrNull { it.x * it.x + it.y * it.y }!!
        assertEquals("D3USDT", far.coin.symbol)
        assertEquals(1f, far.x * far.x + far.y * far.y, 0.001f)
        assertTrue(radarDots(computeRadarBoard(mapOf(t("BTCUSDT", 1.0)), emptyMap())!!).isEmpty())
    }
}
