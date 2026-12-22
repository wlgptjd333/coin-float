package com.coinfloat.app

import com.coinfloat.app.alerts.Bar
import com.coinfloat.app.alerts.BarCache
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class BarCacheTest {
    private val m3 = 180_000L
    private fun bar(t: Long, c: Double = 1.0) = Bar(t, c, c, c, c, 1.0, 0.5)
    /** 500 closed 3m candles, the newest opening at [lastOpen]. */
    private fun history(lastOpen: Long) = List(500) { bar(lastOpen - (499 - it) * m3) }

    @Test fun oneNewCandleAsksForFour() {
        val cur = 1_000L * m3
        val cached = history(cur - 2 * m3)            // the candle that just closed (cur - m3) is not cached yet
        // forming + the new closed one + two cached ones
        assertEquals(4, BarCache.tailLimit(cached, "3m", cur + 2_500, 500))
    }

    @Test fun upToDateCacheStillChecksTheLastCandle() {
        val cur = 1_000L * m3
        assertEquals(3, BarCache.tailLimit(history(cur - m3), "3m", cur + 10_000, 500))
    }

    @Test fun missingShortOrStaleCacheDownloadsEverything() {
        val cur = 1_000L * m3
        assertNull(BarCache.tailLimit(null, "3m", cur, 500))
        assertNull(BarCache.tailLimit(history(cur - m3).takeLast(300), "3m", cur, 500))
        assertNull(BarCache.tailLimit(history(cur - 200 * m3), "3m", cur, 500))   // the phone slept for 10 hours
        assertNull(BarCache.tailLimit(history(cur), "3m", cur, 500))             // cache claims the forming candle
    }

    @Test fun mergeReplacesTheOverlapAndAppends() {
        val cur = 1_000L * m3
        val cached = history(cur - 2 * m3)
        val fresh = listOf(bar(cur - 3 * m3, 2.0), bar(cur - 2 * m3, 3.0), bar(cur - m3, 4.0))
        val merged = BarCache.merge(cached, fresh, 500)
        assertNotNull(merged); merged!!
        assertEquals(500, merged.size)
        assertEquals(cur - m3, merged.last().openTime)
        assertEquals(3.0, merged[498].close, 0.0)                 // the overlapping candle comes from the download
        assertEquals(cached[1].openTime, merged.first().openTime) // the oldest one dropped
        for (i in 1 until merged.size) assertEquals(m3, merged[i].openTime - merged[i - 1].openTime)
    }

    @Test fun mergeThatDoesNotLineUpIsRefused() {
        val cur = 1_000L * m3
        val cached = history(cur - 2 * m3)
        assertNull(BarCache.merge(cached, emptyList(), 500))
        assertNull(BarCache.merge(cached, listOf(bar(cur - m3 + 1)), 500))                       // not on the cache's grid
        assertNull(BarCache.merge(cached, listOf(bar(cur - 3 * m3), bar(cur - 3 * m3)), 500))   // not increasing
    }

    @Test fun tailMergeEqualsAFullDownload() {
        val cur = 1_000L * m3
        val full = history(cur - m3)                     // what a full download would give now
        val cached = full.dropLast(2).let { listOf(bar(it.first().openTime - 2 * m3), bar(it.first().openTime - m3)) + it }
        val limit = BarCache.tailLimit(cached, "3m", cur + 2_500, 500)!!
        val fresh = full.takeLast(limit - 1)            // the forming candle is dropped from the download
        assertEquals(full, BarCache.merge(cached, fresh, 500))
    }

    @Test fun chartsWithoutRulesAreDropped() {
        val d = java.nio.file.Files.createTempDirectory("bars").toFile()
        BarCache.useDir(d)
        try {
            BarCache.put("BTCUSDT", "5m", history(1_000L * m3))
            BarCache.put("ETHUSDT", "1h", history(1_000L * m3))
            BarCache.retain(listOf("btcusdt" to "5m"))
            assertNotNull(BarCache.get("BTCUSDT", "5m"))
            assertNull(BarCache.get("ETHUSDT", "1h"))
            assertEquals(listOf("BTCUSDT_5m.bin"), d.listFiles()!!.map { it.name })
        } finally { d.deleteRecursively() }
    }
}
