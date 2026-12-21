package com.coinfloat.app.overlay

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import com.coinfloat.app.market.KlineItem
import com.coinfloat.app.market.PriceFormatter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

/**
 * Candles + volume for the floating mini chart. Live prices update the forming candle in place and open the next
 * candle when its period starts, so the chart stays current between the (once a minute) REST refreshes.
 */
class CandleStickChartView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private val density = resources.displayMetrics.density

    private val upPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = UP; style = Paint.Style.FILL }
    private val downPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = DOWN; style = Paint.Style.FILL }
    private val wickUpPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = UP; strokeWidth = 1.2f * density; style = Paint.Style.STROKE }
    private val wickDownPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = DOWN; strokeWidth = 1.2f * density; style = Paint.Style.STROKE }
    private val volUpPaint = Paint().apply { color = Color.argb(90, 0x0E, 0xCB, 0x81); style = Paint.Style.FILL }
    private val volDownPaint = Paint().apply { color = Color.argb(90, 0xF6, 0x46, 0x5D); style = Paint.Style.FILL }

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#2B313A")
        strokeWidth = 1f * density
        pathEffect = DashPathEffect(floatArrayOf(4f * density, 4f * density), 0f)
        style = Paint.Style.STROKE
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#848E9C")
        textSize = 9f * density
    }
    private val statusPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#9E9E9E")
        textSize = 11f * density
        textAlign = Paint.Align.CENTER
    }
    private val currentPriceLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = UP
        strokeWidth = 1f * density
        pathEffect = DashPathEffect(floatArrayOf(3f * density, 3f * density), 0f)
        style = Paint.Style.STROKE
    }
    private val priceBadgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = UP; style = Paint.Style.FILL }
    private val badgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 8.5f * density
        typeface = android.graphics.Typeface.DEFAULT_BOLD
    }
    private val crosshairBadgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 8.5f * density
        typeface = android.graphics.Typeface.DEFAULT_BOLD
    }
    private val crosshairPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#848E9C")
        strokeWidth = 1f * density
        pathEffect = DashPathEffect(floatArrayOf(3f * density, 3f * density), 0f)
        style = Paint.Style.STROKE
    }
    private val crosshairBadgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#2A2E39"); style = Paint.Style.FILL }
    private val readoutBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(225, 0x16, 0x1A, 0x21); style = Paint.Style.FILL }
    private val readoutPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#D1D4DC")
        textSize = 8.5f * density
    }

    private val badgeRect = RectF()
    private val readoutDate = Date()
    private val timeFmt = SimpleDateFormat("HH:mm", Locale.US)
    private val dateFmt = SimpleDateFormat("MM/dd", Locale.US)

    // Owned copy so live ticks can update the forming candle in place (no per-tick list allocation).
    private val klines = ArrayList<KlineItem>()
    private var isLoading = false
    private var errorMessage: String? = null
    private var currentLivePrice: Float? = null
    private var intervalMs = 15 * 60_000L
    private var isLightBg = false

    /** Adapts grid, axis, crosshair, and readout palette when the mini chart uses a light backdrop. */
    fun setLightBackground(light: Boolean) {
        if (light == isLightBg) return
        isLightBg = light
        gridPaint.color = Color.parseColor(if (light) "#D5DBE3" else "#2B313A")
        textPaint.color = Color.parseColor(if (light) "#525B68" else "#848E9C")
        statusPaint.color = Color.parseColor(if (light) "#525B68" else "#9E9E9E")
        crosshairPaint.color = Color.parseColor(if (light) "#6B7482" else "#848E9C")
        crosshairBadgePaint.color = Color.parseColor(if (light) "#E3E7ED" else "#2A2E39")
        crosshairBadgeTextPaint.color = if (light) Color.parseColor("#181A20") else Color.WHITE
        readoutBgPaint.color = if (light) Color.argb(235, 0xF5, 0xF7, 0xFA) else Color.argb(225, 0x16, 0x1A, 0x21)
        readoutPaint.color = Color.parseColor(if (light) "#181A20" else "#D1D4DC")
        invalidate()
    }

    // Live updates (the candle stream every 250 ms, prices every refresh) are drawn at most once per [minFrameMs]: the
    // floating window's refresh interval. Before 1.91.1 each candle message redrew the chart, about 4 frames a second
    // whatever the interval was set to. Loading, new data, colors and touch still draw at once.
    var minFrameMs = 0L
    private var lastFrameAt = 0L
    private var frameQueued = false
    private val frameRunnable = Runnable { frameQueued = false; invalidate() }
    private fun requestLiveFrame() {
        if (touchedCandleIndex != null || frameQueued) return   // nothing moves while the finger inspects a candle
        val wait = com.coinfloat.app.settings.RefreshInterval.frameWait(lastFrameAt, minFrameMs, SystemClock.uptimeMillis())
        if (wait <= 0L) invalidate() else { frameQueued = true; postDelayed(frameRunnable, wait) }
    }
    override fun onDetachedFromWindow() {
        removeCallbacks(frameRunnable); frameQueued = false
        super.onDetachedFromWindow()
    }

    // Touch inspection: index into [klines] of the candle under the finger
    private var touchedCandleIndex: Int? = null
    var onCandleTouched: ((KlineItem?) -> Unit)? = null

    private var upColor = UP
    private var downColor = DOWN

    /** Up / down colors from the settings scheme. */
    fun setUpDownColors(up: Int, down: Int) {
        if (up == upColor && down == downColor) return
        upColor = up; downColor = down
        upPaint.color = up; wickUpPaint.color = up
        downPaint.color = down; wickDownPaint.color = down
        volUpPaint.color = Color.argb(90, Color.red(up), Color.green(up), Color.blue(up))
        volDownPaint.color = Color.argb(90, Color.red(down), Color.green(down), Color.blue(down))
        invalidate()
    }

    /** The forming candle's open, or null before candles are loaded (the header colors its price from it). */
    fun formingOpen(): Float? = if (klines.isEmpty() || isLoading || errorMessage != null) null else klines[klines.size - 1].open

    fun setInterval(interval: String) {
        intervalMs = intervalToMs(interval)
    }

    fun setData(items: List<KlineItem>) {
        klines.clear()
        klines.addAll(items)
        isLoading = false
        errorMessage = null
        if (items.isNotEmpty()) currentLivePrice = items.last().close
        invalidate()
    }

    fun setLoading() {
        isLoading = true
        errorMessage = null
        invalidate()
    }

    fun setError(message: String) {
        isLoading = false
        errorMessage = message
        invalidate()
    }

    fun updateLastPrice(price: Float) {
        if (klines.isEmpty() || isLoading || errorMessage != null) return
        val lastIndex = klines.size - 1
        val last = klines[lastIndex]
        val now = System.currentTimeMillis()
        if (price == currentLivePrice && (intervalMs <= 0L || now < last.openTime + intervalMs)) return

        currentLivePrice = price

        if (intervalMs > 0 && now >= last.openTime + intervalMs) {
            // the period ended: open the next candle from the live price instead of stretching the old one
            val periods = (now - last.openTime) / intervalMs
            klines.add(KlineItem(last.openTime + periods * intervalMs, last.close, max(last.close, price), min(last.close, price), price, 0f))
            if (klines.size > MAX_CANDLES) klines.removeAt(0)
        } else {
            klines[lastIndex] = last.copy(close = price, high = max(last.high, price), low = min(last.low, price))
        }
        requestLiveFrame()
    }

    private var cachedMaxPrice = Float.NaN
    private var cachedMinPrice = Float.NaN
    private var cachedMaxLabel = ""
    private var cachedMinLabel = ""

    /** Exact candle from the kline stream: replaces the matching candle (or opens the next one), volume included. */
    fun applyKline(item: KlineItem) {
        if (klines.isEmpty() || isLoading || errorMessage != null) return
        val last = klines[klines.size - 1]
        when {
            item.openTime == last.openTime -> {
                if (item == last) return
                klines[klines.size - 1] = item
            }
            item.openTime > last.openTime -> {
                klines.add(item)
                if (klines.size > MAX_CANDLES) klines.removeAt(0)
            }
            else -> {
                // a candle opened locally from the price stream a moment ago: correct it in place
                val i = klines.indexOfLast { it.openTime == item.openTime }
                if (i >= 0) klines[i] = item else return
            }
        }
        currentLivePrice = item.close
        requestLiveFrame()
    }

    // ---- geometry shared by drawing and touch ----------------------------------------------------------------------
    private val padLeft get() = 4f * density
    private var dynamicPadRight = 46f * density
    private val padRight get() = dynamicPadRight
    private fun chartWidth() = width - padLeft - padRight
    private fun visibleStart(): Int {
        val fit = max(8, (chartWidth() / (MIN_SLOT_DP * density)).toInt())
        return max(0, klines.size - fit)
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (klines.isEmpty() || isLoading || errorMessage != null) return super.onTouchEvent(event)
        val cw = chartWidth()
        if (cw <= 0) return super.onTouchEvent(event)

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                val start = visibleStart()
                val count = klines.size - start
                val slot = cw / count
                val idx = start + ((event.x - padLeft) / slot).toInt().coerceIn(0, count - 1)
                if (idx != touchedCandleIndex) {
                    touchedCandleIndex = idx
                    onCandleTouched?.invoke(klines[idx])
                    invalidate()
                }
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                parent?.requestDisallowInterceptTouchEvent(false)
                touchedCandleIndex = null
                onCandleTouched?.invoke(null)
                invalidate()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    override fun onDraw(canvas: Canvas) {
        lastFrameAt = SystemClock.uptimeMillis()
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()

        when {
            isLoading -> { canvas.drawText("차트 불러오는 중…", w / 2f, h / 2f + 4f * density, statusPaint); return }
            errorMessage != null -> { canvas.drawText(errorMessage ?: "오류", w / 2f, h / 2f + 4f * density, statusPaint); return }
            klines.isEmpty() -> { canvas.drawText("데이터 없음", w / 2f, h / 2f + 4f * density, statusPaint); return }
        }

        val padTop = 8f * density
        val padBottom = 4f * density
        val fullH = h - padTop - padBottom
        if (fullH <= 0) return
        // Measure max/min labels first so sub-dollar (0.00001234) and 6-digit prices never clip the right axis.
        val approxStart = max(0, klines.size - max(8, ((w - padLeft - 46f * density) / (MIN_SLOT_DP * density)).toInt()))
        var minPrice = Float.MAX_VALUE
        var maxPrice = -Float.MAX_VALUE
        for (i in approxStart until klines.size) {
            val k = klines[i]
            if (k.low < minPrice) minPrice = k.low
            if (k.high > maxPrice) maxPrice = k.high
        }
        if (minPrice >= maxPrice) maxPrice = minPrice + 1f
        if (maxPrice != cachedMaxPrice) { cachedMaxPrice = maxPrice; cachedMaxLabel = formatLabelPrice(maxPrice) }
        if (minPrice != cachedMinPrice) { cachedMinPrice = minPrice; cachedMinLabel = formatLabelPrice(minPrice) }
        val maxLblW = max(textPaint.measureText(cachedMaxLabel), textPaint.measureText(cachedMinLabel))
        dynamicPadRight = max(46f * density, maxLblW + 10f * density).coerceAtMost(w * 0.34f)

        val cw = chartWidth()
        if (cw <= 0) return
        // candles on top, a thin volume strip below
        val candleH = fullH * 0.80f
        val volTop = padTop + fullH * 0.84f
        val volH = padTop + fullH - volTop

        val start = visibleStart()
        val count = klines.size - start

        minPrice = Float.MAX_VALUE
        maxPrice = -Float.MAX_VALUE
        var maxVol = 0f
        for (i in start until klines.size) {
            val k = klines[i]
            if (k.low < minPrice) minPrice = k.low
            if (k.high > maxPrice) maxPrice = k.high
            if (k.volume > maxVol) maxVol = k.volume
        }
        if (minPrice >= maxPrice) maxPrice = minPrice + 1f
        val range = maxPrice - minPrice
        val adjMin = minPrice - range * 0.05f
        val adjRange = (maxPrice + range * 0.05f) - adjMin
        fun y(p: Float) = padTop + (1f - (p - adjMin) / adjRange) * candleH

        val highY = y(maxPrice)
        val lowY = y(minPrice)
        canvas.drawLine(padLeft, highY, padLeft + cw, highY, gridPaint)
        canvas.drawLine(padLeft, lowY, padLeft + cw, lowY, gridPaint)
        if (maxPrice != cachedMaxPrice) { cachedMaxPrice = maxPrice; cachedMaxLabel = formatLabelPrice(maxPrice) }
        if (minPrice != cachedMinPrice) { cachedMinPrice = minPrice; cachedMinLabel = formatLabelPrice(minPrice) }
        canvas.drawText(cachedMaxLabel, padLeft + cw + 4f * density, highY + 3f * density, textPaint)
        canvas.drawText(cachedMinLabel, padLeft + cw + 4f * density, lowY + 3f * density, textPaint)

        val slot = cw / count
        val bodyW = (slot * 0.7f).coerceAtLeast(1.5f)
        for (j in 0 until count) {
            val c = klines[start + j]
            val cx = padLeft + (j + 0.5f) * slot
            val up = c.close >= c.open
            canvas.drawLine(cx, y(c.high), cx, y(c.low), if (up) wickUpPaint else wickDownPaint)
            val top = min(y(c.open), y(c.close))
            val bottom = max(max(y(c.open), y(c.close)), top + 1f * density)
            canvas.drawRect(cx - bodyW / 2f, top, cx + bodyW / 2f, bottom, if (up) upPaint else downPaint)
            if (maxVol > 0f && c.volume > 0f) {
                val vh = max(1f, c.volume / maxVol * volH)
                canvas.drawRect(cx - bodyW / 2f, volTop + volH - vh, cx + bodyW / 2f, volTop + volH, if (up) volUpPaint else volDownPaint)
            }
        }

        val touchIdx = touchedCandleIndex
        if (touchIdx != null && touchIdx in start until klines.size) {
            val c = klines[touchIdx]
            val cx = padLeft + (touchIdx - start + 0.5f) * slot
            val cy = y(c.close)
            canvas.drawLine(cx, padTop, cx, padTop + fullH, crosshairPaint)
            canvas.drawLine(padLeft, cy, padLeft + cw, cy, crosshairPaint)
            drawBadge(canvas, formatLabelPrice(c.close), cy, cw, crosshairBadgePaint, crosshairBadgeTextPaint)
            drawReadout(canvas, c, cw)
        } else {
            val live = currentLivePrice ?: klines.last().close
            // the line and its badge take the forming candle's color (TradingView does the same). Before 1.98.5 they
            // followed the last tick's direction, so a red candle ticking up showed a green line and badge.
            val lineColor = LiveColor.of(klines.last().open, live, upColor, downColor)
            currentPriceLinePaint.color = lineColor; priceBadgePaint.color = lineColor
            val ly = y(live).coerceIn(padTop, padTop + candleH)
            canvas.drawLine(padLeft, ly, padLeft + cw, ly, currentPriceLinePaint)
            drawBadge(canvas, formatLabelPrice(live), ly, cw, priceBadgePaint)
        }
    }

    private fun drawBadge(canvas: Canvas, text: String, cy: Float, cw: Float, paint: Paint, txtPaint: Paint = badgeTextPaint) {
        val bw = padRight - 4f * density
        val bh = 14f * density
        val left = padLeft + cw + 2f * density
        badgeRect.set(left, cy - bh / 2f, left + bw, cy + bh / 2f)
        canvas.drawRoundRect(badgeRect, 3f * density, 3f * density, paint)
        if (txtPaint === badgeTextPaint) {
            val c = paint.color
            val lum = (0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)) / 255.0
            txtPaint.color = if (lum > 0.56) Color.parseColor("#15181E") else Color.WHITE
        }
        canvas.save()
        canvas.clipRect(badgeRect)
        canvas.drawText(text, left + 3f * density, cy + 3.5f * density, txtPaint)
        canvas.restore()
    }

    // time + OHLC of the touched candle, in a small box at the top-left of the chart
    private fun drawReadout(canvas: Canvas, c: KlineItem, cw: Float) {
        readoutDate.time = c.openTime
        val time = (if (intervalMs >= 86_400_000L) dateFmt else timeFmt).format(readoutDate)
        val full = "$time  O ${formatLabelPrice(c.open)}  H ${formatLabelPrice(c.high)}  L ${formatLabelPrice(c.low)}  C ${formatLabelPrice(c.close)}"
        val maxW = (cw - 8f * density).coerceAtLeast(24f * density)
        val text = if (readoutPaint.measureText(full) <= maxW) {
            full
        } else {
            "$time  H ${formatLabelPrice(c.high)}  L ${formatLabelPrice(c.low)}  C ${formatLabelPrice(c.close)}"
        }
        val tw = min(readoutPaint.measureText(text), maxW)
        val top = 2f * density
        badgeRect.set(padLeft, top, padLeft + tw + 8f * density, top + 14f * density)
        canvas.drawRoundRect(badgeRect, 3f * density, 3f * density, readoutBgPaint)
        canvas.save()
        canvas.clipRect(badgeRect)
        canvas.drawText(text, padLeft + 4f * density, top + 10f * density, readoutPaint)
        canvas.restore()
    }

    private fun formatLabelPrice(price: Float): String = PriceFormatter.formatLabelPrice(price)

    companion object {
        private val UP = Color.parseColor("#0ECB81")
        private val DOWN = Color.parseColor("#F6465D")
        private const val MIN_SLOT_DP = 5f
        private const val MAX_CANDLES = 120

        /** "15m" → 900 000 ms; unknown → 0 (no automatic roll-over). */
        fun intervalToMs(interval: String): Long {
            val n = interval.dropLast(1).toLongOrNull() ?: return 0L
            return when (interval.last()) {
                'm' -> n * 60_000L
                'h' -> n * 3_600_000L
                'd' -> n * 86_400_000L
                'w' -> n * 604_800_000L
                else -> 0L
            }
        }
    }
}
