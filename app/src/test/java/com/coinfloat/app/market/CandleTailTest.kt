package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CandleTailTest {
    private val iv = 300_000L
    private fun candle(i: Long, close: Float = i.toFloat()) = KlineItem(i * iv, close, close, close, close, 1f)
    private fun series(from: Long, to: Long) = (from..to).map { candle(it) }

    @Test
    fun onlyTheNewestCandlesAreAskedForAndTheResultMatchesAFullDownload() {
        // before: all 289 candles of every row were downloaded every 5 minutes
        val cached = series(1000, 1288)                               // 289, the forming one (1288) last
        val now = 1290 * iv + 12_000L                                 // two candles later
        val limit = CandleTail.limit(cached, iv, now, 289)
        assertEquals(4, limit)                                        // 1287..1290
        // the exchange's newest candles: the formerly forming one closed at another price
        val fresh = (1287L..1290L).map { candle(it, if (it == 1288L) 7f else it.toFloat()) }
        val merged = CandleTail.merge(cached, fresh, iv, 289)!!
        val full = series(1002, 1290).map { if (it.openTime == 1288 * iv) candle(1288, 7f) else it }
        assertEquals(full, merged)
    }

    @Test
    fun theSameFormingCandleIsRefreshedWithItsNeighbour() {
        val cached = series(1, 289)
        assertEquals(2, CandleTail.limit(cached, iv, 289 * iv + 1_000L, 289))
    }

    @Test
    fun everythingIsDownloadedWhenTheTailDoesNotFit() {
        val cached = series(1000, 1288)
        assertNull(CandleTail.limit(null, iv, 1290 * iv, 289))
        assertNull(CandleTail.limit(series(1000, 1100), iv, 1101 * iv, 289))        // fewer than asked for: new listing
        assertNull(CandleTail.limit(cached, iv, 1500 * iv, 289))                     // away too long
        assertNull(CandleTail.limit(cached, iv, 1200 * iv, 289))                     // clock set back
        assertNull(CandleTail.merge(cached, series(1300, 1302), iv, 289))            // no overlap
        assertNull(CandleTail.merge(cached, listOf(candle(1287), candle(1289)), iv, 289))   // a gap
        assertNull(CandleTail.merge(cached, emptyList(), iv, 289))
    }
}
