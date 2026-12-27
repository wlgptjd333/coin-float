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

class OverlayController(private val context: Context) {

    companion object {
        private const val TAG = "OverlayController"
    }

    private val windowManager: WindowManager =
        context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager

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
                val chart = miniChartView ?: return@runOnMainThread
                chart.applyKline(event.item)      // the header follows with the same frame
                reloadAfterGap(gap = chart.takeMissedCandles())
                retryOnLiveData()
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
            pulledInside = false
            return Pair(defaultX, defaultY)
        }

        // Saved on a differently sized/oriented screen: pull the box back inside the visible area
        // (without overwriting the saved spot, so it returns to it when the orientation flips back).
        val viewW = overlayView?.width?.takeIf { it > 0 } ?: (40 * density).toInt()
        val viewH = overlayView?.height?.takeIf { it > 0 } ?: (30 * density).toInt()
        val maxX = (screenWidth - viewW).coerceAtLeast(0)
        val maxY = (screenHeight - viewH).coerceAtLeast(0)
        val x = settings.overlayX.coerceIn(0, maxX)
        pulledInside = EdgeSnap.pulledInside(settings.overlayX, x)
        return Pair(x, settings.overlayY.coerceIn(0, maxY))
    }

    /** The box stands where [getSafePosition] pulled it inside this screen, not at its saved spot (see [EdgeSnap.pulledInside]). */
    private var pulledInside = false

    /** Re-clamps the overlay after a rotation / display-size change. */
    fun onConfigurationChanged() {
        runOnMainThread {
            val density = context.resources.displayMetrics.density
            val screen = getRealScreenSize()
            // Night mode, language, a keyboard ...: the screen is the same, the windows stay as they are. After a rotation
            // the chart moves next to the price box again (it was closed before). Another display size or system font
            // size: the views hold their sizes in pixels of the old scale (a TextView does not redo its sp size), so the
            // chart closes and the price box is built again; before, it kept its old text size and padding until the
            // service restarted.
            val fontScale = context.resources.configuration.fontScale
            val oldScreen = laidOutScreen
            val moved = screen != laidOutScreen
            val rescaled = density != laidOutDensity || fontScale != laidOutFontScale
            laidOutDensity = density
            laidOutFontScale = fontScale
            if (rescaled) hideMiniChart()
            if (!isOverlayAttached || overlayView == null) {
                laidOutScreen = screen
                return@runOnMainThread
            }
            if (rescaled) {
                val listener = onPositionSavedListener
                if (listener != null) {
                    removeOverlayInternal()
                    laidOutScreen = screen
                    show(latestSettings, latestSymbolInfoMap, latestPriceMap, listener)
                    return@runOnMainThread
                }
            }
            laidOutScreen = screen
            val params = layoutParams
            val boxW = overlayView?.width?.takeIf { it > 0 } ?: lastBoxW
            val rightX = if (moved && params != null && !isDragging) EdgeSnap.onNewScreen(params.x, boxW, oldScreen.first, screen.first, pulledInside) else null
            // Flush against the right side before the turn: flush against it after, and saved there. Before, only x was
            // clamped, so a box at the right side of the portrait screen stood in the middle of the landscape one. The
            // saved height stays, so the box still returns to it when the screen turns back.
            val savedY = latestSettings.overlayY.takeIf { it >= 0 } ?: params?.y ?: 0
            val (posX, posY) = getSafePosition(
                if (rightX != null) latestSettings.copy(overlayX = rightX, overlayY = savedY) else latestSettings
            )
            updatePosition(posX, posY)
            if (rightX != null) {
                lastAppliedOverlayX = rightX
                lastAppliedOverlayY = savedY
                onPositionSavedListener?.invoke(rightX, savedY)
            }
            if (moved) layoutMiniChart(latestSettings, besideBox = true)
        }
    }

    private var laidOutScreen = getRealScreenSize()
    /** The price box's last laid-out width: a hidden box (the app in front) may report none when the screen turns. */
    private var lastBoxW = 0
    private var laidOutDensity = context.resources.displayMetrics.density
    private var laidOutFontScale = context.resources.configuration.fontScale

    /** The chart's size in px: the chosen size, as far as it fits the screen. */
    private fun miniChartSize(settings: OverlaySettings): Pair<Int, Int> {
        val density = context.resources.displayMetrics.density
        val (screenW, screenH) = getRealScreenSize()
        val (wDp, hDp) = settings.getChartDimensionsDp()
        val minW = (160 * density).toInt()
        val minH = (110 * density).toInt()
        return Pair(
            (wDp * density).toInt().coerceIn(minW, (screenW - (16 * density).toInt()).coerceAtLeast(minW)),
            (hDp * density).toInt().coerceIn(minH, (screenH - (32 * density).toInt()).coerceAtLeast(minH))
        )
    }

    private fun placeByBox(box: WindowManager.LayoutParams, w: Int, h: Int): Pair<Int, Int> {
        val density = context.resources.displayMetrics.density
        val (screenW, screenH) = getRealScreenSize()
        return MiniChartPlacement.place(
            boxX = box.x, boxY = box.y,
            boxW = overlayView?.width?.takeIf { it > 0 } ?: (40 * density).toInt(),
            boxH = overlayView?.height?.takeIf { it > 0 } ?: (35 * density).toInt(),
            chartW = w, chartH = h, screenW = screenW, screenH = screenH,
            gap = (6 * density).toInt(), margin = (8 * density).toInt(), bottomMargin = (16 * density).toInt()
        )
    }

    /** Sizes the open chart for [settings] and keeps it on the screen, or puts it next to the price box again. */
    private fun layoutMiniChart(settings: OverlaySettings, besideBox: Boolean = false) {
        val view = miniChartView ?: return
        val p = miniChartParams ?: return
        val (w, h) = miniChartSize(settings)
        val (screenW, screenH) = getRealScreenSize()
        val box = layoutParams
        val (x, y) = if (besideBox && box != null) placeByBox(box, w, h)
        else p.x.coerceIn(0, (screenW - w).coerceAtLeast(0)) to p.y.coerceIn(0, (screenH - h).coerceAtLeast(0))
        if (p.width == w && p.height == h && p.x == x && p.y == y) return
        p.width = w; p.height = h; p.x = x; p.y = y
        try {
            windowManager.updateViewLayout(view, p)
        } catch (e: Exception) {
            Log.e(TAG, "Error updating mini chart layout: ${e.message}")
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
                chartLoadJob?.cancel(); chartLoadJob = null; cancelGapLoad()
                stopChartRefreshLoop()
                if (isMiniChartShowing) onChartStreamChanged?.invoke(null, null)
            } else {
                // Pressing the power key in the app stops it before SCREEN_OFF arrives, so isScreenOn may still say on:
                // the prices below (a gap load, a retry) and the chart would load and subscribe its stream for a dark
                // screen. isInteractive is already off then; the screen-on event that follows resumes the chart as usual.
                if (!powerManager.isInteractive) isScreenOn = false
                if (latestPriceMap.isNotEmpty()) {
                    applyPricesToViews(latestPriceMap, latestSymbolInfoMap)
                }
                if (isMiniChartShowing && isScreenOn) {
                    resumeChartData()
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
            lastAppliedOverlayX = settings.overlayX
            lastAppliedOverlayY = settings.overlayY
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
            view.addOnLayoutChangeListener { _, left, _, right, _, oldLeft, _, oldRight, _ ->
                val oldW = oldRight - oldLeft
                val newW = right - left
                if (newW > 0) lastBoxW = newW
                if (oldW <= 0 && newW > 0) mainHandler.post { placeOnFirstLayout(view, params, newW) }
                else if (oldW != newW) mainHandler.post { keepRightEdge(view, params, oldW, newW) }
            }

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
            val p = layoutParams
            val w = view.width.takeIf { it > 0 } ?: lastBoxW
            flushRightX = if (p != null && w > 0 && p.x + w == laidOutScreen.first) p.x else null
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
                lastBoxW = 0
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
            if (isMiniChartShowing && (!settings.isChartEnabled || currentChartSymbol !in settings.selectedSymbols)) {
                hideMiniChart()
            } else if (isMiniChartShowing) {
                miniChartView?.applyBackgroundStyle(settings.backgroundColorHex, settings.backgroundOpacity)
                com.coinfloat.app.ui.UpDown.colors(context, settings).let { (u, d) -> miniChartView?.setUpDownColors(u, d) }
                layoutMiniChart(settings)
                updateMiniChartHeader()     // the "›" follows the coin list now, not with the next price (none while paused)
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
            // Any coin's tick lands here. A price this chart already got is older than its candles by now: applying it again
            // pulled the candle back and flipped its color.
            val price = prices[currentChartSymbol]?.price
            if (price != null && price !== chartFeedPrice) {
                chartFeedPrice = price
                price.toFloat().takeIf { it > 0f }?.let { miniChartView?.updateLivePrice(it) }
                reloadAfterGap(gap = miniChartView?.takeMissedCandles() == true)
                retryOnLiveData()
            }
            updateMiniChartHeader()
        }
    }

    /** The feed price the chart was last given (the instance, see [applyPricesToViews]). */
    private var chartFeedPrice: java.math.BigDecimal? = null

    private fun updateMiniChartHeader() {
        val marketPrice = latestPriceMap[currentChartSymbol]
        val info = latestSymbolInfoMap[currentChartSymbol]
        miniChartView?.updateHeader(
            headerName(currentChartSymbol, info),
            marketPrice?.price,
            info?.tickSize,
            marketPrice?.dayChangePercent(),
            canCycle = latestSettings.selectedSymbols.size > 1
        )
    }

    // The header's coin name, made again only when the coin or its details change: every coin's tick asks for it, and a
    // Hyperliquid name ("xyz:TSLA (HL)") was a new string each time.
    private var headerNameSymbol: String? = null
    private var headerNameInfo: SymbolInfo? = null
    private var headerNameText = ""
    private fun headerName(symbol: String, info: SymbolInfo?): String {
        if (symbol != headerNameSymbol || info != headerNameInfo) {
            headerNameSymbol = symbol
            headerNameInfo = info
            headerNameText = com.coinfloat.app.market.displaySymbol(symbol, info)
        }
        return headerNameText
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
        val drag = DragGesture(ViewConfiguration.get(context).scaledTouchSlop)
        var initialX = 0
        var initialY = 0
        var downY = 0f
        var downTime = 0L
        // the screen's size, read once per gesture: currentWindowMetrics asks the window manager (a binder call on
        // Android 11 to 13), and a drag moves the window up to 120 times a second
        var gestureScreen: Pair<Int, Int>? = null

        val dm = context.resources.displayMetrics
        val density = dm.density

        // Dropped, or the system took the gesture away (ACTION_CANCEL): snap and save where the window now is. A cancelled
        // drag left the window at a spot that was never saved, so the next rotation or hide / show put it back there.
        fun drop() {
            isDragging = false
            pulledInside = false                        // put here by hand: saved here
            snapToEdge(view, params)
            lastAppliedOverlayX = params.x
            lastAppliedOverlayY = params.y
            onPositionSavedListener?.invoke(params.x, params.y)
        }

        // TalkBack's double tap is a click, not a touch: without a click listener the window did nothing for it
        // (touches never reach it, the touch listener below takes them all)
        view.setOnClickListener { handleOverlayClick(null) }
        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    drag.down(event.getPointerId(0), event.rawX, event.rawY)
                    downY = event.y
                    downTime = System.currentTimeMillis()
                    isDragging = false
                    gestureScreen = null
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (drag.move(event.getPointerId(0), event.rawX, event.rawY)) {
                        if (!isDragging) {
                            isDragging = true
                            if (isMiniChartShowing) {
                                hideMiniChart()
                            }
                        }
                        val (screenWidth, screenHeight) = gestureScreen ?: getRealScreenSize().also { gestureScreen = it }
                        val viewW = if (view.width > 0) view.width else (40 * density).toInt()
                        val viewH = if (view.height > 0) view.height else (30 * density).toInt()
                        val maxSafeX = (screenWidth - viewW).coerceAtLeast(0)
                        val maxSafeY = (screenHeight - viewH).coerceAtLeast(0)

                        params.x = (initialX + drag.dx).coerceIn(0, maxSafeX)
                        params.y = (initialY + drag.dy).coerceIn(0, maxSafeY)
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
                        drop()
                    } else {
                        val duration = System.currentTimeMillis() - downTime
                        if (duration < 350) {
                            handleOverlayClick(view.symbolAt(downY))
                        }
                    }
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    if (isDragging) drop()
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
        val viewW = if (view.width > 0) view.width else return
        params.x = EdgeSnap.drop(params.x, viewW, screenWidth, (24 * density).toInt()) ?: return
        try {
            windowManager.updateViewLayout(view, params)
        } catch (e: Exception) {
            Log.e(TAG, "Error snapping overlay: ${e.message}")
        }
    }

    /** The saved x of a box that was flush against the right side when it was last taken off the screen, else null. */
    private var flushRightX: Int? = null

    /** The box got its first width: one saved flush against the right side is flush on this screen too (see [EdgeSnap.onFirstLayout]). */
    private fun placeOnFirstLayout(view: OverlayView, params: WindowManager.LayoutParams, viewW: Int) {
        if (isDragging || overlayView !== view || layoutParams !== params) return
        val savedX = latestSettings.overlayX
        val wasFlush = flushRightX != null && flushRightX == savedX
        flushRightX = null
        val (screenW, screenH) = getRealScreenSize()
        val x = EdgeSnap.onFirstLayout(savedX, viewW, screenW, screenH, wasFlush)?.takeIf { it != params.x } ?: return
        params.x = x
        try {
            windowManager.updateViewLayout(view, params)
        } catch (e: Exception) {
            Log.e(TAG, "Error placing overlay at the right edge: ${e.message}")
            return
        }
        pulledInside = false
        val savedY = latestSettings.overlayY.takeIf { it >= 0 } ?: params.y
        lastAppliedOverlayX = x
        lastAppliedOverlayY = savedY
        onPositionSavedListener?.invoke(x, savedY)
    }

    /** The box got wider or narrower: one snapped to the right side stays flush against it (see [EdgeSnap.keepRight]). */
    private fun keepRightEdge(view: OverlayView, params: WindowManager.LayoutParams, oldW: Int, newW: Int) {
        if (isDragging || overlayView !== view || layoutParams !== params) return
        val (screenWidth, _) = getRealScreenSize()
        params.x = EdgeSnap.keepRight(params.x, oldW, newW, screenWidth) ?: return
        try {
            windowManager.updateViewLayout(view, params)
        } catch (e: Exception) {
            Log.e(TAG, "Error keeping overlay at the right edge: ${e.message}")
            return
        }
        // shown again after a restart, it is flush there too; a box only pulled against the side keeps its saved spot
        if (!pulledInside) {
            val savedY = latestSettings.overlayY.takeIf { it >= 0 } ?: params.y
            lastAppliedOverlayX = params.x
            lastAppliedOverlayY = savedY
            onPositionSavedListener?.invoke(params.x, savedY)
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
            currentChartInterval = MiniIntervals.chipFor(latestSettings.defaultChartInterval)
            showMiniChart()
        }
    }

    fun showMiniChart() {
        runOnMainThread {
            if (isMiniChartShowing) return@runOnMainThread
            if (!Settings.canDrawOverlays(context)) return@runOnMainThread

            val baseParams = layoutParams ?: return@runOnMainThread
            val density = context.resources.displayMetrics.density
            val (chartWidth, chartHeight) = miniChartSize(latestSettings)
            val (chartX, chartY) = placeByBox(baseParams, chartWidth, chartHeight)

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
                    // the chip already showing its candles: nothing to do (it blanked the chart and loaded them again)
                    if (interval != currentChartInterval || chartCandlesFor != "$currentChartSymbol $interval") {
                        currentChartInterval = interval
                        loadChartData()
                    }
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
            var moveScreen: Pair<Int, Int>? = null      // read once per gesture (see setupDragListener)
            view.onMoveStart = {
                startMoveX = miniChartParams?.x ?: params.x
                startMoveY = miniChartParams?.y ?: params.y
                moveScreen = null
            }
            view.onMoveDelta = { dx, dy ->
                val p = miniChartParams
                if (p != null) {
                    val (sW, sH) = moveScreen ?: getRealScreenSize().also { moveScreen = it }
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
            var resizeScreen = Pair(0, 0)
            view.onResizeStart = {
                startResizeW = miniChartParams?.width ?: params.width
                startResizeH = miniChartParams?.height ?: params.height
                resizeScreen = getRealScreenSize()
            }
            view.onResizeDelta = { dx, dy ->
                val p = miniChartParams
                if (p != null) {
                    val (sW, sH) = resizeScreen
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
            chartLoadJob?.cancel(); cancelGapLoad()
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
            chartCandlesFor = null
        }
    }

    /** [attempt] > 0: a retry after a failed load, which leaves the message on screen until it succeeds. */
    private fun loadChartData(attempt: Int = 0) {
        val chart = miniChartView ?: return
        val symbol = currentChartSymbol
        val interval = currentChartInterval
        // the candles about to load are newer than the price known now
        chartFeedPrice = latestPriceMap[symbol]?.price
        if (attempt == 0) {
            chartRetry.reset()
            chartCandlesFor = null
            chart.setChartLoading()
            chart.setActiveInterval(interval)
            updateMiniChartHeader()
        }

        // A newer request (user switched symbol/interval) supersedes this one: cancel it and, as
        // a safety net for responses already in flight, drop any result whose generation no longer matches.
        chartLoadJob?.cancel()
        cancelGapLoad()                         // the full load has the candles a gap load would get
        val gen = chartLoadGen.incrementAndGet()
        if (attempt == 0 && !suppressed && isScreenOn) {
            onChartStreamChanged?.invoke(symbol, interval)
        }
        fun onResult(show: (MiniChartView) -> Unit) = mainHandler.post {
            if (gen == chartLoadGen.get() && isMiniChartShowing) miniChartView?.let(show)
        }
        chartLoadJob = coroutineScope?.launch(Dispatchers.IO) {
            try {
                val klines = klineFetcher?.invoke(symbol, interval) ?: emptyList()
                onResult { chartRetry.reset(); it.setChartData(klines); chartCandlesFor = chartKey(symbol, interval, klines) }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Failed to load klines: ${e.message}")
                onResult { chartRetry.failed(attempt); chartCandlesFor = null; it.setChartError("차트를 불러올 수 없어요") }
                // try again by itself: 3 s, 6 s, 12 s ... at most a minute apart (stops when the chart closes or hides),
                // or at once when live data shows the network works again (retryOnLiveData)
                delay(ChartLoadRetry.delayMs(attempt))
                onResult { loadChartData(attempt + 1) }
            }
        }
    }

    private val chartRetry = ChartLoadRetry()

    /** The coin and interval of the candles on screen, or null while it shows none (loading, an error, closed). */
    private var chartCandlesFor: String? = null

    private fun chartKey(symbol: String, interval: String, klines: List<KlineItem>): String? =
        if (klines.isEmpty()) null else "$symbol $interval"

    /**
     * The chart shows again after the screen was off or the app was in front: its candles are only stale, so they stay
     * on screen and load again in the background (replaced when that works, kept when it fails), like after a gap in
     * the live data. Before, every unlock blanked the chart to "차트 불러오는 중…" until the load came back. A chart
     * with no candles of its coin and interval loads as usual.
     */
    private fun resumeChartData() {
        if (miniChartView == null) return
        if (chartCandlesFor == null || chartCandlesFor != "$currentChartSymbol $currentChartInterval") {
            loadChartData()
            return
        }
        onChartStreamChanged?.invoke(currentChartSymbol, currentChartInterval)
        reloadAfterGap(force = true)
    }

    /**
     * Candles of the chart's coin came from the 5-minute refresh or a gap load while "차트를 불러올 수 없어요" waited for its
     * retry: that retry is dropped (and a result of it already posted, by the new generation), so it neither loads
     * once more nor puts the error back over these candles when it fails.
     */
    private fun chartDataRecovered() {
        if (!chartRetry.recovered()) return
        chartLoadGen.incrementAndGet()
        chartLoadJob?.cancel(); chartLoadJob = null
    }

    /** Live data for the chart's coin while it shows "차트를 불러올 수 없어요": try the load now, not at the end of the wait. */
    private fun retryOnLiveData() {
        if (suppressed || !isScreenOn) return
        val attempt = chartRetry.onLiveData()
        if (attempt > 0) loadChartData(attempt)
    }

    private var gapLoadJob: Job? = null
    private val gapReload = GapReload()

    private fun cancelGapLoad() {
        gapLoadJob?.cancel(); gapLoadJob = null
        gapReload.reset()
    }

    /**
     * Live data skipped whole candles (the feed was down for a while, or closed between pulses): the chart lacked them,
     * and the last one before the gap kept a close that was never final, until the next 5-minute refresh. Loads the
     * candles again in the background, the chart staying as it is meanwhile (and when the load fails). Called with every
     * live update of the chart's coin: [GapReload] decides when a load is due (at most once a minute, and a gap seen
     * while a load runs or during that minute is loaded once it is over).
     */
    private fun reloadAfterGap(gap: Boolean = false, force: Boolean = false) {
        if (suppressed || !isScreenOn) return
        val token = gapReload.request(android.os.SystemClock.elapsedRealtime(), gap, force)
        if (token == 0) return
        val symbol = currentChartSymbol
        val interval = currentChartInterval
        val gen = chartLoadGen.get()            // a newer load, a coin / interval switch, a close or the screen going off wins
        gapLoadJob = coroutineScope?.launch(Dispatchers.IO) {
            val klines = try {
                klineFetcher?.invoke(symbol, interval)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            val data = klines?.takeIf { it.isNotEmpty() }
            mainHandler.post {
                gapReload.finished(token, data != null)
                if (data != null && gen == chartLoadGen.get() && isMiniChartShowing &&
                    symbol == currentChartSymbol && interval == currentChartInterval
                ) {
                    miniChartView?.setChartData(data)
                    chartCandlesFor = chartKey(symbol, interval, data)
                    chartDataRecovered()
                }
            }
        }
        if (gapLoadJob == null) gapReload.finished(token, false)
    }

    @Volatile
    private var isScreenOn = true

    fun onScreenStateChanged(screenOn: Boolean) {
        runOnMainThread {
            if (isScreenOn == screenOn) return@runOnMainThread      // screen on and unlock both report it: load once
            isScreenOn = screenOn
            if (!screenOn) {
                chartLoadGen.incrementAndGet()
                chartLoadJob?.cancel(); chartLoadJob = null; cancelGapLoad()
                stopChartRefreshLoop()
                if (isMiniChartShowing) onChartStreamChanged?.invoke(null, null)
            } else {
                if (isMiniChartShowing && !suppressed) {
                    resumeChartData()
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
                                chartCandlesFor = chartKey(symbol, interval, klines)
                                chartDataRecovered()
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
