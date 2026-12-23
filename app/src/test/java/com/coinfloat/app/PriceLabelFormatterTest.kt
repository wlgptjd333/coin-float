package com.coinfloat.app

import com.coinfloat.app.market.PriceFormatter
import java.math.BigDecimal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class PriceLabelFormatterTest {

    @Test
    fun labelPriceKeepsSensibleDecimalsForNormalPrices() {
        assertEquals("118,250.5", PriceFormatter.formatLabelPrice(118250.5f))
        assertEquals("3,240.2", PriceFormatter.formatLabelPrice(3240.2f))
        assertEquals("2.35", PriceFormatter.formatLabelPrice(2.3512f))
        assertEquals("0.1234", PriceFormatter.formatLabelPrice(0.1234f))
    }

    @Test
    fun labelPriceDoesNotCollapseTinyPricesToZero() {
        val shiba = PriceFormatter.formatLabelPrice(0.00001234f)
        assertNotEquals("0.0000", shiba)
        assertEquals("0.00001234", shiba)

        val pepe = PriceFormatter.formatLabelPrice(0.0000008123f)
        assertNotEquals("0.0000", pepe)
        assertEquals("0.0000008123", pepe)
    }

    @Test
    fun labelPriceHandlesZero() {
        assertEquals("0", PriceFormatter.formatLabelPrice(0f))
    }

    @Test
    fun compactVolumeUsesSuffixes() {
        assertEquals("2.50B", PriceFormatter.formatCompactVolume(2_500_000_000f))
        assertEquals("1.23M", PriceFormatter.formatCompactVolume(1_234_567f))
        assertEquals("12.3K", PriceFormatter.formatCompactVolume(12_345f))
        assertEquals("999.0", PriceFormatter.formatCompactVolume(999f))
    }

    @Test
    fun formatPriceIsStableAcrossRepeatedCalls() {
        // Formatters are cached per scale; repeated and interleaved scales must not leak state.
        repeat(3) {
            assertEquals("118,250.50", PriceFormatter.formatPrice(BigDecimal("118250.5"), "0.01"))
            assertEquals("0.12345", PriceFormatter.formatPrice(BigDecimal("0.123449"), "0.00001"))
            assertEquals("3,240", PriceFormatter.formatPrice(BigDecimal("3239.6"), "1"))
        }
    }

    @Test
    fun `uses the market's own decimals when the tick size is known`() {
        assertEquals("2.3512", PriceFormatter.formatLabelPrice(2.3512f, "0.0001"))
        assertEquals("118,250.5", PriceFormatter.formatLabelPrice(118250.5f, "0.10"))
        assertEquals("2.35", PriceFormatter.formatLabelPrice(2.3512f, null))
    }

    @Test
    fun `a price between two ticks rounds like the header and the price box`() {
        // the header formats a candle's close as PriceFormatter.formatPrice(close.toString(), tick)
        for ((p, tick) in listOf(1.005f to "0.01", 3912.355f to "0.01", 0.0123455f to "0.000001", 104523.45f to "0.1", 0.5f to "1")) {
            assertEquals(PriceFormatter.formatPrice(p.toString(), tick), PriceFormatter.formatLabelPrice(p, tick))
        }
        assertEquals("1.01", PriceFormatter.formatLabelPrice(1.005f, "0.01"))
        assertEquals("3,912.36", PriceFormatter.formatLabelPrice(3912.355f, "0.01"))
        assertEquals("1", PriceFormatter.formatLabelPrice(0.5f, "1"))
        assertEquals("-1,234,567.0", PriceFormatter.formatLabelPrice(-1234567f, "0.1"))
        assertEquals("999.5", PriceFormatter.formatLabelPrice(999.5f, "0.1"))
        assertEquals("0.00001000", PriceFormatter.formatLabelPrice(0.00001f, "0.00000001"))
        assertEquals("118,250", PriceFormatter.formatLabelPrice(118250f, "1"))
    }

    @Test
    fun `a change that rounds to zero is not shown as a fall`() {
        assertEquals("+0.00", String.format(java.util.Locale.US, "%+.2f", com.coinfloat.app.market.shownPercent(-0.003f)))
        assertEquals("-0.01", String.format(java.util.Locale.US, "%+.2f", com.coinfloat.app.market.shownPercent(-0.006f)))
        // the market list's changes are Double: the same rule
        assertEquals("+0.00", String.format(java.util.Locale.US, "%+.2f", com.coinfloat.app.market.shownPercent(-0.003)))
        assertEquals(true, com.coinfloat.app.market.shownPercent(-0.003) >= 0.0)
        assertEquals("-1.25", String.format(java.util.Locale.US, "%+.2f", com.coinfloat.app.market.shownPercent(-1.249)))
    }
}
