package com.coinfloat.app

import com.coinfloat.app.overlay.CandleGeometry
import org.junit.Assert.assertEquals
import org.junit.Test

class CandleGeometryTest {
    // a 160 dp mini chart at density 1: about 92 dp for candles, 5 dp slots
    private val cw = 92f
    private val fit = CandleGeometry.fit(cw, 5f)

    @Test fun aFullChartFillsTheWidthAsBefore() {
        assertEquals(18, fit)
        val slot = CandleGeometry.slot(cw, fit)
        assertEquals(cw / 18, slot, 1e-4f)
        assertEquals(4f, CandleGeometry.firstLeft(4f, cw, fit, slot), 1e-4f)
    }

    @Test fun aSingleCandleKeepsTheUsualWidthAtTheRight() {
        val slot = CandleGeometry.slot(cw, fit)
        // before: the one candle's slot was the whole 92 dp (a 64 dp wide body)
        assertEquals(5.11f, slot, 0.01f)
        val left = CandleGeometry.firstLeft(4f, cw, 1, slot)
        assertEquals(4f + cw - slot, left, 1e-4f)
    }

    @Test fun touchFindsTheCandleUnderTheFinger() {
        val slot = CandleGeometry.slot(cw, fit)
        val left = CandleGeometry.firstLeft(4f, cw, 3, slot)
        assertEquals(0, CandleGeometry.indexAt(10f, left, slot, 3))          // left of the candles: the first one
        assertEquals(0, CandleGeometry.indexAt(left + 0.5f * slot, left, slot, 3))
        assertEquals(2, CandleGeometry.indexAt(left + 2.5f * slot, left, slot, 3))
        assertEquals(2, CandleGeometry.indexAt(200f, left, slot, 3))         // past the axis: the last one
    }

    @Test fun narrowChartsStillShowEightCandles() {
        assertEquals(8, CandleGeometry.fit(20f, 5f))
    }

    // a 160 dp chart: 142 dp inside its padding, the axis may take 34% of it (48.3 dp), labels need 10 dp beside them
    private val maxPad = 142f * 0.34f

    @Test fun labelsThatFitKeepTheirSize() {
        assertEquals(1f, CandleGeometry.axisTextScale(37.7f, 10f, maxPad), 0f)      // 104523.4 at 9 dp
        assertEquals(1f, CandleGeometry.axisTextScale(0f, 10f, maxPad), 0f)
    }

    @Test fun aLongLabelShrinksInsteadOfRunningOffTheChart() {
        val labelW = 42.8f                                                           // 0.0021234 at 9 dp
        val scale = CandleGeometry.axisTextScale(labelW, 10f, maxPad)
        assertEquals((maxPad - 10f) / labelW, scale, 1e-4f)
        assertEquals(maxPad, labelW * scale + 10f, 1e-3f)                            // ends at the view's edge, not past it
    }

    @Test fun neverSmallerThanReadable() {
        assertEquals(CandleGeometry.MIN_TEXT_SCALE, CandleGeometry.axisTextScale(200f, 10f, maxPad), 0f)
    }

    @Test fun aLabelTheBadgeCutsThroughIsLeftOut() {
        // badge 14 dp tall, label about 7 dp tall: they touch below 10.6 dp apart
        assertEquals(false, CandleGeometry.clearOfBadge(20f, 20f, 14f, 3.6f))     // the live price at the high
        assertEquals(false, CandleGeometry.clearOfBadge(20f, 27f, 14f, 3.6f))     // half covered: was drawn before
        assertEquals(true, CandleGeometry.clearOfBadge(20f, 31f, 14f, 3.6f))
        assertEquals(true, CandleGeometry.clearOfBadge(60f, 20f, 14f, 3.6f))
    }
}
