package com.coinfloat.app.market

import com.coinfloat.app.settings.RefreshInterval.Feed
import org.junit.Assert.assertEquals
import org.junit.Test

class PriceFeedSwapTest {

    @Test
    fun changingTheFeedSwapsStreamsInsteadOfReconnecting() {
        val syms = listOf("BTCUSDT", "ETHUSDT")
        assertEquals(
            listOf("btcusdt@kline_1m", "ethusdt@kline_1m") to listOf("btcusdt@aggTrade", "ethusdt@aggTrade"),
            BinanceFuturesClient.feedSwap(syms, Feed.CANDLE, Feed.TRADES, null)
        )
        // to the mini ticker alone: only drops; back: only adds
        assertEquals(listOf("btcusdt@aggTrade", "ethusdt@aggTrade") to emptyList<String>(), BinanceFuturesClient.feedSwap(syms, Feed.TRADES, Feed.TICKER, null))
        assertEquals(emptyList<String>() to listOf("btcusdt@kline_1m", "ethusdt@kline_1m"), BinanceFuturesClient.feedSwap(syms, Feed.TICKER, Feed.CANDLE, null))
    }

    @Test
    fun theMiniChartsCandlesStayWhenTheFeedLeavesThem() {
        val (drop, add) = BinanceFuturesClient.feedSwap(listOf("BTCUSDT", "ETHUSDT"), Feed.CANDLE, Feed.TICKER, "btcusdt@kline_1m")
        assertEquals(listOf("ethusdt@kline_1m"), drop)
        assertEquals(emptyList<String>(), add)
    }
}
