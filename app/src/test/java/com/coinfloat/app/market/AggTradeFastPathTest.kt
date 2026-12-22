package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AggTradeFastPathTest {

    private val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))

    private val samples = listOf(
        """{"stream":"btcusdt@aggTrade","data":{"e":"aggTrade","E":1766400000123,"s":"BTCUSDT","a":2876543210,"p":"86012.40","q":"0.015","nq":"0.015","f":6123456789,"l":6123456790,"T":1766400000120,"m":true}}""",
        """{"e":"aggTrade","E":1766400000999,"s":"SOXLUSDT","a":1,"p":"33.07","q":"12","f":2,"l":2,"T":1766400000998,"m":false}""",
        """{"stream":"1000pepeusdt@aggTrade","data":{"e":"aggTrade","E":1,"s":"1000PEPEUSDT","a":5,"p":"0.0071234","q":"1000","f":7,"l":7,"T":0,"m":true}}"""
    )

    @Test
    fun theTextReaderGivesWhatTheJsonParserGives() {
        for (text in samples) {
            val parsed = client.parseAggTrade(text)!!
            assertEquals(parsed, BinanceFuturesClient.fastAggTrade(text))
        }
    }

    @Test
    fun anythingElseIsLeftToTheParser() {
        // subscription answers, other events, a reformatted message: no guess, the parser decides
        assertNull(BinanceFuturesClient.fastAggTrade("""{"result":null,"id":7}"""))
        assertNull(BinanceFuturesClient.fastAggTrade("""{"stream":"btcusdt@miniTicker","data":{"e":"24hrMiniTicker","E":1,"s":"BTCUSDT","c":"1","o":"1"}}"""))
        assertNull(BinanceFuturesClient.fastAggTrade("""{"e":"aggTrade","E": 1766400000123,"s":"BTCUSDT","p":"1","T":1}"""))
        assertNull(BinanceFuturesClient.fastAggTrade("""{"e":"aggTrade","E":1766400000123,"s":"BTCUSDT","p":"1"}"""))
        assertEquals(1766400000123L, BinanceFuturesClient.jsonLong("""{"E":1766400000123}""", "E"))
        assertNull(BinanceFuturesClient.jsonLong("""{"E":1.5}""", "E"))
    }
}
