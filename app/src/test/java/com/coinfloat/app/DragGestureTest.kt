package com.coinfloat.app

import com.coinfloat.app.overlay.DragGesture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DragGestureTest {
    @Test fun aTapStaysInsideTheSlop() {
        val g = DragGesture(slop = 8)
        g.down(0, 100f, 100f)
        assertFalse(g.move(0, 105f, 96f))
        assertFalse(g.moved)
    }

    @Test fun followsTheFingerOnceItLeavesTheSlop() {
        val g = DragGesture(slop = 8)
        g.down(0, 100f, 100f)
        assertTrue(g.move(0, 130f, 90f))
        assertEquals(30, g.dx)
        assertEquals(-10, g.dy)
        assertTrue(g.move(0, 102f, 101f))      // back near the start: still a drag
        assertEquals(2, g.dx)
        assertEquals(1, g.dy)
    }

    @Test fun liftingTheFirstFingerDoesNotJumpToTheSecond() {
        val g = DragGesture(slop = 8)
        g.down(0, 100f, 100f)
        g.move(0, 150f, 100f)                  // dragged 50 px to the right; a second finger (id 1) rests at (600, 900)
        g.move(0, 152f, 100f)
        // the first finger lifts: index 0 is now the second finger
        assertTrue(g.move(1, 600f, 900f))
        assertEquals(52, g.dx)                 // the window stays where it was
        assertEquals(0, g.dy)
        g.move(1, 610f, 880f)                  // and follows the remaining finger from there
        assertEquals(62, g.dx)
        assertEquals(-20, g.dy)
    }

    @Test fun aNewTouchStartsOver() {
        val g = DragGesture(slop = 8)
        g.down(0, 0f, 0f)
        g.move(0, 300f, 0f)
        g.down(0, 500f, 500f)
        assertFalse(g.moved)
        assertFalse(g.move(0, 503f, 503f))
        assertEquals(3, g.dx)
    }
}
