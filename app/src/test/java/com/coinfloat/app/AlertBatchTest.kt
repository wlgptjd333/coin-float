package com.coinfloat.app

import com.coinfloat.app.alerts.AlertBatch
import com.coinfloat.app.alerts.AlertTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertBatchTest {
    private val min = 60_000L
    private val q = 15 * min
    private val defaults = setOf("3m", "5m", "15m", "4h", "1d")
    private val day0 = 20_000L * 86_400_000L          // a UTC midnight

    @Test fun clampKeepsTheRangeAndOff() {
        assertEquals(0, AlertBatch.clamp(0))
        assertEquals(0, AlertBatch.clamp(-5))
        assertEquals(10, AlertBatch.clamp(3))
        assertEquals(10, AlertBatch.clamp(9))
        assertEquals(45, AlertBatch.clamp(45))
        assertEquals(240, AlertBatch.clamp(1000))
    }

    @Test fun onlyShorterCandlesWait() {
        assertTrue(AlertBatch.batched("3m", q))
        assertTrue(AlertBatch.batched("5m", q))
        assertFalse(AlertBatch.batched("15m", q))
        assertFalse(AlertBatch.batched("4h", q))
        assertFalse(AlertBatch.batched("3m", 0))
    }

    @Test fun screenOnWakesAtEveryClose() {
        val now = day0 + 7 * min + 1_000
        assertEquals(day0 + 9 * min, AlertBatch.nextWake(defaults, now, 0))
    }

    @Test fun screenOffWakesAtTheBoundary() {
        val now = day0 + 7 * min + 1_000
        assertEquals(day0 + 15 * min, AlertBatch.nextWake(defaults, now, q))
        // a 10-minute batch: the boundary comes before the 15m close
        assertEquals(day0 + 10 * min, AlertBatch.nextWake(defaults, now, 10 * min))
        // an hour batch: 3m, 5m and 15m all wait for the hour
        assertEquals(day0 + 60 * min, AlertBatch.nextWake(defaults, now, 60 * min))
    }

    @Test fun wakeUpsPerDayWithTheDefaults() {
        fun count(batchMs: Long): Int {
            var t = day0; var n = 0
            while (true) {
                t = AlertBatch.nextWake(defaults, t, batchMs)!!
                if (t >= day0 + 86_400_000L) return n
                n++
            }
        }
        assertEquals(671, count(0))          // every 3m and 5m close (the first one after midnight up to the next midnight)
        assertEquals(191, count(10 * min))   // every 10 minutes, plus the 15m closes that fall between them
        assertEquals(95, count(q))           // the 15m closes only: the batch adds no wake-up of its own
        assertEquals(47, count(30 * min))
        assertEquals(23, count(60 * min))
    }

    @Test fun aPlanMadeJustAfterACloseKeepsThatClosesCheck() {
        val settle = 2_500L
        val close = day0 + 4 * 60 * min                                   // a 4h close
        // unlocking 1 s after the close: the check is still at close + 2.5 s, not 4 hours later
        assertEquals(close + settle, AlertBatch.wakeAt(setOf("4h"), close + 1_000, 0, settle))
        assertEquals(day0 + 86_400_000L + settle, AlertBatch.wakeAt(setOf("1d"), day0 + 86_400_000L + 1_000, 0, settle))
        // once the check has run (after close + 2.5 s) the next one is the next close
        assertEquals(close + 4 * 60 * min + settle, AlertBatch.wakeAt(setOf("4h"), close + settle + 300, 0, settle))
        // the same for a batch boundary with the screen off
        assertEquals(day0 + 15 * min + settle, AlertBatch.wakeAt(setOf("5m"), day0 + 15 * min + 1_000, q, settle))
        assertEquals(day0 + 30 * min + settle, AlertBatch.wakeAt(setOf("5m"), day0 + 15 * min + 2_600, q, settle))
        assertEquals(null, AlertBatch.wakeAt(emptySet(), day0, 0, settle))
    }

    @Test fun aShortTurnStaysOpenWhileItsRepeatIsPending() {
        assertTrue(AlertBatch.shortTurnDone(fetchedOk = true, retryPending = false))
        assertFalse(AlertBatch.shortTurnDone(fetchedOk = true, retryPending = true))      // came back without the candle
        assertFalse(AlertBatch.shortTurnDone(fetchedOk = false, retryPending = false))    // download failed
    }

    @Test fun theExchangesClockDecidesWhatHasClosed() {
        val close = day0 + 60 * min
        // the phone is 3 s fast: its check runs 0.5 s before the real close; the exchange still has that hour forming
        assertEquals(day0, AlertTime.closedCut("1h", close + 2_500, close - 500))
        assertEquals(close, AlertTime.closedCut("1h", close + 2_500, null))                 // no Date header: the phone's clock
        assertEquals(close, AlertTime.closedCut("1h", close + 2_500, close + 2_000))
    }

    @Test fun aLastCheckInTheFutureCountsAsPassed() {
        // the clock was an hour ahead and has been set back: the short rules are checked at once, not in an hour
        assertTrue(AlertBatch.boundaryPassed(day0 + 75 * min, day0 + 15 * min + 2_500, q))
    }

    @Test fun hyperliquidWeeksOpenOnThursdays() {
        fun utc(y: Int, m: Int, d: Int) = java.time.LocalDate.of(y, m, d).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()
        val tue = utc(2026, 12, 22) + 3_600_000L
        // measured 2026-12-22: Hyperliquid's BTC weekly candles open on Thursdays 00:00 UTC
        assertEquals(utc(2026, 12, 17), AlertTime.currentOpen(AlertTime.key("HL-BTC", "1w"), tue))
        assertEquals(utc(2026, 12, 10), AlertTime.lastClosedOpen(AlertTime.key("HL-BTC", "1w"), tue))
        // Binance's on Mondays, as before; other intervals are the same on both
        assertEquals(utc(2026, 12, 21), AlertTime.currentOpen(AlertTime.key("BTCUSDT", "1w"), tue))
        assertEquals("1d", AlertTime.key("HL-BTC", "1d"))
        assertEquals(AlertTime.length("1w"), AlertTime.length(AlertTime.key("HL-BTC", "1w")))
    }

    @Test fun boundaryPassedOncePerPeriod() {
        val last = day0 + 14 * min
        assertFalse(AlertBatch.boundaryPassed(last, day0 + 14 * min + 50_000, q))
        assertTrue(AlertBatch.boundaryPassed(last, day0 + 15 * min + 2_500, q))
        assertFalse(AlertBatch.boundaryPassed(day0 + 15 * min + 2_500, day0 + 18 * min + 2_500, q))
    }

    @Test fun coverReachesBackToTheLastBatchedCheck() {
        val now = day0 + 45 * min + 2_000
        assertEquals(0L, AlertBatch.coverMs(day0, now, 0))
        assertEquals(q, AlertBatch.coverMs(now - 10 * min, now, q))         // never less than one period
        assertEquals(45 * min + 2_000, AlertBatch.coverMs(day0, now, q))    // a failed check: back to the last good one
        assertEquals(4 * q, AlertBatch.coverMs(0L, now, q))                 // never more than four periods
        assertEquals(q, AlertBatch.coverMs(now + min, now, q))              // a clock that went back
        assertEquals(17, AlertBatch.catchUp("3m", AlertBatch.coverMs(day0, now, q), 6))
    }

    @Test fun catchUpCoversTheWholePeriod() {
        assertEquals(6, AlertBatch.catchUp("3m", 0, 6))
        assertEquals(6, AlertBatch.catchUp("3m", q, 6))        // 5 candles in 15 minutes, +1
        assertEquals(21, AlertBatch.catchUp("3m", 60 * min, 6))
        assertEquals(6, AlertBatch.catchUp("4h", 60 * min, 6))
        assertEquals(81, AlertBatch.catchUp("3m", 240 * min, 6))
        assertTrue(AlertBatch.catchUp("1m", 240 * min, 6) <= 241)
        assertEquals(AlertTime.length("3m"), 3 * min)
    }

    @Test fun screenOnStillCoversTheBatchItWokeInto() {
        // the screen comes on 12 minutes into a 15-minute batch: twelve 1m candles are unseen, all of them are checked
        val lastShort = day0
        val now = day0 + 12 * min + 1_000
        val cover = AlertBatch.coverFor(lastShort, now, 0L, q)
        assertTrue(AlertBatch.catchUp("1m", cover, 6) >= 13)
        // batching off: the plain catch-up as before
        assertEquals(6, AlertBatch.catchUp("1m", AlertBatch.coverFor(lastShort, now, 0L, 0L), 6))
        // screen off: the batch period in force
        assertEquals(AlertBatch.coverMs(lastShort, now, q), AlertBatch.coverFor(lastShort, now, q, q))
    }

    @Test
    fun inexactAlarmsLandBeforeTheirClose() {
        val now = day0 + 7 * min
        // a close 15 minutes away or nearer keeps its own time
        assertEquals(now + q, AlertBatch.inexactHop(now, now + q))
        // a 4h close: each hop, even delivered as late as Android allows (3/4 of its distance), is not after the close,
        // and the hops reach the 15-minute range in a few wake-ups
        val at = now + 4 * 60 * min
        var t = now
        var hops = 0
        while (true) {
            val hop = AlertBatch.inexactHop(t, at)
            if (hop == at) break
            assertTrue(hop + (hop - t) * 3 / 4 <= at)
            t = hop
            hops++
            assertTrue(hops < 10)
        }
        assertTrue(hops in 1..6)
    }

    @Test
    fun everyClosePhoneCatchesUpOnDozeGaps() {
        val now = day0 + 13 * min + 5_000L
        val seen = day0                                    // the 00:00 1m candle; 12 closed since (00:01 .. 00:12)
        // with every close checked (no batching) a Doze-held wake-up used to look at the newest 6 only
        assertTrue(AlertBatch.catchUpSince("1m", 0L, 6, seen, now, 48) >= 12)
        // no cursor yet, or nothing missed: the plain catch-up
        assertEquals(6, AlertBatch.catchUpSince("1m", 0L, 6, 0L, now, 48))
        assertEquals(6, AlertBatch.catchUpSince("4h", 0L, 6, now - 4 * 60 * min, now, 48))
        // a long outage stops at the cap, as the web does
        assertEquals(48, AlertBatch.catchUpSince("1m", 0L, 6, now - 600 * min, now, 48))
    }

    @Test
    fun theSoftAlarmOnlyPlansWithTheScreenOff() {
        assertTrue(com.coinfloat.app.alerts.AlertScheduler.softOnly(soft = true, screenOn = false))
        assertFalse(com.coinfloat.app.alerts.AlertScheduler.softOnly(soft = true, screenOn = true))
        assertFalse(com.coinfloat.app.alerts.AlertScheduler.softOnly(soft = false, screenOn = false))
    }

    @Test
    fun aFastPhoneClockIsWaitedOut() {
        // as before for a phone in time or behind
        assertEquals(2_500L, AlertBatch.settleMs(2_500L, 0L))
        assertEquals(2_500L, AlertBatch.settleMs(2_500L, -4_000L))
        // 6 s ahead: the check waits until the exchange's close plus the usual moment, instead of a miss and a repeat
        assertEquals(8_500L, AlertBatch.settleMs(2_500L, 6_000L))
        // a broken clock is not waited out for minutes
        assertEquals(32_500L, AlertBatch.settleMs(2_500L, 600_000L))
        val next = AlertBatch.wakeAt(setOf("5m"), day0 + 7 * min, 0L, AlertBatch.settleMs(2_500L, 6_000L))
        assertEquals(day0 + 10 * min + 8_500L, next)
    }

    @Test
    fun theClockLeadIsMeasuredWhenTheHeadersArrive() {
        val sent = 1_000_000L
        // in sync, 400 ms round trip: the header (whole seconds) reads up to a second behind; no lead
        assertEquals(0L, AlertBatch.clockLead(sent, sent + 400, sent - 600))
        // a slow body is not counted: only the headers' arrival is (a 5 s download used to read as a 5 s lead)
        assertEquals(0L, AlertBatch.clockLead(sent, sent + 200, sent))
        // 6 s ahead
        assertEquals(5_100L, AlertBatch.clockLead(sent, sent + 200, sent - 6_000))
        assertEquals(null, AlertBatch.clockLead(sent, sent + 200, null))
    }

    @Test
    fun android8LooksAgainForNotificationsSwitchedBackOn() {
        // no broadcast there when notifications come back: a plain hourly alarm while the checks are paused
        assertTrue(AlertBatch.probeWhileMuted(sdk = 27, paused = true))
        assertFalse(AlertBatch.probeWhileMuted(sdk = 28, paused = true))      // the system tells the app itself
        assertFalse(AlertBatch.probeWhileMuted(sdk = 27, paused = false))
    }

    @Test fun connectionsGoAfterAFailedDownloadOrWithTheScreenOff() {
        assertTrue(AlertBatch.dropConnections(anyFailed = true, screenOn = true))      // the repeat must not reuse a dead one
        assertTrue(AlertBatch.dropConnections(anyFailed = false, screenOn = false))    // no close 5 min later to wake the radio
        assertFalse(AlertBatch.dropConnections(anyFailed = false, screenOn = true))    // the open chart keeps using them
    }
}
