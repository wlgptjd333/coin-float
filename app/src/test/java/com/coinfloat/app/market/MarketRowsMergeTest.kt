package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Test

class MarketRowsMergeTest {

    private fun t(symbol: String, price: Double) = MarketTicker(symbol, price, 1.0, 1_000_000.0)

    private val cur = listOf(
        t("BTCUSDT", 1.0), t("ETHUSDT", 1.0), t("HL-BTC", 1.0), t("HL-HYPE", 1.0), t("HL-XYZ-TSLA", 1.0), t("HL-XYZ-GOLD", 1.0), t("HL-FLX-OIL", 1.0)
    ).associateBy { it.symbol }

    @Test
    fun groupsOfAKey() {
        assertEquals("", MarketDataRepository.marketGroupOf("BTCUSDT"))
        assertEquals("", MarketDataRepository.marketGroupOf("HL-BTC"))
        assertEquals("XYZ", MarketDataRepository.marketGroupOf("HL-XYZ-TSLA"))
    }

    @Test
    fun aVenueThatBroughtNothingKeepsItsRows() {
        // every Hyperliquid group failed (rate limited, offline): the venue's rows used to vanish
        val next = MarketDataRepository.mergeMarketRows(cur, mapOf(Exchange.BINANCE to null, Exchange.HYPERLIQUID to emptyList()), emptyMap())
        assertEquals(cur, next)
    }

    @Test
    fun aGroupThatFailedKeepsItsRowsWhileTheOthersAreRenewed() {
        val fresh = listOf(t("HL-BTC", 2.0), t("HL-XYZ-TSLA", 2.0))          // main market + xyz came back, flx failed
        val next = MarketDataRepository.mergeMarketRows(cur, mapOf(Exchange.HYPERLIQUID to fresh), emptyMap())
        assertEquals(2.0, next.getValue("HL-BTC").price, 0.0)
        assertEquals(2.0, next.getValue("HL-XYZ-TSLA").price, 0.0)
        // delisted from groups that answered: gone
        assertEquals(null, next["HL-HYPE"])
        assertEquals(null, next["HL-XYZ-GOLD"])
        // the group that did not answer: as before
        assertEquals(1.0, next.getValue("HL-FLX-OIL").price, 0.0)
        // the other venue untouched
        assertEquals(1.0, next.getValue("BTCUSDT").price, 0.0)
    }

    @Test
    fun binanceIsReplacedWholeAndOnlyListedContractsAreTaken() {
        val known = mapOf("BTCUSDT" to SymbolInfo("BTCUSDT", "BTCUSDT", "BTC", "USDT", "0.1"))
        val next = MarketDataRepository.mergeMarketRows(cur, mapOf(Exchange.BINANCE to listOf(t("BTCUSDT", 3.0), t("BTCUSDT_260327", 3.0))), known)
        assertEquals(3.0, next.getValue("BTCUSDT").price, 0.0)
        assertEquals(null, next["ETHUSDT"])
        assertEquals(null, next["BTCUSDT_260327"])
        assertEquals(1.0, next.getValue("HL-BTC").price, 0.0)
    }
}
