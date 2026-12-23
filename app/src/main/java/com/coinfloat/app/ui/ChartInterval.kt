package com.coinfloat.app.ui

/**
 * Interval and symbol helpers shared by the in-app chart and its tests.
 */
object ChartInterval {
    const val DEFAULT = "15m"

    private val valid = setOf("1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1M")

    /**
     * Binance-style interval ("15m", "1h", "1d" ...) accepted by the chart page; anything else becomes the default.
     * "1M" (month) and "1m" (minute) differ only by case, so an exact match wins before case is folded.
     */
    fun normalize(interval: String?): String {
        val raw = interval?.trim().orEmpty()
        if (raw in valid) return raw
        val v = raw.lowercase()
        return if (v in valid) v else DEFAULT
    }

    fun isValid(interval: String): Boolean = interval in valid

    /** Label as the chart's interval bar shows it: "15m" → "15분", "1M" → "1달". */
    fun label(interval: String): String = interval.dropLast(1) + when (interval.last()) {
        'm' -> "분"
        'h' -> "시간"
        'd' -> "일"
        'w' -> "주"
        else -> "달"
    }

    /** "04:12", "1:04:12", or "2일 03:15" for multi-day candles. Never negative. */
    fun formatTimeLeft(ms: Long): String {
        val s = (ms.coerceAtLeast(0L) + 999L) / 1000L          // round up: "00:00" only once the candle has closed
        val d = s / 86_400L
        val h = s % 86_400L / 3_600L
        val m = s % 3_600L / 60L
        val sec = s % 60L
        return when {
            d > 0 -> String.format(java.util.Locale.US, "%d일 %02d:%02d", d, h, m)
            h > 0 -> String.format(java.util.Locale.US, "%d:%02d:%02d", h, m, sec)
            else -> String.format(java.util.Locale.US, "%02d:%02d", m, sec)
        }
    }

    /**
     * How long until [formatTimeLeft] shows something else for [ms] left, counting down: the next second, or for a
     * multi-day candle ("2일 03:15", no seconds) the next minute. -1 once it reads "00:00" and stays so (until the next
     * candle's close comes). The header countdown sleeps this long instead of redrawing the same text every second.
     */
    fun msUntilTimeLeftChanges(ms: Long): Long {
        if (ms <= 0L) return -1L
        val s = (ms + 999L) / 1000L                              // seconds shown (rounded up, as formatTimeLeft)
        val next = if (s >= 86_400L) s / 60L * 60L - 1L else s - 1L // the next shown value that reads differently
        return ms - next * 1000L
    }

    /** The page call that shows [symbol] ([force]: an interval to switch to, as an alert opens it). */
    fun loadScript(symbol: String, interval: String, force: String? = null): String {
        val safeForce = force?.let { normalize(it) }.orEmpty()
        return "window.loadSymbol && window.loadSymbol('${sanitizeSymbol(symbol)}','${normalize(interval)}','$safeForce');"
    }

    /**
     * What the app runs once the page has loaded: the full-screen layout first, then the symbol, as one script. The other
     * way round, the first candles were laid out under the top bar of the normal layout and the chart jumped up a moment
     * later when the full-screen call came (opening the chart sideways or in full screen).
     */
    fun startScript(symbol: String, interval: String, force: String?, immersive: Boolean): String =
        "window.setImmersive && window.setImmersive($immersive);" + loadScript(symbol, interval, force)

    /** Keeps only characters that are safe to embed in a JavaScript string literal for a symbol (dash: "HL-BTC"). */
    fun sanitizeSymbol(symbol: String): String =
        symbol.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' || it == '-' }
}
