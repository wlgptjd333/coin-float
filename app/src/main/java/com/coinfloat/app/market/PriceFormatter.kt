package com.coinfloat.app.market

import com.coinfloat.app.settings.SymbolDisplayMode
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale
import kotlin.math.abs

object PriceFormatter {

    // DecimalFormat is not thread-safe and is costly to build; prices are formatted several times per
    // second per symbol, so keep one instance per (thread, scale).
    private val formatCache = object : ThreadLocal<MutableMap<Int, DecimalFormat>>() {
        override fun initialValue(): MutableMap<Int, DecimalFormat> = HashMap()
    }

    private fun formatFor(scale: Int): DecimalFormat {
        val cache = formatCache.get()!!
        return cache.getOrPut(scale) {
            val pattern = buildString {
                append("#,##0")
                if (scale > 0) {
                    append(".")
                    repeat(scale) { append("0") }
                }
            }
            DecimalFormat(pattern, DecimalFormatSymbols(Locale.US))
        }
    }

    private val scaleCache = java.util.concurrent.ConcurrentHashMap<String, Int>()

    /**
     * Determines decimal scale from tickSize string (cached: ~10 unique tick sizes across all symbols).
     * E.g. "0.01" -> 2, "0.0001" -> 4, "1" -> 0, "0.10000" -> 1
     */
    fun calculateScaleFromTickSize(tickSize: String?): Int {
        if (tickSize.isNullOrBlank()) return 2
        return scaleCache.getOrPut(tickSize) {
            try {
                val bd = BigDecimal(tickSize).stripTrailingZeros()
                val scale = bd.scale()
                if (scale < 0) 0 else scale
            } catch (_: Exception) {
                2
            }
        }
    }

    /**
     * Formats BigDecimal price using given tickSize.
     * Adds commas for thousands grouping (e.g. 118,250.50).
     */
    fun formatPrice(price: BigDecimal?, tickSize: String? = null): String {
        if (price == null) return "—"
        val scale = calculateScaleFromTickSize(tickSize)
        val rounded = price.setScale(scale, RoundingMode.HALF_UP)
        return formatFor(scale).format(rounded)
    }

    /**
     * Overload for String price.
     */
    fun formatPrice(priceStr: String?, tickSize: String? = null): String {
        if (priceStr.isNullOrBlank()) return "—"
        return try {
            formatPrice(BigDecimal(priceStr), tickSize)
        } catch (_: Exception) {
            "—"
        }
    }

    /**
     * Compact price for chart axes/labels where no tick size is at hand. Keeps about four
     * significant digits for sub-dollar prices so that e.g. 0.00001234 is not shown as 0.0000.
     */
    fun formatLabelPrice(price: Float): String {
        val abs = abs(price)
        return when {
            abs >= 1000f -> String.format(Locale.US, "%,.1f", price)
            abs >= 1f -> String.format(Locale.US, "%.2f", price)
            abs >= 0.01f -> String.format(Locale.US, "%.4f", price)
            abs == 0f -> "0"
            else -> {
                // the float's own digits ("1.0E-5"), not its binary value: 0.00001f is 9.99e-6 as a double, whose
                // log10 floored one step low and gave a fifth significant digit
                val decimals = (3 - Math.floor(Math.log10(abs.toString().toDouble())).toInt()).coerceIn(4, 10)
                String.format(Locale.US, "%.${decimals}f", price)
            }
        }
    }

    /**
     * As above, with exactly the decimals of the market's tick size when it is known (2.3512, not 2.35). Rounded like
     * [formatPrice] from the float's own digits, half up: the mini chart's header and the price box show the same price
     * that way. String.format rounded the float's binary value instead, so a price between two ticks (a Hyperliquid mid
     * price, 1.005 at a 0.01 tick) read 1.00 on the badge beside 1.01 in the header.
     */
    fun formatLabelPrice(price: Float, tickSize: String?): String {
        if (tickSize.isNullOrBlank()) return formatLabelPrice(price)
        val scale = calculateScaleFromTickSize(tickSize)
        if (!price.isFinite()) return String.format(Locale.US, "%.${scale}f", price)
        return grouped(BigDecimal(price.toString()).setScale(scale, RoundingMode.HALF_UP).toPlainString())
    }

    /** "118250.5" → "118,250.5", as the header, the price box and the chart page write it. */
    private fun grouped(plain: String): String {
        val start = if (plain.startsWith("-")) 1 else 0
        val end = plain.indexOf('.').let { if (it < 0) plain.length else it }
        if (end - start <= 3) return plain
        return buildString(plain.length + 4) {
            for (i in plain.indices) {
                if (i in (start + 1) until end && (end - i) % 3 == 0) append(',')
                append(plain[i])
            }
        }
    }

    /**
     * Shortens large volumes: 1_234_567 -> "1.23M", 2_500_000_000 -> "2.50B".
     */
    fun formatCompactVolume(value: Float): String {
        val abs = abs(value)
        // the unit goes by the rounded figure: 999_999 is "1.00M", not "1000.0K"
        return when {
            abs >= 999_995_000f -> String.format(Locale.US, "%.2fB", value / 1_000_000_000f)
            abs >= 999_950f -> String.format(Locale.US, "%.2fM", value / 1_000_000f)
            abs >= 999.95f -> String.format(Locale.US, "%.1fK", value / 1_000f)
            else -> String.format(Locale.US, "%.1f", value)
        }
    }

    /**
     * Formats symbol name according to SymbolDisplayMode.
     */
    fun formatSymbol(symbol: String, baseAsset: String? = null, mode: SymbolDisplayMode): String {
        return when (mode) {
            SymbolDisplayMode.FULL -> symbol.uppercase()
            SymbolDisplayMode.SHORT -> {
                if (!baseAsset.isNullOrBlank()) {
                    baseAsset.uppercase()
                } else {
                    Exchange.baseOf(symbol)
                }
            }
            SymbolDisplayMode.HIDDEN -> ""
        }
    }
}
