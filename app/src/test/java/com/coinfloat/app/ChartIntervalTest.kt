package com.coinfloat.app

import com.coinfloat.app.ui.ChartInterval
import org.junit.Assert.assertEquals
import org.junit.Test

class ChartIntervalTest {

    @Test
    fun acceptsKnownIntervals() {
        listOf("1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1M").forEach {
            assertEquals(it, ChartInterval.normalize(it))
        }
    }

    @Test
    fun isCaseAndWhitespaceTolerant() {
        assertEquals("1h", ChartInterval.normalize(" 1H "))
        assertEquals("1d", ChartInterval.normalize("1D"))
    }

    @Test
    fun monthAndMinuteStayDistinct() {
        assertEquals("1M", ChartInterval.normalize("1M"))
        assertEquals("1m", ChartInterval.normalize("1m"))
        assertEquals("1w", ChartInterval.normalize("1W"))
    }

    @Test
    fun unknownOrMissingIntervalFallsBackToDefault() {
        assertEquals(ChartInterval.DEFAULT, ChartInterval.normalize(null))
        assertEquals(ChartInterval.DEFAULT, ChartInterval.normalize(""))
        assertEquals(ChartInterval.DEFAULT, ChartInterval.normalize("7m"))
        assertEquals(ChartInterval.DEFAULT, ChartInterval.normalize("15'); alert(1);//"))
    }

    @Test
    fun sanitizeSymbolKeepsOnlyUppercaseLettersAndDigits() {
        assertEquals("BTCUSDT", ChartInterval.sanitizeSymbol("btcusdt"))
        assertEquals("1000PEPEUSDT", ChartInterval.sanitizeSymbol("1000pepeusdt"))
        // Quotes, plus signs, semicolons, slashes and backslashes can never survive into the script.
        assertEquals("BTCALERTUSDT", ChartInterval.sanitizeSymbol("BTC'+alert+'USDT"))
        assertEquals("", ChartInterval.sanitizeSymbol("'\"; \\"))
    }

    @Test
    fun timeLeftFormats() {
        assertEquals("04:12", ChartInterval.formatTimeLeft(252_000L))
        assertEquals("00:01", ChartInterval.formatTimeLeft(400L))              // rounds up: 0 only once closed
        assertEquals("00:00", ChartInterval.formatTimeLeft(-5_000L))
        assertEquals("1:00:00", ChartInterval.formatTimeLeft(3_600_000L))
        assertEquals("23:59", ChartInterval.formatTimeLeft(1_439_000L))
        assertEquals("2일 03:15", ChartInterval.formatTimeLeft((2 * 86_400L + 3 * 3_600L + 15 * 60L) * 1000L))
    }

    @Test
    fun theCountdownWakesOnlyWhenItsTextChanges() {
        // under a day: on the next second boundary, like before
        assertEquals(1000L, ChartInterval.msUntilTimeLeftChanges(252_000L))
        assertEquals(400L, ChartInterval.msUntilTimeLeftChanges(251_400L))
        assertEquals(400L, ChartInterval.msUntilTimeLeftChanges(400L))         // 00:01 -> 00:00
        // multi-day candles (3D, 1W, 1M) show no seconds: the next minute, not 60 redraws of the same text
        val twoDays = (2 * 86_400L + 3 * 3_600L + 15 * 60L) * 1000L          // "2일 03:15"
        assertEquals(1000L, ChartInterval.msUntilTimeLeftChanges(twoDays))
        assertEquals(31_500L, ChartInterval.msUntilTimeLeftChanges(twoDays - 29_500L))   // "2일 03:14" until 03:13:59 left
        // and the step into the last day shows the seconds again
        assertEquals(1000L, ChartInterval.msUntilTimeLeftChanges(86_400_000L))
        assertEquals("23:59:59", ChartInterval.formatTimeLeft(86_399_000L))
        // closed: nothing more to change until the next candle comes
        assertEquals(-1L, ChartInterval.msUntilTimeLeftChanges(0L))
        assertEquals(-1L, ChartInterval.msUntilTimeLeftChanges(-3_000L))
        // walking down two days: the text is the same right up to each wake-up and different at it
        var ms = 2 * 86_400_000L + 5_123L
        while (ms > 0L) {
            val wait = ChartInterval.msUntilTimeLeftChanges(ms)
            val before = ChartInterval.formatTimeLeft(ms)
            assertEquals(before, ChartInterval.formatTimeLeft(ms - wait + 1))
            ms -= wait
            org.junit.Assert.assertNotEquals(before, ChartInterval.formatTimeLeft(ms))
        }
    }

    @Test
    fun labelsMatchTheChartBar() {
        assertEquals("15분", ChartInterval.label("15m"))
        assertEquals("4시간", ChartInterval.label("4h"))
        assertEquals("1일", ChartInterval.label("1d"))
        assertEquals("1주", ChartInterval.label("1w"))
        assertEquals("1달", ChartInterval.label("1M"))
    }

    @Test
    fun parsesCandleCloseFromThePage() {
        assertEquals(com.coinfloat.app.ui.CandleClose("15m", 1760100900000L), com.coinfloat.app.ui.parseCandleClose("15m|1760100900000"))
        assertEquals(null, com.coinfloat.app.ui.parseCandleClose(""))
        assertEquals(null, com.coinfloat.app.ui.parseCandleClose("7x|1"))
        assertEquals(null, com.coinfloat.app.ui.parseCandleClose("15m|abc"))
    }
}
