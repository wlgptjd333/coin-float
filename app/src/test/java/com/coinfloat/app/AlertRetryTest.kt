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

    @Test fun nothingMissingNothingPlanned() { assertNull(AlertRetry.delayFor(emptyList(), 0)) }
}
