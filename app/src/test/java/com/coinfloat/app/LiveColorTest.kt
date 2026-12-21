package com.coinfloat.app

import com.coinfloat.app.overlay.LiveColor
import org.junit.Assert.assertEquals
import org.junit.Test

class LiveColorTest {
    private val up = 1
    private val down = 2

    @Test fun followsTheCandleNotTheLastTick() {
        // a red candle (below its open) that just ticked up stays red, like the candle itself
        val open = 100f
        assertEquals(down, LiveColor.of(open, 98f, up, down))
        assertEquals(down, LiveColor.of(open, 98.5f, up, down))
        // a green candle that just ticked down stays green
        assertEquals(up, LiveColor.of(open, 102f, up, down))
        assertEquals(up, LiveColor.of(open, 101.5f, up, down))
    }

    @Test fun flatCandleIsUpLikeTheCandleDrawing() {
        assertEquals(up, LiveColor.of(100f, 100f, up, down))
    }
}
