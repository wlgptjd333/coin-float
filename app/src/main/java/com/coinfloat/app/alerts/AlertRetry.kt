package com.coinfloat.app.alerts

import android.content.Context

/**
 * A close check that could not get its candle (no connection for a moment, the exchange not ready yet, a phone clock that
 * runs a little ahead) used to wait for the next candle close: a missed daily check came a day late when only daily
 * alerts were on. Now it is repeated after 30 seconds, 3 and 10 minutes, then left to the next close.
 */
object AlertRetry {
    /** A rule whose newest closed candle ([candle]) is missing; [answered]: the exchange replied, only without it. */
    data class Miss(val candle: Long, val length: Long, val answered: Boolean)

    private const val PREFS = "cf_alerts"
    private const val KEY_AT = "retryAt"
    private const val KEY_COUNT = "retryCount"
    private const val KEY_CANDLE = "retryCandle"
    private const val LONG_MS = 3_600_000L
    private val DELAYS = longArrayOf(30_000L, 180_000L, 600_000L)

    /**
     * How long to wait before repeat number [count] (0 = the first), null for no repeat. Candles of an hour and up get all
     * three. Shorter ones have a next close soon: one repeat, and only when the connection worked, so an offline phone
     * is not woken for them. None when the candle before was missed too ([missedBefore]): a rule that can never get its
     * candle (a delisted coin, a market without candles) would otherwise wake the phone three more times every hour.
     */
    fun delayFor(misses: List<Miss>, count: Int, missedBefore: Boolean = false): Long? {
        if (missedBefore) return null
        val tries = when {
            misses.any { it.length >= LONG_MS } -> DELAYS.size
            misses.any { it.answered } -> 1
            else -> 0
        }
        return if (count < tries) DELAYS[count] else null
    }

    /** After a check: plans the repeat for [misses], or clears it when nothing is missing. */
    fun update(context: Context, now: Long, misses: List<Miss>) {
        val p = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (misses.isEmpty()) {
            if (p.contains(KEY_CANDLE)) p.edit().remove(KEY_AT).remove(KEY_COUNT).remove(KEY_CANDLE).commit()
            return
        }
        // the count belongs to the candle that is waited for: the longest one, so a 5m close does not restart a 4h count
        val longest = misses.maxByOrNull { it.length }!!
        val candle = longest.candle
        val stored = p.getLong(KEY_CANDLE, -1L)                      // cleared by every check that missed nothing
        val count = if (stored == candle) p.getInt(KEY_COUNT, 0) else 0
        val delay = delayFor(misses, count, missedBefore(stored, longest))
        p.edit().putLong(KEY_CANDLE, candle).putInt(KEY_COUNT, count + 1)
            .putLong(KEY_AT, if (delay == null) 0L else now + delay).commit()
    }

    /** The candle before [miss] was missed as well and never came: [stored] is still the one before it. */
    fun missedBefore(stored: Long, miss: Miss): Boolean = stored >= 0 && stored == miss.candle - miss.length

    /** When the planned repeat is due, null without one (bounded by DELAYS.last() so a backward clock jump never stalls). */
    fun pending(context: Context, now: Long): Long? =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_AT, 0L)
            .takeIf { it in (now + 1)..(now + DELAYS.last()) }

    /** A check that ran out of time: a repeat in 30 s unless one is planned (the count and candle stay as they are). */
    fun timedOut(context: Context, now: Long) {
        val p = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val at = afterTimeout(p.getLong(KEY_AT, 0L), now)
        if (at != null) p.edit().putLong(KEY_AT, at).commit()
    }

    /** When to look again after a check that ran out of time; null when a repeat is already planned. */
    fun afterTimeout(plannedAt: Long, now: Long): Long? =
        if (plannedAt in (now + 1)..(now + DELAYS.last())) null else now + DELAYS[0]
}
