package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class RateLimitGateTest {

    private var now = 1_000_000L
    private val gate = RateLimitGate { now }

    @Test
    fun ordinaryAnswersLeaveTheGateOpen() {
        listOf(200, 400, 403, 451, 500, 503).forEach { gate.note(it, "120") }
        assertEquals(0L, gate.remainingMs())
        gate.check()                                     // does not throw
    }

    @Test
    fun tooManyRequestsHoldsCallsForRetryAfter() {
        // before: the app kept calling after a 429, which is what makes Binance ban the IP (418)
        gate.note(429, "30")
        assertEquals(30_000L, gate.remainingMs())
        try {
            gate.check()
            fail("calls must be held")
        } catch (e: RateLimitedException) {
            assertEquals(30_000L, e.waitMs)
        }
        now += 30_000L
        gate.check()                                     // open again
    }

    @Test
    fun aBanUsesItsOwnLengthAndAShorterAnswerDoesNotShortenIt() {
        gate.note(418, "7200")
        gate.note(429, "5")
        assertEquals(7_200_000L, gate.remainingMs())
    }

    @Test
    fun missingOrOddRetryAfterFallsBackToAMinute() {
        assertEquals(RateLimitGate.DEFAULT_WAIT_MS, RateLimitGate.retryAfterMs(429, null))
        assertEquals(RateLimitGate.DEFAULT_WAIT_MS, RateLimitGate.retryAfterMs(418, "Wed, 21 Oct 2026 07:28:00 GMT"))
        assertEquals(1_000L, RateLimitGate.retryAfterMs(429, "0"))
        assertEquals(RateLimitGate.MAX_WAIT_MS, RateLimitGate.retryAfterMs(418, "99999999"))
        assertEquals(0L, RateLimitGate.retryAfterMs(null, "30"))
        assertEquals(0L, RateLimitGate.retryAfterMs(503, "30"))
        assertTrue(RateLimitGate.retryAfterMs(429, " 12 ") == 12_000L)
    }
}
