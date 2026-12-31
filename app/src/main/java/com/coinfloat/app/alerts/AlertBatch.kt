package com.coinfloat.app.alerts

import android.content.Context
import android.os.PowerManager

/**
 * With the screen off, rules on candles shorter than the chosen period (3m, 5m, ...) are checked together once per
 * period instead of at every close. Each check wakes the phone and its radio (on mobile data the modem then stays in
 * its high-power state for about 10 s), so the default alerts' 3m and 5m rules alone woke it about 670 times a day.
 * The candles that closed in between are all still checked, oldest first, so nothing is skipped, only later. Rules on
 * longer candles keep their own close, and with the screen on every rule is checked at its close as before.
 */
object AlertBatch {
    private const val PREFS = "cf_alerts"
    private const val KEY = "screenOffBatchMin"
    private const val KEY_LAST_SHORT = "lastShortCheck"
    const val MIN = 10
    const val MAX = 240
    const val DEFAULT = 15

    /** Minutes; 0 = check every close with the screen off too. */
    fun minutes(context: Context): Int =
        clamp(context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY, DEFAULT))

    fun setMinutes(context: Context, min: Int) {
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt(KEY, clamp(min)).apply()
    }

    fun clamp(min: Int): Int = if (min <= 0) 0 else min.coerceIn(MIN, MAX)

    fun screenOn(context: Context): Boolean = runCatching {
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive
    }.getOrDefault(true)

    /** The batch period in ms that applies now: 0 with the screen on or batching off. */
    fun activeMs(context: Context): Long = if (screenOn(context)) 0L else minutes(context) * 60_000L

    fun lastShortCheck(context: Context): Long =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_LAST_SHORT, 0L)

    fun setLastShortCheck(context: Context, at: Long) {
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(KEY_LAST_SHORT, at).apply()
    }

    /** After a check's downloads: pooled connections go when one got no answer, or when the screen is off. */
    fun dropConnections(anyFailed: Boolean, screenOn: Boolean): Boolean = anyFailed || !screenOn

    /** A rule on [interval] waits for the batch (its candles are shorter than the period). */
    fun batched(interval: String, batchMs: Long): Boolean = batchMs > 0 && AlertTime.length(interval) < batchMs

    /** Batch boundaries are aligned to UTC like candles (a 15-minute batch lands on the 15m closes). */
    fun nextBoundary(now: Long, batchMs: Long): Long = Math.floorDiv(now, batchMs) * batchMs + batchMs

    /**
     * A batch boundary has passed since the batched rules were last checked. A last check "in the future" means the clock
     * was set back since: it counts as passed, or the short rules waited until the clock caught up again, hours maybe.
     */
    fun boundaryPassed(lastShort: Long, now: Long, batchMs: Long): Boolean =
        lastShort > now || Math.floorDiv(now, batchMs) > Math.floorDiv(lastShort, batchMs)

    /** When the next check is due: each rule's next close, or the next boundary for a batched rule. Null without rules. */
    fun nextWake(intervals: Collection<String>, now: Long, batchMs: Long): Long? = intervals.minOfOrNull {
        if (batched(it, batchMs)) nextBoundary(now, batchMs) else AlertTime.nextClose(it, now)
    }

    /**
     * When the next check should run: [nextWake] plus [settleMs]. Planned from `now - settleMs`, so a plan made in the
     * seconds right after a close (screen on, unlock, a rule saved) keeps that close's own check instead of moving it to
     * the next close, a whole candle (a whole day with only daily alerts) later.
     */
    fun wakeAt(intervals: Collection<String>, now: Long, batchMs: Long, settleMs: Long): Long? =
        nextWake(intervals, now - settleMs, batchMs)?.plus(settleMs)

    /**
     * The screen-off turn of the batched rules is over: each got a download ([fetchedOk]) and no repeat is planned. A
     * download that came back without the newest candle plans a repeat a little later (AlertRetry); while it is pending
     * the turn stays open, so that repeat checks the batched rules instead of waking the phone for nothing.
     */
    fun shortTurnDone(fetchedOk: Boolean, retryPending: Boolean): Boolean = fetchedOk && !retryPending

    /**
     * How far back a screen-off check has to look: one batch period, or longer when the last batched check is further
     * back (a download failed, or the phone slept through a boundary), up to four periods. The candles a rule has not
     * seen yet are looked at too, up to 48 (catchUpSince), the larger of the two counts.
     */
    fun coverMs(lastShort: Long, now: Long, batchMs: Long): Long =
        if (batchMs <= 0) 0L else (now - lastShort).coerceIn(batchMs, 4 * batchMs)

    /**
     * The look-back for a check: with the screen off the batch period now in force ([batchMs]); with the screen on the
     * chosen period ([periodMs]) all the same, because the first check after the screen comes on can still find a whole
     * batch period of unseen candles (twelve 1m candles in a 15-minute batch), and the plain catch-up of 6 would skip the
     * older ones. 0 with batching off.
     */
    fun coverFor(lastShort: Long, now: Long, batchMs: Long, periodMs: Long): Long =
        coverMs(lastShort, now, if (batchMs > 0) batchMs else periodMs)

    /** Closed candles a check looks back over: enough to cover a whole batch period. */
    fun catchUp(interval: String, batchMs: Long, base: Int): Int {
        if (batchMs <= 0) return base
        val len = AlertTime.length(interval)
        return maxOf(base, ((batchMs + len - 1) / len).toInt() + 1)
    }

    /**
     * Where to set an inexact alarm for [at]. Android may deliver one up to 3/4 of its distance late (an hour at most), so
     * a 4h or 1d close planned hours ahead could ring up to an hour after the candle. Far closes are set to a hop that
     * even when delivered as late as Android allows lands before [at]; that wake finds nothing due (no network) and plans
     * again, closer. Closes within 15 minutes keep their own time.
     */
    fun inexactHop(now: Long, at: Long): Long {
        val d = at - now
        return if (d <= HOP_NEAR_MS) at else now + d * 4 / 7
    }
    private const val HOP_NEAR_MS = 15 * 60_000L

    /**
     * Closed candles a check looks back over: at least [catchUp], and also every candle since the last one seen, up to
     * [cap]. Doze holds a wake-up 9 to 15 minutes, so with every close checked a 1m rule found 9 to 15 new candles and
     * only the newest 6 were checked.
     */
    fun catchUpSince(interval: String, coverMs: Long, base: Int, seen: Long, now: Long, cap: Int): Int {
        val len = AlertTime.length(interval)
        val gap = if (seen <= 0L || now <= seen) 0 else ((now - seen) / len).toInt().coerceAtMost(cap)
        return maxOf(catchUp(interval, coverMs, base), gap)
    }

    private const val KEY_CLOCK = "clockAheadMs"
    private const val CLOCK_MAX_MS = 30_000L

    fun clockAhead(context: Context): Long =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_CLOCK, 0L)

    fun setClockAhead(context: Context, ms: Long) {
        val p = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val v = ms.coerceIn(0L, CLOCK_MAX_MS)
        if (p.getLong(KEY_CLOCK, 0L) != v / 1000 * 1000) p.edit().putLong(KEY_CLOCK, v / 1000 * 1000).apply()
    }

    /**
     * The wait after a close before checking. A phone clock running ahead of the exchange's woke the check before the
     * candle had closed there: every check came back without its candle and was repeated 30 s later, a second wake-up
     * at every close. The lead the exchange's last answer showed is waited out too (up to 30 s; a phone behind waits as
     * usual).
     */
    fun settleMs(base: Long, aheadMs: Long): Long = base + aheadMs.coerceIn(0L, CLOCK_MAX_MS)

    /**
     * The phone's lead over the exchange from one answer: its Date header against the moment halfway between sending
     * and the headers arriving. The header has whole seconds, so up to a second of lead is no lead (as the market code's
     * 2 s dead band); null without a header.
     */
    fun clockLead(sentAt: Long, receivedAt: Long, serverDate: Long?): Long? {
        if (serverDate == null || receivedAt < sentAt) return null
        val lead = (sentAt + receivedAt) / 2 - serverDate - 1_000L
        return if (lead < 1_000L) 0L else lead
    }

    /** The plain alarm that looks again for notifications switched back on (Android 8, see AlertScheduler.schedule). */
    const val PROBE_MS = 3_600_000L
    fun probeWhileMuted(sdk: Int, paused: Boolean): Boolean = paused && sdk < 28
}
