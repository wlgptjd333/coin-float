package com.coinfloat.app.market

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RecentFailuresTest {
    @Test
    fun aFailedKeyWaitsBeforeItIsTriedAgain() {
        // before: a coin logo that failed offline was asked for again every time its row was drawn
        var now = 1_000_000L
        val f = RecentFailures(120_000L) { now }
        assertFalse(f.blocked("PEPE"))
        f.failed("PEPE")
        assertTrue(f.blocked("PEPE"))
        assertFalse(f.blocked("BTC"))
        now += 119_999L
        assertTrue(f.blocked("PEPE"))
        now += 1L
        assertFalse(f.blocked("PEPE"))
        f.failed("PEPE")
        f.succeeded("PEPE")
        assertFalse(f.blocked("PEPE"))
        f.failed("PEPE")
        now -= 10_000L                     // clock set back: tried again
        assertFalse(f.blocked("PEPE"))
    }
}
