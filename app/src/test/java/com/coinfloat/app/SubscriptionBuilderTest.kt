package com.coinfloat.app

import com.coinfloat.app.market.BinanceFuturesClient
import com.coinfloat.app.settings.RefreshInterval
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class SubscriptionBuilderTest {

    private fun params(payload: String) = JSONObject(payload).getJSONArray("params").let { a -> (0 until a.length()).map { a.getString(it) } }

    @Test
    fun testBuildSubscriptionPayload() {
        val streams = BinanceFuturesClient.streamsFor(listOf("BTCUSDT", "ETHUSDT", "SOLUSDT"), RefreshInterval.Feed.CANDLE, null)
        val payload = BinanceFuturesClient.streamsPayload("SUBSCRIBE", streams, 42)

        val json = JSONObject(payload)
        assertEquals("SUBSCRIBE", json.getString("method"))
        assertEquals(42, json.getInt("id"))
        assertEquals(
            listOf("btcusdt@kline_1m", "btcusdt@miniTicker", "ethusdt@kline_1m", "ethusdt@miniTicker", "solusdt@kline_1m", "solusdt@miniTicker"),
            params(payload)
        )
    }

    @Test
    fun theMiniChartsStreamComesLastAndOnlyOnce() {
        assertEquals(
            listOf("btcusdt@kline_1m", "btcusdt@miniTicker", "ethusdt@kline_15m"),
            BinanceFuturesClient.streamsFor(listOf("BTCUSDT"), RefreshInterval.Feed.CANDLE, "ethusdt@kline_15m").toList()
        )
        assertEquals(
            listOf("btcusdt@kline_1m", "btcusdt@miniTicker"),
            BinanceFuturesClient.streamsFor(listOf("BTCUSDT"), RefreshInterval.Feed.CANDLE, "btcusdt@kline_1m").toList()
        )
    }

    @Test
    fun fastestRefreshUsesEveryTrade() {
        assertEquals(
            listOf("btcusdt@aggTrade", "btcusdt@miniTicker"),
            BinanceFuturesClient.streamsFor(listOf("BTCUSDT"), RefreshInterval.Feed.TRADES, null).toList()
        )
    }

    @Test
    fun halfASecondOrSlowerUsesOnlyTheMiniTicker() {
        assertEquals(
            listOf("btcusdt@miniTicker", "ethusdt@miniTicker"),
            BinanceFuturesClient.streamsFor(listOf("BTCUSDT", "ETHUSDT"), RefreshInterval.priceFeed(500L), null).toList()
        )
    }
}
