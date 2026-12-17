package com.coinfloat.app.settings

enum class SymbolDisplayMode {
    FULL,
    SHORT,
    HIDDEN
}

enum class ChartSizeProfile(val label: String, val widthDp: Int, val heightDp: Int) {
    SMALL("작은 사이즈 (200x135)", 200, 135),
    MEDIUM("보통 사이즈 (260x170)", 260, 170),
    LARGE("큰 사이즈 (320x220)", 320, 220),
    CUSTOM("커스텀 프로필", 260, 170)
}

/** The fixed choices of versions up to 1.88: read from old settings and old synced backups only. */
enum class RefreshRateProfile(val intervalMs: Long) {
    FPS_10(100L),
    FPS_5(200L),
    FPS_2(500L),
    FPS_1(1000L);

    companion object {
        /** The old choice closest to [ms], sent along for devices still on an older version. */
        fun nearest(ms: Long): RefreshRateProfile = values().minByOrNull { kotlin.math.abs(it.intervalMs - ms) } ?: FPS_2
    }
}

/**
 * How often the floating window redraws its prices, in milliseconds, picked by the user (presets or typed).
 *
 * What an interval costs (see the comments at [priceFeed] and [PULSE_FROM_MS]):
 *  - redraws: at most one frame per interval, and none while no shown price changed;
 *  - data: Binance pushes its mini ticker every 500 ms, its 1 m candle every 250 ms and trades as they happen. The
 *    feed follows the interval, so a slower interval also receives fewer messages, down to 2 per second per coin;
 *  - radio: from [PULSE_FROM_MS] the sockets are only opened briefly once per interval, so the phone's radio can
 *    drop to idle in between (on mobile data it stays awake for roughly 10 s after the last packet).
 */
object RefreshInterval {
    const val MIN_MS = 100L
    const val MAX_MS = 60_000L
    const val DEFAULT_MS = 500L

    /** From here on the feed opens once per interval instead of staying connected. */
    const val PULSE_FROM_MS = 10_000L

    /** Presets shown as chips; any other value in [MIN_MS]..[MAX_MS] can be typed. */
    val PRESETS = listOf(200L, 500L, 1_000L, 2_000L, 5_000L, 15_000L, 30_000L)

    fun clamp(ms: Long): Long = ms.coerceIn(MIN_MS, MAX_MS)

    enum class Feed { TRADES, CANDLE, TICKER }

    /**
     * Which Binance stream carries the price: every trade only for the fastest settings, the 1 m candle (every 250 ms)
     * below half a second, and from half a second the mini ticker alone (every 500 ms), which arrives no less often
     * than the window redraws, so nothing visible is lost while a third of the messages remain.
     */
    fun priceFeed(ms: Long): Feed = when {
        ms < 200L -> Feed.TRADES
        ms < 500L -> Feed.CANDLE
        else -> Feed.TICKER
    }

    fun pulses(ms: Long): Boolean = ms >= PULSE_FROM_MS

    /** The floating mini chart's own redraw interval (its candle stream comes every 250 ms, so no faster). */
    const val CHART_MIN_MS = 250L
    const val CHART_DEFAULT_MS = 250L
    val CHART_PRESETS = listOf(250L, 500L, 1_000L, 2_000L, 5_000L)

    fun clampChart(ms: Long): Long = ms.coerceIn(CHART_MIN_MS, MAX_MS)

    /**
     * How often the mini chart may redraw live candles and prices. From [PULSE_FROM_MS] the messages of one pulse
     * arrive within a second and are drawn as one frame.
     */
    fun chartFrameMs(chartMs: Long): Long = if (pulses(chartMs)) 1_000L else clampChart(chartMs)

    /** Milliseconds until the next live frame may be drawn (0 or less: now). */
    fun frameWait(lastFrameAt: Long, minFrameMs: Long, now: Long): Long = lastFrameAt + minFrameMs - now

    /** "0.5초", "1초", "1.5초", "15초" */
    fun label(ms: Long): String {
        val s = ms / 1000.0
        val text = if (ms % 1000L == 0L) (ms / 1000L).toString()
        else java.math.BigDecimal(s).setScale(2, java.math.RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
        return text + "초"
    }

    /** Seconds typed by the user ("0.5", "2", "1,5") as milliseconds, or null when it is not a number. */
    fun parseSeconds(text: String): Long? {
        val v = text.trim().replace(',', '.').removeSuffix("초").trim().toDoubleOrNull() ?: return null
        if (v.isNaN() || v.isInfinite() || v <= 0.0) return null
        return clamp(kotlin.math.round(v * 1000.0).toLong())
    }

    /** As [parseSeconds], for the mini chart (0.25 s or more). */
    fun parseChartSeconds(text: String): Long? = parseSeconds(text)?.let(::clampChart)
}

/** Colors for "up" and "down" on home and the floating window; kept equal to the chart's 상승 / 하락 색 (1.58.2). */
enum class UpDownScheme(val label: String, val up: Int, val down: Int) {
    GREEN_RED("초록 상승 · 빨강 하락", 0xFF0ECB81.toInt(), 0xFFF6465D.toInt()),
    RED_BLUE("빨강 상승 · 파랑 하락", 0xFFF6465D.toInt(), 0xFF3B82F6.toInt())
}

data class SymbolConfig(
    val symbol: String,
    val customDisplayName: String? = null
)

data class OverlaySettings(
    val selectedSymbols: List<String> = listOf("BTCUSDT", "ETHUSDT"),
    val symbolDisplayMode: SymbolDisplayMode = SymbolDisplayMode.HIDDEN,
    val fontSizeSp: Float = 9f,
    val textColorHex: String = "#65D69A",
    val textOpacity: Float = 1.0f,
    val backgroundColorHex: String = "#1E2024",
    val backgroundOpacity: Float = 0f,
    val paddingDp: Int = 2,
    val show24hChange: Boolean = false,
    /** Price text in the rise / fall colour of the day's change (same size; off = the chosen text colour). */
    val priceColorByChange: Boolean = false,
    /** A soft outline around the floating window's text (for a see-through box); off unless the user turns it on. */
    val textOutline: Boolean = false,
    val overlayX: Int = -1,
    val overlayY: Int = -1,
    val isServiceEnabled: Boolean = false,
    val isOverlayVisible: Boolean = true,
    val isChartEnabled: Boolean = true,
    val defaultChartInterval: String = "15m",
    val chartSizeProfile: ChartSizeProfile = ChartSizeProfile.CUSTOM,
    val customChartWidthDp: Int = 274,
    val customChartHeightDp: Int = 283,
    /** Floating window refresh interval in ms ([RefreshInterval]). */
    val refreshMs: Long = RefreshInterval.DEFAULT_MS,
    /** The floating mini chart's redraw interval, apart from the prices' [refreshMs] (1.91.1). */
    val chartRefreshMs: Long = RefreshInterval.CHART_DEFAULT_MS,
    val upDownScheme: UpDownScheme = UpDownScheme.GREEN_RED,
    /** Watchlist symbols kept off the floating window (the eye on the home screen); they stay in the watchlist. */
    val hiddenOverlaySymbols: Set<String> = emptySet()
) {
    /** What the floating window shows: the watchlist without the hidden ones (never nothing at all). */
    val overlaySymbols: List<String>
        get() = selectedSymbols.filter { it !in hiddenOverlaySymbols }.ifEmpty { selectedSymbols.take(1) }

    fun isOnOverlay(symbol: String): Boolean = symbol in overlaySymbols

    fun getChartDimensionsDp(): Pair<Int, Int> = when (chartSizeProfile) {
        ChartSizeProfile.SMALL -> Pair(ChartSizeProfile.SMALL.widthDp, ChartSizeProfile.SMALL.heightDp)
        ChartSizeProfile.MEDIUM -> Pair(ChartSizeProfile.MEDIUM.widthDp, ChartSizeProfile.MEDIUM.heightDp)
        ChartSizeProfile.LARGE -> Pair(ChartSizeProfile.LARGE.widthDp, ChartSizeProfile.LARGE.heightDp)
        ChartSizeProfile.CUSTOM -> Pair(
            customChartWidthDp.coerceIn(160, 420),
            customChartHeightDp.coerceIn(110, 360)
        )
    }
}

