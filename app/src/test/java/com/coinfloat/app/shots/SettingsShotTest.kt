package com.coinfloat.app.shots

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.market.ConnectionState
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.KlineItem
import com.coinfloat.app.market.MarketPrice
import com.coinfloat.app.market.MarketSort
import com.coinfloat.app.market.MarketTicker
import com.coinfloat.app.market.RadarBoard
import com.coinfloat.app.market.RadarCoin
import com.coinfloat.app.market.RadarItem
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.overlay.MiniChartView
import com.coinfloat.app.overlay.OverlayView
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.ui.CandleClose
import com.coinfloat.app.ui.ChartHeader
import com.coinfloat.app.ui.ChartTheme
import com.coinfloat.app.ui.FloatingContent
import com.coinfloat.app.ui.HomeContent
import com.coinfloat.app.ui.OverlayPreview
import com.coinfloat.app.ui.RadarContent
import com.coinfloat.app.ui.RadarList
import com.coinfloat.app.ui.SettingsContent
import com.coinfloat.app.ui.SymbolPicker
import com.coinfloat.app.ui.SymbolsContent
import com.coinfloat.app.ui.components.CoinIcons
import com.coinfloat.app.ui.components.ControlBlock
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.components.Segmented
import com.coinfloat.app.ui.components.SwitchRow
import com.coinfloat.app.ui.theme.Cf
import com.coinfloat.app.ui.theme.CoinFloatTheme
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.math.BigDecimal

/** The app's own screens (home, watchlist, settings), the floating windows and the settings building blocks, dark and light, to app/build/screens/. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h900dp-xxhdpi")
class SettingsShotTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @After fun reset() = ChartTheme.update(ApplicationProvider.getApplicationContext(), Palettes.DARK)

    @Test fun dark() = shoot("settings-dark", Palettes.DARK)

    @Test fun light() = shoot("settings-light", Palettes.PAPER)

    @Test fun homeDark() = shoot("home-dark", Palettes.DARK) { Home() }

    @Test fun homeLight() = shoot("home-light", Palettes.PAPER) { Home() }

    @Test fun radarDark() = shoot("radar-dark", Palettes.DARK) { Radar(RadarList.CONTRARY) }

    @Test fun radarLight() = shoot("radar-light", Palettes.PAPER) { Radar(RadarList.STRONG) }

    @Test fun radarLarge() = shoot("radar-large", Palettes.DARK) { LargeText { Radar(RadarList.CROWDED) } }

    /** The first start: one coin, nothing loaded, no permissions. */
    @Test fun homeFirst() = shoot("home-first", Palettes.DARK) { Home(first = true) }

    @Test fun symbols() = shoot("symbols", Palettes.DARK) { Symbols("") }

    @Test fun symbolsSearch() = shoot("symbols-search", Palettes.DARK) { Symbols("sol") }

    @Test fun settingsTab() = shoot("settings-tab", Palettes.DARK) { Settings() }

    /** The floating window's page as it opens, and whole with 세부 설정 open. */
    @Test fun floatingPage() = shoot("floating-page", Palettes.DARK) { FloatingPage() }

    @Test fun floatingPageLight() = shoot("floating-page-light", Palettes.PAPER) { FloatingPage() }

    @Test
    @Config(qualifiers = "w360dp-h2700dp-xhdpi")
    fun floatingPageAll() = shoot("floating-page-all", Palettes.DARK, open = "세부 설정") { FloatingPage() }

    /** The three tabs with the phone's text set large. */
    @Test fun homeLarge() = shoot("home-large", Palettes.DARK) { LargeText { Home() } }

    @Test fun symbolsLarge() = shoot("symbols-large", Palettes.DARK) { LargeText { Symbols("") } }

    @Test
    @Config(qualifiers = "w360dp-h2700dp-xhdpi")
    fun floatingPageLarge() = shoot("floating-page-large", Palettes.DARK) { LargeText { FloatingPage() } }

    /** The chart's header line and its coin picker. */
    @Test fun picker() = shoot("picker", Palettes.DARK) { Picker(MarketSort.GAINERS.name) }

    @Test fun pickerLight() = shoot("picker-light", Palettes.PAPER) { Picker("FAV") }

    /** The floating windows themselves over a dark, a light and a see-through backdrop. */
    @Test fun floating() = shoot("floating", Palettes.DARK) { Floating() }

    private fun shoot(name: String, palette: String, open: String? = null, content: @Composable () -> Unit = { Screen() }) {
        ChartTheme.update(ApplicationProvider.getApplicationContext(), palette)
        plainLogos()
        rule.setContent { CoinFloatTheme { Column(Modifier.fillMaxSize().background(Cf.Bg)) { content() } } }
        rule.waitForIdle()
        if (open != null) {
            rule.onNodeWithText(open).performClick()
            rule.waitForIdle()
        }
        val view = rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        val bmp = Bitmap.createBitmap(view.width.coerceAtLeast(1), view.height.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bmp))
        val dir = File("build/screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val info = listOf(
        SymbolInfo("BTCUSDT", "BTCUSDT", "BTC", "USDT", "0.10", 1),
        SymbolInfo("ETHUSDT", "ETHUSDT", "ETH", "USDT", "0.01", 2),
        SymbolInfo("SOLUSDT", "SOLUSDT", "SOL", "USDT", "0.010", 2),
        SymbolInfo("1000PEPEUSDT", "1000PEPEUSDT", "1000PEPE", "USDT", "0.0000001", 7),
        SymbolInfo("HL-SOL", "SOL", "SOL", "USDC", "0.001", 3, Exchange.HYPERLIQUID),
        SymbolInfo("HL-XYZ-TSLA", "xyz:TSLA", "TSLA", "USDC", "0.01", 2, Exchange.HYPERLIQUID, "주식", "Tesla")
    ).associateBy { it.symbol }
    private val coins = listOf("BTCUSDT", "ETHUSDT", "SOLUSDT", "1000PEPEUSDT", "HL-XYZ-TSLA")
    private val prices = MutableStateFlow(
        listOf(
            Triple("BTCUSDT", "96821.2", "95200.0"), Triple("ETHUSDT", "3261.82", "3301.10"), Triple("SOLUSDT", "147.31", "140.02"),
            Triple("1000PEPEUSDT", "0.0123456", "0.0131000"), Triple("HL-XYZ-TSLA", "431.27", "431.30")
        ).associate { (s, p, o) -> s to MarketPrice(s, BigDecimal(p), 1L, BigDecimal(o)) }
    )

    private fun line(last: Float) = List(288) { i -> last * (1f + 0.02f * kotlin.math.sin((i - 287) / 40f) + 0.004f * kotlin.math.sin((i - 287) / 6f)) }

    /** Grey dots in place of the coin logos: loading them starts network threads, which abort the native graphics here. */
    private fun plainLogos() {
        val dot = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF7A8494.toInt()) }.asImageBitmap()
        val memory = CoinIcons::class.java.getDeclaredField("memory").apply { isAccessible = true }.get(CoinIcons)
        val put = memory.javaClass.methods.first { it.name == "put" && it.parameterCount == 2 }
        listOf("BTC", "ETH", "SOL", "PEPE", "TSLA", "DOGE", "XRP", "BONK", "FARTCOIN", "ONDO", "WLD", "ARB", "OP").forEach { put.invoke(memory, it, dot) }
    }

    @Composable
    private fun Home(first: Boolean = false) {
        HomeContent(
            settings = OverlaySettings(selectedSymbols = if (first) listOf("BTCUSDT") else coins),
            isServiceActive = !first,
            connectionState = if (first) ConnectionState.CONNECTING else ConnectionState.CONNECTED,
            regionBlocked = false,
            hasOverlayPermission = !first,
            hasNotificationPermission = !first,
            prices = if (first) MutableStateFlow(emptyMap()) else prices,
            tickers = emptyMap(),
            symbolInfo = if (first) emptyMap() else info,
            onStopService = {}, onShowOverlay = {}, onOpenOverlayPermission = {}, onShowPermissionHelp = {},
            onRequestNotificationPermission = {}, onOpenChart = {}, onEditSymbols = {}, onRefreshTickers = {},
            sparklines = MutableStateFlow(if (first) emptyMap() else prices.value.mapValues { line(it.value.price!!.toFloat()) }),
            radarItems = MutableStateFlow(
                if (first) emptyList() else listOf(RadarItem("DOGEUSDT", "펀딩비 높음", "+0.0850%", true), RadarItem("XRPUSDT", "BTC보다 약함", "-6.20%", false))
            ),
            alertsCount = if (first) 0 else 8
        )
    }

    @Composable
    private fun Radar(list: RadarList) {
        fun coin(name: String, change: Double, funding: Double) = RadarCoin("${name}USDT", change, change - 1.2, funding)
        val strong = listOf(
            coin("PEPE", 41.0, -0.12), coin("DOGE", 22.4, 0.031), coin("SOL", 14.9, 0.01), coin("1000BONK", 11.3, -0.021), coin("XRP", 9.0, 0.012),
            coin("ETH", 7.7, 0.01), coin("TSLA", 6.0, 0.01)
        )
        val weak = listOf(coin("FARTCOIN", -18.0, 0.044), coin("ONDO", -9.5, 0.022), coin("WLD", -6.1, 0.01), coin("ARB", -4.8, 0.01), coin("OP", -3.9, 0.01))
        val board = RadarBoard(84, 61, 22, (strong + weak).sortedByDescending { kotlin.math.abs(it.funding!!) }.take(5), strong, weak, listOf(strong[0], weak[0], strong[3]))
        Column(Modifier.verticalScroll(rememberScrollState())) {
            RadarContent(MutableStateFlow(board), emptyMap(), list, {}, {}, {}, {})
        }
    }

    @Composable
    private fun LargeText(content: @Composable () -> Unit) {
        val d = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(d.density, 1.3f), content = content)
    }

    @Composable
    private fun Picker(tab: String) {
        ChartHeader(
            symbol = "BTC", livePrice = 96821.2, formattedPrice = "96,821.2", priceColor = Cf.Text, changePercent = 1.7f, ticker24h = null, fundingInfo = null,
            tickSize = "0.10", statsExpanded = false, onToggleStats = {}, candleClose = CandleClose("15m", System.currentTimeMillis() + 500_000L),
            onSymbolClick = {}, onRotate = {}, onFullscreen = {}
        )
        val tickers = prices.value.mapValues { (s, p) ->
            MarketTicker(s, p.price!!.toDouble(), ((p.price!!.toDouble() / p.dayOpen!!.toDouble()) - 1) * 100, 1.2e9)
        }
        SymbolPicker(
            selectedSymbols = coins.take(3), currentSymbol = "BTCUSDT", symbolInfoMap = info, marketTickers = MutableStateFlow(tickers),
            marketFailed = MutableStateFlow(emptySet()), symbolsFailed = MutableStateFlow(false), onRefreshMarket = {}, onRetryMarket = {},
            tab = tab, onTab = {}, venue = "", onVenue = {}, onSearchSymbols = { emptyList() }, onAddSymbolToWatchlist = {}, onRemoveFromWatchlist = {}, onPick = {}
        )
    }

    @Composable
    private fun Symbols(query: String) {
        SymbolsContent(
            onBack = {}, selectedSymbols = coins, searchQuery = query,
            searchResults = if (query.isEmpty()) emptyList() else info.values.filter { it.baseAsset == "SOL" }, isLoadingSymbols = false,
            symbolInfo = info, onSearchQueryChange = {}, onAddSymbol = {}, onRemoveSymbol = {}, onMoveTo = { _, _ -> }
        )
    }

    @Composable
    private fun Settings() {
        SettingsContent(
            settings = OverlaySettings(selectedSymbols = coins), appVersion = "1.0.0", onOpenFloating = {}, onOpenAccount = {},
            onShowLicenses = {}, onShowPrivacy = {}, themeName = "Soft Dark", upDownName = "Green / Red"
        )
    }

    @Composable
    private fun FloatingPage() {
        FloatingContent(
            // SOL from two exchanges: the chips name the exchange
            settings = OverlaySettings(selectedSymbols = coins + "HL-SOL", hiddenOverlaySymbols = setOf("1000PEPEUSDT", "HL-XYZ-TSLA", "HL-SOL")),
            onBack = {}, onToggleSymbol = { _, _ -> }, onSymbolDisplayModeChange = {}, onShow24hChangeChange = {},
            onPriceColorByChangeChange = {}, onTextOutlineChange = {}, onFontSizeChange = {}, onTextColorChange = {}, onTextOpacityChange = {},
            onBackgroundColorChange = {}, onBackgroundOpacityChange = {}, onPaddingChange = {}, onChartEnabledChange = {}, onChartIntervalChange = {},
            onChartSizeProfileChange = {}, onCustomChartSizeChange = { _, _ -> }, onRefreshMsChange = {}, onChartRefreshMsChange = {},
            onShowStabilityHelp = {}, prices = prices, symbolInfo = info
        )
    }

    @Composable
    private fun Floating() {
        // (window background, opacity, the app behind it)
        listOf(Triple("#1E2024", 0.8f, 0xFF2B3A55), Triple("#EDEFF2", 0.95f, 0xFFF4F6FA), Triple("#1E2024", 0f, 0xFFFFFFFF)).forEach { (bg, a, behind) ->
            Row(Modifier.fillMaxWidth().background(Color(behind)).padding(10.dp)) {
                val s = OverlaySettings(selectedSymbols = coins.take(3), backgroundColorHex = bg, backgroundOpacity = a, show24hChange = true)
                AndroidView({ c -> OverlayView(c).apply { applySettings(s, info); updatePrices(prices.value, info) } })
                AndroidView({ c ->
                    MiniChartView(c, {}, {}, {}, {}).apply {
                        applyBackgroundStyle(bg, a)
                        setActiveInterval("15m")
                        setChartData(List(60) { i ->
                            val o = 96000f + 900f * kotlin.math.sin(i / 9f); val e = 96000f + 900f * kotlin.math.sin((i + 1) / 9f)
                            KlineItem(1_700_000_000_000L + i * 900_000L, o, maxOf(o, e) + 60f, minOf(o, e) - 60f, e, 10f)
                        })
                        updateHeader("BTCUSDT", BigDecimal("96821.2"), "0.10", 1.7f, true)
                    }
                }, Modifier.padding(start = 10.dp).size(if (a == 0f) 160.dp else 200.dp, if (a == 0f) 110.dp else 180.dp)) // the last one at the smallest size
            }
        }
    }

    @Composable
    private fun Screen() {
        Column(Modifier.width(360.dp).background(Cf.Bg).padding(vertical = 12.dp)) {
            // no prices yet: the preview shows the user's own coins with a dash
            OverlayPreview(OverlaySettings(selectedSymbols = listOf("BTCUSDT", "HL-HYPE")), Modifier.padding(horizontal = 16.dp))
            SectionLabel("플로팅 창")
            Group {
                SwitchRow("플로팅 창", checked = true, onCheckedChange = {}, subtitle = "코인 2개 표시 중")
                GroupDivider()
                SwitchRow("24시간 등락률", checked = false, onCheckedChange = {})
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
