package com.coinfloat.app

import com.coinfloat.app.settings.RefreshInterval
import com.coinfloat.app.settings.RefreshInterval.Feed
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RefreshIntervalTest {
    @Test
    fun `typed seconds become milliseconds within the allowed range`() {
        assertEquals(500L, RefreshInterval.parseSeconds("0.5"))
        assertEquals(1_500L, RefreshInterval.parseSeconds("1,5"))
        assertEquals(2_000L, RefreshInterval.parseSeconds(" 2초 "))
        assertEquals(RefreshInterval.MIN_MS, RefreshInterval.parseSeconds("0.01"))
        assertEquals(RefreshInterval.MAX_MS, RefreshInterval.parseSeconds("999"))
        assertNull(RefreshInterval.parseSeconds("abc"))
        assertNull(RefreshInterval.parseSeconds("0"))
        assertNull(RefreshInterval.parseSeconds("-1"))
        assertNull(RefreshInterval.parseSeconds(""))
    }

    @Test
    fun `labels read as seconds`() {
        assertEquals("0.5초", RefreshInterval.label(500L))
        assertEquals("1초", RefreshInterval.label(1_000L))
        assertEquals("1.25초", RefreshInterval.label(1_250L))
        assertEquals("0.1초", RefreshInterval.label(100L))
        assertEquals("15초", RefreshInterval.label(15_000L))
    }

    @Test
    fun `the price stream follows the interval`() {
        assertEquals(Feed.TRADES, RefreshInterval.priceFeed(100L))
        assertEquals(Feed.CANDLE, RefreshInterval.priceFeed(200L))
        assertEquals(Feed.CANDLE, RefreshInterval.priceFeed(499L))
        assertEquals(Feed.TICKER, RefreshInterval.priceFeed(500L))
        assertEquals(Feed.TICKER, RefreshInterval.priceFeed(60_000L))
    }

    @Test
    fun `long intervals open the feed only briefly`() {
        assertFalse(RefreshInterval.pulses(5_000L))
        assertTrue(RefreshInterval.pulses(10_000L))
        assertTrue(RefreshInterval.pulses(30_000L))
    }
}
