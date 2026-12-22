package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Test

class KlineRoutingTest {

    private fun kline(symbol: String, interval: String, close: String) =
        """{"stream":"${symbol.lowercase()}@kline_$interval","data":{"e":"kline","E":1766400000123,"s":"$symbol","k":{"t":1766400000000,"T":1766400059999,"s":"$symbol","i":"$interval","f":1,"L":2,"o":"1.0","c":"$close","h":"2.0","l":"0.5","v":"10","n":2,"x":false,"q":"10","V":"5","Q":"5","B":"0"}}}"""

    @Test
    fun onlyTheMiniChartsStreamIsHandedOnAsCandles() {
        val scope = CoroutineScope(Dispatchers.Unconfined)
        val client = BinanceFuturesClient(scope)          // CANDLE prices by default
        val candles = mutableListOf<KlineEvent>()
        val prices = mutableListOf<AggTradeEvent>()
        scope.launch { client.klineEvents.collect { candles += it } }
        scope.launch { client.tradeEvents.collect { prices += it } }

        client.setExtraStream("ethusdt@kline_15m")         // mini chart open on ETH 15m
        client.handleMessage(kline("BTCUSDT", "1m", "86000.5"))
        client.handleMessage(kline("SOLUSDT", "1m", "180.1"))
        client.handleMessage(kline("ETHUSDT", "15m", "3000.2"))

        assertEquals(listOf("ETHUSDT"), candles.map { it.symbol })
        assertEquals(3000.2f, candles.single().item.close)
        // every coin still gets its price from its 1 m candle; the 15 m one carries none
        assertEquals(listOf("BTCUSDT" to "86000.5", "SOLUSDT" to "180.1"), prices.map { it.symbol to it.price })

        // the mini chart on a coin's own 1 m stream: candles and the price from the same message
        client.setExtraStream("btcusdt@kline_1m")
        candles.clear(); prices.clear()
        client.handleMessage(kline("BTCUSDT", "1m", "86001.0"))
        assertEquals(listOf("BTCUSDT"), candles.map { it.symbol })
        assertEquals(listOf("86001.0"), prices.map { it.price })
        scope.cancel()
    }
}
