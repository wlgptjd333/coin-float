package com.coinfloat.app

import com.coinfloat.app.alerts.AlertRule
import com.coinfloat.app.alerts.AlertRunner
import com.coinfloat.app.alerts.Bar
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import kotlin.math.max
import kotlin.math.min

/** The app's alerts and the browser's (alerts.js) fire on the same candles with the same words: tools/jstest/alertparity.test.js. */
class AlertParityTest {
    private fun candles(seed: Long, start: Double, step: Double): List<Bar> {
        var x = seed
        fun rnd(): Double { x = (x * 48271L) % 2147483647L; return x / 2147483647.0 }
        var p = start
        return List(420) { i ->
            val amp = start * step * (if (i % 90 < 55) 0.25 else 1.6)
            val o = p
            val c = o + (rnd() - 0.5) * 2 * amp + (if (i % 180 < 90) 1 else -1) * amp * 0.12
            var h = max(o, c) + rnd() * amp * 0.6
            var l = min(o, c) - rnd() * amp * 0.6
            if (rnd() < 0.06) { if (rnd() < 0.5) l = l - amp * 4 else h = h + amp * 4 }
            var v = 100 + rnd() * 100
            if (rnd() < 0.12) v = v * (2 + rnd() * 5)
            p = c
            Bar(i * 3_600_000L, o, h, l, c, v, v * (0.3 + rnd() * 0.4))
        }
    }

    @Test fun firesLikeTheBrowser() {
        val dir = listOf("../tools/jstest/fixtures", "tools/jstest/fixtures").map(::File).first { it.isDirectory }
        val rules = JSONArray(File(dir, "alert-rules.json").readText())
        val series = listOf(Triple(11L, 60000.0, 0.004), Triple(222L, 3.2, 0.006), Triple(3333L, 0.0123, 0.008), Triple(44444L, 0.00000812, 0.01))
        val out = ArrayList<String>()
        series.forEachIndexed { si, s ->
            val bars = candles(s.first, s.second, s.third)
            for (ri in 0 until rules.length()) {
                var r = AlertRule.fromJson(rules.getJSONObject(ri))!!
                if (r.kind == "line") r = r.copy(p1 = s.second * r.p1, p2 = s.second * r.p2)
                for (n in 2..bars.size) {
                    val g = AlertRunner.evaluate(r, bars.subList(0, n)) ?: continue
                    out += listOf(si, ri, n - 1, g.key, g.title, g.brief, g.dir).joinToString("|")
                }
            }
        }
        val want = File(dir, "alert-signals.txt").readLines().filter { it.isNotEmpty() }
        want.zip(out).forEach { (w, g) -> assertEquals(w, g) }
        assertEquals(want.size, out.size)
    }
}
