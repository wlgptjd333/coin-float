package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HyperliquidClockTest {

    @Test
    fun theOffsetIgnoresTheHeadersWholeSeconds() {
        val phone = 1_766_400_000_700L
        // a correct clock: the Date header is cut to the second and the answer took a while
        assertEquals(0L, HyperliquidClient.clockOffset(1_766_400_000_000L, phone, 0L))
        // a phone three minutes slow
        assertEquals(180_000L, HyperliquidClient.clockOffset(phone + 180_000L, phone, 0L))
        // no header: the last offset stays
        assertEquals(5_000L, HyperliquidClient.clockOffset(null, phone, 5_000L))
    }

    @Test
    fun theWindowHoldsTheFormingCandleAndEnoughBefore() {
        val iv = 60_000L
        val serverNow = 1_766_400_030_000L                  // 30 s into a minute
        val forming = serverNow - serverNow % iv
        val (start, end) = HyperliquidClient.candleWindow(serverNow, iv, 80)
        assertTrue(end > forming)
        // 80 candles open inside the window, the forming one the newest
        val opens = (0 until 200).map { forming - it * iv }.filter { it in start..end }
        assertTrue(opens.size >= 80)
        // before: a window ending at a phone clock 90 s slow stopped before the forming candle and the one before it
        val slowPhone = serverNow - 90_000L
        assertTrue(slowPhone < forming)
        val (_, endSlow) = HyperliquidClient.candleWindow(slowPhone, iv, 80)
        assertTrue(endSlow > forming - iv)
    }
}
