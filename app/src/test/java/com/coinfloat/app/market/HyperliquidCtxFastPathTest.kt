package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HyperliquidCtxFastPathTest {

    private fun ctx(coin: String, mid: String?, mark: String, prev: String) =
        """{"channel":"activeAssetCtx","data":{"coin":"$coin","ctx":{"funding":"0.0000125","openInterest":"25000.1","prevDayPx":$prev,"dayNtlVlm":"1500000000.0","premium":"0.0001","oraclePx":"86010.0","markPx":"$mark","midPx":${mid ?: "null"},"impactPxs":["86000.0","86001.0"],"dayBaseVlm":"17000.2"}}}"""

    private fun events(texts: List<String>): Pair<List<AggTradeEvent>, List<DayTickerEvent>> {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val hl = HyperliquidClient(scope)
        val prices = mutableListOf<AggTradeEvent>()
        val days = mutableListOf<DayTickerEvent>()
        scope.launch { hl.tradeEvents.collect { prices += it } }
        scope.launch { hl.dayEvents.collect { days += it } }
        texts.forEach { hl.handleMessage(it) }
        scope.cancel()
        return prices to days
    }

    @Test
    fun theTextReaderGivesTheSameEventsAsTheParser() {
        val (prices, days) = events(listOf(
            ctx("BTC", "\"86005.5\"", "86004.0", "\"84000.0\""),
            ctx("xyz:TSLA", null, "251.2", "\"249.0\""),          // no mid price: the mark price
            ctx("kPEPE", "\"0.0123\"", "0.0122", "\"0.012\"")
        ))
        assertEquals(listOf("HL-BTC" to "86005.5", "HL-XYZ-TSLA" to "251.2", "HL-KPEPE" to "0.0123"), prices.map { it.symbol to it.price })
        assertEquals(listOf("HL-BTC" to "84000.0", "HL-XYZ-TSLA" to "249.0", "HL-KPEPE" to "0.012"), days.map { it.symbol to it.open })
    }

    @Test
    fun otherShapesAreLeftToTheParser() {
        // numbers written without quotes: not read from the text, the parser still takes them
        val unquoted = ctx("BTC", "86005.5", "86004.0", "84000.0")
        assertNull(HyperliquidClient.fastCtx(unquoted))
        val (prices, days) = events(listOf(unquoted))
        assertEquals(listOf("86005.5"), prices.map { it.price })
        assertEquals(listOf("84000.0"), days.map { it.open })
        assertNull(HyperliquidClient.fastCtx("""{"channel":"pong"}"""))
        assertNull(HyperliquidClient.fastCtx("""{"channel":"candle","data":{"s":"BTC"}}"""))
    }
}
