package com.coinfloat.app

import com.coinfloat.app.market.MarketSort
import com.coinfloat.app.market.MarketTicker
import com.coinfloat.app.market.PriceFormatter
import com.coinfloat.app.market.rankMarket
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.SettingsSync
import com.coinfloat.app.ui.ChartPalette
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Regression tests for edge cases found in review (1.99.33). */
class EdgeCaseTest {
    @Test
    fun `compact volume moves up a unit when rounding reaches 1000`() {
        assertEquals("1.00M", PriceFormatter.formatCompactVolume(999_999f))
        assertEquals("1.00B", PriceFormatter.formatCompactVolume(999_999_000f))
        assertEquals("1.0K", PriceFormatter.formatCompactVolume(999.96f))
        assertEquals("999.9K", PriceFormatter.formatCompactVolume(999_949f))
        assertEquals("-1.00M", PriceFormatter.formatCompactVolume(-999_999f))
    }

    @Test
    fun `tiny powers of ten keep four significant digits`() {
        assertEquals("0.00001000", PriceFormatter.formatLabelPrice(0.00001f))
        assertEquals("0.0001000", PriceFormatter.formatLabelPrice(0.0001f))
        assertEquals("0.001000", PriceFormatter.formatLabelPrice(0.001f))
    }

    @Test
    fun `a NaN change from the feed is not the top gainer`() {
        val t = listOf(
            MarketTicker("AUSDT", 1.0, Double.NaN, 1e9),
            MarketTicker("BUSDT", 1.0, 5.0, 1e9),
            MarketTicker("CUSDT", 1.0, Double.POSITIVE_INFINITY, 1e9),
            MarketTicker("DUSDT", 1.0, -3.0, 1e9)
        )
        assertEquals(listOf("BUSDT", "DUSDT"), rankMarket(t, MarketSort.GAINERS).map { it.symbol })
        assertEquals(listOf("DUSDT", "BUSDT"), rankMarket(t, MarketSort.LOSERS).map { it.symbol })
    }

    @Test
    fun `synced text opacity below the slider's 10 percent is ignored`() {
        val base = OverlaySettings(textOpacity = 0.8f)
        assertEquals(0.8f, SettingsSync.merge(base, JSONObject("""{"textOpacity":0}""")).textOpacity, 0f)
        assertEquals(0.1f, SettingsSync.merge(base, JSONObject("""{"textOpacity":0.1}""")).textOpacity, 1e-6f)
    }

    @Test
    fun `synced hidden coins keep one coin on the window and drop coins not in the list`() {
        val base = OverlaySettings()
        val all = SettingsSync.merge(base, JSONObject("""{"symbols":["BTCUSDT","ETHUSDT"],"hidden":["BTCUSDT","ETHUSDT"]}"""))
        assertEquals(setOf("ETHUSDT"), all.hiddenOverlaySymbols)
        val gone = SettingsSync.merge(base, JSONObject("""{"symbols":["SOLUSDT"],"hidden":["BTCUSDT"]}"""))
        assertEquals(emptySet<String>(), gone.hiddenOverlaySymbols)
        val tidy = SettingsSync.merge(base, JSONObject("""{"symbols":["BTCUSDT","HYPEUSDT"],"hidden":[" hypeusdt "]}"""))
        assertEquals(setOf("HYPEUSDT"), tidy.hiddenOverlaySymbols)
    }

    @Test
    fun `wrong types in a synced file keep this device's values`() {
        val base = OverlaySettings(show24hChange = false)
        assertEquals(false, SettingsSync.merge(base, JSONObject("""{"change24h":"true"}""")).show24hChange)
        assertEquals(base.symbolDisplayMode, SettingsSync.merge(base, JSONObject("""{"mode":"full"}""")).symbolDisplayMode)
    }

    @Test
    fun `price colouring and hidden coins survive a sync round trip`() {
        val s = OverlaySettings(selectedSymbols = listOf("BTCUSDT", "HYPEUSDT"), priceColorByChange = true, hiddenOverlaySymbols = setOf("HYPEUSDT"))
        val back = SettingsSync.merge(OverlaySettings(), JSONObject(SettingsSync.toJson(s).toString()))
        assertEquals(true, back.priceColorByChange)
        assertEquals(setOf("HYPEUSDT"), back.hiddenOverlaySymbols)
    }

    @Test
    fun `chart palette parsing falls back field by field`() {
        assertNull(ChartPalette.parse(null))
        assertNull(ChartPalette.parse("not json"))
        assertEquals(ChartPalette.Default, ChartPalette.parse("{}"))
        val p = ChartPalette.parse("""{"bg":"#ABCDEF","up":"#abc","name":"${"x".repeat(60)}"}""")!!
        assertEquals(androidx.compose.ui.graphics.Color(0xFFABCDEF), p.bg)
        assertNull(p.up)
        assertEquals(40, p.name.length)
    }

    @Test
    fun `a synced font size beyond the slider is ignored`() {
        val base = OverlaySettings(fontSizeSp = 12f)
        assertEquals(12f, SettingsSync.merge(base, JSONObject("""{"font":30}""")).fontSizeSp, 0f)
        assertEquals(24f, SettingsSync.merge(base, JSONObject("""{"font":24}""")).fontSizeSp, 0f)
    }
}
