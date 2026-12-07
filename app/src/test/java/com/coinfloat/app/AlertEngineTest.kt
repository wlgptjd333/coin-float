package com.coinfloat.app

import com.coinfloat.app.alerts.AlertEngine
import com.coinfloat.app.alerts.AlertRule
import com.coinfloat.app.alerts.AlertTime
import com.coinfloat.app.alerts.Bar
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertEngineTest {

    private fun bars(closes: List<Double>, vols: List<Double> = closes.map { 10.0 }, buy: List<Double> = vols.map { it / 2 }) =
        closes.indices.map { i ->
            val o = if (i == 0) closes[0] else closes[i - 1]
            Bar(i * 60_000L, o, maxOf(o, closes[i]) + 0.1, minOf(o, closes[i]) - 0.1, closes[i], vols[i], buy[i])
        }

    @Test
    fun rsiMatchesWildersTextbookExample() {
        // the classic 14-period example (StockCharts): first RSI 70.53, then 66.32, 66.55, 69.41, 66.36, 57.97
        val c = doubleArrayOf(44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28,
            46.28, 46.00, 46.03, 46.41, 46.22, 45.64)
        val r = AlertEngine.rsi(c, 14)
        assertTrue(r[13].isNaN())
        val want = doubleArrayOf(70.53, 66.32, 66.55, 69.41, 66.36, 57.97)
        // the book rounds its averages to two decimals on the way, so its RSIs are off by up to ~0.1
        for (k in want.indices) assertEquals(want[k], r[14 + k], 0.15)
    }

    @Test
    fun emaIsSeededWithTheSimpleAverage() {
        val e = AlertEngine.ema(doubleArrayOf(1.0, 2.0, 3.0, 4.0, 5.0), 3)
        assertTrue(e[1].isNaN())
        assertEquals(2.0, e[2], 1e-12)
        assertEquals(3.0, e[3], 1e-12)                      // 2 + 0.5 * (4 - 2)
    }

    @Test
    fun cvdUsesTakerBuyVolume() {
        val b = bars(listOf(1.0, 1.0, 1.0), vols = listOf(10.0, 10.0, 10.0), buy = listOf(7.0, 2.0, 5.0))
        val c = AlertEngine.cvd(b)
        assertEquals(4.0, c[0], 1e-12); assertEquals(-2.0, c[1], 1e-12); assertEquals(-2.0, c[2], 1e-12)
    }

    @Test
    fun pivotNeedsBarsOnBothSides() {
        val s = doubleArrayOf(5.0, 4.0, 3.0, 1.0, 2.0, 3.0, 4.0)
        assertTrue(AlertEngine.isPivot(s, 3, 3, 3, high = false))
        assertTrue(!AlertEngine.isPivot(s, 3, 3, 4, high = false))     // not enough bars on the right yet
        assertTrue(!AlertEngine.isPivot(s, 2, 2, 2, high = false))
    }

    @Test
    fun volumeSpikeComparesWithThePreviousAverage() {
        val closes = List(22) { 100.0 }
        assertNotNull(AlertEngine.volumeSpike(bars(closes, vols = List(21) { 10.0 } + 35.0), 3.0))
        assertNull(AlertEngine.volumeSpike(bars(closes, vols = List(21) { 10.0 } + 25.0), 3.0))
    }

    @Test
    fun volumeSpikeCanBeLimitedToDirectionAndBody() {
        val flat = List(21) { 100.0 }
        val vols = List(21) { 10.0 } + 40.0
        val green = bars(flat + 101.0, vols = vols)             // body 1%
        val red = bars(flat + 99.0, vols = vols)
        assertEquals(1, AlertEngine.volumeSpike(green, 3.0)!!.dir)
        assertEquals(-1, AlertEngine.volumeSpike(red, 3.0)!!.dir)
        assertNull(AlertEngine.volumeSpike(green, 3.0, up = false, down = true))
        assertNull(AlertEngine.volumeSpike(red, 3.0, up = true, down = false))
        assertNotNull(AlertEngine.volumeSpike(green, 3.0, minBody = 0.5))
        assertNull(AlertEngine.volumeSpike(green, 3.0, minBody = 2.0))
        // the average length matters: the last 10 candles averaged 10, the last 20 averaged 5.5
        val ramp = bars(flat + 100.0, vols = List(11) { 1.0 } + List(10) { 10.0 } + 30.0)
        assertNotNull(AlertEngine.volumeSpike(ramp, 3.0, len = 10))
        assertNull(AlertEngine.volumeSpike(ramp, 5.5, len = 20))
        assertNotNull(AlertEngine.volumeSpike(ramp, 5.0, len = 20))
    }

    @Test
    fun breakoutFiresOnTheFirstCloseBeyondTheRange() {
        val flat = List(21) { 100.0 }
        assertNotNull(AlertEngine.breakout(bars(flat + 102.0), 20, up = true, down = false))
        assertNull(AlertEngine.breakout(bars(flat + 102.0 + 103.0), 20, up = true, down = false))    // already above
        val down = AlertEngine.breakout(bars(flat + 97.0), 20, up = false, down = true)
        assertNotNull(down); assertTrue(down!!.title.contains("저점"))
    }

    @Test
    fun lineCrossFollowsASlopedLine() {
        // line from (0, 100) to (10 min, 110): 1 per minute
        val b = bars(listOf(100.0, 101.0, 101.5, 104.5))
        val s = AlertEngine.lineCross(b, 0L, 100.0, 600_000L, 110.0, 60_000L, up = true, down = true, label = "추세선")
        assertNotNull(s)                                       // 101.5 <= 103 before, 104.5 > 104 now
        val h = AlertEngine.lineCross(bars(listOf(100.0, 99.0, 98.0)), 0L, 98.5, 0L, 98.5, 60_000L, up = true, down = true, label = "98.5")
        assertTrue(h!!.title.contains("하향"))
    }

    @Test
    fun regularBullishRsiDivergence() {
        // a fast drop to a low, a bounce, a slow drift to a lower low (weaker selling), then a recovery
        val c = ArrayList<Double>()
        var p = 100.0
        repeat(30) { p += if (it % 2 == 0) 0.4 else -0.4; c += p }
        repeat(8) { p -= 3.0; c += p }                 // low A
        repeat(8) { p += 2.0; c += p }
        repeat(20) { p -= 0.9; c += p }                // lower low B (74 < 76), gentler
        repeat(6) { p += 1.5; c += p }
        val b = bars(c)
        var bull = 0; var bear = 0
        for (n in 45..b.size) {
            val s = AlertEngine.divergence(b.subList(0, n), AlertEngine.Source.RSI, regular = true, hidden = false, bull = true, bear = true)
            if (s != null) {
                // the signal belongs to the candle that just closed (that is when the notification goes out), and points back at the pivot
                assertEquals(b[n - 1].openTime, s.candleTime)
                assertTrue(s.refTime in 1 until s.candleTime)
                assertEquals(if (s.title.contains("상승")) 1 else -1, s.dir)
            }
            if (s != null && s.title.contains("상승")) bull++
            if (s != null && s.title.contains("하락")) bear++
        }
        assertTrue("bullish divergence expected", bull >= 1)
        assertEquals(0, bear)
    }

    @Test
    fun rsiLevelCrossFiresOnceOnTheCrossingCandle() {
        val c = ArrayList<Double>(); var p = 100.0
        repeat(30) { p -= 0.5; c += p }                       // a long fall: RSI deep below 30
        repeat(6) { p += 1.5; c += p }                        // a strong bounce lifts it through 30
        val b = bars(c)
        var hits = 0
        for (n in 20..b.size) if (AlertEngine.indicatorCross(b.subList(0, n), "rsi", up = true, down = false, len = 14, lvl = 30.0) != null) hits++
        assertEquals(1, hits)
    }

    @Test
    fun goldenAndDeadCross() {
        val c = ArrayList<Double>(); var p = 100.0
        repeat(40) { p -= 0.3; c += p }
        repeat(40) { p += 0.6; c += p }
        val b = bars(c)
        var golden = 0; var dead = 0
        for (n in 30..b.size) {
            val s = AlertEngine.indicatorCross(b.subList(0, n), "mama", up = true, down = true, len = 5, len2 = 20, useEma = false) ?: continue
            if (s.marker == "골든") golden++ else dead++
        }
        assertEquals(1, golden); assertEquals(0, dead)
    }

    @Test
    fun priceAcrossMaAndBollinger() {
        val flat = List(30) { 100.0 + if (it % 2 == 0) 0.2 else -0.2 }
        val up = bars(flat + 103.0)
        assertNotNull(AlertEngine.indicatorCross(up, "pma", up = true, down = false, len = 20, useEma = false))
        assertNotNull(AlertEngine.indicatorCross(up, "bb", up = true, down = false, len = 20, bbm = 2.0))
        assertNull(AlertEngine.indicatorCross(bars(flat + 100.1), "bb", up = true, down = true, len = 20, bbm = 2.0))
    }

    @Test
    fun macdCrossesItsSignal() {
        val c = ArrayList<Double>(); var p = 100.0
        repeat(60) { p -= 0.4; c += p }
        repeat(30) { p += 1.0; c += p }
        val b = bars(c)
        var hits = 0
        for (n in 40..b.size) if (AlertEngine.indicatorCross(b.subList(0, n), "macd", up = true, down = false) != null) hits++
        assertEquals(1, hits)
    }

    @Test
    fun weeklyCandlesOpenOnMonday() {
        val wed = 1_791_936_000_000L                         // 2026-10-14 (Wednesday) 00:00 UTC
        val open = AlertTime.currentOpen("1w", wed)
        assertEquals(1_791_763_200_000L, open)               // Monday 2026-10-12 00:00 UTC
        assertEquals(open + 604_800_000L, AlertTime.nextClose("1w", wed))
        assertEquals(wed - 900_000L, AlertTime.lastClosedOpen("15m", wed))
    }

    @Test
    fun malformedRulesAreDropped() {
        assertNull(AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"btc usdt","interval":"15m","kind":"vol"}""")))
        assertNull(AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"3d","kind":"vol"}""")))
        assertNull(AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"15m","kind":"line","p1":0}""")))
        val r = AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"btcusdt","interval":"15m","kind":"vol","mult":999}"""))
        assertEquals("BTCUSDT", r!!.symbol)
        assertEquals(50.0, r.mult, 0.0)
        assertEquals(20, r.vlen)                                   // rules saved before 1.28 have no average length
        val v = AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"15m","kind":"vol","vlen":1,"minBody":99}"""))!!
        assertEquals(5, v.vlen); assertEquals(10.0, v.minBody, 0.0)
    }

    @Test
    fun liveFlagIsKeptExceptForDivergences() {
        val v = AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"1m","kind":"vol","live":true}"""))!!
        assertTrue(v.live)
        assertTrue(AlertRule.fromJson(v.toJson())!!.live)
        // a divergence needs its pivot confirmed by closed candles: it can never be real-time
        val d = AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"1m","kind":"div","live":true}"""))!!
        assertTrue(!d.live)
        // rules saved before real-time alerts existed stay close-based
        assertTrue(!AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"1m","kind":"vol"}"""))!!.live)
    }

    @Test
    fun liveVolumeSpikeFiresOnTheFormingCandleWithTheCloseKey() {
        // 20 closed candles of 10, then a forming one that has already traded 45: 4.5x before it closes
        val closed = bars(List(21) { 100.0 + it * 0.01 })
        val forming = Bar(21 * 60_000L, 100.2, 100.9, 100.1, 100.8, 45.0, 30.0)
        val live = AlertEngine.volumeSpike(closed + forming, 4.0, 20, minBody = 0.2)
        assertNotNull(live)
        assertEquals(forming.openTime, live!!.candleTime)
        // the same candle checked again at its close gives the same key, so it is not notified twice
        val atClose = AlertEngine.volumeSpike(closed + forming.copy(volume = 60.0, close = 101.0), 4.0, 20, minBody = 0.2)
        assertEquals(live.key, atClose!!.key)
        // not there yet: no signal
        assertNull(AlertEngine.volumeSpike(closed + forming.copy(volume = 30.0), 4.0, 20, minBody = 0.2))
    }

    @Test
    fun exhaustionNeedsANewLowClimaxVolumeAndAWick() {
        // 20 quiet candles around 100, then a flush to 98 on 10x volume that closes at 99.2 (60 % back off the low)
        val quiet = bars(List(21) { 100.0 + (it % 2) * 0.05 })
        val flush = Bar(21 * 60_000L, 100.0, 100.05, 98.0, 99.2, 100.0, 40.0)
        val s = AlertEngine.exhaustion(quiet + flush, 8.0, 0.4, 0.4, low = true, high = true)
        assertNotNull(s)
        assertEquals(1, s!!.dir)                                     // a flush that was absorbed: a bounce candidate
        // the notification names the pullback zone: half and three quarters of the way back from the close (99.2) to the low (98)
        assertTrue(s.detail, s.detail.contains("98.6 ~ 98.3"))
        assertTrue(s.detail, s.detail.contains("꼬리 끝 98"))
        // closed at the low: still falling, no signal (the knife is still dropping)
        assertNull(AlertEngine.exhaustion(quiet + flush.copy(close = 98.1), 8.0, 0.4, 0.4, low = true, high = true))
        // not enough volume
        assertNull(AlertEngine.exhaustion(quiet + flush.copy(volume = 50.0), 8.0, 0.4, 0.4, low = true, high = true))
        // lows only: a blow-off top is ignored
        val pop = Bar(21 * 60_000L, 100.0, 102.0, 99.95, 100.6, 100.0, 60.0)
        assertNull(AlertEngine.exhaustion(quiet + pop, 8.0, 0.4, 0.4, low = true, high = false))
        assertEquals(-1, AlertEngine.exhaustion(quiet + pop, 8.0, 0.4, 0.4, low = false, high = true)!!.dir)
    }

    @Test
    fun lineCrossLogUsesGeometricInterpolation() {
        // (0, 100) -> (2 min, 400): at t = 1 min (close of bar 0, openTime=0 + 60s), linear is 250, log is 200
        // bar[0] closes at t=1m (60_000L), bar[1] closes at t=2m (120_000L) where both linear (400) and log (400) agree
        // So test at t=1m -> t=2m using (0, 100) -> (4 min, 1600):
        // At t=1m: log=200, linear=475; at t=2m: log=400, linear=850
        val bLog = bars(listOf(190.0, 410.0)) // bar[0] closes at 1m (190 <= 200), bar[1] closes at 2m (410 > 400)
        assertNotNull(AlertEngine.lineCross(bLog, 0L, 100.0, 240_000L, 1600.0, 60_000L, up = true, down = true, label = "추세선", log = true))
        assertNull(AlertEngine.lineCross(bLog, 0L, 100.0, 240_000L, 1600.0, 60_000L, up = true, down = true, label = "추세선", log = false))

        val bLin = bars(listOf(460.0, 860.0)) // bar[0] closes at 1m (460 <= 475), bar[1] closes at 2m (860 > 850)
        assertNotNull(AlertEngine.lineCross(bLin, 0L, 100.0, 240_000L, 1600.0, 60_000L, up = true, down = true, label = "추세선", log = false))
        assertNull(AlertEngine.lineCross(bLin, 0L, 100.0, 240_000L, 1600.0, 60_000L, up = true, down = true, label = "추세선", log = true))
    }

    @Test
    fun alertRuleRoundTripsLogFlag() {
        val lineLog = AlertRule.fromJson(JSONObject("""{"id":"a","symbol":"BTCUSDT","interval":"4h","kind":"line","t1":1000,"p1":100.0,"t2":2000,"p2":200.0,"log":true}"""))!!
        assertTrue(lineLog.log)
        assertTrue(AlertRule.fromJson(lineLog.toJson())!!.log)

        val legacy = AlertRule.fromJson(JSONObject("""{"id":"b","symbol":"BTCUSDT","interval":"4h","kind":"line","t1":1000,"p1":100.0,"t2":2000,"p2":200.0}"""))!!
        assertTrue(!legacy.log)

        val nonLine = AlertRule.fromJson(JSONObject("""{"id":"c","symbol":"BTCUSDT","interval":"4h","kind":"vol","log":true}"""))!!
        assertTrue(!nonLine.log)
    }

    @Test
    fun liveDetailTalksAboutThePriceNow() {
        assertEquals("상단 101 위에서 거래 중", com.coinfloat.app.alerts.LiveAlertMonitor.liveDetail("상단 101 위에서 마감"))
    }

    @Test
    fun breakoutAndLineCrossRespectEma200Filter() {
        // Long-term downtrend dropping from 200 to ~101 so EMA(200) is well above ~149 while 115 clears 20-bar high (~109.7)
        val downTrend = List(220) { 200.0 - it * 0.45 }
        val brkBars = bars(downTrend + listOf(102.0, 102.0, 115.0))
        // Without emaFilter: 20-bar breakout fires; with emaFilter: blocked because 115 < EMA200
        assertNotNull(AlertEngine.breakout(brkBars, 20, up = true, down = false, emaFilter = false))
        assertNull(AlertEngine.breakout(brkBars, 20, up = true, down = false, emaFilter = true))

        // Horizontal line cross up at 103 in same downtrend: blocked by emaFilter, allowed without
        assertNotNull(AlertEngine.lineCross(brkBars, 0L, 103.0, 0L, 103.0, 60_000L, up = true, down = false, label = "선", emaFilter = false))
        assertNull(AlertEngine.lineCross(brkBars, 0L, 103.0, 0L, 103.0, 60_000L, up = true, down = false, label = "선", emaFilter = true))
    }

    @Test
    fun bbsqDetectsSqueezeBreakoutWithVolumeAndRoundTripsEmaFilter() {
        // Wide volatility first 90 bars, then tight squeeze near 100 (bottom <= 15% BB width), then high-volume breakout
        val head = List(90) { 100.0 + if (it % 2 == 0) 5.0 else -5.0 }
        val tight = List(30) { 100.0 + if (it % 2 == 0) 0.1 else -0.1 }
        val baseBars = bars(head + tight)
        val pop = Bar(baseBars.size * 60_000L, 100.0, 103.5, 100.0, 103.0, 25.0, 15.0)
        val sig = AlertEngine.indicatorCross(baseBars + pop, "bbsq", up = true, down = false, len = 20, bbm = 2.0)
        assertNotNull(sig)
        assertEquals(1, sig!!.dir)

        val rule = AlertRule.fromJson(JSONObject("""{"id":"r1","symbol":"BTCUSDT","interval":"4h","kind":"brk","len":50,"emaFilter":true}"""))!!
        assertTrue(rule.emaFilter)
        assertTrue(AlertRule.fromJson(rule.toJson())!!.emaFilter)
    }
}
