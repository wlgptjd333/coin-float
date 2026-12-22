package com.coinfloat.app.overlay

/**
 * When the mini chart loads its candles again after live data skipped whole candles ([CandleSeries.takeMissed]).
 * At most one such load runs at a time, and a gap load holds off the next for a minute, so a coin that really has no
 * trades for a while does not reload with every new candle. A gap that comes in meanwhile is remembered, not dropped:
 * before, the flag was used up by the skip, and when the load that was running then failed (the chart back on screen
 * before the network was up) the chart kept the hole until the next 5-minute refresh. Now the next live data after
 * that load fails, or after the minute is over, loads once more. Live data is the only trigger, so nothing repeats
 * while offline. A load that works clears what was remembered: its candles replace the old ones, and a gap still left
 * after them shows again in the next live candle. Main thread only.
 */
class GapReload(private val holdMs: Long = 60_000L) {
    private var heldAt = 0L
    private var pending = false
    private var running = 0             // the token of the load in flight, 0 when none
    private var lastToken = 0

    /**
     * Live data came in ([gap]: it skipped candles) or the chart is back on screen ([force]: its candles are stale).
     * Returns the token of a load to start now, or 0 when none is due. Hand the token back to [finished].
     */
    fun request(now: Long, gap: Boolean = false, force: Boolean = false): Int {
        if (gap || force) pending = true
        if (running != 0) return 0
        if (!pending) return 0
        if (!force && heldAt != 0L && now - heldAt < holdMs) return 0
        // a forced load does not hold off the next gap: when it fails because the network is not up yet, the first
        // live candle after the gap loads again at once
        heldAt = if (force) 0L else now
        pending = false
        lastToken = if (lastToken == Int.MAX_VALUE) 1 else lastToken + 1
        running = lastToken
        return running
    }

    /** The load [token] ended ([ok]: it got candles). A token from before [reset] is ignored. */
    fun finished(token: Int, ok: Boolean) {
        if (token == 0 || token != running) return
        running = 0
        if (ok) pending = false
    }

    /** The running load was cancelled or superseded: a full load, another coin or interval, the chart hidden or closed. */
    fun reset() {
        running = 0
        pending = false
    }
}
