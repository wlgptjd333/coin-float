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
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import com.coinfloat.app.market.KlineItem
import com.coinfloat.app.market.PriceFormatter
import java.util.Locale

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
    private val tvSwitchHint: TextView
    private val tvPrice: TextView
    private val btnExpand: TextView
    private val btnClose: TextView
    private val scrollContainer: HorizontalScrollView
    private val intervalButtons = mutableMapOf<String, TextView>()
    private val chartView: CandleStickChartView
    val resizeGripView: TextView
    private val bgDrawable: GradientDrawable

    private var currentInterval = "15m"
    private var shownSymbol: String? = null
    private var shownCanCycle: Boolean? = null
    private var shownPrice: String? = null
    private var shownPriceColor: Int = 0
    private var headerRoom = 0                  // px for the price line; 0 until laid out
    private var shownChange = Float.NaN         // NaN: no change shown
    private var feedPrice: java.math.BigDecimal? = null
    private var tickSize: String? = null
    private var changePercent: Float? = null
    private var backdrop: Backdrop? = null
    private var lastBgColor: Int? = null
    // no border at 0 % background, like the price box (it kept a 70 % grey frame around a see-through chart)
    private var border = true

    // Moving window callbacks
    var onMoveStart: (() -> Unit)? = null
    var onMoveDelta: ((dx: Int, dy: Int) -> Unit)? = null

    // Resizing window callbacks
    var onResizeStart: (() -> Unit)? = null
    var onResizeDelta: ((dx: Int, dy: Int) -> Unit)? = null
    var onResizeEnd: (() -> Unit)? = null

    init {
        // Always laid out left to right: the window grows to the right and down from its corner, and the chart's time runs
        // left to right with the price axis on the right. In a right-to-left language (Arabic, Hebrew) the grip used to sit
        // in the bottom-left corner, where dragging it outwards made the chart smaller, and the header price read
        // "1.23%+  104,523.4" (digits alone take the paragraph's direction).
        layoutDirection = View.LAYOUT_DIRECTION_LTR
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
            val padH = (9 * density).toInt()
            val padV = (6 * density).toInt()
            setPadding(padH, padV, padH, padV)
        }

        // 1. Top Header Row: Symbol & Price (weight=1f so Expand/Close never clip even at 160dp width)
        val headerLayout = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = (2 * density).toInt()
            }
        }

        // Symbol & Price container (Can be dragged to move window OR tapped to cycle symbols)
        val symbolContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                1f
            )
            setPadding(0, 0, (4 * density).toInt(), 0)
        }

        tvSymbol = TextView(context).apply {
            textSize = 12f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            text = "BTCUSDT"
        }

        tvPrice = TextView(context).apply {
            textSize = 10f
            setTextColor(Color.parseColor("#0ECB81"))
            typeface = Typeface.MONOSPACE
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            text = "—"
        }

        // the "›" (tap the name for the next coin) beside the name, never cut: a long name such as "xyz:TSLA (HL)" on a
        // narrow chart is shortened instead (in one text the end with the "›" was cut off)
        tvSwitchHint = TextView(context).apply {
            textSize = 12f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            text = " ›"
            visibility = View.GONE
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val nameRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            // the name takes the weight: when both do not fit, only the name gives up room
            addView(tvSymbol, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            addView(tvSwitchHint, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }

        // only as wide as its text: filling the row, the name took the spare room and pushed the "›" away to the right
        symbolContainer.addView(nameRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        symbolContainer.addView(tvPrice)

        setupMoveOrClickTouch(symbolContainer, onClick = { onSymbolToggleClicked() })
        headerLayout.addView(symbolContainer)
        // a resized window: the 24 h change may fit now, or no longer
        symbolContainer.addOnLayoutChangeListener { v, l, _, r, _, oldL, _, oldR, _ ->
            val room = r - l - v.paddingLeft - v.paddingRight
            if (r - l != oldR - oldL) v.post { headerRoom = room; shownPrice = null; renderHeader() }
        }

        // Expand button (⛶)
        val btnMinSize = (30 * density).toInt()
        val btnPadH = (6 * density).toInt()
        val btnPadV = (3 * density).toInt()
        btnExpand = TextView(context).apply {
            text = "⛶"
            textSize = 13f
            contentDescription = "전체 차트 열기"
            setTextColor(Color.parseColor("#848E9C"))
            gravity = Gravity.CENTER
            minWidth = btnMinSize
            minHeight = btnMinSize
            setPadding(btnPadH, btnPadV, btnPadH, btnPadV)
            setOnClickListener { onExpandClicked() }
        }
        headerLayout.addView(btnExpand)

        // Close button (✕)
        btnClose = TextView(context).apply {
            text = "✕"
            textSize = 13f
            contentDescription = "미니 차트 닫기"
            setTextColor(Color.parseColor("#848E9C"))
            gravity = Gravity.CENTER
            minWidth = btnMinSize
            minHeight = btnMinSize
            setPadding(btnPadH, btnPadV, (2 * density).toInt(), btnPadV)
            setOnClickListener { onCloseClicked() }
        }
        headerLayout.addView(btnClose)

        contentLayout.addView(headerLayout)

        // 2. Slim Interval Strip (dedicated full-width row so tabs never vanish on 160-200dp narrow charts)
        scrollContainer = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            // more intervals than fit: the edges fade instead of cutting a chip in half, so it reads as "slide for more"
            isHorizontalFadingEdgeEnabled = true
            setFadingEdgeLength((14 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = (2 * density).toInt()
            }
        }

        val tabsLayout = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        for (interval in MiniIntervals.CHIPS) {
            val btn = TextView(context).apply {
                text = MiniIntervals.label(interval)
                textSize = 10f
                minHeight = (22 * density).toInt()
                setPadding(
                    (7 * density).toInt(),
                    (2 * density).toInt(),
                    (7 * density).toInt(),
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
        contentLayout.addView(scrollContainer)

        // 3. Candlestick Canvas View (Expands to fill remaining height)
        chartView = CandleStickChartView(context).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        chartView.onFrame = { renderHeader() }
        contentLayout.addView(chartView)

        addView(
            contentLayout,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        )

        // 4. Touch Resize Grip Handle in bottom-right corner (compact 36dp so it does not eat live candles)
        val gripSize = (36 * density).toInt()
        resizeGripView = TextView(context).apply {
            text = "⇲"
            textSize = 14f
            contentDescription = "크기 조절"
            alpha = 0.5f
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
        val drag = DragGesture(touchSlop)
        var downTime = 0L

        view.setOnClickListener { onClick() }          // TalkBack's double tap (touches go to the listener below)
        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    drag.down(event.getPointerId(0), event.rawX, event.rawY)
                    downTime = System.currentTimeMillis()
                    onMoveStart?.invoke()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (drag.move(event.getPointerId(0), event.rawX, event.rawY)) {
                        onMoveDelta?.invoke(drag.dx, drag.dy)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!drag.moved && System.currentTimeMillis() - downTime < 400) onClick()
                    true
                }
                MotionEvent.ACTION_CANCEL -> true
                else -> false
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupResizeTouch(view: View) {
        val drag = DragGesture(touchSlop)

        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    drag.down(event.getPointerId(0), event.rawX, event.rawY)
                    view.alpha = 1f
                    // Visual feedback: gold highlight border during resize
                    bgDrawable.setStroke((2 * density).toInt().coerceAtLeast(2), Color.parseColor("#F0B90B"))
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val wasMoved = drag.moved
                    if (drag.move(event.getPointerId(0), event.rawX, event.rawY)) {
                        if (!wasMoved) onResizeStart?.invoke()
                        onResizeDelta?.invoke(drag.dx, drag.dy)
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    view.alpha = 0.5f
                    // Restore normal border
                    bgDrawable.setStroke((1 * density).toInt().coerceAtLeast(1), normalBorderColor())
                    if (drag.moved) {
                        onResizeEnd?.invoke()
                    }
                    true
                }
                else -> false
            }
        }
    }

    /** The coin and what the price feed knows about it. The price and its color come from the candle once there is one. */
    fun updateHeader(
        symbol: String,
        feedPrice: java.math.BigDecimal?,
        tickSize: String?,
        changePercent: Float?,
        canCycle: Boolean
    ) {
        if (symbol != shownSymbol || canCycle != shownCanCycle) {
            shownSymbol = symbol
            shownCanCycle = canCycle
            tvSymbol.text = symbol
            tvSwitchHint.visibility = if (canCycle) View.VISIBLE else View.GONE // tap the name to switch to the next coin
        }
        this.feedPrice = feedPrice
        this.tickSize = tickSize
        this.changePercent = changePercent
        chartView.setTickSize(tickSize)
        renderHeader()
    }

    private fun titleColor(): Int = when (backdrop) {
        Backdrop.LIGHT -> TITLE_LIGHT
        Backdrop.SEE_THROUGH -> TITLE_SEE_THROUGH
        else -> Color.WHITE
    }

    // Called on every price tick: only touches the TextView when what it shows changed (setText re-lays it out). Price,
    // candle, price line and badge all show the forming candle's close in its color. Without candles there is no rise or
    // fall to show, so the price is neutral (it kept the previous coin's color before).
    private fun renderHeader() {
        val candle = chartView.formingCandle()
        val price = formattedPrice(candle)
        val color = if (candle != null) LiveColor.of(candle.open, candle.close, upColor, downColor) else titleColor()
        // a plain float (NaN for none): this runs with every frame, and a Float? was a new box each time
        val cp = changePercent
        val change = if (cp != null) com.coinfloat.app.market.shownPercent(cp) else Float.NaN
        if (price == shownPrice && color == shownPriceColor && (change == shownChange || change.isNaN() && shownChange.isNaN())) return
        shownPrice = price
        shownPriceColor = color
        shownChange = change
        tvPrice.setTextColor(color)
        // a small window has no room for both: the price alone, not a change cut to "+1…"
        val changeText = if (change.isNaN()) "" else "  " + String.format(Locale.US, "%+.2f%%", change)
        val fits = headerRoom <= 0 || tvPrice.paint.measureText(price + changeText) <= headerRoom
        tvPrice.text = if (changeText.isEmpty() || !fits) price else SpannableStringBuilder(price).apply {
            val start = length
            append(changeText)
            setSpan(ForegroundColorSpan(if (change >= 0f) upColor else downColor), start, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    private val headerPrice = HeaderPriceText(
        { close, tick -> PriceFormatter.formatPrice(close.toString(), tick) },
        { feed, tick -> PriceFormatter.formatPrice(feed, tick) }
    )

    private fun formattedPrice(candle: KlineItem?): String =
        if (candle != null) headerPrice.ofClose(candle.close, tickSize) else headerPrice.ofFeed(feedPrice, tickSize)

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
        val light = backdrop == Backdrop.LIGHT
        val seeThrough = backdrop == Backdrop.SEE_THROUGH
        val activeBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = 4f * density
            setColor(if (seeThrough) Color.argb(60, 0x84, 0x8E, 0x9C) else Color.parseColor(if (light) "#DCE0E6" else "#2B313A"))
        }
        val activeText = Color.parseColor(if (light) "#B58100" else if (seeThrough) "#C99200" else "#F0B90B")
        val idleText = Color.parseColor(if (light) "#525B68" else "#848E9C")

        for ((interval, btn) in intervalButtons) {
            btn.isSelected = interval == currentInterval      // TalkBack reads the picked interval as selected
            if (interval == currentInterval) {
                btn.background = activeBg
                btn.setTextColor(activeText)
                btn.typeface = Typeface.DEFAULT_BOLD
            } else {
                btn.background = null
                btn.setTextColor(idleText)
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
        chartView.setUpDownColors(up, down)
        shownPrice = null              // the change's color is not part of the comparison
        renderHeader()
    }

    /** Live candle and price updates are drawn at most once per [ms] (the floating window's refresh interval). */
    fun setFrameInterval(ms: Long) {
        chartView.minFrameMs = ms
    }

    fun applyKline(item: KlineItem) {
        chartView.applyKline(item)
    }

    fun updateLivePrice(price: Float) {
        chartView.updateLastPrice(price)
    }

    fun takeMissedCandles(): Boolean = chartView.takeMissedCandles()

    private fun normalBorderColor(): Int =
        if (!border) Color.TRANSPARENT
        else if (backdrop == Backdrop.LIGHT) Color.parseColor("#B8C0CC") else Color.argb(180, 0x43, 0x4A, 0x54)

    fun applyBackgroundStyle(colorHex: String?, opacity: Float) {
        val baseColor = try {
            Color.parseColor(colorHex ?: "#1E2024")
        } catch (_: Exception) {
            Color.parseColor("#1E2024")
        }
        // Exactly mirror the floating price box's colour and transparency so the mini chart stays see-through when set so.
        val clampedOpacity = opacity.coerceIn(0f, 1.0f)
        val alpha = (clampedOpacity * 255).toInt().coerceIn(0, 255)
        val bgWithAlpha = Color.argb(alpha, Color.red(baseColor), Color.green(baseColor), Color.blue(baseColor))
        val lum = (0.299 * Color.red(baseColor) + 0.587 * Color.green(baseColor) + 0.114 * Color.blue(baseColor)) / 255.0
        val next = Backdrop.of(lum, clampedOpacity)
        val light = next == Backdrop.LIGHT
        val changed = backdrop != next
        val nextBorder = Backdrop.hasBorder(clampedOpacity)
        if (bgWithAlpha == lastBgColor && !changed && nextBorder == border) return
        lastBgColor = bgWithAlpha
        bgDrawable.setColor(bgWithAlpha)
        backdrop = next
        border = nextBorder
        bgDrawable.setStroke((1 * density).toInt().coerceAtLeast(1), normalBorderColor())
        if (changed) {
            tvSymbol.setTextColor(titleColor())
            tvSwitchHint.setTextColor(titleColor())
            renderHeader()
            val iconColor = Color.parseColor(if (light) "#4E5663" else "#848E9C")
            btnExpand.setTextColor(iconColor)
            btnClose.setTextColor(iconColor)
            resizeGripView.setTextColor(Color.parseColor(if (light) "#B58100" else "#F0B90B"))
            updateTabStyles()
            chartView.setBackdrop(next)
        }
    }

    private companion object {
        val UP = Color.parseColor("#0ECB81")
        val DOWN = Color.parseColor("#F6465D")
        // parsed once: the header asks for the title color with every price tick while no candle is shown
        val TITLE_LIGHT = Color.parseColor("#181A20")
        val TITLE_SEE_THROUGH = Color.parseColor("#7A8494")
    }
}
