package com.coinfloat.app.market

import com.coinfloat.app.market.BinanceFuturesClient.Companion.PriceNow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.math.BigDecimal
import java.util.concurrent.atomic.AtomicInteger

/** The app's own price while the live socket is blocked. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class PriceFallbackTest {
    private class DeadSocket(private val req: Request) : WebSocket {
        override fun request() = req
        override fun queueSize() = 0L
        override fun send(text: String) = true
        override fun send(bytes: ByteString) = true
        override fun close(code: Int, reason: String?) = true
        override fun cancel() = Unit
    }

    private fun ticker(price: String) =
        """{"stream":"btcusdt@miniTicker","data":{"e":"24hrMiniTicker","E":1,"s":"BTCUSDT","c":"$price","o":"100","h":"1","l":"1","v":"1","q":"1"}}"""

    @Test
    fun aBlockedSocketStillGetsAPriceAndNothingIsAskedOffScreen() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val repo = MarketDataRepository(scope)
            val asked = AtomicInteger()
            repo.binanceFeedForTest.openSocket = { req, _ -> DeadSocket(req) }          // never opens
            repo.priceNow = { PriceNow((200 + asked.incrementAndGet()).toString(), "100") }
            repo.setAppActive(true, listOf("BTCUSDT"))
            Thread.sleep(1_500)
            assertEquals("a socket gets its time first", 0, asked.get())
            Thread.sleep(6_000)
            val n = asked.get()
            assertTrue("about one request every 2-3 s: $n", n in 2..4)
            val p = repo.marketPrices.value["BTCUSDT"]!!
            assertEquals(BigDecimal(200 + n), p.price)
            assertEquals("the 24 h change is against the open that came with it", BigDecimal("100"), p.dayOpen)

            repo.setAppActive(false)
            val off = asked.get()
            Thread.sleep(4_000)
            assertEquals("off screen nothing is asked", off, asked.get())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun aCoinTheSocketSpeaksForIsNotAskedAbout() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val repo = MarketDataRepository(scope)
            val asked = AtomicInteger()
            repo.binanceFeedForTest.openSocket = { req, _ -> DeadSocket(req) }
            repo.binanceFeedForTest.setPriceFeed(com.coinfloat.app.settings.RefreshInterval.Feed.TICKER)
            repo.priceNow = { asked.incrementAndGet(); PriceNow("1", "1") }
            repo.setAppActive(true, listOf("BTCUSDT"))
            repeat(10) { i ->
                Thread.sleep(500)
                repo.binanceFeedForTest.handleMessage(ticker((300 + i).toString()))
            }
            assertEquals(0, asked.get())
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun waits() {
        fun wait(up: Boolean, before: Boolean, coins: Int, quiet: Long = 6_000L, fails: Int = 0) =
            MarketDataRepository.fallbackWaitMs(up, before, coins, quiet, fails)
        assertEquals(2_500L, wait(false, false, 1))
        assertEquals(2_000L, wait(false, true, 1))
        assertEquals("a list shares the same pace", 12_000L, wait(false, true, 12))
        assertEquals(6_000L, wait(true, true, 1))
        assertEquals(30_000L, wait(true, true, 1, quiet = 30_000L))
        assertEquals(4_000L, wait(false, true, 1, fails = 1))
        assertEquals("failures end at 30 s", 30_000L, wait(false, true, 1, fails = 50))
    }

    @Test
    fun theTickerAnswerIsReadAsWritten() {
        assertEquals(PriceNow("47240.10", "49270.0"), BinanceFuturesClient.priceNowOf("""{"symbol":"BTCUSDT","lastPrice":"47240.10","openPrice":"49270.0"}"""))
        for (bad in listOf(null, "", "{}", """{"lastPrice":"0","openPrice":"1"}""", """{"code":-1121}""")) assertNull(BinanceFuturesClient.priceNowOf(bad))
    }
}
