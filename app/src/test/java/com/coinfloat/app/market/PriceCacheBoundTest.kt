package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Test

class PriceCacheBoundTest {

    private val keep = MarketDataRepository.PRICE_KEEP_MS

    @Test
    fun onlySymbolsUnwantedForAWhileAreForgotten() {
        val now = 10_000_000L
        val cached = listOf("BTCUSDT", "ETHUSDT", "SOLUSDT", "HL-HYPE", "DOGEUSDT")
        val lastWanted = mapOf(
            "ETHUSDT" to now - keep,            // left the screen half an hour ago
            "SOLUSDT" to now - keep + 1,        // just under: still kept
            "HL-HYPE" to now - 3 * keep         // long ago, but wanted again now
        )
        val wanted = setOf("BTCUSDT", "HL-HYPE")
        // BTCUSDT and HL-HYPE are wanted (shown, even if not streamed right now); DOGEUSDT was never recorded (a late
        // message of a symbol already dropped) and goes too
        assertEquals(listOf("ETHUSDT", "DOGEUSDT"), MarketDataRepository.symbolsToForget(cached, wanted, lastWanted, now, keep))
    }

    @Test
    fun aClockSetBackKeepsEverything() {
        val now = 10_000_000L
        assertEquals(emptyList<String>(), MarketDataRepository.symbolsToForget(listOf("ETHUSDT"), emptySet(), mapOf("ETHUSDT" to now + keep), now, keep))
    }
}
