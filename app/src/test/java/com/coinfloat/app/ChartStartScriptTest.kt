package com.coinfloat.app

import com.coinfloat.app.ui.ChartInterval
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ChartStartScriptTest {

    @Test
    fun theFullScreenLayoutIsSetBeforeTheSymbolLoads() {
        // before: the symbol loaded first and the full-screen call came in a separate script afterwards, so the first
        // candles were laid out under the normal top bar and the chart jumped
        val js = ChartInterval.startScript("hl-xyz-tsla", "1H", null, immersive = true)
        assertEquals(
            "window.setImmersive && window.setImmersive(true);window.loadSymbol && window.loadSymbol('HL-XYZ-TSLA','1h','');",
            js
        )
        assertTrue(js.indexOf("setImmersive") < js.indexOf("loadSymbol"))
    }

    @Test
    fun loadScriptKeepsOnlySafeCharacters() {
        assertEquals(
            "window.loadSymbol && window.loadSymbol('BTCUSDT','15m','4h');",
            ChartInterval.loadScript("btc'usdt);", "bogus", "4h")
        )
    }
}
