package com.coinfloat.app.market

import com.coinfloat.app.settings.RefreshInterval.Feed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PriceFeedSwapTest {

    private fun delta(fromSyms: List<String>, from: Feed, fromExtra: String?, toSyms: List<String>, to: Feed, toExtra: String?) =
        BinanceFuturesClient.subscriptionDelta(
            BinanceFuturesClient.streamsFor(fromSyms, from, fromExtra),
            BinanceFuturesClient.streamsFor(toSyms, to, toExtra)
        )

    @Test
    fun changingTheFeedSwapsStreamsInsteadOfReconnecting() {
        val syms = listOf("BTCUSDT", "ETHUSDT")
        assertEquals(
            listOf("btcusdt@kline_1m", "ethusdt@kline_1m") to listOf("btcusdt@aggTrade", "ethusdt@aggTrade"),
            delta(syms, Feed.CANDLE, null, syms, Feed.TRADES, null)
        )
        // to the mini ticker alone: only drops; back: only adds
        assertEquals(listOf("btcusdt@aggTrade", "ethusdt@aggTrade") to emptyList<String>(), delta(syms, Feed.TRADES, null, syms, Feed.TICKER, null))
        assertEquals(emptyList<String>() to listOf("btcusdt@kline_1m", "ethusdt@kline_1m"), delta(syms, Feed.TICKER, null, syms, Feed.CANDLE, null))
    }

    @Test
    fun theMiniChartsCandlesStayWhenTheFeedLeavesThem() {
        val syms = listOf("BTCUSDT", "ETHUSDT")
        val (drop, add) = delta(syms, Feed.CANDLE, "btcusdt@kline_1m", syms, Feed.TICKER, "btcusdt@kline_1m")
        assertEquals(listOf("ethusdt@kline_1m"), drop)
        assertEquals(emptyList<String>(), add)
    }

    @Test
    fun theMiniChartsCandlesStayWhenTheirCoinLeavesTheList() {
        // before, dropping BTC unsubscribed its 1 m candles, the open mini chart's own stream with them
        val (drop, add) = delta(listOf("BTCUSDT", "ETHUSDT"), Feed.CANDLE, "btcusdt@kline_1m", listOf("ETHUSDT"), Feed.CANDLE, "btcusdt@kline_1m")
        assertEquals(listOf("btcusdt@miniTicker"), drop)
        assertEquals(emptyList<String>(), add)
    }

    @Test
    fun aSymbolSwitchIsOneDropAndOneAddAndNothingWhenItGoesBack() {
        val (drop, add) = delta(listOf("BTCUSDT"), Feed.CANDLE, null, listOf("ETHUSDT"), Feed.CANDLE, null)
        assertEquals(listOf("btcusdt@kline_1m", "btcusdt@miniTicker"), drop)
        assertEquals(listOf("ethusdt@kline_1m", "ethusdt@miniTicker"), add)
        // BTC -> ETH -> SOL -> BTC within one wait: nothing at all is sent
        assertEquals(emptyList<String>() to emptyList<String>(), delta(listOf("BTCUSDT"), Feed.CANDLE, null, listOf("BTCUSDT"), Feed.CANDLE, null))
    }

    @Test
    fun sendsAreAtLeastAQuarterSecondApart() {
        val gap = BinanceFuturesClient.SEND_GAP_MS
        assertEquals(0L, BinanceFuturesClient.sendDelayMs(10_000L, 0L))          // nothing sent yet
        assertEquals(0L, BinanceFuturesClient.sendDelayMs(10_000L, 10_000L - gap))
        assertEquals(gap - 40L, BinanceFuturesClient.sendDelayMs(10_040L, 10_000L))
        assertEquals(gap, BinanceFuturesClient.sendDelayMs(9_000L, 10_000L))      // a clock set back waits one gap, not more
        // two messages (a drop and an add) per send: under Binance's 10 incoming messages a second
        assertTrue(2 * 1000L / gap < 10L)
    }
}
