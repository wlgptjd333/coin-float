package com.coinfloat.app.settings

import org.json.JSONArray
import org.json.JSONObject

/**
 * The part of the app's settings that follows the account: the watchlist and how the floating window looks. Its position
 * and whether the service runs belong to the device. Values from the cloud may come from another version of the app, so
 * each one is checked and anything unusable keeps what this device has.
 */
object SettingsSync {
    fun toJson(s: OverlaySettings): JSONObject = JSONObject()
        .put("symbols", JSONArray(s.selectedSymbols))
        .put("mode", s.symbolDisplayMode.name)
        .put("font", s.fontSizeSp.toDouble())
        .put("textColor", s.textColorHex)
        .put("textOpacity", s.textOpacity.toDouble())
        .put("bgColor", s.backgroundColorHex)
        .put("bgOpacity", s.backgroundOpacity.toDouble())
        .put("padding", s.paddingDp)
        .put("change24h", s.show24hChange)
        .put("priceDir", s.priceColorByChange)
        .put("outline", s.textOutline)
        .put("chartEnabled", s.isChartEnabled)
        .put("interval", s.defaultChartInterval)
        .put("chartSize", s.chartSizeProfile.name)
        .put("chartW", s.customChartWidthDp)
        .put("chartH", s.customChartHeightDp)
        .put("refreshMs", s.refreshMs)
        .put("chartMs", s.chartRefreshMs)
        .put("refresh", RefreshRateProfile.nearest(s.refreshMs).name)      // for devices still on 1.88.1 or older
        .put("upDown", s.upDownScheme.name)
        .put("hidden", JSONArray(s.hiddenOverlaySymbols.toList()))

    // Binance contracts ("BTCUSDT") and Hyperliquid's prefixed keys ("HL-XYZ-TSLA")
    private val SYMBOL = Regex("^[A-Z0-9][A-Z0-9-]{1,39}$")
    private val COLOR = Regex("^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$")

    fun merge(base: OverlaySettings, o: JSONObject): OverlaySettings {
        val symbols = o.optJSONArray("symbols")?.let { a -> (0 until a.length()).map { a.optString(it).trim().uppercase() } }
            ?.filter { SYMBOL.matches(it) }?.distinct()?.takeIf { it.isNotEmpty() } ?: base.selectedSymbols
        val rawHidden = o.optJSONArray("hidden")?.let { a -> (0 until a.length()).map { a.optString(it).trim().uppercase() } }
            ?.filter { SYMBOL.matches(it) && it in symbols }?.toSet() ?: base.hiddenOverlaySymbols.intersect(symbols.toSet())
        // Never allow hiding 100% of symbols: at least one must remain visible on the floating overlay.
        val safeHidden = if (symbols.isNotEmpty() && rawHidden.size >= symbols.size) rawHidden - symbols.first() else rawHidden
        return base.copy(
            selectedSymbols = symbols,
            symbolDisplayMode = enumOr(o, "mode", base.symbolDisplayMode),
            fontSizeSp = number(o, "font", 3.0, 24.0)?.toFloat() ?: base.fontSizeSp, // the slider's range: 30 sp had no slider spot
            textColorHex = color(o, "textColor") ?: base.textColorHex,
            textOpacity = number(o, "textOpacity", 0.1, 1.0)?.toFloat() ?: base.textOpacity, // the slider stops at 10 %: 0 hid the prices
            backgroundColorHex = color(o, "bgColor") ?: base.backgroundColorHex,
            backgroundOpacity = number(o, "bgOpacity", 0.0, 1.0)?.toFloat() ?: base.backgroundOpacity,
            paddingDp = number(o, "padding", 0.0, 40.0)?.toInt() ?: base.paddingDp,
            show24hChange = bool(o, "change24h", base.show24hChange),
            priceColorByChange = bool(o, "priceDir", base.priceColorByChange),
            textOutline = bool(o, "outline", base.textOutline),
            isChartEnabled = bool(o, "chartEnabled", base.isChartEnabled),
            defaultChartInterval = o.optString("interval").takeIf { com.coinfloat.app.ui.ChartInterval.isValid(it) } ?: base.defaultChartInterval,
            chartSizeProfile = enumOr(o, "chartSize", base.chartSizeProfile),
            customChartWidthDp = number(o, "chartW", 160.0, 420.0)?.toInt() ?: base.customChartWidthDp,
            customChartHeightDp = number(o, "chartH", 110.0, 360.0)?.toInt() ?: base.customChartHeightDp,
            // older versions send only one of four fixed choices
            refreshMs = number(o, "refreshMs", RefreshInterval.MIN_MS.toDouble(), RefreshInterval.MAX_MS.toDouble())?.toLong()
                ?: runCatching { enumValueOf<RefreshRateProfile>(o.optString("refresh")).intervalMs }.getOrNull()
                ?: base.refreshMs,
            chartRefreshMs = number(o, "chartMs", RefreshInterval.CHART_MIN_MS.toDouble(), RefreshInterval.MAX_MS.toDouble())?.toLong() ?: base.chartRefreshMs,
            upDownScheme = enumOr(o, "upDown", base.upDownScheme),
            // older app versions send no "hidden": keep what this device has
            hiddenOverlaySymbols = safeHidden
        )
    }

    private fun bool(o: JSONObject, key: String, fallback: Boolean): Boolean =
        if (o.has(key) && !o.isNull(key) && o.opt(key) is Boolean) o.optBoolean(key, fallback) else fallback

    private fun number(o: JSONObject, key: String, min: Double, max: Double): Double? =
        if (o.has(key)) o.optDouble(key).takeIf { !it.isNaN() && it in min..max } else null

    private fun color(o: JSONObject, key: String): String? = o.optString(key).takeIf { COLOR.matches(it) }

    private inline fun <reified E : Enum<E>> enumOr(o: JSONObject, key: String, fallback: E): E =
        runCatching { enumValueOf<E>(o.optString(key)) }.getOrDefault(fallback)
}
