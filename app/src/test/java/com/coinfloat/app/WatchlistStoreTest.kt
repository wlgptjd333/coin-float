package com.coinfloat.app

import androidx.datastore.preferences.core.edit
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.settings.ChartSizeProfile
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.RemovedSymbol
import com.coinfloat.app.settings.SettingsRepository
import com.coinfloat.app.settings.SymbolDisplayMode
import com.coinfloat.app.settings.UpDownScheme
import com.coinfloat.app.settings.dataStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The watchlist as it is stored (DataStore): the floating window never goes empty, a delete says where the coin stood
 * and an undo puts it back as it was. One test, because DataStore keeps one instance per process.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WatchlistStoreTest {
    private fun SettingsRepository.waitFor(what: String, ok: (OverlaySettings) -> Boolean): OverlaySettings = runBlocking {
        try { withTimeout(3_000) { settingsFlow.first(ok) } }
        catch (e: Exception) { throw AssertionError("$what: ${settingsFlow.value.selectedSymbols} hidden ${settingsFlow.value.hiddenOverlaySymbols}") }
    }

    @Test
    fun `the watchlist keeps one coin on the window, and a delete can be undone`() = runBlocking {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        ctx.dataStore.edit { it.clear() }
        val repo = SettingsRepository(ctx)
        repo.waitFor("default") { it.selectedSymbols == listOf("BTCUSDT", "ETHUSDT") }

        // a chart-only favourite stays off the window; adding it twice keeps one row
        repo.addSymbol("solusdt", onOverlay = false)
        repo.addSymbol("SOLUSDT", onOverlay = false)
        var s = repo.waitFor("added") { it.selectedSymbols == listOf("BTCUSDT", "ETHUSDT", "SOLUSDT") }
        assertEquals(listOf("BTCUSDT", "ETHUSDT"), s.overlaySymbols)

        // the last coin on the window cannot be hidden
        repo.setOnOverlay("BTCUSDT", false)
        repo.waitFor("btc hidden") { it.overlaySymbols == listOf("ETHUSDT") }
        repo.setOnOverlay("ETHUSDT", false)
        s = repo.waitFor("still eth") { true }
        assertEquals(listOf("ETHUSDT"), s.overlaySymbols)

        // deleting the only shown coin shows the first one instead; undo puts both back as they were
        val removed = repo.removeSymbol("ETHUSDT")
        assertEquals(RemovedSymbol("ETHUSDT", 1, true, "BTCUSDT"), removed)
        s = repo.waitFor("eth gone") { it.selectedSymbols == listOf("BTCUSDT", "SOLUSDT") }
        assertEquals(listOf("BTCUSDT"), s.overlaySymbols)
        repo.restoreSymbols(listOfNotNull(removed))
        s = repo.waitFor("eth back") { it.selectedSymbols == listOf("BTCUSDT", "ETHUSDT", "SOLUSDT") }
        assertEquals(listOf("ETHUSDT"), s.overlaySymbols)

        // a drag puts a coin where it was dropped, clamped to the list
        repo.moveSymbolTo("SOLUSDT", 0)
        repo.waitFor("sol first") { it.selectedSymbols == listOf("SOLUSDT", "BTCUSDT", "ETHUSDT") }
        repo.moveSymbolTo("SOLUSDT", 99)
        repo.waitFor("sol last") { it.selectedSymbols == listOf("BTCUSDT", "ETHUSDT", "SOLUSDT") }

        // one coin always stays
        repo.removeSymbol("BTCUSDT"); repo.removeSymbol("ETHUSDT")
        s = repo.waitFor("sol alone") { it.selectedSymbols == listOf("SOLUSDT") }
        assertEquals(listOf("SOLUSDT"), s.overlaySymbols)
        assertNull(repo.removeSymbol("SOLUSDT"))
        assertNull(repo.removeSymbol("NOPEUSDT"))

        // every setting on screen is stored and comes back as it was for a new start (a new repository reads the file)
        repo.addSymbol("ETHUSDT"); repo.addSymbol("HL-HYPE", onOverlay = false)
        repo.updateSymbolDisplayMode(SymbolDisplayMode.SHORT)
        repo.updateFontSize(14f)
        repo.updateTextColor("#FFAA00")
        repo.updateTextOpacity(0.8f)
        repo.updateBackgroundColor("#112233")
        repo.updateBackgroundOpacity(0.4f)
        repo.updatePadding(6)
        repo.updateOverlayPosition(120, 340)
        repo.updateServiceEnabled(true)
        repo.updateOverlayVisible(false)
        repo.updateChartEnabled(false)
        repo.updateChartInterval("1h")
        repo.updateCustomChartSize(300, 200)                 // picks 직접 (CUSTOM) as it sets the size
        repo.updateChartSizeProfile(ChartSizeProfile.LARGE)
        repo.updateUpDownScheme(UpDownScheme.RED_BLUE)
        repo.updateShow24hChange(true)
        repo.updatePriceColorByChange(true)
        repo.updateTextOutline(true)
        repo.updateRefreshMs(2_000L)
        repo.updateChartRefreshMs(1_000L)
        val want = OverlaySettings(
            selectedSymbols = listOf("SOLUSDT", "ETHUSDT", "HL-HYPE"), symbolDisplayMode = SymbolDisplayMode.SHORT, fontSizeSp = 14f,
            textColorHex = "#FFAA00", textOpacity = 0.8f, backgroundColorHex = "#112233", backgroundOpacity = 0.4f, paddingDp = 6,
            show24hChange = true, priceColorByChange = true, textOutline = true, overlayX = 120, overlayY = 340,
            isServiceEnabled = true, isOverlayVisible = false, isChartEnabled = false, defaultChartInterval = "1h",
            chartSizeProfile = ChartSizeProfile.LARGE, customChartWidthDp = 300, customChartHeightDp = 200,
            refreshMs = 2_000L, chartRefreshMs = 1_000L, upDownScheme = UpDownScheme.RED_BLUE, hiddenOverlaySymbols = setOf("HL-HYPE")
        )
        assertEquals(want, repo.waitFor("all saved") { it == want })
        assertEquals(want, SettingsRepository(ctx).waitFor("read again") { it == want })
    }
}
