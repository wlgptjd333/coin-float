package com.coinfloat.app.overlay

/**
 * When the mini chart loads its candles again after a failed load: by itself after 3 s, 6 s, 12 s … at most a minute
 * apart, and at once the first time live data (a candle or a price of its coin) comes in meanwhile. That data shows the
 * network is back; before, the load error stayed for up to a minute while the live candles were already arriving.
 * Only once per run of failures, so a load that keeps failing while the stream works (a rate limit) is not repeated
 * with every message. Main thread only.
 */
class ChartLoadRetry {
    private var failedAttempt = -1
    private var liveUsed = false

    /** A new coin or interval, or a load that worked. */
    fun reset() {
        failedAttempt = -1
        liveUsed = false
    }

    /** Load [attempt] failed (0 is the first load). */
    fun failed(attempt: Int) {
        failedAttempt = attempt
    }

    /**
     * Candles came in another way (the 5-minute refresh, a gap load): starts over like [reset], and true when a retry
     * was still due, which the caller cancels. Before, that retry still ran once more, and showed the error again over
     * the fresh candles when it failed.
     */
    fun recovered(): Boolean {
        val due = failedAttempt >= 0
        reset()
        return due
    }

    /** Live data came in: the attempt to load now, or -1 when none is due. */
    fun onLiveData(): Int {
        if (failedAttempt < 0 || liveUsed) return -1
        liveUsed = true
        return failedAttempt + 1
    }

    companion object {
        /** The wait after failed load [attempt]. */
        fun delayMs(attempt: Int): Long = (3_000L shl attempt.coerceIn(0, 5)).coerceAtMost(60_000L)
    }
}
