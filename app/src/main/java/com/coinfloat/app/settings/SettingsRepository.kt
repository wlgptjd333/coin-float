package com.coinfloat.app.settings

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.io.IOException

val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "coinfloat_settings")

class SettingsRepository(
    private val context: Context,
    scope: CoroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
) {
    companion object {
        private val KEY_SELECTED_SYMBOLS = stringPreferencesKey("selected_symbols")
        private val KEY_SYMBOL_DISPLAY_MODE = stringPreferencesKey("symbol_display_mode")
        private val KEY_FONT_SIZE_SP = floatPreferencesKey("font_size_sp")
        private val KEY_TEXT_COLOR = stringPreferencesKey("text_color")
        private val KEY_TEXT_OPACITY = floatPreferencesKey("text_opacity")
        private val KEY_BACKGROUND_COLOR = stringPreferencesKey("background_color")
        private val KEY_BACKGROUND_OPACITY = floatPreferencesKey("background_opacity")
        private val KEY_PADDING_DP = intPreferencesKey("padding_dp")
        private val KEY_SHOW_24H_CHANGE = booleanPreferencesKey("show_24h_change")
        private val KEY_PRICE_COLOR_BY_CHANGE = booleanPreferencesKey("price_color_by_change")
        private val KEY_TEXT_OUTLINE = booleanPreferencesKey("text_outline")
        private val KEY_OVERLAY_X = intPreferencesKey("overlay_x")
        private val KEY_OVERLAY_Y = intPreferencesKey("overlay_y")
        private val KEY_SERVICE_ENABLED = booleanPreferencesKey("service_enabled")
        private val KEY_OVERLAY_VISIBLE = booleanPreferencesKey("overlay_visible")
        private val KEY_CHART_ENABLED = booleanPreferencesKey("chart_enabled")
        private val KEY_CHART_INTERVAL = stringPreferencesKey("chart_interval")
        private val KEY_CHART_SIZE_PROFILE = stringPreferencesKey("chart_size_profile")
        private val KEY_CUSTOM_CHART_WIDTH_DP = intPreferencesKey("custom_chart_width_dp")
        private val KEY_CUSTOM_CHART_HEIGHT_DP = intPreferencesKey("custom_chart_height_dp")
        private val KEY_REFRESH_RATE_PROFILE = stringPreferencesKey("refresh_rate_profile")
        private val KEY_REFRESH_MS = longPreferencesKey("refresh_ms")
        private val KEY_CHART_REFRESH_MS = longPreferencesKey("chart_refresh_ms")
        private val KEY_UPDOWN_SCHEME = stringPreferencesKey("updown_scheme")
        private val KEY_HIDDEN_OVERLAY = stringPreferencesKey("overlay_hidden_symbols")

        @Volatile
        private var instance: SettingsRepository? = null

        fun getInstance(context: Context): SettingsRepository {
            return instance ?: synchronized(this) {
                instance ?: SettingsRepository(context.applicationContext).also { instance = it }
            }
        }
    }

    private fun fromPreferences(preferences: Preferences): OverlaySettings {
        val symbols = readSymbols(preferences)

        val modeStr = preferences[KEY_SYMBOL_DISPLAY_MODE] ?: SymbolDisplayMode.HIDDEN.name
        val mode = try {
            SymbolDisplayMode.valueOf(modeStr)
        } catch (_: Exception) {
            SymbolDisplayMode.HIDDEN
        }

        val profileStr = preferences[KEY_CHART_SIZE_PROFILE] ?: ChartSizeProfile.CUSTOM.name
        val profile = try {
            ChartSizeProfile.valueOf(profileStr)
        } catch (_: Exception) {
            ChartSizeProfile.CUSTOM
        }

        // since 1.88.2 any interval in ms; before, one of four fixed choices (kept for those who picked one)
        val refreshMs = preferences[KEY_REFRESH_MS]?.let { RefreshInterval.clamp(it) }
            ?: runCatching { RefreshRateProfile.valueOf(preferences[KEY_REFRESH_RATE_PROFILE] ?: "").intervalMs }.getOrNull()
            ?: RefreshInterval.DEFAULT_MS

        return OverlaySettings(
            selectedSymbols = symbols,
            symbolDisplayMode = mode,
            fontSizeSp = preferences[KEY_FONT_SIZE_SP] ?: 9f,
            textColorHex = preferences[KEY_TEXT_COLOR] ?: "#65D69A",
            textOpacity = preferences[KEY_TEXT_OPACITY] ?: 1.0f,
            backgroundColorHex = preferences[KEY_BACKGROUND_COLOR] ?: "#1E2024",
            backgroundOpacity = preferences[KEY_BACKGROUND_OPACITY] ?: 0f,
            paddingDp = preferences[KEY_PADDING_DP] ?: 2,
            show24hChange = preferences[KEY_SHOW_24H_CHANGE] ?: false,
            priceColorByChange = preferences[KEY_PRICE_COLOR_BY_CHANGE] ?: false,
            textOutline = preferences[KEY_TEXT_OUTLINE] ?: false,
            overlayX = preferences[KEY_OVERLAY_X] ?: -1,
            overlayY = preferences[KEY_OVERLAY_Y] ?: -1,
            isServiceEnabled = preferences[KEY_SERVICE_ENABLED] ?: false,
            isOverlayVisible = preferences[KEY_OVERLAY_VISIBLE] ?: true,
            isChartEnabled = preferences[KEY_CHART_ENABLED] ?: true,
            defaultChartInterval = preferences[KEY_CHART_INTERVAL] ?: "15m",
            chartSizeProfile = profile,
            customChartWidthDp = preferences[KEY_CUSTOM_CHART_WIDTH_DP] ?: 274,
            customChartHeightDp = preferences[KEY_CUSTOM_CHART_HEIGHT_DP] ?: 283,
            refreshMs = refreshMs,
            chartRefreshMs = preferences[KEY_CHART_REFRESH_MS]?.let { RefreshInterval.clampChart(it) } ?: RefreshInterval.CHART_DEFAULT_MS,
            upDownScheme = runCatching { UpDownScheme.valueOf(preferences[KEY_UPDOWN_SCHEME] ?: "") }.getOrDefault(UpDownScheme.GREEN_RED),
            hiddenOverlaySymbols = readHidden(preferences).intersect(symbols.toSet())
        )
    }

    private val _settingsFlow = MutableStateFlow(OverlaySettings())
    val settingsFlow: StateFlow<OverlaySettings> = _settingsFlow.asStateFlow()
    private val firstLoaded = CompletableDeferred<Unit>()

    init {
        scope.launch {
            try {
                context.dataStore.data
                    .catch { exception ->
                        if (exception is IOException) {
                            emit(emptyPreferences())
                        } else {
                            throw exception
                        }
                    }
                    .map { preferences -> fromPreferences(preferences) }
                    .collect { s ->
                        _settingsFlow.value = s
                        firstLoaded.complete(Unit)
                    }
            } finally {
                firstLoaded.complete(Unit)
            }
        }
    }

    /**
     * The saved settings, waiting for DataStore's first read if needed. Uses an explicit [CompletableDeferred]
     * instead of StateFlow equality so fresh installs whose stored defaults equal [OverlaySettings] never deadlock.
     */
    suspend fun awaitSettings(): OverlaySettings {
        firstLoaded.await()
        return _settingsFlow.value
    }

    /** Transactionally merges a synced JSON patch onto the latest stored settings without clobbering concurrent writes. */
    suspend fun mergeSynced(json: org.json.JSONObject) {
        context.dataStore.edit { preferences ->
            val s = SettingsSync.merge(fromPreferences(preferences), json)
            preferences[KEY_SELECTED_SYMBOLS] = s.selectedSymbols.joinToString(",")
            preferences[KEY_SYMBOL_DISPLAY_MODE] = s.symbolDisplayMode.name
            preferences[KEY_FONT_SIZE_SP] = s.fontSizeSp
            preferences[KEY_TEXT_COLOR] = s.textColorHex
            preferences[KEY_TEXT_OPACITY] = s.textOpacity
            preferences[KEY_BACKGROUND_COLOR] = s.backgroundColorHex
            preferences[KEY_BACKGROUND_OPACITY] = s.backgroundOpacity
            preferences[KEY_PADDING_DP] = s.paddingDp
            preferences[KEY_SHOW_24H_CHANGE] = s.show24hChange
            preferences[KEY_PRICE_COLOR_BY_CHANGE] = s.priceColorByChange
            preferences[KEY_TEXT_OUTLINE] = s.textOutline
            preferences[KEY_CHART_ENABLED] = s.isChartEnabled
            preferences[KEY_CHART_INTERVAL] = s.defaultChartInterval
            preferences[KEY_CHART_SIZE_PROFILE] = s.chartSizeProfile.name
            preferences[KEY_CUSTOM_CHART_WIDTH_DP] = s.customChartWidthDp
            preferences[KEY_CUSTOM_CHART_HEIGHT_DP] = s.customChartHeightDp
            preferences[KEY_REFRESH_MS] = RefreshInterval.clamp(s.refreshMs)
            preferences[KEY_CHART_REFRESH_MS] = RefreshInterval.clampChart(s.chartRefreshMs)
            preferences[KEY_UPDOWN_SCHEME] = s.upDownScheme.name
            preferences[KEY_HIDDEN_OVERLAY] = s.hiddenOverlaySymbols.joinToString(",")
        }
    }

    /** The settings that came with the signed-in account (see [SettingsSync]), written in one transaction. */
    suspend fun applySynced(s: OverlaySettings) {
        context.dataStore.edit { preferences ->
            preferences[KEY_SELECTED_SYMBOLS] = s.selectedSymbols.joinToString(",")
            preferences[KEY_SYMBOL_DISPLAY_MODE] = s.symbolDisplayMode.name
            preferences[KEY_FONT_SIZE_SP] = s.fontSizeSp
            preferences[KEY_TEXT_COLOR] = s.textColorHex
            preferences[KEY_TEXT_OPACITY] = s.textOpacity
            preferences[KEY_BACKGROUND_COLOR] = s.backgroundColorHex
            preferences[KEY_BACKGROUND_OPACITY] = s.backgroundOpacity
            preferences[KEY_PADDING_DP] = s.paddingDp
            preferences[KEY_SHOW_24H_CHANGE] = s.show24hChange
            preferences[KEY_PRICE_COLOR_BY_CHANGE] = s.priceColorByChange
            preferences[KEY_TEXT_OUTLINE] = s.textOutline
            preferences[KEY_CHART_ENABLED] = s.isChartEnabled
            preferences[KEY_CHART_INTERVAL] = s.defaultChartInterval
            preferences[KEY_CHART_SIZE_PROFILE] = s.chartSizeProfile.name
            preferences[KEY_CUSTOM_CHART_WIDTH_DP] = s.customChartWidthDp
            preferences[KEY_CUSTOM_CHART_HEIGHT_DP] = s.customChartHeightDp
            preferences[KEY_REFRESH_MS] = RefreshInterval.clamp(s.refreshMs)
            preferences[KEY_CHART_REFRESH_MS] = RefreshInterval.clampChart(s.chartRefreshMs)
            preferences[KEY_UPDOWN_SCHEME] = s.upDownScheme.name
            preferences[KEY_HIDDEN_OVERLAY] = s.hiddenOverlaySymbols.joinToString(",")
        }
    }

    /** Shows or hides a watchlist symbol on the floating window. The last one shown cannot be hidden. */
    suspend fun setOnOverlay(symbol: String, shown: Boolean) {
        val upper = symbol.trim().uppercase()
        context.dataStore.edit { preferences ->
            val symbols = readSymbols(preferences)
            val hidden = readHidden(preferences).intersect(symbols.toSet()).toMutableSet()
            if (shown) hidden.remove(upper)
            else if (upper in symbols && symbols.count { it !in hidden && it != upper } > 0) hidden.add(upper)
            preferences[KEY_HIDDEN_OVERLAY] = hidden.joinToString(",")
        }
    }

    private fun readHidden(preferences: Preferences): Set<String> =
        preferences[KEY_HIDDEN_OVERLAY].orEmpty().split(",").map { it.trim().uppercase() }.filter { it.isNotEmpty() }.toSet()

    suspend fun updateSelectedSymbols(symbols: List<String>) {
        editSymbols { it.clear(); it.addAll(symbols) }
    }

    // The symbol list is edited inside DataStore's own transaction. Reading settingsFlow.value first and
    // writing back afterwards (as before) loses updates when two edits land before the flow re-emits,
    // e.g. two quick taps on the move-up/down arrows or adding two symbols in a row.
    private suspend fun editSymbols(transform: (MutableList<String>) -> Unit) {
        context.dataStore.edit { preferences ->
            val list = readSymbols(preferences).toMutableList()
            transform(list)
            val cleaned = list.map { it.trim().uppercase() }.filter { it.isNotEmpty() }.distinct().ifEmpty { listOf("BTCUSDT") }
            preferences[KEY_SELECTED_SYMBOLS] = cleaned.joinToString(",")
            // a removed symbol leaves the hidden set too, and at least one symbol always stays visible on the overlay
            val hidden = readHidden(preferences).intersect(cleaned.toSet())
            val safeHidden = if (hidden.size >= cleaned.size) hidden - cleaned.first() else hidden
            preferences[KEY_HIDDEN_OVERLAY] = safeHidden.joinToString(",")
        }
    }

    /** [onOverlay] false: a favorite for the chart only, kept off the floating window until its eye is turned on. */
    suspend fun addSymbol(symbol: String, onOverlay: Boolean = true) {
        val upper = symbol.trim().uppercase()
        if (upper.isEmpty()) return
        // Single atomic transaction so chart-only favorites never flash on the overlay between commits.
        context.dataStore.edit { preferences ->
            val list = readSymbols(preferences).toMutableList()
            if (list.contains(upper)) return@edit
            list.add(upper)
            val cleaned = list.map { it.trim().uppercase() }.filter { it.isNotEmpty() }.distinct().ifEmpty { listOf("BTCUSDT") }
            preferences[KEY_SELECTED_SYMBOLS] = cleaned.joinToString(",")
            val hidden = readHidden(preferences).intersect(cleaned.toSet()).toMutableSet()
            if (onOverlay) {
                hidden.remove(upper)
            } else if (cleaned.count { it !in hidden && it != upper } > 0) {
                hidden.add(upper)
            }
            preferences[KEY_HIDDEN_OVERLAY] = hidden.joinToString(",")
        }
    }

    suspend fun removeSymbol(symbol: String) {
        val upper = symbol.trim().uppercase()
        // Requirements: keep at least 1 symbol
        editSymbols { if (it.size > 1) it.remove(upper) }
    }

    suspend fun reorderSymbol(fromIndex: Int, toIndex: Int) {
        editSymbols {
            if (fromIndex in it.indices && toIndex in it.indices && fromIndex != toIndex) {
                it.add(toIndex, it.removeAt(fromIndex))
            }
        }
    }

    suspend fun moveSymbolUp(symbol: String) {
        val upper = symbol.trim().uppercase()
        editSymbols {
            val index = it.indexOf(upper)
            if (index > 0) it.add(index - 1, it.removeAt(index))
        }
    }

    /** Drag-to-reorder in the watchlist editor: puts [symbol] at [target] (clamped). */
    suspend fun moveSymbolTo(symbol: String, target: Int) {
        val upper = symbol.trim().uppercase()
        editSymbols {
            val index = it.indexOf(upper)
            if (index >= 0) it.add(target.coerceIn(0, it.size - 1), it.removeAt(index))
        }
    }

    suspend fun moveSymbolDown(symbol: String) {
        val upper = symbol.trim().uppercase()
        editSymbols {
            val index = it.indexOf(upper)
            if (index >= 0 && index < it.size - 1) it.add(index + 1, it.removeAt(index))
        }
    }

    private fun readSymbols(preferences: Preferences): List<String> {
        val symbolsStr = preferences[KEY_SELECTED_SYMBOLS] ?: "BTCUSDT,ETHUSDT"
        return symbolsStr.split(",")
            .map { it.trim().uppercase() }
            .filter { it.isNotEmpty() }
            .ifEmpty { listOf("BTCUSDT", "ETHUSDT") }
    }

    suspend fun updateSymbolDisplayMode(mode: SymbolDisplayMode) {
        context.dataStore.edit { preferences ->
            preferences[KEY_SYMBOL_DISPLAY_MODE] = mode.name
        }
    }

    suspend fun updateFontSize(fontSizeSp: Float) {
        context.dataStore.edit { preferences ->
            preferences[KEY_FONT_SIZE_SP] = fontSizeSp
        }
    }

    suspend fun updateTextColor(colorHex: String) {
        context.dataStore.edit { preferences ->
            preferences[KEY_TEXT_COLOR] = colorHex
        }
    }

    suspend fun updateTextOpacity(opacity: Float) {
        context.dataStore.edit { preferences ->
            preferences[KEY_TEXT_OPACITY] = opacity
        }
    }

    suspend fun updateBackgroundColor(colorHex: String) {
        context.dataStore.edit { preferences ->
            preferences[KEY_BACKGROUND_COLOR] = colorHex
        }
    }

    suspend fun updateBackgroundOpacity(opacity: Float) {
        context.dataStore.edit { preferences ->
            preferences[KEY_BACKGROUND_OPACITY] = opacity
        }
    }

    suspend fun updatePadding(paddingDp: Int) {
        context.dataStore.edit { preferences ->
            preferences[KEY_PADDING_DP] = paddingDp
        }
    }

    suspend fun updateOverlayPosition(x: Int, y: Int) {
        context.dataStore.edit { preferences ->
            preferences[KEY_OVERLAY_X] = x
            preferences[KEY_OVERLAY_Y] = y
        }
    }

    suspend fun updateServiceEnabled(enabled: Boolean) {
        context.dataStore.edit { preferences ->
            preferences[KEY_SERVICE_ENABLED] = enabled
        }
    }

    suspend fun updateOverlayVisible(visible: Boolean) {
        context.dataStore.edit { preferences ->
            preferences[KEY_OVERLAY_VISIBLE] = visible
        }
    }

    suspend fun updateChartEnabled(enabled: Boolean) {
        context.dataStore.edit { preferences ->
            preferences[KEY_CHART_ENABLED] = enabled
        }
    }

    suspend fun updateChartInterval(interval: String) {
        context.dataStore.edit { preferences ->
            preferences[KEY_CHART_INTERVAL] = interval
        }
    }

    suspend fun updateChartSizeProfile(profile: ChartSizeProfile) {
        context.dataStore.edit { preferences ->
            preferences[KEY_CHART_SIZE_PROFILE] = profile.name
        }
    }

    suspend fun updateCustomChartSize(widthDp: Int, heightDp: Int) {
        context.dataStore.edit { preferences ->
            preferences[KEY_CHART_SIZE_PROFILE] = ChartSizeProfile.CUSTOM.name
            preferences[KEY_CUSTOM_CHART_WIDTH_DP] = widthDp.coerceIn(160, 420)
            preferences[KEY_CUSTOM_CHART_HEIGHT_DP] = heightDp.coerceIn(110, 360)
        }
    }

    suspend fun updateUpDownScheme(scheme: UpDownScheme) {
        context.dataStore.edit { preferences ->
            preferences[KEY_UPDOWN_SCHEME] = scheme.name
        }
    }

    suspend fun updateShow24hChange(show: Boolean) {
        context.dataStore.edit { preferences ->
            preferences[KEY_SHOW_24H_CHANGE] = show
        }
    }

    suspend fun updatePriceColorByChange(on: Boolean) {
        context.dataStore.edit { preferences ->
            preferences[KEY_PRICE_COLOR_BY_CHANGE] = on
        }
    }

    suspend fun updateTextOutline(on: Boolean) {
        context.dataStore.edit { preferences ->
            preferences[KEY_TEXT_OUTLINE] = on
        }
    }

    suspend fun updateRefreshMs(ms: Long) {
        context.dataStore.edit { preferences ->
            preferences[KEY_REFRESH_MS] = RefreshInterval.clamp(ms)
        }
    }

    suspend fun updateChartRefreshMs(ms: Long) {
        context.dataStore.edit { preferences ->
            preferences[KEY_CHART_REFRESH_MS] = RefreshInterval.clampChart(ms)
        }
    }
}

