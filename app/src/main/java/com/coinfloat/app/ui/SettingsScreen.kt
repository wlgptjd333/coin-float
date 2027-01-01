package com.coinfloat.app.ui

import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ShowChart
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.coinfloat.app.ui.theme.Cf
import kotlinx.coroutines.launch

private data class NavTab(val label: String, val icon: ImageVector, val activeIcon: ImageVector, val index: Int)

// The watchlist editor (TAB_SYMBOLS) is no longer a tab: home already lists the same coins with prices,
// so editing opens from there ("편집" / "종목 추가") and Back returns home.
private val TABS = listOf(
    NavTab("홈", Icons.Outlined.Home, Icons.Filled.Home, SettingsViewModel.TAB_HOME),
    NavTab("차트", Icons.AutoMirrored.Outlined.ShowChart, Icons.AutoMirrored.Outlined.ShowChart, SettingsViewModel.TAB_CHART),
    NavTab("설정", Icons.Outlined.Settings, Icons.Filled.Settings, SettingsViewModel.TAB_SETTINGS)
)

/**
 * A tab's content fades in and settles up a few dp when its tab is chosen. Only the layer moves (no layout, no
 * recomposition per frame), and the system's "remove animations" setting skips it. The chart tab has none: it is a WebView.
 */
@Composable
private fun Modifier.tabEnter(): Modifier {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) { progress.animateTo(1f, tween(140, easing = FastOutSlowInEasing)) }
    return graphicsLayer {
        alpha = progress.value
        translationY = (1f - progress.value) * 6.dp.toPx()
    }
}

/** App shell: bottom navigation (홈 · 차트 · 설정); the watchlist editor opens from home. */
@Composable
fun SettingsScreen(
    viewModel: SettingsViewModel,
    onRequestNotificationPermission: () -> Unit
) {
    val context = LocalContext.current
    val appVersion = remember {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull() ?: ""
    }
    val settings by viewModel.settings.collectAsState()
    val connectionState by viewModel.connectionState.collectAsState()
    val regionBlocked by viewModel.regionBlocked.collectAsState()
    val hasOverlayPermission by viewModel.hasOverlayPermission.collectAsState()
    val hasNotificationPermission by viewModel.hasNotificationPermission.collectAsState()
    val alertNotifReachable by viewModel.alertNotifReachable.collectAsState()
    val symbolInfoMap by viewModel.symbolInfoMap.collectAsState()
    val isServiceActive by viewModel.isServiceActive.collectAsState()
    val alertsOn by viewModel.alertsOn.collectAsState()
    val alertsCount by viewModel.alertsCount.collectAsState()
    val selectedTab by viewModel.selectedTabIndex.collectAsState()
    val activeChartSymbol by viewModel.activeChartSymbol.collectAsState()
    val pendingChartInterval by viewModel.pendingChartInterval.collectAsState()

    var isChartFullscreen by rememberSaveable { mutableStateOf(false) }
    var returnTab by rememberSaveable { mutableIntStateOf(SettingsViewModel.TAB_HOME) }
    // the chart page survives tab switches; it is torn down with the activity
    val chartWeb = remember { ChartWebHolder() }
    DisposableEffect(Unit) { onDispose { chartWeb.destroy() } }
    var infoSheet by rememberSaveable { mutableStateOf<InfoSheet?>(null) }
    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    // Fullscreen and landscape give the chart the whole window (no navigation bar).
    val isChartImmersive = selectedTab == SettingsViewModel.TAB_CHART && (isChartFullscreen || isLandscape)

    // The whole app takes the chart theme's colours (설정 → 테마): the window, the status bar and the tab bar included
    ChartTheme.load(context)                // reads the saved colours once; later calls return at once
    val pal = ChartTheme.palette
    val windowBg = pal.bg
    val navBg = pal.bg
    val barText = Cf.Text
    val barFaint = Cf.TextMuted
    val barIndicator = Cf.Selected
    val lightBars = pal.light
    val hostView = androidx.compose.ui.platform.LocalView.current
    LaunchedEffect(lightBars, windowBg, navBg) {
        val window = (context as? android.app.Activity)?.window ?: return@LaunchedEffect
        val bars = androidx.core.view.WindowCompat.getInsetsController(window, hostView)
        if (bars.isAppearanceLightStatusBars != lightBars) bars.isAppearanceLightStatusBars = lightBars
        if (bars.isAppearanceLightNavigationBars != lightBars) bars.isAppearanceLightNavigationBars = lightBars
        if (android.os.Build.VERSION.SDK_INT < 35) {
            // before Android 15 the window is not edge-to-edge: the bars have their own colour
            @Suppress("DEPRECATION")
            window.statusBarColor = windowBg.toArgb()
            @Suppress("DEPRECATION")
            window.navigationBarColor = navBg.toArgb()
        }
    }

    // the chart's 상승 / 하락 색 is the one setting; the app's own scheme only until the chart has reported its colours
    val chartPal = pal
    val upDown = remember(settings.upDownScheme, chartPal.up, chartPal.down, chartPal.light) {
        val rawUp = Color(settings.upDownScheme.up)
        val rawDown = Color(settings.upDownScheme.down)
        val fallbackUp = if (chartPal.light) lerp(rawUp, Color.Black, 0.30f) else rawUp
        val fallbackDown = if (chartPal.light) lerp(rawDown, Color.Black, 0.18f) else rawDown
        com.coinfloat.app.ui.theme.UpDownColors(
            chartPal.up ?: fallbackUp,
            chartPal.down ?: fallbackDown
        )
    }
    // Preserve scroll positions across tab switches (Home / Settings / Symbols).
    val homeScroll = rememberScrollState()
    val settingsScroll = rememberScrollState()
    val symbolsScroll = rememberScrollState()
    val floatingScroll = rememberScrollState()
    // kept here so that Back from a coin's chart returns to the same list at the same place
    val radarScroll = rememberScrollState()
    var radarList by rememberSaveable { mutableStateOf(RadarList.CROWDED) }
    val uiScope = rememberCoroutineScope()
    val cutoutHoriz = WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)
    // Registered before TradingViewChartScreen so chart sheets / immersive mode consume Back first,
    // then Back returns to Settings (if opened via 테마/계정) or Home instead of exiting the app immediately.
    fun goBack() {
        val target = if (selectedTab == SettingsViewModel.TAB_CHART || selectedTab == SettingsViewModel.TAB_FLOATING) returnTab else SettingsViewModel.TAB_HOME
        returnTab = SettingsViewModel.TAB_HOME
        viewModel.selectTab(target)
    }
    // the floating window's page opens from home and from 설정; Back returns to the one it came from
    fun openFloating(from: Int) {
        returnTab = from
        uiScope.launch { floatingScroll.scrollTo(0) }
        viewModel.selectTab(SettingsViewModel.TAB_FLOATING)
    }
    BackHandler(enabled = selectedTab != SettingsViewModel.TAB_HOME) { goBack() }
    androidx.compose.runtime.CompositionLocalProvider(com.coinfloat.app.ui.theme.LocalUpDown provides upDown) {
    Scaffold(
        containerColor = windowBg,
        bottomBar = {
            if (!isChartImmersive) {
                Column {
                Box(Modifier.fillMaxWidth().height(1.dp).background(Cf.Line))
                // A compact bar (54dp min instead of Material's 80dp): expands cleanly at large font scales.
                androidx.compose.foundation.layout.Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(navBg)
                        .windowInsetsPadding(WindowInsets.navigationBars)
                        .windowInsetsPadding(cutoutHoriz)
                        .heightIn(min = 54.dp)
                        .selectableGroup(),
                    verticalAlignment = androidx.compose.ui.Alignment.CenterVertically
                ) {
                    TABS.forEach { tab ->
                        val sel = selectedTab == tab.index ||
                            (tab.index == SettingsViewModel.TAB_HOME && (selectedTab == SettingsViewModel.TAB_SYMBOLS || selectedTab == SettingsViewModel.TAB_RADAR)) ||
                            (selectedTab == SettingsViewModel.TAB_FLOATING && tab.index == returnTab)
                        val tint by animateColorAsState(if (sel) barText else barFaint, tween(180), label = "tabTint")
                        val pill by animateColorAsState(if (sel) barIndicator else barIndicator.copy(alpha = 0f), tween(180), label = "tabPill")
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 54.dp)
                                .selectable(selected = sel, role = Role.Tab, onClick = {
                                    returnTab = SettingsViewModel.TAB_HOME
                                    viewModel.selectTab(tab.index)
                                })
                                .padding(vertical = 4.dp),
                            horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
                            verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center
                        ) {
                            Box(
                                modifier = Modifier
                                    .clip(androidx.compose.foundation.shape.RoundedCornerShape(12.dp))
                                    .background(pill)
                                    .padding(horizontal = 14.dp, vertical = 2.dp)
                            ) {
                                Icon(if (sel) tab.activeIcon else tab.icon, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
                            }
                            Text(
                                tab.label,
                                color = tint,
                                fontSize = 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(top = 2.dp)
                            )
                        }
                    }
                }
                }
            }
        }
    ) { innerPadding ->
        Box(
            Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .consumeWindowInsets(innerPadding)
                .imePadding()
        ) {
            if (selectedTab == SettingsViewModel.TAB_CHART) {
                val ticker24hMap by viewModel.ticker24hMap.collectAsState()
                val fundingInfoMap by viewModel.fundingInfoMap.collectAsState()
                TradingViewChartScreen(
                    selectedSymbols = settings.selectedSymbols,
                    activeSymbol = activeChartSymbol,
                    onSymbolSelected = viewModel::selectChartSymbol,
                    marketPrices = viewModel.marketPrices,
                    symbolInfoMap = symbolInfoMap,
                    ticker24hMap = ticker24hMap,
                    fundingInfoMap = fundingInfoMap,
                    defaultInterval = settings.defaultChartInterval,
                    onSearchSymbols = viewModel::searchSymbols,
                    onAddSymbolToWatchlist = viewModel::addChartFavorite,
                    onRemoveFromWatchlist = viewModel::removeSymbol,
                    marketTickers = viewModel.marketTickers,
                    marketFailed = viewModel.marketFailed,
                    symbolsFailed = viewModel.symbolsFailed,
                    onRefreshMarket = viewModel::refreshMarketTickers,
                    onRetryMarket = viewModel::retryMarketList,
                    onRefreshTicker = viewModel::load24hTicker,
                    onRefreshFunding = viewModel::loadFundingInfo,
                    isFullscreen = isChartFullscreen,
                    onToggleFullscreen = { isChartFullscreen = !isChartFullscreen },
                    webHolder = chartWeb,
                    pendingInterval = pendingChartInterval,
                    onIntervalShown = viewModel::chartIntervalShown,
                    onLeaveChart = ::goBack,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                // each tab keeps its own hoisted scroll position across tab switches
                val tabScroll = when (selectedTab) {
                    SettingsViewModel.TAB_SYMBOLS -> symbolsScroll
                    SettingsViewModel.TAB_SETTINGS -> settingsScroll
                    SettingsViewModel.TAB_RADAR -> radarScroll
                    SettingsViewModel.TAB_FLOATING -> floatingScroll
                    else -> homeScroll
                }
                val pinFloatingPreview = selectedTab == SettingsViewModel.TAB_FLOATING && LocalConfiguration.current.screenHeightDp >= 560
                key(selectedTab) { Box(
                    Modifier
                        .fillMaxSize()
                        .tabEnter()
                        .windowInsetsPadding(cutoutHoriz)
                        .then(if (pinFloatingPreview) Modifier else Modifier.verticalScroll(tabScroll))
                ) {
                    when (selectedTab) {
                        SettingsViewModel.TAB_SYMBOLS -> {
                            val searchQuery by viewModel.searchQuery.collectAsState()
                            val searchResults by viewModel.searchResults.collectAsState()
                            val isLoadingSymbols by viewModel.isLoadingSymbols.collectAsState()
                            SymbolsContent(
                                onBack = { viewModel.selectTab(SettingsViewModel.TAB_HOME) },
                                selectedSymbols = settings.selectedSymbols,
                                searchQuery = searchQuery,
                                searchResults = searchResults,
                                isLoadingSymbols = isLoadingSymbols,
                                symbolInfo = symbolInfoMap,
                                onSearchQueryChange = viewModel::onSearchQueryChanged,
                                onAddSymbol = viewModel::addSymbol,
                                onRemoveSymbol = viewModel::removeWatchlistSymbol,
                                onMoveTo = viewModel::moveSymbolTo
                            )
                        }
                        SettingsViewModel.TAB_RADAR -> RadarContent(
                            board = viewModel.radarBoard,
                            symbolInfo = symbolInfoMap,
                            list = radarList,
                            onList = { radarList = it },
                            onRefresh = viewModel::refreshMarketRadar,
                            onBack = ::goBack,
                            onOpenChart = { sym ->
                                returnTab = SettingsViewModel.TAB_RADAR
                                viewModel.openChart(sym)
                            }
                        )
                        SettingsViewModel.TAB_FLOATING -> FloatingContent(
                            settings = settings,
                            onBack = ::goBack,
                            onToggleSymbol = viewModel::setOnOverlay,
                            onSymbolDisplayModeChange = viewModel::updateSymbolDisplayMode,
                            onShow24hChangeChange = viewModel::updateShow24hChange,
                            onPriceColorByChangeChange = viewModel::updatePriceColorByChange,
                            onTextOutlineChange = viewModel::updateTextOutline,
                            onFontSizeChange = viewModel::updateFontSize,
                            onTextColorChange = viewModel::updateTextColor,
                            onTextOpacityChange = viewModel::updateTextOpacity,
                            onBackgroundColorChange = viewModel::updateBackgroundColor,
                            onBackgroundOpacityChange = viewModel::updateBackgroundOpacity,
                            onPaddingChange = viewModel::updatePadding,
                            onChartEnabledChange = viewModel::updateChartEnabled,
                            onChartIntervalChange = viewModel::updateChartInterval,
                            onChartSizeProfileChange = viewModel::updateChartSizeProfile,
                            onCustomChartSizeChange = viewModel::updateCustomChartSize,
                            onRefreshMsChange = viewModel::updateRefreshMs,
                            onChartRefreshMsChange = viewModel::updateChartRefreshMs,
                            onShowStabilityHelp = { infoSheet = InfoSheet.STABILITY },
                            prices = viewModel.marketPrices,
                            symbolInfo = symbolInfoMap,
                            scrollState = if (pinFloatingPreview) floatingScroll else null
                        )
                        SettingsViewModel.TAB_SETTINGS -> SettingsContent(
                            settings = settings,
                            appVersion = appVersion,
                            onOpenFloating = { openFloating(SettingsViewModel.TAB_SETTINGS) },
                            onOpenAccount = {
                                returnTab = SettingsViewModel.TAB_SETTINGS
                                viewModel.selectTab(SettingsViewModel.TAB_CHART)
                                chartWeb.openAccount()
                            },
                            onShowLicenses = { infoSheet = InfoSheet.LICENSES },
                            onShowPrivacy = { infoSheet = InfoSheet.PRIVACY },
                            themeName = pal.name,
                            onOpenTheme = {
                                returnTab = SettingsViewModel.TAB_SETTINGS
                                viewModel.selectTab(SettingsViewModel.TAB_CHART)
                                chartWeb.openTheme()
                            },
                            upDownName = pal.upDownName,
                            onOpenUpDown = {
                                returnTab = SettingsViewModel.TAB_SETTINGS
                                viewModel.selectTab(SettingsViewModel.TAB_CHART)
                                chartWeb.openTheme("updown")
                            }
                        )
                        else -> {
                            val ticker24hMap by viewModel.ticker24hMap.collectAsState()
                            HomeContent(
                                settings = settings,
                                isServiceActive = isServiceActive,
                                connectionState = connectionState,
                                regionBlocked = regionBlocked,
                                hasOverlayPermission = hasOverlayPermission,
                                hasNotificationPermission = hasNotificationPermission,
                                alertNotifReachable = alertNotifReachable,
                                prices = viewModel.marketPrices,
                                tickers = ticker24hMap,
                                symbolInfo = symbolInfoMap,
                                onStopService = viewModel::stopService,
                                onShowOverlay = viewModel::showOverlay,
                                onOpenOverlayPermission = {
                                    runCatching {
                                        context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")))
                                    }
                                },
                                onShowPermissionHelp = { infoSheet = InfoSheet.PERMISSION },
                                onRequestNotificationPermission = onRequestNotificationPermission,
                                onOpenChart = { sym ->
                                    returnTab = SettingsViewModel.TAB_HOME
                                    viewModel.openChart(sym)
                                },
                                onOpenBrief = { sym ->
                                    returnTab = SettingsViewModel.TAB_HOME
                                    viewModel.openChart(sym)
                                    chartWeb.openBrief(sym.uppercase())
                                },
                                onOpenFloating = { openFloating(SettingsViewModel.TAB_HOME) },
                                onEditSymbols = { viewModel.selectTab(SettingsViewModel.TAB_SYMBOLS) },
                                onRefreshTickers = { viewModel.refreshWatchlistTickers() },
                                sparklines = viewModel.sparklines,
                                onRefreshSparklines = { viewModel.refreshSparklines() },
                                radarItems = viewModel.radarItems,
                                onRefreshRadar = viewModel::refreshMarketRadar,
                                onOpenRadar = {
                                    uiScope.launch { radarScroll.scrollTo(0) }
                                    viewModel.selectTab(SettingsViewModel.TAB_RADAR)
                                },
                                alertsOn = alertsOn,
                                alertsCount = alertsCount,
                                onAlertsChange = viewModel::setAlertsOn,
                                onRefreshAlerts = viewModel::refreshAlerts
                            )
                        }
                    }
                } }
            }
            // a deleted watchlist coin can come back: one small pill for a quick run of deletes, gone with the tab
            val removed by viewModel.removedSymbols.collectAsState()
            LaunchedEffect(selectedTab) { if (selectedTab != SettingsViewModel.TAB_SYMBOLS) viewModel.dismissUndo() }
            UndoPill(
                removed = if (selectedTab == SettingsViewModel.TAB_SYMBOLS) removed else emptyList(),
                onUndo = viewModel::undoRemovals,
                modifier = Modifier.align(androidx.compose.ui.Alignment.BottomCenter)
            )
        }
    }

    }
    infoSheet?.let { InfoDialog(it) { infoSheet = null } }
}
