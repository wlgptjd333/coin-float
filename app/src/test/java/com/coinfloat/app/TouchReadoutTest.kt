package com.coinfloat.app

import com.coinfloat.app.overlay.TouchReadout
import org.junit.Assert.assertEquals
import org.junit.Test

class TouchReadoutTest {
    // about 4.6 dp a character at 8.5 dp text
    private val measure: (String) -> Float = { it.length * 4.6f }
    private fun at(maxW: Float) = TouchReadout.text("12:30", "104400.0", "104523.4", "104390.1", "104500.0", maxW, measure)

    @Test fun wideChartShowsEverything() =
        assertEquals("12:30  O 104400.0  H 104523.4  L 104390.1  C 104500.0", at(300f))

    @Test fun dropsTheOpenFirst() = assertEquals("12:30  H 104523.4  L 104390.1  C 104500.0", at(200f))

    @Test fun aNarrowChartShowsTimeAndCloseWhole() {
        // a 160 dp chart has about 82 dp: before, the HLC text was cut in the middle of the low
        assertEquals("12:30  C 104500.0", at(82f))
    }

    @Test fun narrowerStillShowsTheClose() = assertEquals("C 104500.0", at(50f))
}
