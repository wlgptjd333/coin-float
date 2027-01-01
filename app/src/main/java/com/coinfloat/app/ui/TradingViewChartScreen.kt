package com.coinfloat.app.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.MarketSort
import com.coinfloat.app.market.MarketTicker
import com.coinfloat.app.market.rankMarket
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.ScreenRotation
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.SearchField
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.SideEffect
import com.coinfloat.app.market.dayChangePercent
import com.coinfloat.app.market.shownPercent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.repeatOnLifecycle
import com.coinfloat.app.market.FundingInfo
import com.coinfloat.app.market.MarketPrice
import com.coinfloat.app.market.PriceFormatter
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.Ticker24h
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import androidx.compose.runtime.rememberCoroutineScope
import java.math.BigDecimal
import java.util.Locale

// Colours of the chart page's theme (ChartTheme, state: reading them in a composable recomposes it on a theme change)
private val ChartBg: Color get() = ChartTheme.palette.bg
private val PanelBg: Color get() = ChartTheme.palette.bg      // same as the chart page: header and chart read as one surface
private val LineColor: Color get() = ChartTheme.palette.line
private val MutedText: Color get() = ChartTheme.palette.muted
private val MainText: Color get() = ChartTheme.palette.text
private val StrongText: Color get() = ChartTheme.palette.strong
private val AccentColor: Color get() = ChartTheme.palette.accent

private const val CHART_PAGE_URL = "file:///android_asset/chart.html"
private const val TICKER_REFRESH_MS = 30_000L
// with the stats row folded, the 24 h snapshot waits this long for the live stream to bring the 24 h change first
private const val TICKER_SETTLE_MS = 2_000L

/**
 * In-app chart. The chart itself (candles, indicators, drawing tools, order-flow layers) is chart.html, built on the
 * open-source lightweight-charts engine; this screen only adds a one-line live-price header and the symbol picker.
 */
@Composable
fun TradingViewChartScreen(
    selectedSymbols: List<String>,
    activeSymbol: String,
    onSymbolSelected: (String) -> Unit,
    marketPrices: StateFlow<Map<String, MarketPrice>> = MutableStateFlow(emptyMap()),
    symbolInfoMap: Map<String, SymbolInfo> = emptyMap(),
    ticker24hMap: Map<String, Ticker24h> = emptyMap(),
    fundingInfoMap: Map<String, FundingInfo> = emptyMap(),
    defaultInterval: String = "15m",
    onSearchSymbols: (String) -> List<SymbolInfo> = { emptyList() },
    onAddSymbolToWatchlist: (String) -> Unit = {},
    onRemoveFromWatchlist: (String) -> Unit = {},
    marketTickers: StateFlow<Map<String, MarketTicker>> = MutableStateFlow(emptyMap()),
    marketFailed: StateFlow<Set<Exchange>> = MutableStateFlow(emptySet()),
    symbolsFailed: StateFlow<Boolean> = MutableStateFlow(false),
    onRefreshMarket: () -> Unit = {},
    onRetryMarket: () -> Unit = {},
    onRefreshTicker: (String) -> Unit = {},
    onRefreshFunding: (String) -> Unit = {},
    isFullscreen: Boolean = false,
    onToggleFullscreen: () -> Unit = {},
    webHolder: ChartWebHolder,
    pendingInterval: String? = null,
    onIntervalShown: () -> Unit = {},
    onLeaveChart: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    // Landscape is always a full-bleed chart, like exchange apps: the page itself shows symbol and price in its toolbar.
    val immersive = isFullscreen || isLandscape

    val currentSymbol = activeSymbol.ifBlank { selectedSymbols.firstOrNull() ?: "BTCUSDT" }.uppercase()
    val tickSize = symbolInfoMap[currentSymbol]?.tickSize
    val chartInterval = remember(defaultInterval) { ChartInterval.normalize(defaultInterval) }

    // --- 24h change always; the funding details only while the stats row is open ------------------------------------
    var statsExpanded by rememberSaveable { mutableStateOf(false) }
    val ticker24h = ticker24hMap[currentSymbol]
    val fundingInfo = fundingInfoMap[currentSymbol]
    val refreshTicker by rememberUpdatedState(onRefreshTicker)
    val refreshFunding by rememberUpdatedState(onRefreshFunding)
    LaunchedEffect(currentSymbol, statsExpanded, immersive, lifecycleOwner) {
        // Full screen and sideways hide this header (the page shows its own 24 h figures): no requests for it then.
        // The open stats row is remembered, so it used to keep asking for ticker and funding every 30 s.
        if (immersive) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // The header's 24h change is live from the stream; the REST stats only matter while the row is open, and
            // otherwise only while the stream has not brought the 24 h open. Asked at once on every symbol switch,
            // they were a request per coin passed while flicking through the picker, none of them shown.
            if (!statsExpanded) delay(TICKER_SETTLE_MS)
            while (true) {
                if (com.coinfloat.app.market.MarketDataRepository.dayStatsWanted(statsExpanded, marketPrices.value[currentSymbol])) {
                    refreshTicker(currentSymbol)
                }
                if (statsExpanded) refreshFunding(currentSymbol)
                delay(if (statsExpanded) TICKER_REFRESH_MS else 300_000L)
            }
        }
    }

    val webViewHolder = webHolder

    // The page hears of a new network at once instead of when its connections time out.
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            com.coinfloat.app.market.AppNetwork.changes.collect { change ->
                val view = webViewHolder.view ?: return@collect
                when (change) {
                    com.coinfloat.app.market.AppNetwork.Change.DOWN -> view.setNetworkAvailable(false)
                    com.coinfloat.app.market.AppNetwork.Change.UP -> {
                        view.setNetworkAvailable(true)
                        view.evaluateJavascript("window.netChanged && window.netChanged();", null)
                    }
                    com.coinfloat.app.market.AppNetwork.Change.SWITCHED ->
                        view.evaluateJavascript("window.netChanged && window.netChanged();", null)
                }
            }
        }
    }

    // The page stops its sockets/timers (and the WebView itself is frozen) when the activity actually backgrounds
    // (ON_STOP), not on transient ON_PAUSE dialogs like Google Sign-In, the Share Sheet, or the File Picker.
    DisposableEffect(lifecycleOwner) {
        var stopped = false
        val observer = LifecycleEventObserver { source, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    stopped = true
                    webViewHolder.view?.let { view ->
                        view.evaluateJavascript("window.setActive && window.setActive(false);") {
                            if (!source.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                                view.onPause()
                                view.pauseTimers()
                            }
                        }
                    }
                }
                Lifecycle.Event.ON_START -> {
                    if (stopped) {
                        stopped = false
                        webViewHolder.view?.let { view ->
                            view.onResume()
                            view.resumeTimers()
                            view.syncNetworkState()
                            view.evaluateJavascript("window.setActive && window.setActive(true);", null)
                        }
                    }
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            // Leaving the chart gives rotation back to the system.
            (context as? Activity)?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }

    // Hide the system bars while the chart is immersive.
    val hostView = LocalView.current
    DisposableEffect(immersive) {
        val window = (context as? Activity)?.window
        val controller = window?.let { WindowCompat.getInsetsController(it, hostView) }
        if (immersive && controller != null) {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        }
        onDispose { controller?.show(WindowInsetsCompat.Type.systemBars()) }
    }

    var showSearchSheet by remember { mutableStateOf(false) }
    // the picker opens where it was left (favorites or a ranking, and the venue)
    var pickerTab by rememberSaveable { mutableStateOf(PICKER_FAVORITES) }
    var pickerVenue by rememberSaveable { mutableStateOf("") }

    // Read live state when called: the page keeps the first callback it was given (Compose memoizes the function
    // reference), so values captured from an older composition sent ✕ back into landscape instead of out of it.
    val fullscreenNow by rememberUpdatedState(isFullscreen)
    val toggleFullscreenNow by rememberUpdatedState(onToggleFullscreen)
    fun toggleOrientation() {
        val activity = context as? Activity ?: return
        val landscapeNow = activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        activity.requestedOrientation = if (landscapeNow) {
            if (activity.requestedOrientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE) {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            } else {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            }
        } else {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
    }
    fun leaveImmersive() {
        val activity = context as? Activity
        val landscapeNow = activity?.resources?.configuration?.orientation == Configuration.ORIENTATION_LANDSCAPE
        if (fullscreenNow) toggleFullscreenNow()
        if (landscapeNow) toggleOrientation()
    }

    BackHandler(enabled = immersive) { leaveImmersive() }
    // Registered last so it wins: Back first closes what is open inside the chart page.
    BackHandler(enabled = webViewHolder.canGoBack) {
        webViewHolder.view?.evaluateJavascript("window.cfBack && window.cfBack();", null)
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ChartBg)
    ) {
        if (!immersive) {
            LiveChartHeader(
                symbol = currentSymbol,
                title = com.coinfloat.app.market.displaySymbol(currentSymbol, symbolInfoMap[currentSymbol]),
                marketPrices = marketPrices,
                ticker24h = ticker24h,
                fundingInfo = fundingInfo,
                tickSize = tickSize,
                statsExpanded = statsExpanded,
                onToggleStats = { statsExpanded = !statsExpanded },
                webHolder = webViewHolder,
                onSymbolClick = { showSearchSheet = true },
                onRotate = ::toggleOrientation,
                onFullscreen = onToggleFullscreen
            )
        }

        ChartWebView(
            symbol = currentSymbol,
            defaultInterval = chartInterval,
            immersive = immersive,
            holder = webViewHolder,
            pendingInterval = pendingInterval,
            onIntervalShown = onIntervalShown,
            onOpenSymbolSearch = { showSearchSheet = true },
            onExitImmersive = ::leaveImmersive,
            onBackState = { webViewHolder.canGoBack = it },
            onLeaveChart = onLeaveChart,
            onPickSymbol = onSymbolSelected,
            // Full screen sideways: keep the page (its ✕ and buttons at the edges) clear of the camera cutout
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .then(if (immersive) Modifier.windowInsetsPadding(WindowInsets.displayCutout) else Modifier)
        )
    }

    if (showSearchSheet) {
        SymbolSearchSheet(
            selectedSymbols = selectedSymbols,
            currentSymbol = currentSymbol,
            symbolInfoMap = symbolInfoMap,
            marketTickers = marketTickers,
            marketFailed = marketFailed,
            symbolsFailed = symbolsFailed,
            onRefreshMarket = onRefreshMarket,
            onRetryMarket = onRetryMarket,
            tab = pickerTab,
            onTab = { pickerTab = it },
            venue = pickerVenue,
            onVenue = { pickerVenue = it },
            onSearchSymbols = onSearchSymbols,
            onAddSymbolToWatchlist = onAddSymbolToWatchlist,
            onRemoveFromWatchlist = onRemoveFromWatchlist,
            onSelect = onSymbolSelected,
            onDismiss = { showSearchSheet = false }
        )
    }
}

private fun StateFlow<Map<String, MarketPrice>>.peekPrice(symbol: String): MarketPrice? = value[symbol]

// The live price and candle close are collected here, so ticks recompose only the header, never the chart screen or WebView.
@Composable
private fun LiveChartHeader(
    symbol: String,
    title: String,
    marketPrices: StateFlow<Map<String, MarketPrice>>,
    ticker24h: Ticker24h?,
    fundingInfo: FundingInfo?,
    tickSize: String?,
    statsExpanded: Boolean,
    onToggleStats: () -> Unit,
    webHolder: ChartWebHolder,
    onSymbolClick: () -> Unit,
    onRotate: () -> Unit,
    onFullscreen: () -> Unit
) {
    // Collected only while the app is on screen (STARTED). collectAsState kept collecting behind other apps (the
    // floating window's use case), and that kept the view model's sampled price flow subscribed: its 250 ms ticker
    // woke the app several times a second for a header nobody could see. key(): a new coin starts from its own price.
    val lifecycleOwner = LocalLifecycleOwner.current
    val marketPrice by key(symbol, marketPrices) {
        produceState(initialValue = marketPrices.peekPrice(symbol), symbol, marketPrices, lifecycleOwner) {
            lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                marketPrices.map { it[symbol] }.distinctUntilChanged().collect { value = it }
            }
        }
    }
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val currentPrice = marketPrice?.price
    val liveChange = marketPrice?.dayChangePercent() ?: ticker24h?.priceChangePercent
    val formattedPrice = PriceFormatter.formatPrice(currentPrice, tickSize)

    val tickTracker = remember(symbol, StrongText, updown) {
        object {
            var lastPrice: BigDecimal? = null
            var color: Color = StrongText
        }
    }
    val priceColor = if (currentPrice != null && currentPrice.signum() > 0) {
        val prev = tickTracker.lastPrice
        when {
            prev == null -> tickTracker.color
            currentPrice > prev -> updown.up
            currentPrice < prev -> updown.down
            else -> tickTracker.color
        }
    } else tickTracker.color
    SideEffect {
        if (currentPrice != null && currentPrice.signum() > 0) {
            tickTracker.color = priceColor
            tickTracker.lastPrice = currentPrice
        }
    }
    // The color switches at once, like the floating window. A fade here ran ~14 animation frames a second (the price
    // flips direction several times a second), and every one of them redrew the whole window, the chart WebView included.
    ChartHeader(
        symbol = title,
        livePrice = currentPrice?.toDouble(),
        formattedPrice = formattedPrice,
        priceColor = priceColor,
        changePercent = liveChange,
        ticker24h = ticker24h,
        fundingInfo = fundingInfo,
        tickSize = tickSize,
        statsExpanded = statsExpanded,
        onToggleStats = onToggleStats,
        candleClose = webHolder.candleClose,
        onSymbolClick = onSymbolClick,
        onRotate = onRotate,
        onFullscreen = onFullscreen
    )
}

// ---------------------------------------------------------------------------------------------------
// Header: one line (symbol, price, 24h change); the stats row is folded away until asked for
// ---------------------------------------------------------------------------------------------------

@Composable
internal fun ChartHeader(
    symbol: String,
    livePrice: Double? = null,
    formattedPrice: String,
    priceColor: Color,
    changePercent: Float?,
    ticker24h: Ticker24h?,
    fundingInfo: FundingInfo?,
    tickSize: String?,
    statsExpanded: Boolean,
    onToggleStats: () -> Unit,
    candleClose: CandleClose? = null,
    onSymbolClick: () -> Unit,
    onRotate: () -> Unit,
    onFullscreen: () -> Unit
) {
    // The one-line header is dense by design; a large system font scale would truncate the symbol.
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = minOf(density.fontScale, 1.0f))) {
        ChartHeaderContent(symbol, livePrice, formattedPrice, priceColor, changePercent, ticker24h, fundingInfo, tickSize, statsExpanded, onToggleStats, candleClose, onSymbolClick, onRotate, onFullscreen)
    }
}

@Composable
private fun ChartHeaderContent(
    symbol: String,
    livePrice: Double?,
    formattedPrice: String,
    priceColor: Color,
    changePercent: Float?,
    ticker24h: Ticker24h?,
    fundingInfo: FundingInfo?,
    tickSize: String?,
    statsExpanded: Boolean,
    onToggleStats: () -> Unit,
    candleClose: CandleClose?,
    onSymbolClick: () -> Unit,
    onRotate: () -> Unit,
    onFullscreen: () -> Unit
) {
    Surface(color = PanelBg) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(46.dp)
                    .padding(start = 12.dp, end = 2.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
              // symbol + price take the free width (the price block is measured first, the symbol shrinks only when
              // there is truly no room); the buttons stay at the end
              Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    modifier = Modifier
                        .weight(1f, fill = false)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClickLabel = "종목 선택", onClick = onSymbolClick)
                        .padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = symbol,
                        color = StrongText,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    Text(text = " ▾", color = MutedText, fontSize = 11.sp, fontWeight = FontWeight.Bold, modifier = Modifier.clearAndSetSemantics {})
                }
                Spacer(Modifier.width(6.dp))
                // price, then 24h change over the time left in the candle, like exchange tickers; tapping it opens the
                // market stats row (24h high/low, volume, funding)
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClickLabel = "시장 정보", onClick = onToggleStats)
                        .padding(horizontal = 4.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = formattedPrice,
                        color = priceColor,
                        fontSize = 15.5.sp,
                        fontWeight = FontWeight.Bold,
                        style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum"),
                        maxLines = 1,
                        softWrap = false
                    )
                    if (changePercent != null || candleClose != null) {
                        Spacer(Modifier.width(6.dp))
                        Column(verticalArrangement = Arrangement.Center) {
                            if (changePercent != null) ChangeText(changePercent)
                            if (candleClose != null) CandleCountdown(candleClose)
                        }
                    }
                    val turn by animateFloatAsState(if (statsExpanded) 180f else 0f, label = "statsArrow")
                    Icon(
                        Icons.Default.KeyboardArrowDown,
                        contentDescription = null,
                        tint = MutedText,
                        modifier = Modifier.padding(start = 2.dp).size(16.dp).graphicsLayer { rotationZ = turn }
                    )
                }
              }
                HeaderIconButton(Icons.Default.ScreenRotation, "화면 회전", onRotate)
                HeaderIconButton(Icons.Default.Fullscreen, "전체화면", onFullscreen)
            }
            // Fades only: growing the row a little per frame resized the chart page below it on every frame.
            AnimatedVisibility(visible = statsExpanded, enter = fadeIn(tween(180)), exit = fadeOut(tween(120))) {
                Box(modifier = Modifier.padding(start = 12.dp, end = 12.dp, bottom = 6.dp)) {
                    StatsRow(ticker24h = ticker24h, fundingInfo = fundingInfo, tickSize = tickSize, livePrice = livePrice)
                }
            }
        }
    }
}

/**
 * Time left in the forming candle, next to the price like exchange apps (it used to sit on the price axis, under the
 * last-price label, where it covered the axis prices). Ticks on its own, so only this text recomposes every second.
 */
@Composable
private fun CandleCountdown(close: CandleClose) {
    val lifecycleOwner = LocalLifecycleOwner.current
    var now by remember(close.closeAtMs) { mutableLongStateOf(System.currentTimeMillis()) }
    // Wakes when the text changes: each second (on the boundary, in step with the exchange clock), each minute for a
    // multi-day candle, not at all once it reads 00:00. A new candle's close restarts it.
    LaunchedEffect(lifecycleOwner, close.closeAtMs) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                now = System.currentTimeMillis()
                val wait = ChartInterval.msUntilTimeLeftChanges(close.closeAtMs - now)
                if (wait < 0L) break
                delay(wait)
            }
        }
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            text = ChartInterval.label(close.interval),
            color = MutedText,
            fontSize = 10.5.sp,
            lineHeight = 13.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1
        )
        Spacer(Modifier.width(3.dp))
        Text(
            text = ChartInterval.formatTimeLeft(close.closeAtMs - now),
            color = MainText,
            fontSize = 10.5.sp,
            lineHeight = 13.sp,
            fontWeight = FontWeight.Medium,
            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
            maxLines = 1
        )
    }
}

@Composable
private fun HeaderIconButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    description: String,
    onClick: () -> Unit
) {
    IconButton(onClick = onClick, modifier = Modifier.size(40.dp)) {
        Icon(
            imageVector = icon,
            contentDescription = description,
            tint = MutedText,
            modifier = Modifier.size(20.dp)
        )
    }
}

@Composable
private fun ChangeText(changePercent: Float) {
    val shown = shownPercent(changePercent)  // no red "-0.00%": the same sign as home and the floating window
    val positive = shown >= 0f
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    Text(
        text = String.format(Locale.US, "%s%.2f%%", if (positive) "+" else "", shown),
        color = if (positive) updown.up else updown.down,
        fontSize = 11.sp,
        lineHeight = 13.sp,
        fontWeight = FontWeight.Bold,
        style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
        maxLines = 1
    )
}

@Composable
private fun StatsRow(ticker24h: Ticker24h?, fundingInfo: FundingInfo?, tickSize: String?, livePrice: Double?) {
    if (ticker24h == null && fundingInfo == null) {
        Text(
            "24시간 시세 정보를 불러오는 중…",
            color = MutedText,
            fontSize = 11.sp,
            modifier = Modifier.padding(top = 4.dp, bottom = 2.dp)
        )
        return
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 4.dp)
            .horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (ticker24h != null) {
            // Hyperliquid reports no 24 h high / low
            val low = ticker24h.lowPrice
            val high = ticker24h.highPrice
            val range = dayRange(low, high, livePrice?.takeIf { it.isFinite() }?.let { BigDecimal.valueOf(it) })
            if (range != null) {
                RangeStat(range, tickSize)
            } else {
                if (high.isFinite() && high > 0f) Stat("24시간 고가", PriceFormatter.formatPrice(high.toBigDecimal(), tickSize))
                if (low.isFinite() && low > 0f) Stat("24시간 저가", PriceFormatter.formatPrice(low.toBigDecimal(), tickSize))
            }
            if (ticker24h.quoteVolume > 0f) {
                val unit = if (com.coinfloat.app.market.Exchange.of(ticker24h.symbol) == com.coinfloat.app.market.Exchange.BINANCE) " USDT" else " USD"
                Stat("거래대금", PriceFormatter.formatCompactVolume(ticker24h.quoteVolume) + unit)
            }
        }
        if (fundingInfo != null) {
            FundingStat(fundingInfo)
        }
    }
}

@Composable
private fun Stat(label: String, value: String) {
    Column {
        Text(label, color = MutedText, fontSize = 10.sp)
        Text(
            text = value,
            color = MainText,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum")
        )
    }
}

/** 24 h low and high with a dot where the live price sits between them (near the low after a flush, near the high after a spike). */
@Composable
private fun RangeStat(range: DayRange, tickSize: String?) {
    val pos = range.position
    val numStyle = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum")
    Column {
        Text("24시간 범위", color = MutedText, fontSize = 10.sp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(PriceFormatter.formatPrice(range.low, tickSize), color = MainText, fontSize = 11.sp, fontWeight = FontWeight.Medium, style = numStyle)
            Box(
                modifier = Modifier.padding(horizontal = 6.dp).width(48.dp).height(8.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                Box(Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)).background(RangeTrack))
                Box(Modifier.offset(x = 40.dp * pos).size(8.dp).clip(CircleShape).background(MainText))
            }
            Text(PriceFormatter.formatPrice(range.high, tickSize), color = MainText, fontSize = 11.sp, fontWeight = FontWeight.Medium, style = numStyle)
        }
    }
}

private val RangeTrack: Color get() = ChartTheme.palette.line

/** Funding rate with its own 1 s countdown so the rest of the screen does not recompose every second. */
@Composable
private fun FundingStat(info: FundingInfo) {
    val lifecycleOwner = LocalLifecycleOwner.current
    var now by remember(info.nextFundingTime) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(lifecycleOwner, info.nextFundingTime) {
        if (info.nextFundingTime <= 0L) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                now = System.currentTimeMillis()
                if (info.nextFundingTime - now <= 0L) break
                delay(1000L)
            }
        }
    }
    val rawPct = if (info.fundingRate.isFinite()) info.fundingRate * 100f else 0f
    val shownPct = kotlin.math.round(rawPct * 10_000f) / 10_000f
    val positive = shownPct >= 0f
    val diff = (info.nextFundingTime - now).coerceAtLeast(0L)
    val countdown = String.format(
        Locale.US, "%02d:%02d:%02d",
        diff / 3_600_000L, (diff % 3_600_000L) / 60_000L, (diff % 60_000L) / 1000L
    )
    val numStyle = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum")
    Column {
        Text("펀딩비 · 남은 시간", color = MutedText, fontSize = 10.sp)
        Row {
            Text(
                text = String.format(Locale.US, "%s%.4f%%", if (positive) "+" else "", shownPct),
                color = if (positive) com.coinfloat.app.ui.theme.LocalUpDown.current.up else com.coinfloat.app.ui.theme.LocalUpDown.current.down,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                style = numStyle
            )
            // who pays whom at the next settlement: a positive rate is paid by longs to shorts
            if (shownPct != 0f) {
                Text(
                    text = if (positive) " 롱 지급" else " 숏 지급",
                    color = MutedText,
                    fontSize = 11.sp
                )
            }
            if (info.nextFundingTime > 0L) {
                Text(
                    text = " / $countdown",
                    color = MainText,
                    fontSize = 11.sp,
                    style = numStyle
                )
            }
        }
    }
}


// ---------------------------------------------------------------------------------------------------
// Symbol search
// ---------------------------------------------------------------------------------------------------

private const val PICKER_FAVORITES = "FAV"

/**
 * The symbol picker, laid out like an exchange app's market screen: favorites, or a ranking (most traded, risers,
 * fallers) over every venue or one of them, with a search on top. The ranking is a 24 h snapshot refreshed every 30 s
 * while the sheet is open.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SymbolSearchSheet(
    selectedSymbols: List<String>,
    currentSymbol: String,
    symbolInfoMap: Map<String, SymbolInfo>,
    marketTickers: StateFlow<Map<String, MarketTicker>>,
    marketFailed: StateFlow<Set<Exchange>>,
    symbolsFailed: StateFlow<Boolean>,
    onRefreshMarket: () -> Unit,
    onRetryMarket: () -> Unit,
    tab: String,
    onTab: (String) -> Unit,
    venue: String,
    onVenue: (String) -> Unit,
    onSearchSymbols: (String) -> List<SymbolInfo>,
    onAddSymbolToWatchlist: (String) -> Unit,
    onRemoveFromWatchlist: (String) -> Unit,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    // the chart changes at once behind the sheet, which slides away instead of vanishing
    val pick: (String) -> Unit = { sym ->
        onSelect(sym)
        scope.launch { sheetState.hide() }.invokeOnCompletion { onDismiss() }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PanelBg,
        contentColor = StrongText
    ) {
        SymbolPicker(
            selectedSymbols = selectedSymbols,
            currentSymbol = currentSymbol,
            symbolInfoMap = symbolInfoMap,
            marketTickers = marketTickers,
            marketFailed = marketFailed,
            symbolsFailed = symbolsFailed,
            onRefreshMarket = onRefreshMarket,
            onRetryMarket = onRetryMarket,
            tab = tab,
            onTab = onTab,
            venue = venue,
            onVenue = onVenue,
            onSearchSymbols = onSearchSymbols,
            onAddSymbolToWatchlist = onAddSymbolToWatchlist,
            onRemoveFromWatchlist = onRemoveFromWatchlist,
            onPick = pick
        )
    }
}

/** What the coin picker sheet shows: search, lists, venues and the markets. */
@Composable
internal fun SymbolPicker(
    selectedSymbols: List<String>,
    currentSymbol: String,
    symbolInfoMap: Map<String, SymbolInfo>,
    marketTickers: StateFlow<Map<String, MarketTicker>>,
    marketFailed: StateFlow<Set<Exchange>>,
    symbolsFailed: StateFlow<Boolean>,
    onRefreshMarket: () -> Unit,
    onRetryMarket: () -> Unit,
    tab: String,
    onTab: (String) -> Unit,
    venue: String,
    onVenue: (String) -> Unit,
    onSearchSymbols: (String) -> List<SymbolInfo>,
    onAddSymbolToWatchlist: (String) -> Unit,
    onRemoveFromWatchlist: (String) -> Unit,
    onPick: (String) -> Unit
) {
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<SymbolInfo>>(emptyList()) }
    val symbolInfoCount = symbolInfoMap.size
    val tickers by marketTickers.collectAsState()
    val failedVenues by marketFailed.collectAsState()
    val symbolListFailed by symbolsFailed.collectAsState()

    // symbolInfoCount re-runs the search once the exchange info finishes loading; offloaded off Main.
    val searchFn by rememberUpdatedState(onSearchSymbols)
    LaunchedEffect(query, symbolInfoCount) {
        results = if (query.isNotBlank()) withContext(Dispatchers.Default) { searchFn(query) } else emptyList()
    }
    val lifecycleOwner = LocalLifecycleOwner.current
    val refresh by rememberUpdatedState(onRefreshMarket)
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                refresh()
                delay(30_000L)
            }
        }
    }

    val venueFilter = Exchange.entries.firstOrNull { it.name == venue }
    val sort = MarketSort.entries.firstOrNull { it.name == tab }
    val searching = query.isNotBlank()
    // ranked once per snapshot / tab / venue, not on every redraw of the sheet
    val rows: List<String> = remember(searching, results, selectedSymbols, tickers, sort, venueFilter) {
        when {
            searching -> results.filter { venueFilter == null || it.exchange == venueFilter }.map { it.symbol }
            sort == null -> selectedSymbols
            else -> rankMarket(tickers.values, sort, venueFilter).map { it.symbol }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .imePadding()
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 8.dp)
    ) {
        Text("종목 선택", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = StrongText)
        Spacer(Modifier.height(10.dp))

        SearchField(
            query = query,
            onChange = { query = it },
            placeholder = "종목 검색",
            modifier = Modifier
        )
        Spacer(Modifier.height(10.dp))

        if (!searching) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PickerChip("★ 관심 종목", tab == PICKER_FAVORITES) { onTab(PICKER_FAVORITES) }
                MarketSort.entries.forEach { s -> PickerChip(s.label, tab == s.name) { onTab(s.name) } }
            }
            Spacer(Modifier.height(6.dp))
        }
        if (searching || sort != null) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PickerChip("전체", venueFilter == null, small = true) { onVenue("") }
                Exchange.entries.forEach { e -> PickerChip(e.label, venueFilter == e, small = true) { onVenue(e.name) } }
            }
            Spacer(Modifier.height(6.dp))
        }
        if (!searching && sort != null) {
            val note = buildString {
                append("24시간 기준")
                if (sort != MarketSort.VOLUME) append(" · 거래대금 10만 달러 이상")
            }
            Text(note, fontSize = 12.sp, color = MutedText)
            Spacer(Modifier.height(4.dp))
        }

        if (rows.isEmpty()) {
            val rankVenue = if (sort != null) venueFilter else null
            val empty = pickerEmpty(
                searching, symbolInfoCount, symbolListFailed, rankVenue,
                tickers.values.any { rankVenue == null || Exchange.of(it.symbol) == rankVenue }, failedVenues
            )
            Column(
                modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(
                    text = when (empty) {
                        PickerEmpty.LOADING_SYMBOLS -> "종목 목록을 불러오는 중…"
                        PickerEmpty.NO_MATCH -> "검색 결과가 없어요"
                        PickerEmpty.LOADING_MARKET -> "시세를 불러오는 중…"
                        PickerEmpty.FAILED -> "불러오지 못했어요"
                        PickerEmpty.NO_ROWS -> "종목이 없어요"
                    },
                    color = MutedText,
                    fontSize = 13.sp
                )
                if (empty == PickerEmpty.FAILED) {
                    TextButton(onClick = onRetryMarket) {
                        Text("다시 시도", color = AccentColor, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        } else {
            LazyColumn(modifier = Modifier.fillMaxWidth().heightIn(max = 460.dp)) {
                itemsIndexed(rows, key = { _, s -> s }) { i, sym ->
                    val favorite = sym in selectedSymbols
                    val canToggleFavorite = !favorite || selectedSymbols.size > 1
                    MarketRow(
                        rank = if (!searching && sort != null) i + 1 else null,
                        symbol = sym,
                        info = symbolInfoMap[sym],
                        ticker = tickers[sym],
                        showVolume = !searching && sort == MarketSort.VOLUME,
                        isFavorite = favorite,
                        canToggleFavorite = canToggleFavorite,
                        isCurrent = sym.equals(currentSymbol, true),
                        onClick = { onPick(sym) },
                        onToggleFavorite = { if (favorite) onRemoveFromWatchlist(sym) else onAddSymbolToWatchlist(sym) }
                    )
                    if (i < rows.lastIndex) GroupDivider(startInset = if (!searching && sort != null) 66 else 38)
                }
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

// selectable: TalkBack says which list and venue are picked (the choice showed only as a colour), like the venue
// choice in 종목 관리
@Composable
private fun PickerChip(label: String, selected: Boolean, small: Boolean = false, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .heightIn(min = if (small) 34.dp else 38.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(if (selected) (if (small) LineColor else AccentColor) else Color.Transparent)
            .selectable(selected = selected, role = if (small) Role.RadioButton else Role.Tab, onClick = onClick)
            .padding(horizontal = if (small) 11.dp else 13.dp, vertical = if (small) 6.dp else 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            fontSize = if (small) 13.sp else 14.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = if (selected) (if (small) StrongText else com.coinfloat.app.ui.theme.Cf.OnAccent) else MutedText,
            maxLines = 1
        )
    }
}

/** One market: rank, name and venue, 24 h price and change (turnover where no change is published), and the star. */
@Composable
private fun MarketRow(
    rank: Int?,
    symbol: String,
    info: SymbolInfo?,
    ticker: MarketTicker?,
    showVolume: Boolean,
    isFavorite: Boolean,
    canToggleFavorite: Boolean,
    isCurrent: Boolean,
    onClick: () -> Unit,
    onToggleFavorite: () -> Unit
) {
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (isCurrent) com.coinfloat.app.ui.theme.Cf.AccentSoft.copy(alpha = 0.45f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (rank != null) {
            Text(
                "$rank",
                color = MutedText,
                fontSize = 12.sp,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                modifier = Modifier.width(28.dp)
            )
        }
        com.coinfloat.app.ui.components.CoinAvatar(info?.baseAsset ?: Exchange.baseOf(symbol), size = 28)
        Spacer(Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = info?.baseAsset ?: Exchange.baseOf(symbol),
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = if (isCurrent) AccentColor else StrongText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            val volume = if (showVolume && ticker != null && ticker.quoteVolume.isFinite()) " · " + PriceFormatter.formatCompactVolume(ticker.quoteVolume.toFloat()) else ""
            Text(
                text = com.coinfloat.app.market.shortSubtitleOf(symbol, info) + volume,
                fontSize = 12.sp,
                color = MutedText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.End) {
            Text(
                text = ticker?.takeIf { it.price.isFinite() }?.let { PriceFormatter.formatPrice(java.math.BigDecimal.valueOf(it.price), info?.tickSize) } ?: "—",
                color = MainText,
                fontSize = 14.sp,
                style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                maxLines = 1
            )
            val change = ticker?.changePercent?.takeIf { it.isFinite() }?.let(::shownPercent)
            Text(
                text = when {
                    change != null -> String.format(Locale.US, "%+.2f%%", change)
                    ticker != null && ticker.quoteVolume.isFinite() -> PriceFormatter.formatCompactVolume(ticker.quoteVolume.toFloat())
                    else -> ""
                },
                color = when {
                    change == null -> MutedText
                    change >= 0.0 -> updown.up
                    else -> updown.down
                },
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                maxLines = 1
            )
        }
        IconButton(onClick = onToggleFavorite, enabled = canToggleFavorite, modifier = Modifier.size(44.dp)) {
            val starTint = when {
                !isFavorite -> MutedText
                canToggleFavorite -> com.coinfloat.app.ui.theme.Cf.Warn
                else -> com.coinfloat.app.ui.theme.Cf.Warn.copy(alpha = 0.45f)
            }
            Icon(
                if (isFavorite) Icons.Default.Star else Icons.Default.StarBorder,
                contentDescription = if (isFavorite) "관심 종목에서 빼기" else "관심 종목에 추가",
                tint = starTint,
                modifier = Modifier.size(20.dp)
            )
        }
    }
}

// ---------------------------------------------------------------------------------------------------
// WebView
// ---------------------------------------------------------------------------------------------------

/**
 * Keeps the chart WebView alive while the app is open: leaving the chart tab only pauses the page, so coming back is
 * instant and keeps zoom, scroll, drawings and loaded data (it used to rebuild the page and refetch everything). The
 * page's callbacks go through this holder, so a re-created chart screen never talks to a disposed one.
 */
data class CandleClose(val interval: String, val closeAtMs: Long)

private const val OPEN_ACCOUNT_JS = "window.CF && CF.openSync && CF.openSync(CF.leaveChart);"
// waits (up to ~4 s) for the page to switch to the symbol the home screen opened, then opens its briefing
private fun openBriefJs(symbol: String): String {
    val safe = ChartInterval.sanitizeSymbol(symbol)
    return "(function(){var n=0;(function go(){if(window.CF&&CF.openBrief&&CF.symbol&&CF.symbol()==='$safe'){CF.openBrief(false,CF.leaveChart);return;}if(++n<40)setTimeout(go,100);})();})();"
}

// opens chart settings with the 테마 list or the 상승 / 하락 색 row just below the sheet's header
private fun openSettingsAtJs(what: String) = "window.openChartSettingsAt && window.openChartSettingsAt('${if (what == "updown") "updown" else "theme"}',window.CF && CF.leaveChart);"

class ChartWebHolder {
    var view: WebView? = null
    var symbol: () -> String = { "BTCUSDT" }
    var interval: () -> String = { ChartInterval.DEFAULT }
    var immersive: () -> Boolean = { false }
    var onOpenSearch: () -> Unit = {}
    var onExitImmersive: () -> Unit = {}
    var onBackState: (Boolean) -> Unit = {}
    /** Back on a sheet that another tab opened (홈 브리핑, 설정 테마 · 계정): return to that tab. */
    var onLeaveChart: () -> Unit = {}
    /** A coin tapped in the page (시세 줄): the app opens it, so its header and picker follow. */
    var onPickSymbol: (String) -> Unit = {}
    /** The page's file input (settings import): opens the system file picker; the callback gets the picked file. */
    var onPickFile: (android.webkit.ValueCallback<Array<android.net.Uri>>) -> Unit = { it.onReceiveValue(null) }
    /** Google sign-in from the page; done(ok, text) gets the ID token or the message to show. */
    var onGoogleSignIn: (done: (Boolean, String) -> Unit) -> Unit = { done -> done(false, "차트 화면을 다시 열어 주세요") }
    /** The account sheet was asked for before the page had loaded: shown once it has. */
    var accountWanted = false
    /** Same for the chart settings sheet (the app's 테마 / 상승 · 하락 색 rows): shown once the page has loaded. */
    var themeWanted: String? = null

    fun openTheme(what: String = "theme") {
        val v = view
        if (v != null && loaded && attached) v.evaluateJavascript(openSettingsAtJs(what), null) else themeWanted = what
    }

    /** The home summary line: the chart's 시장 브리핑 for [symbol], once the page shows that symbol. */
    var briefWanted: String? = null
    fun openBrief(symbol: String) {
        val v = view
        if (v != null && loaded && attached) v.evaluateJavascript(openBriefJs(symbol), null) else briefWanted = symbol
    }

    fun openAccount() {
        val v = view
        if (v != null && loaded && attached) v.evaluateJavascript(OPEN_ACCOUNT_JS, null) else accountWanted = true
    }

    /** The app's 상승 · 하락 색 was changed: the chart's candles follow (now, or once the page has loaded). */
    var upDownWanted: String? = null
    fun setUpDown(kind: String) {
        val v = view
        if (v != null && loaded && attached) v.evaluateJavascript("window.setUpDown && window.setUpDown('$kind');", null) else upDownWanted = kind
    }
    fun flushPending(v: WebView) {
        if (!loaded || !attached || view !== v) return
        if (accountWanted) { accountWanted = false; v.evaluateJavascript(OPEN_ACCOUNT_JS, null) }
        themeWanted?.let { themeWanted = null; v.evaluateJavascript(openSettingsAtJs(it), null) }
        briefWanted?.let { briefWanted = null; v.evaluateJavascript(openBriefJs(it), null) }
        upDownWanted?.let { upDownWanted = null; v.evaluateJavascript("window.setUpDown && window.setUpDown('$it');", null) }
    }
    var loaded = false
    var attached = false
    /** Interval to switch to on the next load (an alert notification was tapped), used once. */
    var forceInterval: String? = null

    /** Whether the chart page currently has an open sheet, drawing tool, selection, or replay that Back should close. */
    var canGoBack by mutableStateOf(false)

    /** Interval and close time of the candle the page is forming (null while it loads), for the header countdown. */
    var candleClose by mutableStateOf<CandleClose?>(null)

    // Bumped when the WebView's renderer process dies, which rebuilds the WebView instead of letting Android take the
    // whole app (and the overlay service) down with it. Kept here, not in the composition: the WebView outlives a tab
    // switch, and its callback would bump the state of a screen that is gone.
    var generation by mutableIntStateOf(0)
        private set
    private val crashes = ArrayDeque<Long>()
    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var crashRebuild: Runnable? = null
    private var destroyed = false

    /** Android reclaims renderers now and then, so a rebuild always follows; three deaths in a minute (a crash loop) make it wait. */
    fun rebuildAfterCrash() {
        if (destroyed) return
        val now = android.os.SystemClock.elapsedRealtime()
        crashes.addLast(now)
        while (now - crashes.first() > 60_000L) crashes.removeFirst()
        crashRebuild?.let { mainHandler.removeCallbacks(it) }
        crashRebuild = null
        if (crashes.size < 3) {
            generation++
        } else {
            val r = Runnable {
                crashRebuild = null
                if (!destroyed && view == null) generation++
            }
            crashRebuild = r
            mainHandler.postDelayed(r, 30_000L)
        }
    }

    fun destroy() {
        destroyed = true
        crashRebuild?.let { mainHandler.removeCallbacks(it) }
        crashRebuild = null
        runCatching { view?.resumeTimers() }
        view?.destroyChart()
        view = null
        loaded = false
        attached = false
        accountWanted = false
        themeWanted = null
        briefWanted = null
        upDownWanted = null
        forceInterval = null
        canGoBack = false
        candleClose = null
        onOpenSearch = {}
        onExitImmersive = {}
        onBackState = {}
        onLeaveChart = {}
        onPickSymbol = {}
        onPickFile = { it.onReceiveValue(null) }
        onGoogleSignIn = { done -> done(false, "차트 화면을 다시 열어 주세요") }
    }
}

@Composable
private fun ChartWebView(
    symbol: String,
    defaultInterval: String,
    immersive: Boolean,
    holder: ChartWebHolder,
    pendingInterval: String? = null,
    onIntervalShown: () -> Unit = {},
    onOpenSymbolSearch: () -> Unit,
    onExitImmersive: () -> Unit,
    onBackState: (Boolean) -> Unit,
    onLeaveChart: () -> Unit,
    onPickSymbol: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val generation = holder.generation
    val latestSymbol by rememberUpdatedState(symbol)
    val latestInterval by rememberUpdatedState(defaultInterval)
    val latestImmersive by rememberUpdatedState(immersive)
    val latestOnIntervalShown by rememberUpdatedState(onIntervalShown)
    val latestOpenSearch by rememberUpdatedState(onOpenSymbolSearch)
    val latestExit by rememberUpdatedState(onExitImmersive)
    val latestBackState by rememberUpdatedState(onBackState)
    val latestLeaveChart by rememberUpdatedState(onLeaveChart)
    val latestPickSymbol by rememberUpdatedState(onPickSymbol)

    // <input type="file"> in the page (settings import): the picked file goes back to the page's callback; every
    // callback must be answered exactly once, or the page's file input stops working until it reloads
    var pendingFile by remember { mutableStateOf<android.webkit.ValueCallback<Array<android.net.Uri>>?>(null) }
    DisposableEffect(Unit) {
        onDispose {
            pendingFile?.onReceiveValue(null)
            pendingFile = null
        }
    }
    val filePicker = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.GetContent()
    ) { uri ->
        pendingFile?.onReceiveValue(uri?.let { arrayOf(it) })
        pendingFile = null
    }

    val activity = LocalContext.current as? Activity
    val signInScope = rememberCoroutineScope()

    // the (long-lived) page always calls back into the screen that is showing it now
    SideEffect {
        holder.symbol = { latestSymbol }
        holder.interval = { latestInterval }
        holder.immersive = { latestImmersive }
        holder.onOpenSearch = { latestOpenSearch() }
        holder.onExitImmersive = { latestExit() }
        holder.onBackState = { latestBackState(it) }
        holder.onLeaveChart = { latestLeaveChart() }
        holder.onPickSymbol = { latestPickSymbol(it) }
        holder.onPickFile = { callback ->
            pendingFile?.onReceiveValue(null)
            pendingFile = callback
            runCatching { filePicker.launch("*/*") }.onFailure { callback.onReceiveValue(null); pendingFile = null }
        }
        holder.onGoogleSignIn = signIn@{ done ->
            val act = activity ?: return@signIn done(false, "Google 로그인을 열 수 없어요")
            signInScope.launch {
                var answered = false
                try {
                    val tok = com.coinfloat.app.sync.GoogleSignIn.idToken(act)
                    answered = true
                    done(true, tok)
                } catch (e: CancellationException) {
                    if (!answered) {
                        answered = true
                        done(false, "Google 로그인이 취소됐어요")
                    }
                    throw e
                } catch (t: Throwable) {
                    if (!answered) {
                        answered = true
                        done(false, t.message?.takeIf { m -> m.any { c -> c in '가'..'힣' } } ?: "Google 로그인에 실패했어요")
                    }
                }
            }
        }
    }

    LaunchedEffect(immersive, generation) {
        holder.view?.evaluateJavascript("window.setImmersive && window.setImmersive($immersive);", null)
    }

    key(generation) {
        AndroidView(
            modifier = modifier,
            factory = { ctx ->
                holder.attached = true
                val kept = holder.view
                if (kept != null) {
                    (kept.parent as? ViewGroup)?.removeView(kept)
                    kept.onResume()
                    kept.resumeTimers()
                    kept.syncNetworkState()
                    kept.evaluateJavascript("window.setActive && window.setActive(true);", null)
                    kept
                } else {
                    createChartWebView(
                        ctx = ctx,
                        symbol = { holder.symbol() },
                        defaultInterval = { holder.interval() },
                        immersive = { holder.immersive() },
                        onOpenSymbolSearch = { holder.onOpenSearch() },
                        onExitImmersive = { holder.onExitImmersive() },
                        onBackState = { holder.onBackState(it) },
                        onLeaveChart = { holder.onLeaveChart() },
                        onPickSymbol = { holder.onPickSymbol(it) },
                        onCandleClose = { holder.candleClose = parseCandleClose(it) },
                        onPickFile = { holder.onPickFile(it) },
                        onGoogleSignIn = { done -> holder.onGoogleSignIn(done) },
                        onLoaded = {
                            holder.loaded = true
                            holder.view?.let { holder.flushPending(it) }
                            if (!UpDownLink.linked(ctx)) {
                                // first load since the two colour settings became one: only migrate non-default RED_BLUE so
                                // fresh installs keep the chart's default "테마 색" (theme-matched + auto day/night)
                                val appCtx = ctx.applicationContext
                                signInScope.launch {
                                    val repo = com.coinfloat.app.settings.SettingsRepository.getInstance(appCtx)
                                    val s = runCatching { withTimeoutOrNull(2_000L) { repo.awaitSettings() } }.getOrNull() ?: repo.settingsFlow.value
                                    if (s.upDownScheme == com.coinfloat.app.settings.UpDownScheme.RED_BLUE) holder.setUpDown("kr")
                                    UpDownLink.markLinked(appCtx)
                                }
                            }
                        },
                        forceInterval = { holder.forceInterval.also { holder.forceInterval = null } },
                        onRendererGone = {
                            holder.view?.destroyChart()
                            holder.view = null
                            holder.loaded = false
                            holder.onBackState(false)
                            holder.candleClose = null
                            holder.rebuildAfterCrash()
                        }
                    ).also { holder.view = it }
                }
            },
            update = { webView ->
                val symbolChanged = webView.tag != symbol
                if (pendingInterval != null) {
                    if (holder.loaded) {
                        webView.tag = symbol
                        webView.loadChart(symbol, defaultInterval, pendingInterval)
                    } else {
                        holder.forceInterval = pendingInterval
                        webView.tag = symbol
                    }
                    latestOnIntervalShown()
                } else if (symbolChanged) {
                    webView.tag = symbol
                    if (holder.loaded) {
                        webView.loadChart(symbol, defaultInterval)
                    }
                }
                holder.flushPending(webView)
            },
            onRelease = { webView ->
                // leaving the chart tab: drop unconsumed one-shot sheet intents and pause the page
                if (holder.view === webView) {
                    holder.attached = false
                    holder.accountWanted = false
                    holder.themeWanted = null
                    holder.briefWanted = null
                    runCatching {
                        webView.evaluateJavascript("window.setActive && window.setActive(false);") {
                            if (!holder.attached && holder.view === webView) {
                                runCatching {
                                    webView.onPause()
                                    webView.pauseTimers()
                                }
                            }
                        }
                    }
                }
            }
        )
    }
}

internal fun parseCandleClose(arg: String): CandleClose? {
    val parts = arg.split('|')
    if (parts.size != 2) return null
    val at = parts[1].toLongOrNull() ?: return null
    val interval = parts[0].takeIf { ChartInterval.isValid(it) } ?: return null
    return CandleClose(interval, at)
}

private fun WebView.loadChart(symbol: String, interval: String, force: String? = null) {
    evaluateJavascript(ChartInterval.loadScript(symbol, interval, force), null)
}

/**
 * Tells the page whether the device is online (navigator.onLine and its "online" event). A paused WebView misses
 * network changes and could keep reporting "offline"; when the network is back the page reconnects at once.
 */
private fun WebView.syncNetworkState() {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return
    val caps = cm.getNetworkCapabilities(cm.activeNetwork)
    setNetworkAvailable(caps?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) == true)
}

private fun WebView.destroyChart() {
    try {
        stopLoading()
        removeJavascriptInterface("AndroidBridge")
        (parent as? ViewGroup)?.removeView(this)
        destroy()
    } catch (_: Exception) {
    }
}

// Coinbase Exchange's public candles (코인베이스 프리미엄): only this host and path shape are fetched for the page.
private val PUB_URL = Regex("""^https://api\.exchange\.coinbase\.com/products/[A-Z0-9]{1,15}-USD/candles\?granularity=[0-9]{2,5}&start=[0-9TZ:.\-]{10,30}&end=[0-9TZ:.\-]{10,30}$""")
// Binance's futures candles, asked for a second time through the app when the page's own request does not come back
// (chart.js klJson): the page can be stuck on a connection that died while the app was in the background.
private val KLINES_URL = Regex("""^https://fapi\.binance\.com/fapi/v1/klines\?symbol=[A-Z0-9%]{1,60}&interval=[0-9]{1,2}[mhdwM]&limit=[0-9]{1,4}(&endTime=[0-9]{10,14})?(&startTime=[0-9]{10,14})?$""")
private val pubHttp: okhttp3.OkHttpClient by lazy {
    com.coinfloat.app.market.HttpClients.pageProxyClient(com.coinfloat.app.market.HttpClients.shared)
}
private val chartBridgeIoScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + Dispatchers.IO)

/** Calls from the page into the app. */
private class ChartBridge(
    private val webView: WebView,
    private val onOpenSearch: () -> Unit,
    private val onExitImmersive: () -> Unit,
    private val onBackState: (Boolean) -> Unit,
    private val onLeaveChart: () -> Unit,
    private val onCandleClose: (String) -> Unit,
    private val onGoogleSignIn: ((Boolean, String) -> Unit) -> Unit,
    private val onPickSymbol: (String) -> Unit
) {
    // The callbacks are named on* on purpose: a callback named like its method (candleClose) made candleClose(value)
    // call the method itself, which re-posted itself forever and kept the main thread busy (1.11.0).

    // "<interval>|<close time ms>" of the forming candle, or "" while the page loads.
    @JavascriptInterface
    fun candleClose(arg: String?) {
        val value = arg.orEmpty()
        webView.post { onCandleClose(value) }
    }

    // The page reports whether it has something Back should close first (settings sheet, drawing tool, selection).
    /** The phone's dark mode, for the chart's "Auto" theme ("1" dark, "0" light). The WebView itself always reports dark. */
    @JavascriptInterface
    fun sysDark(arg: String?): String {
        val night = webView.context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
        return if (night == android.content.res.Configuration.UI_MODE_NIGHT_NO) "0" else "1"
    }

    /** The footprint's price tick for a Binance contract, from the app's symbol list; "" when the list lacks it. */
    @JavascriptInterface
    fun binanceTick(arg: String?): String = com.coinfloat.app.market.SymbolInfoCache.binanceTick(
        com.coinfloat.app.market.MarketDataRepository.getInstance().symbolInfoCache.value, arg)

    @JavascriptInterface
    fun backState(arg: String?) {
        val consume = arg == "1"
        webView.post { onBackState(consume) }
    }

    @JavascriptInterface
    fun leaveChart(arg: String?) {
        webView.post { onLeaveChart() }
    }

    // The chart page has no long-press menu (it would fight the chart gestures), so the settings import's "paste" button
    // reads the clipboard through here. Only called on that tap, while the app is in front.
    @JavascriptInterface
    fun readClipboard(arg: String?): String {
        val task = java.util.concurrent.FutureTask<String> {
            val cm = webView.context.getSystemService(Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                ?: return@FutureTask ""
            val item = cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0) ?: return@FutureTask ""
            item.coerceToText(webView.context)?.toString().orEmpty().take(200_000)
        }
        webView.post(task)
        return runCatching { task.get(500, java.util.concurrent.TimeUnit.MILLISECONDS) }.getOrDefault("")
    }

    // ---- chart alerts: the page edits the rules, the app stores them and checks them at every candle close ----------
    @JavascriptInterface
    fun alertsGet(arg: String?): String {
        val ctx = webView.context.applicationContext
        val store = com.coinfloat.app.alerts.AlertStore(ctx)
        val o = org.json.JSONObject()
        o.put("rules", org.json.JSONArray().apply { store.rules().forEach { put(it.toJson()) } })
        o.put("history", org.json.JSONArray().apply { store.history().forEach { put(it.toJson()) } })
        o.put("enabled", store.enabled)
        val nmc = androidx.core.app.NotificationManagerCompat.from(ctx)
        o.put("notif", com.coinfloat.app.alerts.AlertNotifier.canNotify(nmc.areNotificationsEnabled(),
            nmc.getNotificationChannel(com.coinfloat.app.alerts.AlertNotifier.CHANNEL_ID)?.importance))
        // real-time alerts run inside the floating window's service; without it they are checked at the close only
        o.put("liveOk", com.coinfloat.app.alerts.LiveAlertMonitor.running)
        o.put("liveScreenOff", com.coinfloat.app.alerts.LiveAlertMonitor.screenOffAllowed(ctx))
        o.put("batchMin", com.coinfloat.app.alerts.AlertBatch.minutes(ctx))
        o.put("checkMuted", store.checkMuted)
        // Doze cuts the network of apps that are battery-optimized, even with a foreground service running
        o.put("battOk", runCatching {
            (ctx.getSystemService(android.content.Context.POWER_SERVICE) as android.os.PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)
        }.getOrDefault(true))
        return o.toString()
    }

    @JavascriptInterface
    fun alertsPut(json: String?): String {
        val ctx = webView.context.applicationContext
        val store = com.coinfloat.app.alerts.AlertStore(ctx)
        val rules = com.coinfloat.app.alerts.AlertRule.listFromJson(json)
        synchronized(com.coinfloat.app.alerts.AlertStore.LOCK) {
            val prevById = store.rules().associateBy { it.id }
            // Reset per-rule cursor whenever a rule is new, re-enabled, or has its target/condition edited
            val st = store.state(); val now = System.currentTimeMillis()
            rules.forEach { r ->
                val prev = prevById[r.id]
                val changed = prev == null || (!prev.on && r.on) || prev.copy(on = r.on) != r
                if (!st.has(r.id) || changed) {
                    st.put(r.id, com.coinfloat.app.alerts.AlertCursor.reset(st.optJSONObject(r.id),
                        com.coinfloat.app.alerts.AlertTime.lastClosedOpen(com.coinfloat.app.alerts.AlertTime.key(r.symbol, r.interval), now), com.coinfloat.app.alerts.AlertCursor.sameTarget(prev, r)))
                }
            }
            store.saveRules(rules)
            val ids = rules.map { it.id }.toSet()
            st.keys().asSequence().toList().filter { it !in ids }.forEach { st.remove(it) }
            store.saveState(st)
        }
        com.coinfloat.app.alerts.BarCache.init(ctx)
        com.coinfloat.app.alerts.BarCache.retain(rules.map { it.symbol to it.interval })
        com.coinfloat.app.alerts.AlertScheduler.schedule(ctx)
        com.coinfloat.app.alerts.LiveAlertMonitor.refresh(ctx)
        return rules.size.toString()
    }

    @JavascriptInterface
    fun alertsAction(arg: String?) {
        val ctx = webView.context
        when (arg) {
            "clear" -> com.coinfloat.app.alerts.AlertStore(ctx).clearHistory()
            "enabled:1", "enabled:0" -> {
                com.coinfloat.app.alerts.AlertStore(ctx).enabled = arg == "enabled:1"
                com.coinfloat.app.alerts.AlertScheduler.schedule(ctx)
                com.coinfloat.app.alerts.LiveAlertMonitor.refresh(ctx)
            }
            "liveScreenOff:1", "liveScreenOff:0" -> com.coinfloat.app.alerts.LiveAlertMonitor.setScreenOffAllowed(ctx, arg == "liveScreenOff:1")
            "checkMuted:1", "checkMuted:0" -> {
                com.coinfloat.app.alerts.AlertStore(ctx).checkMuted = arg == "checkMuted:1"
                com.coinfloat.app.alerts.AlertScheduler.schedule(ctx)
                com.coinfloat.app.alerts.LiveAlertMonitor.refresh(ctx)
            }
            // the app's own page in the system settings (battery > unrestricted); no permission is requested
            "battery" -> runCatching {
                ctx.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + ctx.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            "notif" -> runCatching {
                val nmc = androidx.core.app.NotificationManagerCompat.from(ctx)
                val channelOff = com.coinfloat.app.alerts.AlertNotifier.onlyChannelOff(nmc.areNotificationsEnabled(),
                    nmc.getNotificationChannel(com.coinfloat.app.alerts.AlertNotifier.CHANNEL_ID)?.importance)
                val i = if (channelOff) Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, com.coinfloat.app.alerts.AlertNotifier.CHANNEL_ID)
                else Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                ctx.startActivity(i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            else -> if (arg != null && arg.startsWith("batch:")) arg.removePrefix("batch:").toIntOrNull()?.let {
                com.coinfloat.app.alerts.AlertBatch.setMinutes(ctx, it)
                com.coinfloat.app.alerts.AlertScheduler.schedule(ctx)
            }
        }
    }

    // Coinbase's public REST API may send no CORS headers: the page asks the app and gets the
    // HTTP status and body back through window.__pubDone(id, status, body). Only PUB_URL and KLINES_URL are reachable.
    @JavascriptInterface
    fun pubGet(arg: String?) {
        val parts = arg.orEmpty().split("|", limit = 2)
        if (parts.size != 2) return
        val id = parts[0].filter { it.isLetterOrDigit() }.take(24)
        val url = parts[1]
        if (id.isEmpty() || !(PUB_URL.matches(url) || KLINES_URL.matches(url))) return
        chartBridgeIoScope.launch {
            val (code, body) = runCatching {
                val req = okhttp3.Request.Builder().url(url).header("Accept", "application/json").get().build()
                val isBinance = req.url.host == "fapi.binance.com"
                if (isBinance) com.coinfloat.app.market.HttpClients.binanceRest.check()
                com.coinfloat.app.market.awaitCall(pubHttp.newCall(req)).use { r ->
                    if (isBinance) com.coinfloat.app.market.HttpClients.binanceRest.note(r.code, r.header("Retry-After"))
                    r.code to (r.body?.string().orEmpty().take(400_000))
                }
            }.onFailure { com.coinfloat.app.market.HttpClients.noteFailure(it) }
                .getOrDefault(0 to "")
            runCatching {
                webView.post {
                    runCatching {
                        webView.evaluateJavascript("window.__pubDone && window.__pubDone('$id', $code, ${org.json.JSONObject.quote(body)});", null)
                    }
                }
            }
        }
    }

    // a chart image from the page (PNG, base64) to Android's share sheet
    @JavascriptInterface
    fun shareImage(b64: String?) {
        val raw = b64.orEmpty()
        if (raw.isEmpty() || raw.length > 27_000_000) return
        val ctx = webView.context
        chartBridgeIoScope.launch {
            val bytes = runCatching { android.util.Base64.decode(raw, android.util.Base64.DEFAULT) }.getOrNull() ?: return@launch
            if (bytes.isEmpty() || bytes.size > 20_000_000) return@launch
            val dir = java.io.File(ctx.cacheDir, "shared").apply { mkdirs() }
            val file = java.io.File(dir, "coinfloat-chart.png")
            runCatching { file.writeBytes(bytes) }.getOrElse { return@launch }
            val uri = runCatching { androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file) }.getOrNull() ?: return@launch
            val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            webView.post { runCatching { ctx.startActivity(Intent.createChooser(send, "차트 공유").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
        }
    }

    // settings backup from the page ("<file name>|<json>") to Android's share sheet (Files, Drive, messengers)
    @JavascriptInterface
    fun saveSettings(arg: String?) {
        val parts = arg.orEmpty().split("|", limit = 2)
        if (parts.size != 2 || parts[1].length > 5_000_000) return
        val cleanName = parts[0]
            .filter { it.isLetterOrDigit() || it == '-' || it == '_' || it == '.' }
            .replace("..", "")
            .trimStart('.')
            .take(55)
            .ifEmpty { "coinfloat-settings.json" }
        val name = if (cleanName.endsWith(".json", ignoreCase = true)) cleanName else "$cleanName.json"
        val payload = parts[1]
        val ctx = webView.context
        chartBridgeIoScope.launch {
            val dir = java.io.File(ctx.cacheDir, "shared").apply { mkdirs() }
            dir.listFiles()?.filter { it.name.endsWith(".json", ignoreCase = true) }?.forEach { runCatching { it.delete() } }
            val file = java.io.File(dir, name)
            runCatching { file.writeText(payload) }.getOrElse { return@launch }
            val uri = runCatching { androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file) }.getOrNull() ?: return@launch
            val send = Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            webView.post { runCatching { ctx.startActivity(Intent.createChooser(send, "설정 파일 저장").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
        }
    }

    // ---- the signed-in account (assets/cloud.js): Google's account sheet, and the settings that live in the app ---------
    @JavascriptInterface
    fun googleSignIn(arg: String?) {
        val id = arg.orEmpty().filter { it.isLetterOrDigit() }.take(24)
        if (id.isEmpty()) return
        webView.post {
            onGoogleSignIn { ok, text ->
                webView.post {
                    runCatching {
                        webView.evaluateJavascript("window.__authDone && window.__authDone('$id', $ok, ${org.json.JSONObject.quote(text)});", null)
                    }
                }
            }
        }
    }

    @JavascriptInterface
    fun googleSignOut(arg: String?) {
        val ctx = webView.context.applicationContext
        com.coinfloat.app.sync.SecureAuthStore.clear(ctx)
        chartBridgeIoScope.launch { runCatching { com.coinfloat.app.sync.GoogleSignIn.signOut(ctx) } }
    }

    @JavascriptInterface
    fun authSessionGet(arg: String?): String =
        com.coinfloat.app.sync.SecureAuthStore.readPublicSessionJson(webView.context)

    @JavascriptInterface
    fun authSessionSave(json: String?): String =
        if (com.coinfloat.app.sync.SecureAuthStore.saveSessionJson(webView.context, json)) "1" else ""

    @JavascriptInterface
    fun authSessionClear(arg: String?) {
        com.coinfloat.app.sync.SecureAuthStore.clear(webView.context)
    }

    @JavascriptInterface
    fun authRefresh(arg: String?) {
        val id = arg.orEmpty().filter { it.isLetterOrDigit() }.take(24)
        if (id.isEmpty()) return
        val ctx = webView.context.applicationContext
        chartBridgeIoScope.launch {
            val res = com.coinfloat.app.sync.SecureAuthStore.refreshToken(ctx)
            webView.post {
                runCatching {
                    webView.evaluateJavascript(
                        "window.__authRefreshDone && window.__authRefreshDone('$id', ${res.ok}, ${org.json.JSONObject.quote(res.payload)});",
                        null
                    )
                }
            }
        }
    }

    @JavascriptInterface
    fun appSettingsGet(arg: String?): String {
        val repo = com.coinfloat.app.settings.SettingsRepository.getInstance(webView.context)
        val settings = kotlinx.coroutines.runBlocking {
            runCatching { withTimeoutOrNull(2_000L) { repo.awaitSettings() } }.getOrNull()
        } ?: repo.settingsFlow.value
        return com.coinfloat.app.settings.SettingsSync.toJson(settings).toString()
    }

    @JavascriptInterface
    fun appSettingsPut(json: String?) {
        val o = runCatching { org.json.JSONObject(json.orEmpty()) }.getOrNull() ?: return
        val repo = com.coinfloat.app.settings.SettingsRepository.getInstance(webView.context)
        chartBridgeIoScope.launch {
            runCatching {
                withTimeoutOrNull(2_000L) { repo.mergeSynced(o) }
            }
        }
    }

    @JavascriptInterface
    fun copyText(text: String?) {
        val value = text.orEmpty().take(5_000_000)
        webView.post {
            runCatching {
                val cm = webView.context.getSystemService(Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager ?: return@post
                val clip = android.content.ClipData.newPlainText("CoinFloat 설정", value)
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    clip.description.extras = android.os.PersistableBundle().apply {
                        putBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE, true)
                    }
                }
                cm.setPrimaryClip(clip)
            }
        }
    }

    // a coin tapped in the page's 시세 줄: opened through the app, like the picker
    @JavascriptInterface
    fun pickSymbol(arg: String?) {
        val sym = arg.orEmpty().uppercase().filter { it.isLetterOrDigit() || it == '-' }.take(40)
        if (sym.length < 2) return
        webView.post { onPickSymbol(sym) }
    }

    // the page's theme colours, for the native header, status bar and tab bar
    @JavascriptInterface
    fun themeColors(json: String?) {
        val value = json.orEmpty().take(2_000)
        webView.post {
            ChartTheme.update(webView.context.applicationContext, value)
            webView.setBackgroundColor(ChartTheme.palette.bg.toArgb())
        }
        // candle colours picked in the chart (초록 / 빨강, 빨강 / 파랑) are the app's up/down colours too
        val scheme = when (runCatching { org.json.JSONObject(value).optString("pal") }.getOrNull()) {
            "gr" -> com.coinfloat.app.settings.UpDownScheme.GREEN_RED
            "kr" -> com.coinfloat.app.settings.UpDownScheme.RED_BLUE
            else -> null
        }
        val app = webView.context.applicationContext
        // until the first page load after the update has taken the app's choice (onLoaded), the page's older default must
        // not overwrite it
        if (scheme != null && UpDownLink.linked(app)) {
            val repo = com.coinfloat.app.settings.SettingsRepository.getInstance(app)
            chartBridgeIoScope.launch {
                runCatching {
                    if (repo.awaitSettings().upDownScheme != scheme) repo.updateUpDownScheme(scheme)
                }
            }
        }
    }

    @JavascriptInterface
    fun openSymbolSearch() = openSymbolSearch(null)

    @JavascriptInterface
    fun openSymbolSearch(arg: String?) {
        webView.post { onOpenSearch() }
    }

    @JavascriptInterface
    fun exitImmersive(arg: String?) {
        android.util.Log.i("CoinFloat", "chart: exit full screen")
        webView.post { onExitImmersive() }
    }
}

@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
private fun createChartWebView(
    ctx: Context,
    symbol: () -> String,
    defaultInterval: () -> String,
    immersive: () -> Boolean,
    onOpenSymbolSearch: () -> Unit,
    onExitImmersive: () -> Unit,
    onBackState: (Boolean) -> Unit,
    onLeaveChart: () -> Unit,
    onCandleClose: (String) -> Unit,
    onRendererGone: () -> Unit,
    forceInterval: () -> String? = { null },
    onPickFile: (android.webkit.ValueCallback<Array<android.net.Uri>>) -> Unit = { it.onReceiveValue(null) },
    onGoogleSignIn: ((Boolean, String) -> Unit) -> Unit = { done -> done(false, "") },
    onLoaded: (WebView) -> Unit = {},
    onPickSymbol: (String) -> Unit = {}
): WebView {
    val debuggable = (ctx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    if (debuggable) WebView.setWebContentsDebuggingEnabled(true)

    return WebView(ctx).apply {
        layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        setBackgroundColor(ChartTheme.palette.bg.toArgb())
        overScrollMode = View.OVER_SCROLL_NEVER
        isLongClickable = false
        setOnLongClickListener { true }
        isHapticFeedbackEnabled = false

        // Keep pan/zoom gestures on the chart instead of letting a parent scroll container steal them.
        setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE ->
                    v.parent?.requestDisallowInterceptTouchEvent(true)
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                    v.parent?.requestDisallowInterceptTouchEvent(false)
            }
            false
        }

        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true            // indicator choices and drawings live in localStorage
            // The page is an app asset (still reachable with file access off); it only talks to Binance over
            // https/wss, so no local-file or cross-scheme access is needed.
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            textZoom = 100                      // the dense chart layout must not reflow with the system font scale
        }

        addJavascriptInterface(ChartBridge(this, onOpenSymbolSearch, onExitImmersive, onBackState, onLeaveChart, onCandleClose, onGoogleSignIn, onPickSymbol), "AndroidBridge")

        webChromeClient = object : android.webkit.WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: android.webkit.ValueCallback<Array<android.net.Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                if (callback == null) return false
                onPickFile(callback)
                return true
            }
        }

        webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                onBackState(false)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val sym = symbol()
                view?.tag = sym
                view?.evaluateJavascript(ChartInterval.startScript(sym, defaultInterval(), forceInterval(), immersive()), null)
                if (view != null) onLoaded(view)
            }

            // Block subframes (prevents remote iframes from accessing AndroidBridge) and allow only explicit http(s) links.
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val req = request ?: return true
                if (!req.isForMainFrame) return true
                if (req.url.toString() == CHART_PAGE_URL) return false
                val scheme = req.url.scheme?.lowercase()
                if ((scheme == "https" || scheme == "http") && req.hasGesture()) {
                    runCatching {
                        ctx.startActivity(Intent(Intent.ACTION_VIEW, req.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }
                }
                return true
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                onRendererGone()
                return true
            }
        }

        resumeTimers()
        tag = symbol()
        loadUrl(CHART_PAGE_URL)
    }
}

/** Whether the app's 상승 · 하락 색 and the chart's candle colours have been joined on this device (once, 1.58.0). */
private object UpDownLink {
    private const val PREFS = "updown_link"
    fun linked(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("linked", false)
    fun markLinked(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("linked", true).apply()
}
