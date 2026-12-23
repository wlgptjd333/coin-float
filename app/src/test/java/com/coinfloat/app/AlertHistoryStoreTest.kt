package com.coinfloat.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.alerts.AlertEvent
import com.coinfloat.app.alerts.AlertStore
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class AlertHistoryStoreTest {
    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @Test fun historyMovesOutOfTheStateFile() {
        val main = ctx.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)
        val e = AlertEvent("r", "BTCUSDT", "5m", 1_000L, 2_000L, "거래량 3배", "+0.52% · 97,300", 1)
        main.edit().putString("history", JSONArray().put(e.toJson()).toString()).commit()
        val store = AlertStore(ctx)
        assertEquals(listOf(1_000L), store.history().map { it.candleTime })
        // gone from the file every check rewrites; kept in its own
        assertFalse(main.contains("history"))
        store.addHistory(listOf(e.copy(candleTime = 3_000L)), sync = true)
        assertEquals(listOf(3_000L, 1_000L), AlertStore(ctx).history().map { it.candleTime })
        assertFalse(main.contains("history"))
    }

    @Test fun aCatchUpCheckBooksItsNewestCandleFirst() {
        val store = AlertStore(ctx)
        store.clearHistory()
        val e = AlertEvent("r", "BTCUSDT", "5m", 1_000L, 9_000L, "거래량 3배", "+0.52% · 97,300", 1)
        // one check found three candles of one rule, oldest first
        store.addHistory(listOf(e, e.copy(candleTime = 2_000L), e.copy(candleTime = 3_000L)), sync = true)
        assertEquals(listOf(3_000L, 2_000L, 1_000L), AlertStore(ctx).history().map { it.candleTime })
    }

    @Test fun aCheckWithNothingDueClearsAnOldRepeat() {
        val p = ctx.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)
        val store = AlertStore(ctx)
        store.enabled = true
        store.saveRules(listOf(com.coinfloat.app.alerts.AlertRule(id = "d", symbol = "BTCUSDT", interval = "4h", kind = "vol")), sync = true)
        // a repeat was planned for a candle the user has since settled (edit, switch off and on): every rule has seen
        // its newest closed candle, so the check finds nothing due
        val now = System.currentTimeMillis()
        val last = com.coinfloat.app.alerts.AlertTime.lastClosedOpen("4h", now)
        store.saveState(org.json.JSONObject().put("d", org.json.JSONObject().put("last", last)), sync = true)
        java.io.File(ctx.noBackupFilesDir, "alerts_here").createNewFile()
        p.edit().putLong("retryCandle", last).putInt("retryCount", 1).putLong("retryAt", now + 60_000L).commit()
        kotlinx.coroutines.runBlocking { com.coinfloat.app.alerts.AlertRunner.run(ctx) }
        assertFalse(p.contains("retryCandle"))
        assertEquals(null, com.coinfloat.app.alerts.AlertRetry.pending(ctx, now))
    }

    private fun notifications(on: Boolean) =
        org.robolectric.Shadows.shadowOf(ctx.getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager).setNotificationsEnabled(on)

    @Test fun checksPauseWhileNotificationsAreOffUnlessAsked() {
        val store = AlertStore(ctx)
        store.enabled = true
        store.saveRules(listOf(com.coinfloat.app.alerts.AlertRule(id = "m", symbol = "BTCUSDT", interval = "5m", kind = "vol")), sync = true)
        try {
            notifications(false)
            assertEquals(emptyList<String>(), store.activeRules().map { it.id })       // nothing woken for alerts nobody sees
            store.checkMuted = true
            assertEquals(listOf("m"), store.activeRules().map { it.id })              // "알림이 꺼져도 확인"
            store.checkMuted = false
            notifications(true)
            assertEquals(listOf("m"), store.activeRules().map { it.id })
        } finally { notifications(true); store.checkMuted = false }
    }

    @Test fun afterThePauseOnlyNewCandlesCount() {
        val p = ctx.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)
        val store = AlertStore(ctx)
        store.enabled = true
        store.saveRules(listOf(com.coinfloat.app.alerts.AlertRule(id = "m", symbol = "BTCUSDT", interval = "5m", kind = "vol")), sync = true)
        store.saveState(org.json.JSONObject().put("m", org.json.JSONObject().put("last", 1_000L)), sync = true)
        try {
            notifications(false)
            store.settleMuted()
            assertTrue(p.getBoolean("mutedPause", false))
            notifications(true)
            store.settleMuted()
            assertFalse(p.contains("mutedPause"))
            // the candles closed during the pause are not checked (no burst of old alerts)
            val last = store.state().getJSONObject("m").getLong("last")
            assertEquals(com.coinfloat.app.alerts.AlertTime.lastClosedOpen("5m", System.currentTimeMillis()), last)
        } finally { notifications(true) }
    }

    @Test fun theMutedStepStartsAndEndsThePauseOnce() {
        assertEquals(1, com.coinfloat.app.alerts.AlertCursor.mutedStep(muted = true, paused = false))
        assertEquals(0, com.coinfloat.app.alerts.AlertCursor.mutedStep(muted = true, paused = true))
        assertEquals(-1, com.coinfloat.app.alerts.AlertCursor.mutedStep(muted = false, paused = true))
        assertEquals(0, com.coinfloat.app.alerts.AlertCursor.mutedStep(muted = false, paused = false))
    }

    @Test fun aRestoreSkipsOldCandlesOnceAndAFullDiskSkipsNothing() {
        val store = AlertStore(ctx)
        store.saveRules(listOf(com.coinfloat.app.alerts.AlertRule(id = "r", symbol = "BTCUSDT", interval = "5m", kind = "vol")), sync = true)
        val marker = java.io.File(ctx.noBackupFilesDir, "alerts_here")
        marker.delete()
        val dir = ctx.noBackupFilesDir
        fun last() = store.state().getJSONObject("r").getLong("last")
        // the marker can't be written (storage full): no skip, or every check would skip every candle for good
        store.saveState(org.json.JSONObject().put("r", org.json.JSONObject().put("last", 1_000L)), sync = true)
        try {
            dir.setWritable(false)
            if (!dir.canWrite()) {                        // a root test runner writes anyway; nothing to show then
                store.settleRestore(); store.settleRestore()
                assertEquals(1_000L, last())
                assertFalse(marker.exists())
            }
        } finally { dir.setWritable(true) }
        // restored from a backup: candles that closed before count as seen, once
        store.settleRestore()
        assertTrue(marker.exists())
        val skipped = last()
        assertEquals(com.coinfloat.app.alerts.AlertTime.lastClosedOpen("5m", System.currentTimeMillis()), skipped)
        store.saveState(org.json.JSONObject().put("r", org.json.JSONObject().put("last", 1_000L)), sync = true)
        store.settleRestore()
        assertEquals(1_000L, last())                      // the marker is there: nothing skipped again
    }

    @Test fun theMutedSwitchStartsOrEndsAPause() {
        val p = ctx.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE)
        val store = AlertStore(ctx)
        store.enabled = true
        store.saveRules(listOf(com.coinfloat.app.alerts.AlertRule(id = "m", symbol = "BTCUSDT", interval = "5m", kind = "vol")), sync = true)
        try {
            notifications(false)
            store.checkMuted = true
            store.checkMuted = false                      // off while nothing can be seen: checking pauses from here
            assertTrue(p.getBoolean("mutedPause", false))
            store.saveState(org.json.JSONObject().put("m", org.json.JSONObject().put("last", 1_000L)), sync = true)
            store.checkMuted = true                       // on again: the candles of the pause are not sent at once
            assertFalse(p.contains("mutedPause"))
            assertEquals(com.coinfloat.app.alerts.AlertTime.lastClosedOpen("5m", System.currentTimeMillis()), store.state().getJSONObject("m").getLong("last"))
        } finally { notifications(true); store.checkMuted = false; p.edit().remove("mutedPause").commit() }
    }
}
