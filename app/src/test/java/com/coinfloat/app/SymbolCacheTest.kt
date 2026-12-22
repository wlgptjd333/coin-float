package com.coinfloat.app

import com.coinfloat.app.market.BinanceFuturesClient
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.SymbolInfoCache
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers

class SymbolCacheTest {

    @Test
    fun roundTripsTheFieldsTheAppUses() {
        val list = listOf(
            SymbolInfo("BTCUSDT", "BTCUSDT", "BTC", "USDT", "0.10", 2),
            SymbolInfo("1000PEPEUSDT", "1000PEPEUSDT", "1000PEPE", "USDT", "0.0000001", 7),
            SymbolInfo("SOXLUSDT", "SOXLUSDT", "SOXL", "USDT", "0.01", 2, group = "주식"),
            SymbolInfo("HL-XYZ-TSLA", "xyz:TSLA", "TSLA", "USD", "0.001", 3, Exchange.HYPERLIQUID, "XYZ", name = "Tesla")
        )
        val snap = SymbolInfoCache.decode(SymbolInfoCache.encode(list, 1234L))!!
        assertEquals(1234L, snap.savedAt)
        assertEquals(list, snap.symbols)
    }

    @Test
    fun foreignOrDamagedTextIsRejected() {
        assertNull(SymbolInfoCache.decode(""))
        assertNull(SymbolInfoCache.decode("{\"symbols\":[]}"))
        assertNull(SymbolInfoCache.decode("coinfloat-symbols-v2\tnotanumber\nBTCUSDT\tBTCUSDT\tBTC\tUSDT\t0.1\t2\tBINANCE\t\t\n"))
        assertNull(SymbolInfoCache.decode("coinfloat-symbols-v2\t5\n"))
        // the old format (no venue, and without Binance's stock contracts) is downloaded again
        assertNull(SymbolInfoCache.decode("coinfloat-symbols-v1\t5\nBTCUSDT\tBTCUSDT\tBTC\tUSDT\t0.1\t2\n"))
    }

    // The chart's footprint asks the app for a contract's tick instead of downloading exchangeInfo itself: the answer
    // must be the exchange's own tickSize text, the same string the page read from the list.
    @Test
    fun binanceTickIsTheExchangesTickText() {
        val json = """{"symbols":[
            {"symbol":"BTCUSDT","pair":"BTCUSDT","contractType":"PERPETUAL","quoteAsset":"USDT","status":"TRADING","baseAsset":"BTC",
             "filters":[{"filterType":"LOT_SIZE","stepSize":"0.001"},{"filterType":"PRICE_FILTER","tickSize":"0.10"}]},
            {"symbol":"1000PEPEUSDT","pair":"1000PEPEUSDT","contractType":"PERPETUAL","quoteAsset":"USDT","status":"TRADING","baseAsset":"1000PEPE",
             "filters":[{"filterType":"PRICE_FILTER","tickSize":"0.0000001"}]}]}"""
        val list = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined)).parseExchangeInfo(json) +
            SymbolInfo("HL-BTC", "BTC", "BTC", "USD", "1", 0, Exchange.HYPERLIQUID)
        val map = list.associateBy { it.symbol }
        assertEquals("0.10", SymbolInfoCache.binanceTick(map, "BTCUSDT"))
        assertEquals("0.0000001", SymbolInfoCache.binanceTick(map, "1000PEPEUSDT"))
        assertEquals("not listed: the page asks the exchange", "", SymbolInfoCache.binanceTick(map, "NEWUSDT"))
        assertEquals("the footprint reads Binance only", "", SymbolInfoCache.binanceTick(map, "HL-BTC"))
        assertEquals("", SymbolInfoCache.binanceTick(map, null))
        assertEquals("", SymbolInfoCache.binanceTick(emptyMap(), "BTCUSDT"))
        assertEquals("", SymbolInfoCache.binanceTick(mapOf("XUSDT" to SymbolInfo("XUSDT", "XUSDT", "X", "USDT", "0", 2)), "XUSDT"))
    }
}
