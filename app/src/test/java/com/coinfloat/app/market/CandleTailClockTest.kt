package com.coinfloat.app.market

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CandleTailClockTest {
    private val iv = 300_000L

    @After
    fun clockBack() {
        BinanceFuturesClient.noteServerDate(1_000L, 1_000L)
        HyperliquidClient.noteServerDate(1_000L, 1_000L)
    }

    @Test
    fun aPhoneBehindTheExchangeStillGetsOnlyTheNewestCandles() {
        val serverNow = 1290 * iv + 12_000L
        val phoneNow = serverNow - 6 * 60_000L                          // the phone's clock 6 minutes slow
        // the cached list as Binance sent it: its forming candle is the one forming on Binance's clock
        val cached = (1002L..1290L).map { KlineItem(it * iv, 1f, 1f, 1f, 1f, 1f) }
        // before: the phone's own clock put that candle in the future, so every refresh downloaded all 289
        assertNull(CandleTail.limit(cached, iv, phoneNow, 289))
        BinanceFuturesClient.noteServerDate(serverNow - serverNow % 1000, phoneNow)    // Date: whole seconds
        assertEquals(serverNow - serverNow % 1000, MarketDataRepository.exchangeNow(Exchange.BINANCE, phoneNow))
        assertEquals(2, CandleTail.limit(cached, iv, MarketDataRepository.exchangeNow(Exchange.BINANCE, phoneNow), 289))
        // each venue by its own clock
        assertEquals(phoneNow, MarketDataRepository.exchangeNow(Exchange.HYPERLIQUID, phoneNow))
    }

    @Test
    fun aSmallDifferenceIsNoOffset() {
        BinanceFuturesClient.noteServerDate(10_000L, 11_500L)
        assertEquals(0L, BinanceFuturesClient.clockOffsetMs)
        BinanceFuturesClient.noteServerDate(null, 50_000L)               // no Date header: the last offset stays
        assertEquals(0L, BinanceFuturesClient.clockOffsetMs)
    }
}
