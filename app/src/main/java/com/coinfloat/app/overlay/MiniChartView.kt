package com.coinfloat.app.overlay

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import com.coinfloat.app.market.KlineItem
import java.util.Locale
import kotlin.math.abs

@SuppressLint("ViewConstructor")
class MiniChartView(
    context: Context,
    private val onIntervalSelected: (String) -> Unit,
    private val onSymbolToggleClicked: () -> Unit,
    private val onExpandClicked: () -> Unit,
    private val onCloseClicked: () -> Unit
) : FrameLayout(context) {

    private val density = resources.displayMetrics.density
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    private val tvSymbol: TextView
    private val tvPrice: TextView
    private val scrollContainer: HorizontalScrollView
    private val intervalButtons = mutableMapOf<String, TextView>()
    private val chartView: CandleStickChartView
    val resizeGripView: TextView
    private val bgDrawable: GradientDrawable

    private var currentInterval = "15m"
    private var lastPriceFloat: Float? = null
    private var lastColor: Int = UP
    private var shownSymbol: String? = null
    private var shownPrice: String? = null

    // Moving window callbacks
    var onMoveStart: (() -> Unit)? = null
    var onMoveDelta: ((dx: Int, dy: Int) -> Unit)? = null
    var onMoveEnd: (() -> Unit)? = null

    // Resizing window callbacks
    var onResizeStart: (() -> Unit)? = null
    var onResizeDelta: ((dx: Int, dy: Int) -> Unit)? = null
    var onResizeEnd: (() -> Unit)? = null

    init {
        // Rounded semi-transparent container background
        val cornerPx = 8f * density
        bgDrawable = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerPx
            setColor(Color.argb(242, 0x1E, 0x20, 0x24)) // 95% dark slate
            setStroke((1 * density).toInt().coerceAtLeast(1), Color.argb(180, 0x43, 0x4A, 0x54))
        }
        background = bgDrawable

        // Main content vertical container
        val contentLayout = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            clipToPadding = true
            val padH = (10 * density).toInt()
            val padV = (8 * density).toInt()
            setPadding(padH, padV, padH, padV)
        }

        // 1. Top Header Row: Symbol, Price, Interval Tabs, Expand/Close Buttons
        val headerLayout = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = (4 * density).toInt()
            }
        }

        // Symbol & Price container (Can be dragged to move window OR tapped to cycle symbols)
        val symbolContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            setPadding(0, 0, (6 * density).toInt(), 0)
        }

        tvSymbol = TextView(context).apply {
            textSize = 12f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            text = "BTCUSDT"
        }

        tvPrice = TextView(context).apply {
            textSize = 10f
            setTextColor(Color.parseColor("#0ECB81"))
            typeface = Typeface.MONOSPACE
            text = "—"
        }

        symbolContainer.addView(tvSymbol)
        symbolContainer.addView(tvPrice)

        setupMoveOrClickTouch(symbolContainer, onClick = { onSymbolToggleClicked() })
        headerLayout.addView(symbolContainer)

        // Interval Tabs inside HorizontalScrollView: 1m, 3m, 5m, 15m, 30m, 1h, 4h, 1d
        val intervals = listOf("1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d")
        scrollContainer = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            // more intervals than fit: the edges fade instead of cutting a chip in half, so it reads as "slide for more"
            isHorizontalFadingEdgeEnabled = true
            setFadingEdgeLength((14 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = (4 * density).toInt()
            }
        }

        val tabsLayout = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        for (interval in intervals) {
            val btn = TextView(context).apply {
                text = interval
                textSize = 9f
                setPadding(
                    (5 * density).toInt(),
                    (2 * density).toInt(),
                    (5 * density).toInt(),
                    (2 * density).toInt()
                )
                gravity = Gravity.CENTER
                setOnClickListener {
                    setActiveInterval(interval)
                    onIntervalSelected(interval)
                }
            }
            intervalButtons[interval] = btn
            tabsLayout.addView(btn)
        }
        scrollContainer.addView(tabsLayout)
        updateTabStyles()
        headerLayout.addView(scrollContainer)

        // Expand button (⛶)
        val btnExpand = TextView(context).apply {
            text = "⛶"
            textSize = 13f
            setTextColor(Color.parseColor("#848E9C"))
            gravity = Gravity.CENTER
            setPadding((5 * density).toInt(), 0, (5 * density).toInt(), 0)
            setOnClickListener { onExpandClicked() }
        }
        headerLayout.addView(btnExpand)

        // Close button (✕)
        val btnClose = TextView(context).apply {
            text = "✕"
            textSize = 13f
            setTextColor(Color.parseColor("#848E9C"))
            gravity = Gravity.CENTER
            setPadding((5 * density).toInt(), 0, (2 * density).toInt(), 0)
            setOnClickListener { onCloseClicked() }
        }
        headerLayout.addView(btnClose)

        contentLayout.addView(headerLayout)

        // 2. Candlestick Canvas View (Expands to fill remaining height)
        chartView = CandleStickChartView(context).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        contentLayout.addView(chartView)

        addView(
            contentLayout,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        )

        // 3. Touch Resize Grip Handle in bottom-right corner (Enlarged 46dp touch area)
        val gripSize = (46 * density).toInt()
        resizeGripView = TextView(context).apply {
            text = "⇲"
            textSize = 14f
            setTextColor(Color.parseColor("#F0B90B")) // Binance Gold accent
            gravity = Gravity.BOTTOM or Gravity.END
            setPadding(0, 0, (6 * density).toInt(), (4 * density).toInt())
        }

        val gripParams = LayoutParams(gripSize, gripSize).apply {
            gravity = Gravity.BOTTOM or Gravity.END
        }
        setupResizeTouch(resizeGripView)
        addView(resizeGripView, gripParams)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupMoveOrClickTouch(view: View, onClick: () -> Unit) {
        var startX = 0f
        var startY = 0f
        var isMoved = false
        var downTime = 0L

        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = event.rawX
                    startY = event.rawY
                    isMoved = false
                    downTime = System.currentTimeMillis()
                    onMoveStart?.invoke()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - startX).toInt()
                    val dy = (event.rawY - startY).toInt()
                    if (isMoved || abs(dx) > touchSlop || abs(dy) > touchSlop) {
                        isMoved = true
                        onMoveDelta?.invoke(dx, dy)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (isMoved) {
                        onMoveEnd?.invoke()
                    } else {
                        val duration = System.currentTimeMillis() - downTime
                        if (duration < 400) {
                            onClick()
                        }
                        onMoveEnd?.invoke()
                    }
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    onMoveEnd?.invoke()
                    true
                }
                else -> false
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupResizeTouch(view: View) {
        var startX = 0f
        var startY = 0f

        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = event.rawX
                    startY = event.rawY
                    // Visual feedback: gold highlight border during resize
                    bgDrawable.setStroke((2 * density).toInt().coerceAtLeast(2), Color.parseColor("#F0B90B"))
                    onResizeStart?.invoke()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - startX).toInt()
                    val dy = (event.rawY - startY).toInt()
                    onResizeDelta?.invoke(dx, dy)
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    // Restore normal border
                    bgDrawable.setStroke((1 * density).toInt().coerceAtLeast(1), Color.argb(180, 0x43, 0x4A, 0x54))
                    onResizeEnd?.invoke()
                    true
                }
                else -> false
            }
        }
    }

    // Called on every price tick: only touches the TextViews when what they show changed (setText re-lays them out).
    fun updateHeader(symbol: String, priceStr: String?, currentPrice: Float? = null, changePercent: Float? = null) {
        if (symbol != shownSymbol) {
            shownSymbol = symbol
            tvSymbol.text = "$symbol ›"          // tap the name to switch to the next coin
            lastPriceFloat = null
        }
        if (currentPrice != null) {
            val prev = lastPriceFloat
            if (prev != null) {
                if (currentPrice > prev) lastColor = upColor else if (currentPrice < prev) lastColor = downColor
            }
            lastPriceFloat = currentPrice
        }
        val price = priceStr ?: "—"
        val key = price + "|" + lastColor + "|" + (changePercent?.let { String.format(Locale.US, "%+.2f%%", it) } ?: "")
        if (key == shownPrice) return
        shownPrice = key
        tvPrice.setTextColor(lastColor)
        tvPrice.text = if (changePercent == null) price else SpannableStringBuilder(price).apply {
            append("  ")
            val start = length
            append(String.format(Locale.US, "%+.2f%%", changePercent))
            setSpan(ForegroundColorSpan(if (changePercent >= 0f) upColor else downColor), start, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    fun setActiveInterval(interval: String) {
        currentInterval = interval
        chartView.setInterval(interval)
        updateTabStyles()
        val btn = intervalButtons[interval]
        if (btn != null) {
            scrollContainer.post {
                // the picked interval in the middle, with its neighbours visible on both sides
                scrollContainer.smoothScrollTo((btn.left + btn.width / 2 - scrollContainer.width / 2).coerceAtLeast(0), 0)
            }
        }
    }

    private fun updateTabStyles() {
        val activeBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = 4f * density
            setColor(Color.parseColor("#2B313A"))
        }

        for ((interval, btn) in intervalButtons) {
            if (interval == currentInterval) {
                btn.background = activeBg
                btn.setTextColor(Color.parseColor("#F0B90B")) // Binance Gold / Yellow
                btn.typeface = Typeface.DEFAULT_BOLD
            } else {
                btn.background = null
                btn.setTextColor(Color.parseColor("#848E9C"))
                btn.typeface = Typeface.DEFAULT
            }
        }
    }

    fun setChartData(items: List<KlineItem>) {
        chartView.setData(items)
    }

    fun setChartLoading() {
        chartView.setLoading()
    }

    fun setChartError(message: String) {
        chartView.setError(message)
    }

    private var upColor = UP
    private var downColor = DOWN

    fun setUpDownColors(up: Int, down: Int) {
        if (up == upColor && down == downColor) return
        upColor = up; downColor = down
        lastColor = up
        shownPrice = null              // repaint the header with the new colors on the next tick
        chartView.setUpDownColors(up, down)
    }

    fun applyKline(item: KlineItem) {
        chartView.applyKline(item)
    }

    fun updateLivePrice(price: Float) {
        chartView.updateLastPrice(price)
    }

    fun applyBackgroundStyle(colorHex: String?, @Suppress("UNUSED_PARAMETER") opacity: Float) {
        val baseColor = try {
            Color.parseColor(colorHex ?: "#1E2024")
        } catch (_: Exception) {
            Color.parseColor("#1E2024")
        }
        // the price box's colour, but always solid: a see-through or light chart window let the apps behind show through the
        // candles, and its white and grey labels vanished on a light colour (then the default dark slate is used)
        val lum = (0.299 * Color.red(baseColor) + 0.587 * Color.green(baseColor) + 0.114 * Color.blue(baseColor)) / 255.0
        val solid = if (lum > 0.45) Color.parseColor("#1E2024") else baseColor
        val bgWithAlpha = Color.argb(255, Color.red(solid), Color.green(solid), Color.blue(solid))
        bgDrawable.setColor(bgWithAlpha)
    }

    private companion object {
        val UP = Color.parseColor("#0ECB81")
        val DOWN = Color.parseColor("#F6465D")
    }
}
