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

    @Test fun aBoxAtTheRightSideStaysThereWhenTheScreenTurns() {
        assertEquals(2200, EdgeSnap.onNewScreen(x = 880, viewW = 200, oldScreenW = 1080, newScreenW = 2400))  // to landscape
        assertEquals(880, EdgeSnap.onNewScreen(x = 2200, viewW = 200, oldScreenW = 2400, newScreenW = 1080))  // and back
    }

    @Test fun anyOtherBoxKeepsItsPlaceWhenTheScreenTurns() {
        assertNull(EdgeSnap.onNewScreen(x = 0, viewW = 200, oldScreenW = 1080, newScreenW = 2400))      // left side
        assertNull(EdgeSnap.onNewScreen(x = 500, viewW = 200, oldScreenW = 1080, newScreenW = 2400))    // middle
        assertNull(EdgeSnap.onNewScreen(x = 880, viewW = 0, oldScreenW = 1080, newScreenW = 2400))      // not laid out
        assertNull(EdgeSnap.onNewScreen(x = 880, viewW = 200, oldScreenW = 1080, newScreenW = 1080))    // same width
    }

    @Test fun aBoxSavedAtTheRightSideOfTheOtherOrientationIsFlushWhenFirstShown() {
        // saved flush right in portrait (1080 wide), shown first in landscape (2400 wide): the right side, not x 880
        assertEquals(2200, EdgeSnap.onFirstLayout(savedX = 880, viewW = 200, screenW = 2400, otherScreenW = 1080, wasFlush = false))
        // saved flush right in landscape, shown first in portrait
        assertEquals(880, EdgeSnap.onFirstLayout(savedX = 2200, viewW = 200, screenW = 1080, otherScreenW = 2400, wasFlush = false))
        // flush when it was taken off, now another width (one more digit)
        assertEquals(2180, EdgeSnap.onFirstLayout(savedX = 880, viewW = 220, screenW = 2400, otherScreenW = 1080, wasFlush = true))
        // already flush on this screen
        assertEquals(880, EdgeSnap.onFirstLayout(savedX = 880, viewW = 200, screenW = 1080, otherScreenW = 2400, wasFlush = true))
    }

    @Test fun anyOtherBoxKeepsItsSavedSpotWhenFirstShown() {
        assertNull(EdgeSnap.onFirstLayout(savedX = 500, viewW = 200, screenW = 2400, otherScreenW = 1080, wasFlush = false))
        assertNull(EdgeSnap.onFirstLayout(savedX = 0, viewW = 200, screenW = 2400, otherScreenW = 1080, wasFlush = false))
        assertNull(EdgeSnap.onFirstLayout(savedX = -1, viewW = 200, screenW = 2400, otherScreenW = 1080, wasFlush = true))   // never saved
        assertNull(EdgeSnap.onFirstLayout(savedX = 880, viewW = 0, screenW = 2400, otherScreenW = 1080, wasFlush = true))    // no width yet
        assertNull(EdgeSnap.onFirstLayout(savedX = 880, viewW = 200, screenW = 1080, otherScreenW = 1080, wasFlush = false)) // square screen
    }

    @Test fun aBoxOnlyPulledAgainstTheSideReturnsToItsSavedSpotWhenTheScreenTurns() {
        // saved at x 1500 in landscape (2400 wide); in portrait (1080) it is pulled inside to 880, touching the right side
        val portraitX = 880
        assertEquals(true, EdgeSnap.pulledInside(savedX = 1500, x = portraitX))
        // turned back to landscape it is not taken to the right side (2200): it goes back to its saved 1500
        assertNull(EdgeSnap.onNewScreen(x = portraitX, viewW = 200, oldScreenW = 1080, newScreenW = 2400, pulledInside = true))
        // a box put flush there itself still follows the side
        assertEquals(false, EdgeSnap.pulledInside(savedX = 880, x = 880))
        assertEquals(2200, EdgeSnap.onNewScreen(x = 880, viewW = 200, oldScreenW = 1080, newScreenW = 2400, pulledInside = false))
        assertEquals(false, EdgeSnap.pulledInside(savedX = -1, x = 64))     // never saved: the default spot
    }
}
