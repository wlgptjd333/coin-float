package com.coinfloat.app

import com.coinfloat.app.ui.dayRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.math.BigDecimal

class DayRangeTest {
    @Test fun aPriceInsideTheSnapshotKeepsItsEnds() {
        val r = dayRange(100f, 200f, BigDecimal("150"))!!
        assertEquals(BigDecimal("100.0"), r.low)
        assertEquals(BigDecimal("200.0"), r.high)
        assertEquals(0.5f, r.position, 1e-6f)
    }

    @Test fun aBreakoutPastTheSnapshotIsTheNewHigh() {
        // before: high 200 beside a price of 210, dot pinned at the end
        val r = dayRange(100f, 200f, BigDecimal("210.5"))!!
        assertEquals(BigDecimal("210.5"), r.high)
        assertEquals(1f, r.position, 0f)
    }

    @Test fun aFlushBelowTheSnapshotIsTheNewLow() {
        val r = dayRange(100f, 200f, BigDecimal("95"))!!
        assertEquals(BigDecimal("95"), r.low)
        assertEquals(BigDecimal("200.0"), r.high)
        assertEquals(0f, r.position, 0f)
    }

    @Test fun noRangeWithoutSnapshotOrPrice() {
        assertNull(dayRange(0f, 0f, BigDecimal("1")))             // Hyperliquid: no 24 h high / low
        assertNull(dayRange(100f, 100f, BigDecimal("100")))
        assertNull(dayRange(Float.NaN, 200f, BigDecimal("150")))
        assertNull(dayRange(100f, 200f, null))
        assertNull(dayRange(100f, 200f, BigDecimal.ZERO))
    }

    @Test fun theSnapshotEndsAreFormattedFromTheFloatsOwnDigits() {
        // like before (Float.toBigDecimal): 104523.4, not the float's binary 104523.40625
        assertEquals(BigDecimal("104523.4"), dayRange(104523.4f, 105000f, BigDecimal("104600"))!!.low)
    }
}
