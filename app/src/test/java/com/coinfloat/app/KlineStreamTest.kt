package com.coinfloat.app

import com.coinfloat.app.market.BinanceFuturesClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class KlineStreamTest {

    private val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))

    @Test
    fun parsesLiveCandleWithVolume() {
        val msg = """{"stream":"btcusdt@kline_15m","data":{"e":"kline","E":1,"s":"BTCUSDT","k":{"t":1760100000000,"T":1760100899999,"s":"BTCUSDT","i":"15m","o":"83000.0","c":"83021.1","h":"83050.5","l":"82990.0","v":"123.456","x":false}}}"""
        val event = client.parseKline(msg)!!
        assertEquals("BTCUSDT", event.symbol)
        assertEquals("15m", event.interval)
        assertEquals(1760100000000L, event.item.openTime)
        assertEquals(83050.5f, event.item.high, 0.01f)
        assertEquals(82990.0f, event.item.low, 0.01f)
        assertEquals(123.456f, event.item.volume, 0.001f)
        assertEquals("83021.1", event.closeText)       // exact price text, used as the price feed
    }

    @Test
    fun otherMessagesAreNotCandles() {
        assertNull(client.parseKline("""{"e":"aggTrade","s":"BTCUSDT","p":"1"}"""))
        assertNull(client.parseKline("""{"result":null,"id":3}"""))
        assertNull(client.parseKline("not json"))
    }

    private val miniTicker = """{"stream":"btcusdt@miniTicker","data":{"e":"24hrMiniTicker","E":1,"s":"BTCUSDT","c":"83021.10","o":"82208.00","h":"83500","l":"81000","v":"1","q":"1"}}"""
    private val candle = """{"stream":"btcusdt@kline_1m","data":{"e":"kline","E":1,"s":"BTCUSDT","k":{"t":1,"T":2,"s":"BTCUSDT","i":"1m","o":"1","c":"83030.0","h":"1","l":"1","v":"1","x":false}}}"""

    private fun pricesFrom(feed: com.coinfloat.app.settings.RefreshInterval.Feed, vararg messages: String): List<String> {
        val c = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))
        c.setPriceFeed(feed)
        val got = mutableListOf<String>()
        val job = CoroutineScope(Dispatchers.Unconfined).launch { c.tradeEvents.collect { got.add(it.price) } }
        messages.forEach { c.handleMessage(it) }
        job.cancel()
        return got
    }

    @Test
    fun tickerModeTakesThePriceFromTheMiniTicker() {
        assertEquals(listOf("83021.10"), pricesFrom(com.coinfloat.app.settings.RefreshInterval.Feed.TICKER, miniTicker, candle))
    }

    @Test
    fun candleModeTakesThePriceOnlyFromTheCandle() {
        assertEquals(listOf("83030.0"), pricesFrom(com.coinfloat.app.settings.RefreshInterval.Feed.CANDLE, miniTicker, candle))
    }
}
