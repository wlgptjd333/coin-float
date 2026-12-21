package com.coinfloat.app.overlay

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import com.coinfloat.app.MainActivity
import com.coinfloat.app.market.KlineItem
import com.coinfloat.app.market.MarketPrice
import com.coinfloat.app.market.PriceFormatter
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.dayChangePercent
import com.coinfloat.app.settings.OverlaySettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

class OverlayController(private val context: Context) {

    companion object {
        private const val TAG = "OverlayController"
    }

    private val windowManager: WindowManager =
        context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var overlayView: OverlayView? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    // Mini Chart Window
    private var miniChartView: MiniChartView? = null
    private var miniChartParams: WindowManager.LayoutParams? = null
    @Volatile
    private var isMiniChartShowing = false
    @Volatile
    private var currentChartSymbol: String = "BTCUSDT"
    @Volatile
    private var currentChartInterval: String = "15m"
    private val chartLoadGen = java.util.concurrent.atomic.AtomicInteger(0)
    private var chartRefreshJob: Job? = null
    private var chartLoadJob: Job? = null

    private var latestSettings: OverlaySettings = OverlaySettings()
    private var latestPriceMap: Map<String, MarketPrice> = emptyMap()
    private var latestSymbolInfoMap: Map<String, SymbolInfo> = emptyMap()

    var coroutineScope: CoroutineScope? = null
    var klineFetcher: (suspend (symbol: String, interval: String) -> List<KlineItem>)? = null

    private var isOverlayAttached = false
    private var isDragging = false
    private var onPositionSavedListener: ((Int, Int) -> Unit)? = null
    var onMiniChartResizedListener: ((Int, Int) -> Unit)? = null
    /** Tells the feed which candle stream the open mini chart needs (null, null when it closes). */
    var onChartStreamChanged: ((symbol: String?, interval: String?) -> Unit)? = null

    /** A live candle from the kline stream: authoritative OHLC + volume for the forming candle. */
    fun onKline(event: com.coinfloat.app.market.KlineEvent) {
        runOnMainThread {
            if (isMiniChartShowing && event.symbol == currentChartSymbol && event.interval == currentChartInterval) {
                miniChartView?.applyKline(event.item)
                // the header price moves with the candle and its line (1.98.5): the candle stream comes every 0.25 s,
                // the price feed only at the floating window's refresh interval, so the header lagged the chart under it
                val info = latestSymbolInfoMap[currentChartSymbol] ?: latestSymbolInfoMap[currentChartSymbol.uppercase()]
                val day = (latestPriceMap[currentChartSymbol] ?: latestPriceMap[currentChartSymbol.uppercase()])?.dayChangePercent()
                miniChartView?.updateHeader(
                    com.coinfloat.app.market.displaySymbol(currentChartSymbol, info),
                    PriceFormatter.formatPrice(event.item.close.toString(), info?.tickSize),
                    event.item.close,
                    day,
                    canCycle = latestSettings.selectedSymbols.size > 1
                )
            }
        }
    }

    fun isShowing(): Boolean = (isOverlayAttached && overlayView != null) || (isMiniChartShowing && miniChartView != null)

    private fun runOnMainThread(action: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action()
        } else {
            mainHandler.post(action)
        }
    }

    private fun getRealScreenSize(): Pair<Int, Int> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = windowManager.currentWindowMetrics.bounds
            Pair(bounds.width(), bounds.height())
        } else {
            val realMetrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            windowManager.defaultDisplay.getRealMetrics(realMetrics)
            Pair(realMetrics.widthPixels, realMetrics.heightPixels)
        }
    }

    private fun getSafePosition(settings: OverlaySettings): Pair<Int, Int> {
        val (screenWidth, screenHeight) = getRealScreenSize()
        val density = context.resources.displayMetrics.density

        val defaultX = (24 * density).toInt()
        val defaultY = (120 * density).toInt()

        // Never saved yet: use the default spot.
        if (settings.overlayX < 0 || settings.overlayY < 0) {
            return Pair(defaultX, defaultY)
        }

        // Saved on a differently sized/oriented screen: pull the box back inside the visible area
        // (without overwriting the saved spot, so it returns to it when the orientation flips back).
        val viewW = overlayView?.width?.takeIf { it > 0 } ?: (40 * density).toInt()
        val viewH = overlayView?.height?.takeIf { it > 0 } ?: (30 * density).toInt()
        val maxX = (screenWidth - viewW).coerceAtLeast(0)
        val maxY = (screenHeight - viewH).coerceAtLeast(0)
        return Pair(settings.overlayX.coerceIn(0, maxX), settings.overlayY.coerceIn(0, maxY))
    }

    /** Re-clamps the overlay after a rotation / display-size change. */
    fun onConfigurationChanged() {
        runOnMainThread {
            hideMiniChart() // its size and anchor were computed for the old screen
            if (!isOverlayAttached || overlayView == null) return@runOnMainThread
            val (posX, posY) = getSafePosition(latestSettings)
            updatePosition(posX, posY)
        }
    }

    private var isLive = true

    // CoinFloat's own screens show the prices themselves: while the app is in front the window steps aside
    // (it covered the home card title and the chart legend). It comes back the moment the app is left.
    @Volatile
    private var suppressed = false
    private var lastAppliedOverlayX = Int.MIN_VALUE
    private var lastAppliedOverlayY = Int.MIN_VALUE
    private fun applySuppressed() {
        val v = if (suppressed) android.view.View.GONE else android.view.View.VISIBLE
        overlayView?.visibility = v
        miniChartView?.visibility = v
    }
    fun setSuppressed(on: Boolean) {
        runOnMainThread {
            if (suppressed == on) return@runOnMainThread
            suppressed = on
            applySuppressed()
            if (on) {
                chartLoadGen.incrementAndGet()
                chartLoadJob?.cancel(); chartLoadJob = null
                stopChartRefreshLoop()
                if (isMiniChartShowing) onChartStreamChanged?.invoke(null, null)
            } else {
                if (latestPriceMap.isNotEmpty()) {
                    applyPricesToViews(latestPriceMap, latestSymbolInfoMap)
                }
                if (isMiniChartShowing && isScreenOn) {
                    loadChartData()
                    startChartRefreshLoop()
                }
            }
        }
    }

    /** Dims the price box while the market feed is not connected so stale prices are not mistaken for live ones. */
    fun setLive(live: Boolean) {
        runOnMainThread {
            isLive = live
            overlayView?.setLive(live)
        }
    }

    fun show(
        settings: OverlaySettings,
        symbolInfoMap: Map<String, SymbolInfo>,
        prices: Map<String, MarketPrice>,
        onPositionChanged: (Int, Int) -> Unit
    ) {
        runOnMainThread {
            this.latestSettings = settings
            this.latestSymbolInfoMap = symbolInfoMap
            this.latestPriceMap = prices
            this.onPositionSavedListener = onPositionChanged
            val (posX, posY) = getSafePosition(settings)

            val currentView = overlayView
            if (isOverlayAttached && currentView != null) {
                currentView.applySettings(settings, symbolInfoMap)
                currentView.updatePrices(prices, symbolInfoMap)
                updatePosition(posX, posY)
                return@runOnMainThread
            }

            removeOverlayInternal()

            if (!Settings.canDrawOverlays(context)) {
                Log.e(TAG, "Cannot show overlay: SYSTEM_ALERT_WINDOW permission not granted")
                return@runOnMainThread
            }

            val view = OverlayView(context)
            view.applySettings(settings, symbolInfoMap)
            view.updatePrices(prices, symbolInfoMap)
            view.setLive(isLive)

            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.LEFT
                x = posX
                y = posY
            }

            setupDragListener(view, params)

            try {
                windowManager.addView(view, params)
                overlayView = view
                layoutParams = params
                isOverlayAttached = true
                applySuppressed()
                Log.d(TAG, "Overlay view added successfully at (${params.x}, ${params.y})")
            } catch (e: Exception) {
                Log.e(TAG, "Failed to add overlay view: ${e.message}", e)
                overlayView = null
                layoutParams = null
                isOverlayAttached = false
            }
        }
    }

    fun hide() {
        runOnMainThread {
            hideMiniChart()
            removeOverlayInternal()
        }
    }

    private fun removeOverlayInternal() {
        val view = overlayView
        if (view != null) {
            try {
                windowManager.removeView(view)
                Log.d(TAG, "Overlay view removed successfully")
            } catch (e: Exception) {
                Log.e(TAG, "Error removing overlay view: ${e.message}", e)
            } finally {
                overlayView = null
                layoutParams = null
                isOverlayAttached = false
                isDragging = false
            }
        } else {
            isOverlayAttached = false
            isDragging = false
        }
    }

    fun updateSettings(settings: OverlaySettings, symbolInfoMap: Map<String, SymbolInfo>) {
        runOnMainThread {
            this.latestSettings = settings
            this.latestSymbolInfoMap = symbolInfoMap
            miniChartView?.setFrameInterval(com.coinfloat.app.settings.RefreshInterval.chartFrameMs(settings.chartRefreshMs))
            if (!isOverlayAttached || overlayView == null) return@runOnMainThread
            overlayView?.applySettings(settings, symbolInfoMap)
            if (settings.overlayX != lastAppliedOverlayX || settings.overlayY != lastAppliedOverlayY) {
                lastAppliedOverlayX = settings.overlayX
                lastAppliedOverlayY = settings.overlayY
                val (posX, posY) = getSafePosition(settings)
                updatePosition(posX, posY)
            }

            // chart turned off, or its coin was removed from the list (its price would no longer update)
            val mp = miniChartParams
            if (isMiniChartShowing && (!settings.isChartEnabled || currentChartSymbol !in settings.selectedSymbols)) {
                hideMiniChart()
            } else if (isMiniChartShowing && miniChartView != null && mp != null) {
                miniChartView?.applyBackgroundStyle(settings.backgroundColorHex, settings.backgroundOpacity)
                com.coinfloat.app.ui.UpDown.colors(context, settings).let { (u, d) -> miniChartView?.setUpDownColors(u, d) }
                val (wDp, hDp) = settings.getChartDimensionsDp()
                val density = context.resources.displayMetrics.density
                val (sW, sH) = getRealScreenSize()
                val minW = (160 * density).toInt()
                val maxW = (sW - (16 * density).toInt()).coerceAtLeast(minW)
                val minH = (110 * density).toInt()
                val maxH = (sH - (32 * density).toInt()).coerceAtLeast(minH)
                val targetW = (wDp * density).toInt().coerceIn(minW, maxW)
                val targetH = (hDp * density).toInt().coerceIn(minH, maxH)
                val p = mp
                val clampedX = p.x.coerceIn(0, (sW - targetW).coerceAtLeast(0))
                val clampedY = p.y.coerceIn(0, (sH - targetH).coerceAtLeast(0))
                if (p.width != targetW || p.height != targetH || p.x != clampedX || p.y != clampedY) {
                    p.width = targetW
                    p.height = targetH
                    p.x = clampedX
                    p.y = clampedY
                    try {
                        windowManager.updateViewLayout(miniChartView, p)
                    } catch (e: Exception) {
                        Log.e(TAG, "Error updating mini chart layout on settings change: ${e.message}")
                    }
                }
            }
        }
    }

    fun updatePrices(prices: Map<String, MarketPrice>, symbolInfoMap: Map<String, SymbolInfo>) {
        runOnMainThread {
            this.latestPriceMap = prices
            this.latestSymbolInfoMap = symbolInfoMap
            if (suppressed) return@runOnMainThread
            applyPricesToViews(prices, symbolInfoMap)
        }
    }

    private fun applyPricesToViews(prices: Map<String, MarketPrice>, symbolInfoMap: Map<String, SymbolInfo>) {
        if (isOverlayAttached && overlayView != null) {
            overlayView?.updatePrices(prices, symbolInfoMap)
        }

        if (isMiniChartShowing && miniChartView != null) {
            val marketPrice = prices[currentChartSymbol] ?: prices[currentChartSymbol.uppercase()]
            val info = symbolInfoMap[currentChartSymbol] ?: symbolInfoMap[currentChartSymbol.uppercase()]
            val formattedPrice = PriceFormatter.formatPrice(marketPrice?.price, info?.tickSize)
            val livePrice = marketPrice?.price?.toFloat()
            miniChartView?.updateHeader(
                com.coinfloat.app.market.displaySymbol(currentChartSymbol, info),
                formattedPrice,
                livePrice,
                marketPrice?.dayChangePercent(),
                canCycle = latestSettings.selectedSymbols.size > 1
            )

            if (livePrice != null && livePrice > 0f) {
                miniChartView?.updateLivePrice(livePrice)
            }
        }
    }

    private fun updatePosition(x: Int, y: Int) {
        if (isDragging) return
        val params = layoutParams ?: return
        val view = overlayView ?: return
        if (params.x != x || params.y != y) {
            params.x = x
            params.y = y
            try {
                windowManager.updateViewLayout(view, params)
            } catch (e: Exception) {
                Log.e(TAG, "Error updating overlay layout params: ${e.message}")
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupDragListener(view: OverlayView, params: WindowManager.LayoutParams) {
        val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var downY = 0f
        var downTime = 0L

        val dm = context.resources.displayMetrics
        val density = dm.density

        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    downY = event.y
                    downTime = System.currentTimeMillis()
                    isDragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - initialTouchX).toInt()
                    val dy = (event.rawY - initialTouchY).toInt()

                    if (isDragging || abs(dx) > touchSlop || abs(dy) > touchSlop) {
                        if (!isDragging) {
                            isDragging = true
                            if (isMiniChartShowing) {
                                hideMiniChart()
                            }
                        }
                        val (screenWidth, screenHeight) = getRealScreenSize()
                        val viewW = if (view.width > 0) view.width else (40 * density).toInt()
                        val viewH = if (view.height > 0) view.height else (30 * density).toInt()
                        val maxSafeX = (screenWidth - viewW).coerceAtLeast(0)
                        val maxSafeY = (screenHeight - viewH).coerceAtLeast(0)

                        params.x = (initialX + dx).coerceIn(0, maxSafeX)
                        params.y = (initialY + dy).coerceIn(0, maxSafeY)
                        try {
                            windowManager.updateViewLayout(view, params)
                        } catch (e: Exception) {
                            Log.e(TAG, "Error updating position on drag: ${e.message}")
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (isDragging) {
                        isDragging = false
                        snapToEdge(view, params)
                        onPositionSavedListener?.invoke(params.x, params.y)
                    } else {
                        val duration = System.currentTimeMillis() - downTime
                        if (duration < 350) {
                            handleOverlayClick(view.symbolAt(downY))
                        }
                    }
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    isDragging = false
                    true
                }
                else -> false
            }
        }
    }

    // Dropped close to a side: snap flush to it, like system bubbles; elsewhere the window stays where it was dropped.
    private fun snapToEdge(view: OverlayView, params: WindowManager.LayoutParams) {
        val density = context.resources.displayMetrics.density
        val (screenWidth, _) = getRealScreenSize()
        val snap = (24 * density).toInt()
        val viewW = if (view.width > 0) view.width else return
        val target = when {
            params.x < snap -> 0
            screenWidth - (params.x + viewW) < snap -> (screenWidth - viewW).coerceAtLeast(0)
            else -> return
        }
        if (target == params.x) return
        params.x = target
        try {
            windowManager.updateViewLayout(view, params)
        } catch (e: Exception) {
            Log.e(TAG, "Error snapping overlay: ${e.message}")
        }
    }

    private fun handleOverlayClick(tappedSymbol: String?) {
        if (!latestSettings.isChartEnabled) return
        val symbol = tappedSymbol ?: latestSettings.selectedSymbols.firstOrNull() ?: "BTCUSDT"
        if (isMiniChartShowing) {
            // The price box toggles the chart. Switching coins here instead (when the tapped row differs from the
            // chart's coin) made a tap after a coin change inside the chart swap coins rather than close it.
            hideMiniChart()
        } else {
            currentChartSymbol = symbol
            currentChartInterval = latestSettings.defaultChartInterval
            showMiniChart()
        }
    }

    fun showMiniChart() {
        runOnMainThread {
            if (isMiniChartShowing) return@runOnMainThread
            if (!Settings.canDrawOverlays(context)) return@runOnMainThread

            val baseParams = layoutParams ?: return@runOnMainThread
            val density = context.resources.displayMetrics.density
            val (wDp, hDp) = latestSettings.getChartDimensionsDp()
            val (screenWidth, screenHeight) = getRealScreenSize()
            val minW = (160 * density).toInt()
            val maxW = (screenWidth - (16 * density).toInt()).coerceAtLeast(minW)
            val minH = (110 * density).toInt()
            val maxH = (screenHeight - (32 * density).toInt()).coerceAtLeast(minH)
            val chartWidth = (wDp * density).toInt().coerceIn(minW, maxW)
            val chartHeight = (hDp * density).toInt().coerceIn(minH, maxH)

            var chartX = baseParams.x
            if (chartX + chartWidth > screenWidth - (8 * density).toInt()) {
                chartX = screenWidth - chartWidth - (8 * density).toInt()
            }
            chartX = chartX.coerceAtLeast((8 * density).toInt())

            val overlayH = overlayView?.height?.takeIf { it > 0 } ?: (35 * density).toInt()
            var chartY = baseParams.y + overlayH + (6 * density).toInt()
            if (chartY + chartHeight > screenHeight - (16 * density).toInt()) {
                chartY = (baseParams.y - chartHeight - (6 * density).toInt()).coerceAtLeast((8 * density).toInt())
            }

            val params = WindowManager.LayoutParams(
                chartWidth,
                chartHeight,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.LEFT
                x = chartX
                y = chartY
            }

            val view = MiniChartView(
                context = context,
                onIntervalSelected = { interval ->
                    currentChartInterval = interval
                    loadChartData()
                },
                onSymbolToggleClicked = {
                    val symbols = latestSettings.selectedSymbols
                    if (symbols.size > 1) {
                        val currentIdx = symbols.indexOf(currentChartSymbol)
                        val nextIdx = (currentIdx + 1) % symbols.size
                        val nextSym = symbols[nextIdx]
                        if (nextSym != currentChartSymbol) {
                            currentChartSymbol = nextSym
                            loadChartData()
                        }
                    }
                },
                onExpandClicked = {
                    val intent = android.content.Intent(context, MainActivity::class.java).apply {
                        putExtra(MainActivity.EXTRA_TARGET_TAB, com.coinfloat.app.ui.SettingsViewModel.TAB_CHART)
                        putExtra(MainActivity.EXTRA_TARGET_SYMBOL, currentChartSymbol)
                        putExtra(MainActivity.EXTRA_TARGET_INTERVAL, currentChartInterval)
                        addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    }
                    runCatching { context.startActivity(intent) }
                    hideMiniChart()
                },
                onCloseClicked = {
                    hideMiniChart()
                }
            )
            view.setActiveInterval(currentChartInterval)
            view.applyBackgroundStyle(latestSettings.backgroundColorHex, latestSettings.backgroundOpacity)
            com.coinfloat.app.ui.UpDown.colors(context, latestSettings).let { (u, d) -> view.setUpDownColors(u, d) }

            // Setup moving window via header drag
            var startMoveX = 0
            var startMoveY = 0
            view.onMoveStart = {
                startMoveX = miniChartParams?.x ?: params.x
                startMoveY = miniChartParams?.y ?: params.y
            }
            view.onMoveDelta = { dx, dy ->
                val p = miniChartParams
                if (p != null) {
                    val (sW, sH) = getRealScreenSize()
                    val maxSafeX = (sW - p.width).coerceAtLeast(0)
                    val maxSafeY = (sH - p.height).coerceAtLeast(0)
                    p.x = (startMoveX + dx).coerceIn(0, maxSafeX)
                    p.y = (startMoveY + dy).coerceIn(0, maxSafeY)
                    try {
                        windowManager.updateViewLayout(view, p)
                    } catch (e: Exception) {
                        Log.e(TAG, "Error moving mini chart: ${e.message}")
                    }
                }
            }

            // Setup resizing window via bottom-right grip drag
            var startResizeW = 0
            var startResizeH = 0
            view.onResizeStart = {
                startResizeW = miniChartParams?.width ?: params.width
                startResizeH = miniChartParams?.height ?: params.height
            }
            view.onResizeDelta = { dx, dy ->
                val p = miniChartParams
                if (p != null) {
                    val (sW, sH) = getRealScreenSize()
                    val rMinW = (160 * density).toInt()
                    val rMaxW = minOf(sW - (16 * density).toInt(), (420 * density).toInt()).coerceAtLeast(rMinW)
                    val rMinH = (110 * density).toInt()
                    val rMaxH = minOf(sH - (32 * density).toInt(), (360 * density).toInt()).coerceAtLeast(rMinH)

                    val newW = (startResizeW + dx).coerceIn(rMinW, rMaxW)
                    val newH = (startResizeH + dy).coerceIn(rMinH, rMaxH)

                    if (p.x + newW > sW - (8 * density).toInt()) {
                        p.x = (sW - (8 * density).toInt() - newW).coerceAtLeast((8 * density).toInt())
                    }
                    if (p.y + newH > sH - (16 * density).toInt()) {
                        p.y = (sH - (16 * density).toInt() - newH).coerceAtLeast((8 * density).toInt())
                    }

                    p.width = newW
                    p.height = newH
                    try {
                        windowManager.updateViewLayout(view, p)
                    } catch (e: Exception) {
                        Log.e(TAG, "Error resizing mini chart: ${e.message}")
                    }
                }
            }
            view.onResizeEnd = {
                val p = miniChartParams
                if (p != null) {
                    val finalWidthDp = ((p.width / density) + 0.5f).toInt()
                    val finalHeightDp = ((p.height / density) + 0.5f).toInt()
                    onMiniChartResizedListener?.invoke(finalWidthDp, finalHeightDp)
                }
            }

            try {
                windowManager.addView(view, params)
                miniChartView = view
                view.setFrameInterval(com.coinfloat.app.settings.RefreshInterval.chartFrameMs(latestSettings.chartRefreshMs))
                applySuppressed()
                miniChartParams = params
                isMiniChartShowing = true
                loadChartData()
                startChartRefreshLoop()
            } catch (e: Exception) {
                Log.e(TAG, "Failed to add mini chart view: ${e.message}", e)
                miniChartView = null
                miniChartParams = null
                isMiniChartShowing = false
                stopChartRefreshLoop()
            }
        }
    }

    fun hideMiniChart() {
        runOnMainThread {
            chartLoadGen.incrementAndGet()
            chartLoadJob?.cancel()
            chartLoadJob = null
            stopChartRefreshLoop()
            if (isMiniChartShowing) onChartStreamChanged?.invoke(null, null)
            val chart = miniChartView
            if (chart != null) {
                try {
                    windowManager.removeView(chart)
                } catch (e: Exception) {
                    Log.e(TAG, "Error removing mini chart view: ${e.message}")
                } finally {
                    miniChartView = null
                    miniChartParams = null
                    isMiniChartShowing = false
                }
            } else {
                isMiniChartShowing = false
            }
        }
    }

    private fun loadChartData() {
        val chart = miniChartView ?: return
        val marketPrice = latestPriceMap[currentChartSymbol] ?: latestPriceMap[currentChartSymbol.uppercase()]
        val info = latestSymbolInfoMap[currentChartSymbol] ?: latestSymbolInfoMap[currentChartSymbol.uppercase()]
        val formattedPrice = PriceFormatter.formatPrice(marketPrice?.price, info?.tickSize)
        val livePrice = marketPrice?.price?.toFloat()
        chart.updateHeader(
            com.coinfloat.app.market.displaySymbol(currentChartSymbol, info),
            formattedPrice,
            livePrice,
            marketPrice?.dayChangePercent(),
            canCycle = latestSettings.selectedSymbols.size > 1
        )
        chart.setActiveInterval(currentChartInterval)
        chart.setChartLoading()

        // A newer request (user switched symbol/interval) supersedes this one: cancel it and, as
        // a safety net for responses already in flight, drop any result whose generation no longer matches.
        chartLoadJob?.cancel()
        val gen = chartLoadGen.incrementAndGet()
        val symbol = currentChartSymbol
        val interval = currentChartInterval
        if (!suppressed && isScreenOn) {
            onChartStreamChanged?.invoke(symbol, interval)
        }
        chartLoadJob = coroutineScope?.launch(Dispatchers.IO) {
            try {
                val klines = klineFetcher?.invoke(symbol, interval) ?: emptyList()
                mainHandler.post {
                    if (gen != chartLoadGen.get() || !isMiniChartShowing ||
                        symbol != currentChartSymbol || interval != currentChartInterval
                    ) return@post
                    miniChartView?.setChartData(klines)
                    val currentPrice = latestPriceMap[symbol] ?: latestPriceMap[symbol.uppercase()]
                    val latestLivePrice = currentPrice?.price?.toFloat()
                    if (latestLivePrice != null && latestLivePrice > 0f) {
                        miniChartView?.updateLivePrice(latestLivePrice)
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Failed to load klines: ${e.message}")
                mainHandler.post {
                    if (gen != chartLoadGen.get() || !isMiniChartShowing ||
                        symbol != currentChartSymbol || interval != currentChartInterval
                    ) return@post
                    miniChartView?.setChartError("차트 로드 실패")
                }
            }
        }
    }

    @Volatile
    private var isScreenOn = true

    fun onScreenStateChanged(screenOn: Boolean) {
        runOnMainThread {
            isScreenOn = screenOn
            if (!screenOn) {
                chartLoadGen.incrementAndGet()
                chartLoadJob?.cancel(); chartLoadJob = null
                stopChartRefreshLoop()
                if (isMiniChartShowing) onChartStreamChanged?.invoke(null, null)
            } else {
                if (isMiniChartShowing && !suppressed) {
                    loadChartData()
                    startChartRefreshLoop()
                }
            }
        }
    }

    private fun startChartRefreshLoop() {
        chartRefreshJob?.cancel()
        if (suppressed) return
        chartRefreshJob = coroutineScope?.launch(Dispatchers.IO) {
            while (isMiniChartShowing && isScreenOn && !suppressed) {
                delay(300_000L)
                if (!isMiniChartShowing || !isScreenOn || suppressed) break
                try {
                    val symbol = currentChartSymbol
                    val interval = currentChartInterval
                    val klines = klineFetcher?.invoke(symbol, interval) ?: emptyList()
                    if (klines.isNotEmpty()) {
                        mainHandler.post {
                            if (isMiniChartShowing && isScreenOn &&
                                symbol == currentChartSymbol && interval == currentChartInterval
                            ) {
                                miniChartView?.setChartData(klines)
                                val currentPrice = latestPriceMap[symbol] ?: latestPriceMap[symbol.uppercase()]
                                val livePrice = currentPrice?.price?.toFloat()
                                if (livePrice != null && livePrice > 0f) {
                                    miniChartView?.updateLivePrice(livePrice)
                                }
                            }
                        }
                    }
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (_: Exception) {}
            }
        }
    }

    private fun stopChartRefreshLoop() {
        chartRefreshJob?.cancel()
        chartRefreshJob = null
    }
}
