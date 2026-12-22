package com.coinfloat.app

import com.coinfloat.app.overlay.LabelCache
import org.junit.Assert.assertEquals
import org.junit.Test

class LabelCacheTest {
    @Test fun formatsOnlyWhenThePriceChanges() {
        var calls = 0
        val c = LabelCache { calls++; "%.1f".format(java.util.Locale.US, it) }
        assertEquals("101.5", c.of(101.5f))
        assertEquals("101.5", c.of(101.5f))
        assertEquals(1, calls)
        assertEquals("102.0", c.of(102f))
        assertEquals(2, calls)
    }

    @Test fun twoPassesWithTheirOwnCachesDoNotFormatAgainEachFrame() {
        // the measuring pass and the axis see different highs (a few more candles): one cache each
        var calls = 0
        val measure = LabelCache { calls++; it.toString() }
        val axis = LabelCache { calls++; it.toString() }
        repeat(10) { measure.of(105f); axis.of(103f) }
        assertEquals(2, calls)
    }

    @Test fun clearFormatsTheSamePriceAgain() {
        var decimals = 1
        val c = LabelCache { "%.${decimals}f".format(java.util.Locale.US, it) }
        assertEquals("2.5", c.of(2.5f))
        decimals = 3
        c.clear()
        assertEquals("2.500", c.of(2.5f))
    }
}
