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
        textSize = AXIS_TEXT_DP * density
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
        textSize = BADGE_TEXT_DP * density
        typeface = android.graphics.Typeface.DEFAULT_BOLD
    }
    private val crosshairBadgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = BADGE_TEXT_DP * density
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
    // The formatters keep the time zone they were made in: after a time-zone change (a flight, a manual change) an open
    // chart's readout kept showing the old zone's times. Read again once per touch, not per frame (getDefault() copies).
    private fun followTimeZone() {
        val tz = java.util.TimeZone.getDefault()
        timeFmt.timeZone = tz
        dateFmt.timeZone = tz
    }

    private val series = CandleSeries(MAX_CANDLES)
    private val klines: List<KlineItem> get() = series.items
    private var isLoading = false
    private var errorMessage: String? = null
    private var intervalMs = 15 * 60_000L
    private var tickSize: String? = null
    private var backdrop = Backdrop.DARK

    /** Adapts grid, axis, crosshair, and readout palette to what is behind the chart. */
    fun setBackdrop(b: Backdrop) {
        if (b == backdrop) return
        backdrop = b
        val light = b == Backdrop.LIGHT
        gridPaint.color = when (b) {
            Backdrop.LIGHT -> Color.parseColor("#D5DBE3")
            Backdrop.DARK -> Color.parseColor("#2B313A")
            Backdrop.SEE_THROUGH -> Color.argb(90, 0x84, 0x8E, 0x9C)
        }
        textPaint.color = Color.parseColor(if (light) "#525B68" else "#848E9C")
        statusPaint.color = Color.parseColor(if (light) "#525B68" else "#9E9E9E")
        crosshairPaint.color = Color.parseColor(if (light) "#6B7482" else "#848E9C")
        crosshairBadgePaint.color = Color.parseColor(if (light) "#E3E7ED" else "#2A2E39")
        crosshairBadgeTextPaint.color = if (light) Color.parseColor("#181A20") else Color.WHITE
        readoutBgPaint.color = if (light) Color.argb(235, 0xF5, 0xF7, 0xFA) else Color.argb(225, 0x16, 0x1A, 0x21)
        readoutPaint.color = Color.parseColor(if (light) "#181A20" else "#D1D4DC")
        repaint()
    }

    // Live updates (the candle stream every 250 ms, prices every refresh) are drawn at most once per [minFrameMs]: the
    // floating window's refresh interval. Before 1.91.1 each candle message redrew the chart, about 4 frames a second
    // whatever the interval was set to. Loading, new data, colors and touch still draw at once.
    var minFrameMs = 0L
        set(value) {
            if (field == value) return
            field = value
            if (frameQueued) {
                cancelQueuedFrame()
                requestLiveFrame()
            }
        }
    private var lastFrameAt = 0L
    private var frameQueued = false
    private val frameRunnable = Runnable { frameQueued = false; showFrame() }
    private fun cancelQueuedFrame() {
        removeCallbacks(frameRunnable)
        frameQueued = false
    }

    /** Called with every frame that may show a new price, so the header changes together with the candle. */
    var onFrame: (() -> Unit)? = null
    // The forming candle as the last frame showed it ([formingCandle]). Live data changes the candles at once but draws
    // them at most once per [minFrameMs]; the header, asked with every coin's tick, read the newest candle and ran ahead
    // of the candle and its badge by up to a frame interval (5 s with a 5 s chart interval).
    private var frameCandle: KlineItem? = null
    private fun showFrame() {
        takeFrame()
        if (touchedOpenTime == null) invalidate()       // the chart stands still while the finger inspects a candle
    }
    /** Draws the newest candles now (colors, tick size, the end of a touch), the header with them. */
    private fun repaint() {
        takeFrame()
        invalidate()
    }
    private fun takeFrame() {
        cancelQueuedFrame()
        lastFrameAt = SystemClock.uptimeMillis()
        frameCandle = if (isLoading || errorMessage != null) null else series.last
        onFrame?.invoke()
    }
    private fun requestLiveFrame() {
        if (frameQueued) return
        val wait = com.coinfloat.app.settings.RefreshInterval.frameWait(lastFrameAt, minFrameMs, SystemClock.uptimeMillis())
        if (wait <= 0L) showFrame() else { frameQueued = true; postDelayed(frameRunnable, wait) }
    }
    override fun onDetachedFromWindow() {
        cancelQueuedFrame()
        super.onDetachedFromWindow()
    }

    // Touch inspection: open time of the candle under the finger (its index moves when a new candle opens)
    private var touchedOpenTime: Long? = null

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
        repaint()
    }

    /** The forming candle as drawn, or null while none is shown (the header takes its price and color from it). */
    fun formingCandle(): KlineItem? = frameCandle

    fun setInterval(interval: String) {
        intervalMs = intervalToMs(interval)
        series.intervalMs = intervalMs
    }

    /** Decimals of the price labels. */
    fun setTickSize(tick: String?) {
        if (tick == tickSize) return
        tickSize = tick
        labels.forEach { it.clear() }
        repaint()
    }

    fun setData(items: List<KlineItem>) {
        series.setData(items)
        isLoading = false
        errorMessage = null
        showFrame()
    }

    fun setLoading() {
        series.clear()
        isLoading = true
        errorMessage = null
        touchedOpenTime = null
        showFrame()
    }

    fun setError(message: String) {
        isLoading = false
        errorMessage = message
        touchedOpenTime = null
        showFrame()
    }

    fun updateLastPrice(price: Float) {
        if (isLoading || errorMessage != null) return
        if (series.onPrice(price, System.currentTimeMillis())) requestLiveFrame()
    }

    // Labels are formatted (String.format: a new Formatter and string) only when their price changes. The width
    // measuring pass has its own pair: it looks at a few more candles than are drawn, so its high / low often differs
    // from the axis labels', and sharing one cache formatted all four labels again on every frame.
    private val measureMax = LabelCache(::formatLabelPrice)
    private val measureMin = LabelCache(::formatLabelPrice)
    private val axisMax = LabelCache(::formatLabelPrice)
    private val axisMin = LabelCache(::formatLabelPrice)
    // the live price's badge text: a frame for a candle message that only moved the volume, or a redraw for colors or
    // the end of a touch, keeps the same text
    private val liveLabel = LabelCache(::formatLabelPrice)
    private val labels = listOf(measureMax, measureMin, axisMax, axisMin, liveLabel)

    /** Exact candle from the kline stream: replaces the matching candle (or opens the next one), volume included. */
    fun applyKline(item: KlineItem) {
        if (isLoading || errorMessage != null) return
        if (series.onKline(item, System.currentTimeMillis())) requestLiveFrame()
    }

    /** True once after live data skipped whole candles ([CandleSeries.takeMissed]): only a fresh load has them. */
    fun takeMissedCandles(): Boolean = series.takeMissed()

    // ---- geometry shared by drawing and touch ----------------------------------------------------------------------
    private val padLeft get() = 4f * density
    private var dynamicPadRight = 46f * density
    private val padRight get() = dynamicPadRight
    private fun chartWidth() = width - padLeft - padRight
    private fun fit(): Int = CandleGeometry.fit(chartWidth(), MIN_SLOT_DP * density)
    private fun visibleStart(): Int = max(0, klines.size - fit())

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (klines.isEmpty() || isLoading || errorMessage != null) return super.onTouchEvent(event)
        val cw = chartWidth()
        if (cw <= 0) return super.onTouchEvent(event)

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> {
                if (event.actionMasked == MotionEvent.ACTION_DOWN) followTimeZone()
                parent?.requestDisallowInterceptTouchEvent(true)
                val start = visibleStart()
                val count = klines.size - start
                val slot = CandleGeometry.slot(cw, fit())
                val idx = start + CandleGeometry.indexAt(event.x, CandleGeometry.firstLeft(padLeft, cw, count, slot), slot, count)
                if (klines[idx].openTime != touchedOpenTime) {
                    touchedOpenTime = klines[idx].openTime
                    invalidate()
                }
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                parent?.requestDisallowInterceptTouchEvent(false)
                touchedOpenTime = null
                repaint()                               // the candles that came in meanwhile, the header with them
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

        val statusBaseY = h / 2f - (statusPaint.ascent() + statusPaint.descent()) / 2f
        when {
            isLoading -> { canvas.drawText("차트 불러오는 중…", w / 2f, statusBaseY, statusPaint); return }
            errorMessage != null -> { canvas.drawText(errorMessage ?: "오류", w / 2f, statusBaseY, statusPaint); return }
            klines.isEmpty() -> { canvas.drawText("데이터 없음", w / 2f, statusBaseY, statusPaint); return }
        }

        val padTop = 8f * density
        val padBottom = 4f * density
        val fullH = h - padTop - padBottom
        if (fullH <= 0) return
        // Measure max/min labels first so sub-dollar (0.00001234) and 6-digit prices never clip the right axis.
        val approxStart = max(0, klines.size - CandleGeometry.fit(w - padLeft - 46f * density, MIN_SLOT_DP * density))
        var minPrice = Float.MAX_VALUE
        var maxPrice = -Float.MAX_VALUE
        for (i in approxStart until klines.size) {
            val k = klines[i]
            if (k.low < minPrice) minPrice = k.low
            if (k.high > maxPrice) maxPrice = k.high
        }
        if (minPrice >= maxPrice) { val pad = flatPad(minPrice); minPrice -= pad; maxPrice += pad }
        // Measure with bold badgeTextPaint (wider than textPaint) so right-axis live price badges never clip.
        val maxLblW = max(badgeTextPaint.measureText(measureMax.of(maxPrice)), badgeTextPaint.measureText(measureMin.of(minPrice))) / axisTextScale
        val maxPad = w * 0.34f
        val scale = CandleGeometry.axisTextScale(maxLblW, 10f * density, maxPad)
        setAxisTextScale(scale)
        dynamicPadRight = max(46f * density, maxLblW * scale + 10f * density).coerceAtMost(maxPad)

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
        if (minPrice >= maxPrice) { val pad = flatPad(minPrice); minPrice -= pad; maxPrice += pad }
        val range = maxPrice - minPrice
        val adjMin = minPrice - range * 0.05f
        val adjRange = (maxPrice + range * 0.05f) - adjMin
        fun y(p: Float) = padTop + (1f - (p - adjMin) / adjRange) * candleH

        val highY = y(maxPrice)
        val lowY = y(minPrice)
        val midY = (highY + lowY) / 2f
        canvas.drawLine(padLeft, highY, padLeft + cw, highY, gridPaint)
        val savedGridAlpha = gridPaint.alpha
        gridPaint.alpha = (savedGridAlpha * 0.45f).toInt()
        canvas.drawLine(padLeft, midY, padLeft + cw, midY, gridPaint)
        gridPaint.alpha = savedGridAlpha
        canvas.drawLine(padLeft, lowY, padLeft + cw, lowY, gridPaint)
        // the badge (live price, or the touched candle's close) covers the axis: a high / low label it would cut through
        // is left out, as TradingView does. Before, the badge hid half of the label and the rest stuck out around it.
        val touchIdx = touchedOpenTime?.let { t -> klines.indexOfFirst { it.openTime == t } } ?: -1
        val badgeY = if (touchIdx >= start) y(klines[touchIdx].close) else y(klines.last().close).coerceIn(padTop, padTop + candleH)
        val labelHalf = textPaint.textSize * 0.4f
        val axisMidOff = -(textPaint.ascent() + textPaint.descent()) / 2f
        if (CandleGeometry.clearOfBadge(highY, badgeY, BADGE_H_DP * density, labelHalf)) {
            canvas.drawText(axisMax.of(maxPrice), padLeft + cw + 4f * density, highY + axisMidOff, textPaint)
        }
        if (CandleGeometry.clearOfBadge(lowY, badgeY, BADGE_H_DP * density, labelHalf)) {
            canvas.drawText(axisMin.of(minPrice), padLeft + cw + 4f * density, lowY + axisMidOff, textPaint)
        }

        val slot = CandleGeometry.slot(cw, fit())
        val firstLeft = CandleGeometry.firstLeft(padLeft, cw, count, slot)
        val bodyW = (slot * 0.7f).coerceAtLeast(1.5f)
        for (j in 0 until count) {
            val c = klines[start + j]
            val cx = firstLeft + (j + 0.5f) * slot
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

        if (touchIdx >= start) {
            val c = klines[touchIdx]
            val cx = firstLeft + (touchIdx - start + 0.5f) * slot
            val cy = badgeY
            canvas.drawLine(cx, padTop, cx, padTop + fullH, crosshairPaint)
            canvas.drawLine(padLeft, cy, padLeft + cw, cy, crosshairPaint)
            drawBadge(canvas, formatLabelPrice(c.close), cy, cw, crosshairBadgePaint, crosshairBadgeTextPaint)
            drawReadout(canvas, c, cw)
        } else {
            val live = klines.last().close
            // the line and its badge take the forming candle's color (TradingView does the same). Before 1.98.5 they
            // followed the last tick's direction, so a red candle ticking up showed a green line and badge.
            val lineColor = LiveColor.of(klines.last().open, live, upColor, downColor)
            currentPriceLinePaint.color = lineColor; priceBadgePaint.color = lineColor
            val ly = badgeY
            canvas.drawLine(padLeft, ly, padLeft + cw, ly, currentPriceLinePaint)
            drawBadge(canvas, liveLabel.of(live), ly, cw, priceBadgePaint)
        }
    }

    private fun drawBadge(canvas: Canvas, text: String, cy: Float, cw: Float, paint: Paint, txtPaint: Paint = badgeTextPaint) {
        val bw = padRight - 4f * density
        val bh = BADGE_H_DP * density
        val clampedCy = cy.coerceIn(bh / 2f, (height.toFloat() - bh / 2f).coerceAtLeast(bh / 2f))
        val left = padLeft + cw + 2f * density
        badgeRect.set(left, clampedCy - bh / 2f, left + bw, clampedCy + bh / 2f)
        canvas.drawRoundRect(badgeRect, 3f * density, 3f * density, paint)
        if (txtPaint === badgeTextPaint) {
            val c = paint.color
            val lum = (0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)) / 255.0
            txtPaint.color = if (lum > 0.56) BADGE_DARK_TEXT else Color.WHITE
        }
        val textBaseY = clampedCy - (txtPaint.ascent() + txtPaint.descent()) / 2f
        canvas.save()
        canvas.clipRect(badgeRect)
        canvas.drawText(text, left + 3f * density, textBaseY, txtPaint)
        canvas.restore()
    }

    // time + OHLC of the touched candle, in a small box at the top-left of the chart
    private fun drawReadout(canvas: Canvas, c: KlineItem, cw: Float) {
        readoutDate.time = c.openTime
        val time = (if (intervalMs >= 86_400_000L) dateFmt else timeFmt).format(readoutDate)
        val maxW = (cw - 8f * density).coerceAtLeast(24f * density)
        val text = TouchReadout.text(
            time, formatLabelPrice(c.open), formatLabelPrice(c.high), formatLabelPrice(c.low), formatLabelPrice(c.close),
            maxW, readoutPaint::measureText
        )
        val tw = min(readoutPaint.measureText(text), maxW)
        val top = 2f * density
        badgeRect.set(padLeft, top, padLeft + tw + 8f * density, top + 14f * density)
        canvas.drawRoundRect(badgeRect, 3f * density, 3f * density, readoutBgPaint)
        canvas.save()
        canvas.clipRect(badgeRect)
        canvas.drawText(text, padLeft + 4f * density, top + 10f * density, readoutPaint)
        canvas.restore()
    }

    // the axis labels and both badges shrink together on a narrow chart (see [CandleGeometry.axisTextScale])
    private var axisTextScale = 1f
    private fun setAxisTextScale(scale: Float) {
        if (scale == axisTextScale) return
        axisTextScale = scale
        textPaint.textSize = AXIS_TEXT_DP * density * scale
        badgeTextPaint.textSize = BADGE_TEXT_DP * density * scale
        crosshairBadgeTextPaint.textSize = BADGE_TEXT_DP * density * scale
    }

    private fun formatLabelPrice(price: Float): String = PriceFormatter.formatLabelPrice(price, tickSize)

    // candles without any movement still need a price range: a small one around the price, whatever the coin costs
    private fun flatPad(price: Float): Float = if (price == 0f) 1f else kotlin.math.abs(price) * 0.001f

    companion object {
        private val UP = Color.parseColor("#0ECB81")
        private val DOWN = Color.parseColor("#F6465D")
        // parsed once: drawBadge runs with every frame, and parseColor makes a new string each time
        private val BADGE_DARK_TEXT = Color.parseColor("#15181E")
        private const val MIN_SLOT_DP = 5f
        private const val AXIS_TEXT_DP = 9f
        private const val BADGE_TEXT_DP = 8.5f
        private const val BADGE_H_DP = 14f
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
