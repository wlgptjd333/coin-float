package com.coinfloat.app.shots

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.ui.ChartTheme
import com.coinfloat.app.ui.SettingsContent
import com.coinfloat.app.ui.SymbolsContent
import com.coinfloat.app.ui.theme.Cf
import com.coinfloat.app.ui.theme.CoinFloatTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Whole screens (settings, watchlist editor), dark and light, to app/build/screens/ for a look before release. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h2400dp-xxhdpi")
class ScreensShotTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @After fun reset() = ChartTheme.update(ApplicationProvider.getApplicationContext(), Palettes.DARK)

    @Test fun settingsDark() = shoot("screen-settings-dark", Palettes.DARK) { Settings() }
    @Test fun settingsLight() = shoot("screen-settings-light", Palettes.PAPER) { Settings() }
    @Test fun symbolsDark() = shoot("screen-symbols-dark", Palettes.DARK) { Symbols() }
    @Test fun symbolsLight() = shoot("screen-symbols-light", Palettes.PAPER) { Symbols() }

    private fun shoot(name: String, palette: String, content: @Composable () -> Unit) {
        ChartTheme.update(ApplicationProvider.getApplicationContext(), palette)
        rule.setContent { CoinFloatTheme { Box(Modifier.width(360.dp).background(Cf.Bg)) { content() } } }
        rule.waitForIdle()
        val view = rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        val bmp = Bitmap.createBitmap(view.width.coerceAtLeast(1), view.height.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bmp))
        val dir = File("build/screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val settings = OverlaySettings(selectedSymbols = listOf("BTCUSDT", "ETHUSDT", "HL-HYPE"))

    @Composable
    private fun Settings() = SettingsContent(
        settings = settings, appVersion = "1.99.99",
        onSymbolDisplayModeChange = {}, onShow24hChangeChange = {}, onPriceColorByChangeChange = {}, onTextOutlineChange = {},
        onFontSizeChange = {}, onTextColorChange = {}, onTextOpacityChange = {}, onBackgroundColorChange = {},
        onBackgroundOpacityChange = {}, onPaddingChange = {}, onChartEnabledChange = {}, onChartIntervalChange = {},
        onChartSizeProfileChange = {}, onCustomChartSizeChange = { _, _ -> }, onRefreshMsChange = {}, onChartRefreshMsChange = {},
        onShowStabilityHelp = {}, onOpenAccount = {}, onShowLicenses = {}, onShowPrivacy = {},
        themeName = "Soft Dark", upDownName = "테마 색"
    )

    @Composable
    private fun Symbols() = SymbolsContent(
        onBack = {}, overlaySymbols = listOf("BTCUSDT", "ETHUSDT"), onToggleOverlay = { _, _ -> },
        selectedSymbols = settings.selectedSymbols, searchQuery = "", searchResults = emptyList(), isLoadingSymbols = false,
        symbolInfo = emptyMap(), onSearchQueryChange = {}, onAddSymbol = {}, onRemoveSymbol = {}, onMoveTo = { _, _ -> }
    )
}
