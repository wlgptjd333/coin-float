package com.coinfloat.app.shots

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.ui.ChartTheme
import androidx.compose.foundation.layout.Box
import com.coinfloat.app.ui.SymbolsContent
import com.coinfloat.app.ui.SettingsContent
import com.coinfloat.app.ui.OverlayPreview
import com.coinfloat.app.ui.components.ControlBlock
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.components.Segmented
import com.coinfloat.app.ui.components.SwitchRow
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

/** The settings building blocks and the floating-window preview, dark and light, to app/build/screens/. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h900dp-xxhdpi")
class SettingsShotTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @After fun reset() = ChartTheme.update(ApplicationProvider.getApplicationContext(), Palettes.DARK)

    @Test fun dark() = shoot("settings-dark", Palettes.DARK)

    @Test fun light() = shoot("settings-light", Palettes.PAPER)

    private fun shoot(name: String, palette: String) {
        ChartTheme.update(ApplicationProvider.getApplicationContext(), palette)
        rule.setContent { CoinFloatTheme { Screen() } }
        save(name)
    }

    // whole screens, taller canvas (a third class with native graphics in the same JVM aborted on CI)
    @Config(qualifiers = "w360dp-h2000dp-xhdpi") @Test fun settingsScreenDark() = shootWith("screen-settings-dark", Palettes.DARK) { SettingsScreenShot() }
    @Config(qualifiers = "w360dp-h2000dp-xhdpi") @Test fun settingsScreenLight() = shootWith("screen-settings-light", Palettes.PAPER) { SettingsScreenShot() }
    @Test fun symbolsScreenDark() = shootWith("screen-symbols-dark", Palettes.DARK) { SymbolsScreenShot() }
    @Test fun symbolsScreenLight() = shootWith("screen-symbols-light", Palettes.PAPER) { SymbolsScreenShot() }

    private fun shootWith(name: String, palette: String, content: @Composable () -> Unit) {
        ChartTheme.update(ApplicationProvider.getApplicationContext(), palette)
        rule.setContent { CoinFloatTheme { Box(Modifier.width(360.dp).background(Cf.Bg)) { content() } } }
        save(name)
    }

    private fun save(name: String) {
        rule.waitForIdle()
        val view = rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        val bmp = Bitmap.createBitmap(view.width.coerceAtLeast(1), view.height.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bmp))
        val dir = File("build/screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val sample = OverlaySettings(selectedSymbols = listOf("BTCUSDT", "ETHUSDT", "HL-HYPE"))

    @Composable
    private fun SettingsScreenShot() = SettingsContent(
        settings = sample, appVersion = "1.99.99",
        onSymbolDisplayModeChange = {}, onShow24hChangeChange = {}, onPriceColorByChangeChange = {}, onTextOutlineChange = {},
        onFontSizeChange = {}, onTextColorChange = {}, onTextOpacityChange = {}, onBackgroundColorChange = {},
        onBackgroundOpacityChange = {}, onPaddingChange = {}, onChartEnabledChange = {}, onChartIntervalChange = {},
        onChartSizeProfileChange = {}, onCustomChartSizeChange = { _, _ -> }, onRefreshMsChange = {}, onChartRefreshMsChange = {},
        onShowStabilityHelp = {}, onOpenAccount = {}, onShowLicenses = {}, onShowPrivacy = {},
        themeName = "Soft Dark", upDownName = "테마 색"
    )

    @Composable
    private fun SymbolsScreenShot() = SymbolsContent(
        onBack = {}, overlaySymbols = listOf("BTCUSDT", "ETHUSDT"), onToggleOverlay = { _, _ -> },
        selectedSymbols = sample.selectedSymbols, searchQuery = "", searchResults = emptyList(), isLoadingSymbols = false,
        symbolInfo = emptyMap(), onSearchQueryChange = {}, onAddSymbol = {}, onRemoveSymbol = {}, onMoveTo = { _, _ -> }
    )

    @Composable
    private fun Screen() {
        Column(Modifier.width(360.dp).background(Cf.Bg).padding(vertical = 12.dp)) {
            // no prices yet: the preview shows the user's own coins with a dash
            OverlayPreview(OverlaySettings(selectedSymbols = listOf("BTCUSDT", "HL-HYPE")), Modifier.padding(horizontal = 16.dp))
            SectionLabel("시세창")
            Group {
                SwitchRow("시세창", checked = true, onCheckedChange = {}, subtitle = "코인 2개 표시 중")
                GroupDivider()
                SwitchRow("24시간 등락률 함께 표시", checked = false, onCheckedChange = {})
                GroupDivider()
                ControlBlock("창 크기") {
                    Segmented(listOf(1 to "작게", 2 to "보통", 3 to "크게", 4 to "직접"), selected = 2, onSelect = {})
                }
            }
        }
    }
}

/** The app's own auto themes (ChartPalette.SoftDark / Paper) as the page reports them. */
object Palettes {
    const val DARK = """{"bg":"#1A1E26","panel":"#232831","line":"#30363F","text":"#D6DBE3","muted":"#AFB5BC","accent":"#6E8FEF","strong":"#FFFFFF","light":false}"""
    const val PAPER = """{"bg":"#F4F1EA","panel":"#EAE6DE","line":"#D6D1C6","text":"#1C1F25","muted":"#575B62","accent":"#2F64CC","strong":"#121418","light":true}"""
}
