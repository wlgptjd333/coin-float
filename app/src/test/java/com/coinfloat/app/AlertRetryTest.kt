package com.coinfloat.app

import com.coinfloat.app.alerts.AlertRetry
import com.coinfloat.app.alerts.AlertRetry.Miss
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AlertRetryTest {
    private val day = 86_400_000L
    private val five = 300_000L

    @Test fun longCandlesAreAskedForThreeMoreTimes() {
        val m = listOf(Miss(0, day, answered = false))
        assertEquals(30_000L, AlertRetry.delayFor(m, 0))
        assertEquals(180_000L, AlertRetry.delayFor(m, 1))
        assertEquals(600_000L, AlertRetry.delayFor(m, 2))
        assertNull(AlertRetry.delayFor(m, 3))
    }

    @Test fun shortCandlesOnlyOnceAndNeverOffline() {
        assertEquals(30_000L, AlertRetry.delayFor(listOf(Miss(0, five, answered = true)), 0))
        assertNull(AlertRetry.delayFor(listOf(Miss(0, five, answered = true)), 1))
        assertNull(AlertRetry.delayFor(listOf(Miss(0, five, answered = false)), 0))
    }

    @Test fun aCandleThatNeverComesIsNotAskedForAgainEveryHour() {
        val hour = 3_600_000L
        val m = Miss(10 * hour, hour, answered = true)
        // the hour before was missed too and never came (a delisted coin): no repeats
        assertEquals(true, AlertRetry.missedBefore(9 * hour, m))
        assertNull(AlertRetry.delayFor(listOf(m), 0, missedBefore = true))
        // a single miss still gets its three repeats
        assertEquals(false, AlertRetry.missedBefore(-1L, m))                 // the last check missed nothing
        assertEquals(false, AlertRetry.missedBefore(10 * hour, m))           // a repeat of this same candle
        assertEquals(false, AlertRetry.missedBefore(9 * hour, Miss(10 * hour, 4 * hour, answered = true)))   // another candle length
        assertEquals(30_000L, AlertRetry.delayFor(listOf(m), 0, missedBefore = false))
    }

    @Test fun nothingMissingNothingPlanned() { assertNull(AlertRetry.delayFor(emptyList(), 0)) }

    @Test fun aCheckCutOffByTheTimeLimitIsLookedAtAgainSoon() {
        val now = 1_000_000L
        assertEquals(now + 30_000L, AlertRetry.afterTimeout(0L, now))
        assertEquals(now + 30_000L, AlertRetry.afterTimeout(now - 5_000L, now))   // an old repeat that has passed
        assertEquals(null, AlertRetry.afterTimeout(now + 60_000L, now))           // a repeat already planned stays
    }
}
