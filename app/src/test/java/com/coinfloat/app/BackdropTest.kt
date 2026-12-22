package com.coinfloat.app

import com.coinfloat.app.overlay.Backdrop
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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

    @Test fun noBorderAroundAFullyTransparentWindow() {
        assertFalse(Backdrop.hasBorder(0f))
        assertFalse(Backdrop.hasBorder(-0.2f))
        assertTrue(Backdrop.hasBorder(0.01f))
        assertTrue(Backdrop.hasBorder(1f))
    }
}
