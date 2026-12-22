package com.coinfloat.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.alerts.AlertEvent
import com.coinfloat.app.alerts.AlertStore
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
        val e = AlertEvent("r", "BTCUSDT", "5m", 1_000L, 2_000L, "거래량 3배", "d", "m", 1)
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
        val e = AlertEvent("r", "BTCUSDT", "5m", 1_000L, 9_000L, "거래량 3배", "d", "m", 1)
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
}
