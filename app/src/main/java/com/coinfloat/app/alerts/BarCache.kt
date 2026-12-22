package com.coinfloat.app.alerts

import android.content.Context
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Closed candles kept between alert checks. A check used to download the whole history (500 candles, about 70 KB)
 * every time a candle closed, although only the newest one or two were new; with this cache it downloads just the
 * candles that closed since the last check plus two it already has (to confirm the cache still lines up), and falls
 * back to the full download whenever the cache is missing, too old or does not line up.
 *
 * Kept in memory and in a small binary file per (symbol, interval), because the alarm's process is often gone by the
 * next candle close.
 */
object BarCache {
    private const val VERSION = 1
    /** Above this many candles the tail request is not worth it: download the full history. */
    const val MAX_TAIL = 100

    @Volatile private var dir: File? = null
    private val tmpSeq = java.util.concurrent.atomic.AtomicLong()
    private val mem = ConcurrentHashMap<String, List<Bar>>()

    fun init(context: Context) {
        if (dir == null) dir = File(context.applicationContext.cacheDir, "alert_bars")
    }

    internal fun useDir(d: File) { dir = d }                  // tests

    private fun key(symbol: String, interval: String) = "${symbol.uppercase()}_$interval"

    fun get(symbol: String, interval: String): List<Bar>? {
        val k = key(symbol, interval)
        mem[k]?.let { return it }
        val f = dir?.let { File(it, "$k.bin") } ?: return null
        val bars = runCatching { read(f) }.getOrNull() ?: return null
        mem[k] = bars
        return bars
    }

    fun put(symbol: String, interval: String, bars: List<Bar>) {
        val k = key(symbol, interval)
        mem[k] = bars
        val d = dir ?: return
        // its own temp file per write: the alarm and the live monitor can save the same chart at the same moment
        val tmp = File(d, "$k.${System.nanoTime()}.${tmpSeq.incrementAndGet()}.tmp")
        runCatching {
            d.mkdirs()
            DataOutputStream(tmp.outputStream().buffered()).use { out ->
                out.writeInt(VERSION); out.writeInt(bars.size)
                for (b in bars) {
                    out.writeLong(b.openTime); out.writeDouble(b.open); out.writeDouble(b.high); out.writeDouble(b.low)
                    out.writeDouble(b.close); out.writeDouble(b.volume); out.writeDouble(b.takerBuy)
                }
            }
            if (!tmp.renameTo(File(d, "$k.bin"))) tmp.delete()
        }.onFailure { tmp.delete() }                            // a failed write (storage full) leaves no half file behind
    }

    /**
     * Drops the candles of every chart no rule uses any more ([keep]: symbol to interval). Each chart ever checked left
     * its file (about 28 KB) and its copy in memory behind after its rules were deleted.
     */
    fun retain(keep: Collection<Pair<String, String>>) {
        val names = keep.map { key(it.first, it.second) }.toSet()
        mem.keys.filter { it !in names }.forEach { mem.remove(it) }
        dir?.listFiles()?.forEach { f -> if (f.name.endsWith(".bin") && f.name.removeSuffix(".bin") !in names) f.delete() }
    }

    private fun read(f: File): List<Bar>? {
        if (!f.exists()) return null
        DataInputStream(f.inputStream().buffered()).use { inp ->
            if (inp.readInt() != VERSION) return null
            val n = inp.readInt()
            if (n <= 0 || n > 5_000) return null
            return List(n) {
                Bar(inp.readLong(), inp.readDouble(), inp.readDouble(), inp.readDouble(), inp.readDouble(), inp.readDouble(), inp.readDouble())
            }
        }
    }

    /**
     * How many of the newest candles to request (the forming one included) so that the cached closed candles can be
     * brought up to date with two of them overlapping; null when the full history should be downloaded instead.
     */
    fun tailLimit(cached: List<Bar>?, interval: String, now: Long, full: Int): Int? {
        if (cached == null || cached.size < full || cached.size < 2) return null
        val len = AlertTime.length(interval)
        val cur = AlertTime.currentOpen(interval, now)
        val last = cached.last().openTime
        if (last >= cur) return null
        // (cur - last) / len = the candles after `last`, the forming one included; +1 for `last` itself, +1 before it
        val limit = ((cur - last) / len).toInt() + 2
        return if (limit > MAX_TAIL) null else limit
    }

    /**
     * The cache brought up to date with [fresh] closed candles (oldest first), keeping the newest [full]; null when they
     * do not line up (the first fresh candle must be one the cache already has), so the caller downloads everything.
     */
    fun merge(cached: List<Bar>, fresh: List<Bar>, full: Int): List<Bar>? {
        if (fresh.isEmpty()) return null
        val at = cached.indexOfFirst { it.openTime == fresh.first().openTime }
        if (at < 0) return null
        for (i in 1 until fresh.size) if (fresh[i].openTime <= fresh[i - 1].openTime) return null
        return (cached.subList(0, at) + fresh).takeLast(full)
    }
}
