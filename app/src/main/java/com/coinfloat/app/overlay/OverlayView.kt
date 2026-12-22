package com.coinfloat.app.overlay

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.widget.LinearLayout
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import com.coinfloat.app.market.MarketPrice
import com.coinfloat.app.market.dayChangePercent
import com.coinfloat.app.market.shownPercent
import java.util.Locale
import com.coinfloat.app.market.PriceFormatter
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.SymbolDisplayMode

@SuppressLint("ViewConstructor")
class OverlayView(context: Context) : LinearLayout(context) {

    private var currentSettings: OverlaySettings = OverlaySettings()
    private var hasAppliedSettings = false
    private val bgDrawable = GradientDrawable().apply { shape = GradientDrawable.RECTANGLE }
    private val rowViews = mutableMapOf<String, OutlinedTextView>()
    private var symbolInfoMap: Map<String, SymbolInfo> = emptyMap()
    private var latestPrices: Map<String, MarketPrice> = emptyMap()

    init {
        // Left to right in every language: with names hidden a row is only digits, which in a right-to-left language
        // (Arabic, Hebrew) read "1.23%+ 104,523.4" and no longer lined up with the outline, drawn left to right.
        layoutDirection = LAYOUT_DIRECTION_LTR
        orientation = VERTICAL
        gravity = Gravity.START or Gravity.TOP
        clipToPadding = false
        clipChildren = false
        isClickable = true
        isFocusable = false
        background = bgDrawable
    }

    override fun onInterceptTouchEvent(ev: MotionEvent?): Boolean {
        // Intercept all touches so child TextViews never consume touch events
        return true
    }

    fun applySettings(settings: OverlaySettings, infoMap: Map<String, SymbolInfo>) {
        val prev = this.currentSettings
        val prevInfo = this.symbolInfoMap
        val first = !hasAppliedSettings
        this.currentSettings = settings
        this.symbolInfoMap = infoMap

        val (up, down) = com.coinfloat.app.ui.UpDown.colors(context, settings)
        val alpha = (settings.textOpacity.coerceIn(0.1f, 1f) * 255).toInt()
        val newUpColor = Color.argb(alpha, Color.red(up), Color.green(up), Color.blue(up))
        val newDownColor = Color.argb(alpha, Color.red(down), Color.green(down), Color.blue(down))
        val upDownChanged = first || newUpColor != cachedUpColor || newDownColor != cachedDownColor
        if (upDownChanged) {
            cachedUpColor = newUpColor
            cachedDownColor = newDownColor
        }

        val textFormatChanged = upDownChanged ||
            prev.symbolDisplayMode != settings.symbolDisplayMode ||
            prev.show24hChange != settings.show24hChange ||
            prev.priceColorByChange != settings.priceColorByChange
        if (textFormatChanged) {
            rendered.clear()          // display options changed: every row is redrawn once
            lastDisplayed.clear()
        }

        if (first || prev.paddingDp != settings.paddingDp) {
            // Set padding scaling directly with paddingDp for fine box size control
            val hPadPx = TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                (settings.paddingDp * 1.5f + 4f),
                resources.displayMetrics
            ).toInt()
            val vPadPx = TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                (settings.paddingDp + 2f),
                resources.displayMetrics
            ).toInt()
            setPadding(hPadPx, vPadPx, hPadPx, vPadPx)
        }

        if (first || prev.backgroundColorHex != settings.backgroundColorHex || prev.backgroundOpacity != settings.backgroundOpacity) {
            // Set background color with opacity applied ONLY to background
            applyBackgroundColor(settings.backgroundColorHex, settings.backgroundOpacity)
        }

        // Rebuild rows if symbol list or order changed
        val currentKeys = rowViews.keys.toList()
        val rebuilt = currentKeys != settings.selectedSymbols
        if (rebuilt) {
            rebuildRows(settings)
        } else if (first ||
            prev.fontSizeSp != settings.fontSizeSp ||
            prev.textColorHex != settings.textColorHex ||
            prev.textOpacity != settings.textOpacity ||
            prev.textOutline != settings.textOutline
        ) {
            // Update styling of existing rows only when visual text properties changed
            updateRowsStyling(settings)
        }

        hasAppliedSettings = true
        if (textFormatChanged || rebuilt || prevInfo !== infoMap) {
            renderPrices()
        }
    }

    private fun applyBackgroundColor(colorHex: String, opacity: Float) {
        val baseColor = try {
            Color.parseColor(colorHex)
        } catch (_: Exception) {
            Color.parseColor("#1E2024")
        }

        val alpha = (opacity.coerceIn(0f, 1f) * 255).toInt()
        val bgWithAlpha = Color.argb(
            alpha,
            Color.red(baseColor),
            Color.green(baseColor),
            Color.blue(baseColor)
        )

        // Rounded background with 6dp radius for aesthetics (matching OverlayPreviewCard)
        val cornerPx = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            6f,
            resources.displayMetrics
        )
        val clampedOpacity = opacity.coerceIn(0f, 1f)
        val strokeAlpha = if (!Backdrop.hasBorder(clampedOpacity)) 0 else ((clampedOpacity * 1.5f).coerceIn(0.2f, 0.85f) * 255).toInt()
        val strokeColor = Color.argb(
            strokeAlpha,
            Color.red(baseColor),
            Color.green(baseColor),
            Color.blue(baseColor)
        )
        val strokeWidthPx = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            1f,
            resources.displayMetrics
        ).toInt().coerceAtLeast(1)

        bgDrawable.setColor(bgWithAlpha)
        bgDrawable.cornerRadius = cornerPx
        bgDrawable.setStroke(strokeWidthPx, strokeColor)
    }

    private fun rebuildRows(settings: OverlaySettings) {
        removeAllViews()
        rowViews.clear()
        rendered.clear()
        lastDisplayed.clear()

        val textColor = parseTextColor(settings.textColorHex, settings.textOpacity)
        val gapPx = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 2f, resources.displayMetrics).toInt()
        val count = settings.selectedSymbols.size

        for ((idx, symbol) in settings.selectedSymbols.withIndex()) {
            val formattedSymbol = PriceFormatter.formatSymbol(symbol, null, settings.symbolDisplayMode)
            val tv = OutlinedTextView(context).apply {
                setTextSize(TypedValue.COMPLEX_UNIT_SP, settings.fontSizeSp)
                setTextColor(textColor)
                typeface = Typeface.MONOSPACE
                includeFontPadding = false
                isClickable = false
                isFocusable = false
                setPadding(0, 0, 0, 0)
                gravity = Gravity.CENTER_VERTICAL or Gravity.START
                applyHalo(this, settings)
                text = if (settings.symbolDisplayMode == SymbolDisplayMode.HIDDEN) "—" else "$formattedSymbol —"
                layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    if (idx < count - 1) {
                        bottomMargin = gapPx
                    }
                }
            }
            rowViews[symbol] = tv
            addView(tv)
        }
    }

    private fun updateRowsStyling(settings: OverlaySettings) {
        val textColor = parseTextColor(settings.textColorHex, settings.textOpacity)
        for ((_, tv) in rowViews) {
            tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, settings.fontSizeSp)
            tv.setTextColor(textColor)
            applyHalo(tv, settings)
        }
    }

    /**
     * 설정 › 글자 테두리 (off by default): a soft outline in the opposite tone, so the price stays readable over any app
     * behind a see-through box.
     */
    private fun applyHalo(tv: OutlinedTextView, settings: OverlaySettings) {
        tv.setShadowLayer(0f, 0f, 0f, 0)
        if (!settings.textOutline) { tv.setOutline(0, 0f); return }
        val c = runCatching { Color.parseColor(settings.textColorHex) }.getOrDefault(Color.WHITE)
        val lum = (0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)) / 255.0
        val alpha = (settings.textOpacity.coerceIn(0.1f, 1f) * 255).toInt()
        val halo = if (lum > 0.5) Color.argb(alpha, 0, 0, 0) else Color.argb(alpha, 255, 255, 255)
        // a stroke about 1/6 of the text height on each side: clearly visible, still leaves the digits readable
        tv.setOutline(halo, (tv.textSize * 0.18f).coerceIn(2f, 8f))
    }

    private fun parseTextColor(colorHex: String, opacity: Float): Int {
        val alpha = (opacity.coerceIn(0.1f, 1f) * 255).toInt()
        return try {
            val parsed = Color.parseColor(colorHex)
            Color.argb(alpha, Color.red(parsed), Color.green(parsed), Color.blue(parsed))
        } catch (_: Exception) {
            Color.argb(alpha, 0x65, 0xD6, 0x9A)
        }
    }

    /** Dimmed while the market feed is down, so frozen prices do not look live. */
    fun setLive(live: Boolean) {
        val target = if (live) 1f else 0.55f
        if (alpha != target) alpha = target
    }

    fun updatePrices(prices: Map<String, MarketPrice>, infoMap: Map<String, SymbolInfo>) {
        this.latestPrices = prices
        this.symbolInfoMap = infoMap
        renderPrices()
    }

    // What each row last showed. Prices tick far more often than they change per symbol, and the same MarketPrice
    // instance is reused for unchanged symbols, so identical input skips the formatting and layout work entirely.
    private var cachedUpColor: Int = Color.parseColor("#0ECB81")
    private var cachedDownColor: Int = Color.parseColor("#F6465D")
    private val rendered = HashMap<String, Triple<MarketPrice?, SymbolInfo?, SymbolDisplayMode>>()
    private val lastDisplayed = HashMap<String, Pair<String, Int?>>()

    /** Symbol of the row at [y] (view coordinates), so a tap opens the mini chart of the coin that was tapped. */
    fun symbolAt(y: Float): String? {
        var best: String? = null
        var bestDist = Float.MAX_VALUE
        for ((symbol, tv) in rowViews) {
            val center = (tv.top + tv.bottom) / 2f
            val d = kotlin.math.abs(y - center)
            if (d < bestDist) { bestDist = d; best = symbol }
        }
        return best
    }

    private fun changeColor(change: Float): Int = if (change >= 0f) cachedUpColor else cachedDownColor

    private fun renderPrices() {
        for (symbol in currentSettings.selectedSymbols) {
            val tv = rowViews[symbol] ?: continue
            val marketPrice = latestPrices[symbol] ?: latestPrices[symbol.uppercase()] ?: latestPrices[symbol.lowercase()]
            val info = symbolInfoMap[symbol] ?: symbolInfoMap[symbol.uppercase()]
            val last = rendered[symbol]
            if (last != null && last.first === marketPrice && last.second === info && last.third == currentSettings.symbolDisplayMode) continue
            rendered[symbol] = Triple(marketPrice, info, currentSettings.symbolDisplayMode)

            val tickSize = info?.tickSize
            val formattedPrice = PriceFormatter.formatPrice(marketPrice?.price, tickSize)

            val formattedSymbol = PriceFormatter.formatSymbol(
                symbol = symbol,
                baseAsset = info?.baseAsset,
                mode = currentSettings.symbolDisplayMode
            )

            val base = if (currentSettings.symbolDisplayMode == SymbolDisplayMode.HIDDEN) {
                formattedPrice
            } else {
                "$formattedSymbol $formattedPrice"
            }
            val dayChange = marketPrice?.dayChangePercent()?.let(::shownPercent)
            val change = if (currentSettings.show24hChange) dayChange else null
            // optional: the price itself in the day's rise / fall colour, so the direction shows without extra text
            val tint = if (currentSettings.priceColorByChange && dayChange != null) changeColor(dayChange) else null
            val text: CharSequence = if (change == null && tint == null) base else SpannableStringBuilder(base).apply {
                if (tint != null) setSpan(ForegroundColorSpan(tint), length - formattedPrice.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                if (change == null) return@apply
                append(' ')
                val start = length
                append(String.format(Locale.US, "%+.2f%%", change))
                setSpan(ForegroundColorSpan(changeColor(change)), start, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }

            val displayKey = text.toString() to tint
            if (lastDisplayed[symbol] != displayKey) {
                lastDisplayed[symbol] = displayKey
                tv.text = text
            }
        }
    }
}
