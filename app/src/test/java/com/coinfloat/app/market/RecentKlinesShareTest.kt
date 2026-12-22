package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The home screen's small charts and the floating mini chart keep their own candle lists for the same coin. */
class RecentKlinesShareTest {
    private val iv = 5 * 60_000L

    private fun candles(n: Int, now: Long): List<KlineItem> {
        val cur = now - Math.floorMod(now, iv)
        return (0 until n).map { i ->
            val t = cur - (n - 1 - i) * iv
            KlineItem(openTime = t, open = 1f, high = 1f, low = 1f, close = 1f, volume = 1f)
        }
    }

    @Test
    fun aMiniChartAndTheHomeScreenOfOneCoinEachOnlyFetchTheirNewestCandles() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val repo = MarketDataRepository(scope)
        val asked = mutableListOf<Int>()
        repo.klinesSource = { _, _, n -> asked.add(n); candles(n, System.currentTimeMillis()) }
        try {
            assertEquals(289, repo.recentKlines("BTCUSDT", "5m", 289).size)
            assertEquals(80, repo.recentKlines("BTCUSDT", "5m", 80).size)
            assertEquals(listOf(289, 80), asked)
            asked.clear()
            // before: one list per coin and interval, so the 80 replaced the 289 and the home screen downloaded all
            // 289 candles again (and the other way round)
            assertEquals(289, repo.recentKlines("BTCUSDT", "5m", 289).size)
            assertEquals(80, repo.recentKlines("BTCUSDT", "5m", 80).size)
            assertEquals(2, asked.size)
            assertTrue("tail requests only: $asked", asked.all { it <= 4 })
        } finally {
            scope.cancel()
        }
    }
}
