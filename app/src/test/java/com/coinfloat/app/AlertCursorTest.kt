package com.coinfloat.app

import com.coinfloat.app.alerts.AlertCursor
import com.coinfloat.app.alerts.AlertRule
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertCursorTest {
    private val prev = JSONObject().put("last", 100L).put("keys", JSONArray().put("vol-300000"))

    @Test fun anEditOfTheSameAlertKeepsWhatWasAlreadySent() {
        val o = AlertCursor.reset(prev, 600_000L, keepKeys = true)
        assertEquals(600_000L, o.getLong("last"))
        assertEquals("vol-300000", o.getJSONArray("keys").getString(0))
    }

    @Test fun anotherTargetStartsClean() {
        val o = AlertCursor.reset(prev, 600_000L, keepKeys = false)
        assertFalse(o.has("keys"))
        assertFalse(AlertCursor.reset(null, 1L, keepKeys = true).has("keys"))
    }

    @Test fun theSameTargetIsCoinIntervalAndKind() {
        val a = AlertRule(id = "a", symbol = "ETHUSDT", interval = "5m", kind = "vol")
        assertTrue(AlertCursor.sameTarget(a, a.copy(mult = 5.0)))
        assertFalse(AlertCursor.sameTarget(a, a.copy(interval = "15m")))
        assertFalse(AlertCursor.sameTarget(a, a.copy(kind = "brk")))
        assertFalse(AlertCursor.sameTarget(null, a))
    }

    @Test fun aRestoreFromBackupIsToldApart() {
        assertTrue(AlertCursor.restored(markerExists = false, hasRules = true))      // a new phone with the old settings
        assertFalse(AlertCursor.restored(markerExists = true, hasRules = true))      // this phone, as before
        assertFalse(AlertCursor.restored(markerExists = false, hasRules = false))    // a fresh install
    }

    @Test fun aCandleFromTheFutureMeansTheClockWentBack() {
        val h = 3_600_000L
        val now = 1_000L * h + 10 * 60_000L                                   // 10 minutes into an hour
        assertEquals(999L * h, AlertCursor.seen(1_005L * h, "1h", now))     // stored 5 h ahead: the last closed hour
        assertEquals(1_000L * h, AlertCursor.seen(1_000L * h, "1h", now))   // the forming hour itself is kept
        assertEquals(998L * h, AlertCursor.seen(998L * h, "1h", now))       // the past is kept
    }

    @Test fun theNextCheckIsPlannedAgainWhenTheClockIsSet() {
        assertTrue("android.intent.action.TIME_SET" in com.coinfloat.app.alerts.AlertScheduler.RESCHEDULE_ACTIONS)
        // and every one of them is declared for the receiver in the manifest
        val manifest = java.io.File("src/main/AndroidManifest.xml").readText()
        com.coinfloat.app.alerts.AlertScheduler.RESCHEDULE_ACTIONS.forEach { assertTrue(it, manifest.contains("\"$it\"")) }
    }

    @Test fun aSwitchedOffLiveRuleIsLetGo() {
        val live = AlertRule(id = "l", symbol = "ETHUSDT", interval = "1m", kind = "line", live = true)
        val plain = AlertRule(id = "p", symbol = "ETHUSDT", interval = "1m", kind = "line")
        assertTrue(AlertCursor.needsLiveRefresh(setOf("l"), listOf(live, plain)))
        assertFalse(AlertCursor.needsLiveRefresh(setOf("p"), listOf(live, plain)))
        assertFalse(AlertCursor.needsLiveRefresh(emptySet(), listOf(live)))
    }

    @Test fun sentKeysAreRecognised() {
        val keys = JSONArray().put("line-up-100").put("vol-200")
        assertTrue(AlertCursor.sent(keys, "vol-200"))
        assertFalse(AlertCursor.sent(keys, "vol-300"))
        assertFalse(AlertCursor.sent(null, "vol-200"))
    }

    @Test fun aMovedLineIsANewTarget() {
        val line = AlertRule(id = "l", symbol = "BTCUSDT", interval = "1d", kind = "line", t1 = 1L, p1 = 65_000.0, t2 = 2L, p2 = 65_000.0)
        // dragged to 66,000: its crossing on the same day is a new signal, not one already sent
        assertFalse(AlertCursor.sameTarget(line, line.copy(p1 = 66_000.0, p2 = 66_000.0)))
        assertTrue(AlertCursor.sameTarget(line, line.copy(once = true)))
    }

    @Test fun aRestoredAskFlagStillAsksOnThisPhone() {
        val today = NotifAsk.MARKER_SINCE + 86_400_000L
        assertTrue(NotifAsk.due(flag = false, markerHere = false, installedAt = today))      // first launch
        assertTrue(NotifAsk.due(flag = true, markerHere = false, installedAt = today))       // flag restored from a backup
        assertFalse(NotifAsk.due(flag = true, markerHere = true, installedAt = today))       // asked on this install
        // an install from before the marker that was asked already: not asked again by the update
        assertFalse(NotifAsk.due(flag = true, markerHere = false, installedAt = NotifAsk.MARKER_SINCE - 1))
    }
}
