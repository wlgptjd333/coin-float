package com.coinfloat.app.market

/**
 * Keeping a short candle history up to date with only its newest candles. The home screen's small charts used to
 * download all 289 five-minute candles of every watchlist row every 5 minutes (about 40 KB a row), although only the
 * newest two or three had changed; the result is the same list the full download gives.
 */
object CandleTail {
    /** Above this many candles the tail request is not worth it: download everything. */
    const val MAX_TAIL = 100

    /**
     * How many of the newest candles to request so that [cached] (the newest [full] candles as last downloaded, the
     * forming one last) is brought up to date with two candles it already has overlapping; null to download all.
     */
    fun limit(cached: List<KlineItem>?, intervalMs: Long, now: Long, full: Int): Int? {
        if (cached == null || cached.size < full || cached.size < 2 || intervalMs <= 0L) return null
        val last = cached.last().openTime
        val cur = now - Math.floorMod(now, intervalMs)          // the candle forming now
        if (last > cur || Math.floorMod(last, intervalMs) != 0L) return null
        // candles after `last` (the forming one included), plus `last` itself and the one before it
        val limit = ((cur - last) / intervalMs).toInt() + 2
        return if (limit > MAX_TAIL || limit >= full) null else limit
    }

    /**
     * [cached] brought up to date with [fresh] (oldest first), keeping the newest [full]; null when they do not line up
     * (the first fresh candle must be one the cache has, and the fresh ones must follow each other without a gap), so
     * the caller downloads everything instead.
     */
    fun merge(cached: List<KlineItem>, fresh: List<KlineItem>, intervalMs: Long, full: Int): List<KlineItem>? {
        if (fresh.isEmpty()) return null
        val at = cached.indexOfFirst { it.openTime == fresh.first().openTime }
        if (at < 0) return null
        for (i in 1 until fresh.size) if (fresh[i].openTime - fresh[i - 1].openTime != intervalMs) return null
        return (cached.subList(0, at) + fresh).takeLast(full)
    }
}
