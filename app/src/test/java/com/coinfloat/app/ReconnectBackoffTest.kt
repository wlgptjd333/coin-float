package com.coinfloat.app

import com.coinfloat.app.market.BinanceFuturesClient
import com.coinfloat.app.market.Reconnect
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Test

class ReconnectBackoffTest {

    @Test
    fun testExponentialBackoffProgression() {
        val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))

        // Check progression: 1s, 2s, 4s, 8s, 16s, 30s, 30s...
        assertEquals(1000L, client.calculateBackoff(0))
        assertEquals(2000L, client.calculateBackoff(1))
        assertEquals(4000L, client.calculateBackoff(2))
        assertEquals(8000L, client.calculateBackoff(3))
        assertEquals(16000L, client.calculateBackoff(4))
        assertEquals(30000L, client.calculateBackoff(5))
        assertEquals(30000L, client.calculateBackoff(6))
        assertEquals(30000L, client.calculateBackoff(10))
    }

    @Test
    fun aSocketDroppedRightAfterOpeningKeepsBackingOff() {
        // before: every onOpen reset the count, so a server that accepted and dropped at once was retried every second
        val opened = 1_000_000L
        assertEquals(3, Reconnect.attemptAfterDrop(3, openedAt = opened, now = opened + 500L))
        assertEquals(5, Reconnect.attemptAfterDrop(5, openedAt = opened, now = opened + Reconnect.STABLE_MS - 1))
        // a handshake that failed never opened
        assertEquals(2, Reconnect.attemptAfterDrop(2, openedAt = 0L, now = opened))
    }

    @Test
    fun aSocketThatStayedUpStartsOver() {
        val opened = 1_000_000L
        assertEquals(0, Reconnect.attemptAfterDrop(4, openedAt = opened, now = opened + Reconnect.STABLE_MS))
        assertEquals(0, Reconnect.attemptAfterDrop(1, openedAt = opened, now = opened + 24 * 3_600_000L))   // Binance's 24 h cut
    }

    @Test
    fun repeatedQuickDropsClimbToTheLongestWait() {
        var attempt = 0
        val waits = mutableListOf<Long>()
        repeat(8) {
            attempt = Reconnect.attemptAfterDrop(attempt, openedAt = 10L, now = 2_000L)
            waits.add(Reconnect.delayMs(attempt))
            attempt++                                        // the reconnect job counts the try
        }
        assertEquals(listOf(1000L, 2000L, 4000L, 8000L, 16000L, 30000L, 30000L, 30000L), waits)
    }
}
