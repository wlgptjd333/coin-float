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

enum class RefreshRateProfile(val label: String, val intervalMs: Long, val fpsText: String) {
    FPS_10("10 FPS (100ms - 가장 빠름, 발열 증가)", 100L, "10 FPS"),
    FPS_5("5 FPS (200ms - 추천: 실시간 체감 + 저발열)", 200L, "5 FPS"),
    FPS_2("2 FPS (500ms - 배터리 절약)", 500L, "2 FPS"),
    FPS_1("1 FPS (1000ms - 초절전)", 1000L, "1 FPS")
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
    val refreshRateProfile: RefreshRateProfile = RefreshRateProfile.FPS_2,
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

