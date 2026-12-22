package com.coinfloat.app

import com.coinfloat.app.overlay.Backdrop
import org.junit.Assert.assertEquals
import org.junit.Test

class BackdropTest {
    @Test fun aSeeThroughWindowNeverUsesTheDarkOrLightPalette() {
        assertEquals(Backdrop.SEE_THROUGH, Backdrop.of(0.1, 0f))
        assertEquals(Backdrop.SEE_THROUGH, Backdrop.of(1.0, 0.3f))
    }

    @Test fun aFilledWindowFollowsItsOwnColor() {
        assertEquals(Backdrop.LIGHT, Backdrop.of(1.0, 0.9f))
        assertEquals(Backdrop.DARK, Backdrop.of(0.1, 0.9f))
    }
}
