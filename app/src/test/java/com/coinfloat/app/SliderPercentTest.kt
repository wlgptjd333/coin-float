package com.coinfloat.app

import com.coinfloat.app.ui.wholePercent
import org.junit.Assert.assertEquals
import org.junit.Test

class SliderPercentTest {
    @Test
    fun `opacity sliders save whole percents, so a drag does not write every frame`() {
        assertEquals(0.5f, wholePercent(0.5049f), 0f)
        assertEquals(0.51f, wholePercent(0.5051f), 0f)
        assertEquals(0.1f, wholePercent(0.1f), 0f)
        assertEquals(1f, wholePercent(0.9996f), 0f)
        assertEquals(0f, wholePercent(0.004f), 0f)
        // many drag frames inside one percent give one value
        val frames = (0 until 50).map { wholePercent(0.42f + it * 0.0001f) }.toSet()
        assertEquals(setOf(0.42f), frames)
    }
}
