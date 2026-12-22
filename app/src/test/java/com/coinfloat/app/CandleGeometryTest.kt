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
}
