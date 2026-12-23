package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Test

class HyperliquidUniverseTest {

    private fun coin(name: String, group: String = "") =
        SymbolInfo(Exchange.hyperliquidKey(name), name, name.substringAfter(':'), "USD", "0.01", 2, Exchange.HYPERLIQUID, group)

    @Test
    fun aGroupThatFailedKeepsTheCoinsItHad() {
        val previous = listOf(coin("BTC"), coin("xyz:TSLA", "XYZ Markets"), coin("xyz:GOLD", "XYZ Markets"), coin("flx:OIL", "Felix"))
        val main = listOf(coin("BTC"), coin("HYPE"))
        val got = HyperliquidClient.universeOf(main, listOf("xyz" to null, "flx" to listOf(coin("flx:OIL", "Felix"), coin("flx:GAS", "Felix"))), previous)
        assertEquals(listOf("HL-BTC", "HL-HYPE", "HL-XYZ-TSLA", "HL-XYZ-GOLD", "HL-FLX-OIL", "HL-FLX-GAS"), got.map { it.symbol })
    }

    @Test
    fun withNothingBeforeAFailedGroupIsLeftOut() {
        val got = HyperliquidClient.universeOf(listOf(coin("BTC")), listOf("xyz" to null), emptyList())
        assertEquals(listOf("HL-BTC"), got.map { it.symbol })
    }

    // perpDexs failing used to fail the whole listing (main market too); the groups of the list in use are asked instead
    @Test
    fun aFailedGroupListFallsBackToTheGroupsInUse() {
        val previous = listOf(coin("BTC"), coin("xyz:TSLA", "XYZ Markets"), coin("xyz:GOLD", "XYZ Markets"), coin("flx:OIL"),
            SymbolInfo("ETHUSDT", "ETHUSDT", "ETH", "USDT", "0.01", 2))
        assertEquals(listOf("xyz" to "XYZ Markets", "flx" to "flx"), HyperliquidClient.groupsIn(previous))
        assertEquals(emptyList<Pair<String, String>>(), HyperliquidClient.groupsIn(emptyList()))
        assertEquals(emptyList<Pair<String, String>>(), HyperliquidClient.groupsIn(listOf(coin("BTC"))))
    }
}
