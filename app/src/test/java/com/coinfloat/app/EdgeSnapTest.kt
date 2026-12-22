package com.coinfloat.app

import com.coinfloat.app.overlay.EdgeSnap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EdgeSnapTest {
    @Test fun dropSnapsToTheNearSide() {
        assertEquals(0, EdgeSnap.drop(10, 200, 1080, 60))
        assertEquals(880, EdgeSnap.drop(850, 200, 1080, 60))
        assertNull(EdgeSnap.drop(400, 200, 1080, 60))     // the middle: stays where it was dropped
        assertNull(EdgeSnap.drop(0, 200, 1080, 60))       // already flush
    }

    @Test fun aBoxAtTheRightSideStaysThereWhenItGetsNarrower() {
        assertEquals(900, EdgeSnap.keepRight(x = 880, oldW = 200, newW = 180, screenW = 1080))
    }

    @Test fun aBoxAtTheRightSideStaysOnTheScreenWhenItGetsWider() {
        assertEquals(860, EdgeSnap.keepRight(x = 880, oldW = 200, newW = 220, screenW = 1080))
    }

    @Test fun anyOtherBoxKeepsItsPlace() {
        assertNull(EdgeSnap.keepRight(x = 0, oldW = 200, newW = 240, screenW = 1080))       // left side: grows to the right
        assertNull(EdgeSnap.keepRight(x = 500, oldW = 200, newW = 180, screenW = 1080))
        assertNull(EdgeSnap.keepRight(x = 880, oldW = 0, newW = 200, screenW = 1080))       // first layout
        assertNull(EdgeSnap.keepRight(x = 880, oldW = 200, newW = 0, screenW = 1080))
        assertNull(EdgeSnap.keepRight(x = 880, oldW = 200, newW = 200, screenW = 1080))
    }

    @Test fun neverPastTheLeftSide() {
        assertEquals(0, EdgeSnap.keepRight(x = 80, oldW = 1000, newW = 1200, screenW = 1080))
    }
}
