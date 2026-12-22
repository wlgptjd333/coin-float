package com.coinfloat.app.market

import com.coinfloat.app.market.BinanceFuturesClient.Companion.Silence
import org.junit.Assert.assertEquals
import org.junit.Test

class SilenceProbeTest {

    @Test
    fun aQuietSocketIsAskedToAnswerBeforeItIsReplaced() {
        // before: 15 s without a message reconnected, also a live socket carrying only quiet contracts in ticker mode
        val t = 1_000_000L
        assertEquals(Silence.NONE, BinanceFuturesClient.silenceStep(t + 15_000L, t, 0L))
        assertEquals(Silence.PROBE, BinanceFuturesClient.silenceStep(t + 15_001L, t, 0L))
        val probe = t + 15_001L
        assertEquals(Silence.NONE, BinanceFuturesClient.silenceStep(probe + 10_000L, t, probe))
        assertEquals(Silence.RECONNECT, BinanceFuturesClient.silenceStep(probe + 10_001L, t, probe))
        // the answer came: quiet again later means a new question, not a reconnect
        val answered = probe + 50L
        assertEquals(Silence.NONE, BinanceFuturesClient.silenceStep(answered + 15_000L, answered, probe))
        assertEquals(Silence.PROBE, BinanceFuturesClient.silenceStep(answered + 15_001L, answered, probe))
    }
}
