package com.coinfloat.app

import com.coinfloat.app.market.KlineItem
import com.coinfloat.app.overlay.CandleSeries
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CandleSeriesTest {
    private val min = 60_000L
    private fun k(t: Long, o: Float, c: Float, v: Float = 1f) = KlineItem(t, o, maxOf(o, c), minOf(o, c), c, v)
    private fun series(vararg items: KlineItem) = CandleSeries(120).apply { intervalMs = min; setData(items.toList()) }

    @Test fun olderFeedPriceDoesNotFlipTheCandle() {
        val s = series(k(0, 100f, 101f))
        assertTrue(s.onKline(k(0, 100f, 102f), now = 10_000))
        assertFalse(s.onPrice(99f, now = 10_200))       // the feed is a moment behind: the candle stays above its open
        assertEquals(102f, s.last!!.close)
        assertEquals(100f, s.last!!.low)
    }

    @Test fun feedPriceMovesTheCandleWhenTheStreamIsSilent() {
        val s = series(k(0, 100f, 101f))
        s.onKline(k(0, 100f, 102f), now = 10_000)
        assertTrue(s.onPrice(99f, now = 10_000 + CandleSeries.STREAM_FRESH_MS))
        assertEquals(99f, s.last!!.close)
        assertEquals(99f, s.last!!.low)
    }

    @Test fun opensTheNextCandleWhenThePeriodEnds() {
        val s = series(k(0, 100f, 101f))
        assertTrue(s.onPrice(103f, now = 3 * min + 5))
        assertEquals(2, s.items.size)
        assertEquals(3 * min, s.last!!.openTime)
        assertEquals(101f, s.last!!.open)
        // the exchange's own candle replaces it
        assertTrue(s.onKline(k(3 * min, 102f, 103f), now = 3 * min + 300))
        assertEquals(2, s.items.size)
        assertEquals(102f, s.last!!.open)
    }

    @Test fun dropsACandleOpenedTooEarlyByAFastPhoneClock() {
        val s = series(k(0, 100f, 101f))
        s.onPrice(103f, now = min + 5)
        assertEquals(2, s.items.size)
        assertTrue(s.onKline(k(0, 100f, 99f), now = min + 100))
        assertEquals(1, s.items.size)
        assertEquals(99f, s.last!!.close)
    }

    @Test fun lateFinalCandleKeepsTheNewOne() {
        val s = series(k(0, 100f, 101f), k(min, 101f, 104f))
        assertTrue(s.onKline(k(0, 100f, 99f), now = min + 100))
        assertEquals(2, s.items.size)
        assertEquals(104f, s.last!!.close)
        assertEquals(99f, s.items[0].close)
    }

    @Test fun ignoresLiveDataBeforeCandlesAreLoaded() {
        val s = CandleSeries(120)
        assertFalse(s.onPrice(1f, 1))
        assertFalse(s.onKline(k(0, 1f, 1f), 1))
    }

    @Test fun theNextCandleIsNoGap() {
        val s = series(k(0, 100f, 101f))
        s.onKline(k(min, 101f, 102f), now = min + 100)
        s.onPrice(103f, now = 2 * min + 5 + CandleSeries.STREAM_FRESH_MS)
        assertFalse(s.takeMissed())
    }

    @Test fun aCandleAfterAnOutageReportsTheGapOnce() {
        val s = series(k(0, 100f, 101f))
        // the feed came back three minutes later: the candles of minutes 1 and 2 never arrived
        assertTrue(s.onKline(k(3 * min, 105f, 106f), now = 3 * min + 100))
        assertTrue(s.takeMissed())
        assertFalse(s.takeMissed())
        s.setData(listOf(k(0, 100f, 101f), k(min, 101f, 103f), k(2 * min, 103f, 105f), k(3 * min, 105f, 106f)))
        assertFalse(s.takeMissed())
    }

    @Test fun aPriceAfterAnOutageReportsTheGap() {
        val s = series(k(0, 100f, 101f))
        assertTrue(s.onPrice(104f, now = 2 * min + 5))
        assertTrue(s.takeMissed())
    }
}
