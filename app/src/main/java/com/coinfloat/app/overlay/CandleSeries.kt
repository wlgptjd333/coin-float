package com.coinfloat.app.overlay

import com.coinfloat.app.market.KlineItem
import kotlin.math.max
import kotlin.math.min

/**
 * The floating mini chart's candles and how live data changes them. Two sources report prices: the candle stream (exact,
 * every 0.25 s) and the price feed (up to a refresh interval old, and a mid price on Hyperliquid). Mixing them made the
 * forming candle jump back and forth around its open, which flipped its color. So the price feed only moves the candle
 * while the candle stream is silent.
 */
class CandleSeries(private val maxCandles: Int) {
    private val list = ArrayList<KlineItem>()
    val items: List<KlineItem> get() = list
    val last: KlineItem? get() = list.lastOrNull()

    var intervalMs = 0L

    private var streamAt = 0L
    private var lastIsLocal = false     // the last candle was opened here from a price, not reported by the exchange
    private var missed = false

    fun setData(data: List<KlineItem>) {
        list.clear()
        list.addAll(data)
        lastIsLocal = false
        missed = false
    }

    /** Another coin or interval is about to load. */
    fun clear() {
        list.clear()
        lastIsLocal = false
        streamAt = 0L
        missed = false
    }

    /**
     * True once (then false until it happens again) when live data opened a candle more than one period after the last
     * one: the feed was down for a while (network lost, the phone in a lift) or closed between two pulses, so the candles
     * in between, and the true close of the last one, never arrived. Only a fresh load has them.
     */
    fun takeMissed(): Boolean {
        val m = missed
        missed = false
        return m
    }

    /** A price from the price feed; true when a candle changed. */
    fun onPrice(price: Float, now: Long): Boolean {
        val last = last ?: return false
        if (now - streamAt in 0 until STREAM_FRESH_MS) return false
        if (intervalMs > 0 && now >= last.openTime + intervalMs) {
            // the period ended: open the next candle from the live price instead of stretching the old one
            val periods = (now - last.openTime) / intervalMs
            if (periods > 1) missed = true
            append(KlineItem(last.openTime + periods * intervalMs, last.close, max(last.close, price), min(last.close, price), price, 0f))
            lastIsLocal = true
            return true
        }
        if (price == last.close) return false
        list[list.size - 1] = last.copy(close = price, high = max(last.high, price), low = min(last.low, price))
        return true
    }

    /** An exact candle from the candle stream; true when a candle changed. */
    fun onKline(item: KlineItem, now: Long): Boolean {
        val last = last ?: return false
        streamAt = now
        if (item.openTime > last.openTime) {
            if (intervalMs > 0 && item.openTime > last.openTime + intervalMs) missed = true
            append(item)
            lastIsLocal = false
            return true
        }
        val i = list.indexOfLast { it.openTime == item.openTime }
        if (i < 0) return false
        // the exchange is still on the candle before the one opened here (the phone's clock runs ahead): drop ours
        val drop = lastIsLocal && i == list.size - 2
        if (drop) list.removeAt(list.size - 1)
        if (drop || i == list.size - 1) lastIsLocal = false
        if (list[i] == item) return drop
        list[i] = item
        return true
    }

    private fun append(item: KlineItem) {
        list.add(item)
        if (list.size > maxCandles) list.removeAt(0)
    }

    companion object {
        /** The candle stream counts as running for this long after its last message. */
        const val STREAM_FRESH_MS = 3_000L
    }
}
