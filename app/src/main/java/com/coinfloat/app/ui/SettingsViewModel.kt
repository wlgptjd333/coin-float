package com.coinfloat.app.ui

import android.Manifest
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.coinfloat.app.market.ConnectionState
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.MarketDataRepository
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.overlay.FloatingOverlayService
import com.coinfloat.app.settings.ChartSizeProfile
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.SettingsRepository
import com.coinfloat.app.settings.SymbolDisplayMode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.sample
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

class SettingsViewModel(application: Application) : AndroidViewModel(application) {

    companion object {
        private const val UI_PRICE_SAMPLE_MS = 250L
        const val TAB_HOME = 0
        const val TAB_CHART = 1
        const val TAB_SYMBOLS = 2
        const val TAB_SETTINGS = 3
    }

    private val settingsRepository = SettingsRepository.getInstance(application)
    private val marketDataRepository = MarketDataRepository.getInstance()

    val settings: StateFlow<OverlaySettings> = settingsRepository.settingsFlow
    val isServiceActive: StateFlow<Boolean> = FloatingOverlayService.isServiceActive

    val connectionState: StateFlow<ConnectionState> = marketDataRepository.connectionState
    val regionBlocked: StateFlow<Boolean> = marketDataRepository.regionBlocked

    private val _hasOverlayPermission = MutableStateFlow(checkOverlayPermission())
    val hasOverlayPermission: StateFlow<Boolean> = _hasOverlayPermission.asStateFlow()

    private val _hasNotificationPermission = MutableStateFlow(checkNotificationPermission())
    val hasNotificationPermission: StateFlow<Boolean> = _hasNotificationPermission.asStateFlow()

    // the one switch for every alert (1.92.0), also on the home screen next to the floating window's switch (1.92.1)
    private val _alertsOn = MutableStateFlow(true)
    val alertsOn: StateFlow<Boolean> = _alertsOn.asStateFlow()
    private val _alertsCount = MutableStateFlow(0)
    val alertsCount: StateFlow<Int> = _alertsCount.asStateFlow()

    /** Reads the switch and how many alerts are on (the chart page may have changed them). */
    fun refreshAlerts() {
        viewModelScope.launch(Dispatchers.IO) {
            val store = com.coinfloat.app.alerts.AlertStore(getApplication())
            _alertsOn.value = store.enabled
            _alertsCount.value = store.rules().count { it.on }
        }
    }

    fun setAlertsOn(on: Boolean) {
        _alertsOn.value = on
        viewModelScope.launch(Dispatchers.IO) {
            val app = getApplication<Application>()
            com.coinfloat.app.alerts.AlertStore(app).enabled = on
            com.coinfloat.app.alerts.AlertScheduler.schedule(app)
            com.coinfloat.app.alerts.LiveAlertMonitor.refresh(app)
        }
    }

    private val _searchQuery = MutableStateFlow("")
    val searchQuery: StateFlow<String> = _searchQuery.asStateFlow()

    private val _searchResults = MutableStateFlow<List<SymbolInfo>>(emptyList())
    val searchResults: StateFlow<List<SymbolInfo>> = _searchResults.asStateFlow()

    val isLoadingSymbols: StateFlow<Boolean> = marketDataRepository.isLoadingSymbols

    // the tab and chart coin last open come back after the app restarts (an update used to reopen it on BTC)
    private val uiPrefs = application.getSharedPreferences("ui_state", Context.MODE_PRIVATE)
    private val _selectedTabIndex = MutableStateFlow(uiPrefs.getInt("tab", 0).coerceIn(TAB_HOME, TAB_SETTINGS).let { if (it == TAB_SYMBOLS) TAB_HOME else it })
    val selectedTabIndex: StateFlow<Int> = _selectedTabIndex.asStateFlow()

    private val _activeChartSymbol = MutableStateFlow(uiPrefs.getString("chartSymbol", null) ?: "BTCUSDT")
    val activeChartSymbol: StateFlow<String> = _activeChartSymbol.asStateFlow()

    val ticker24hMap: StateFlow<Map<String, com.coinfloat.app.market.Ticker24h>> = marketDataRepository.ticker24hMap
    val fundingInfoMap: StateFlow<Map<String, com.coinfloat.app.market.FundingInfo>> = marketDataRepository.fundingInfoMap

    private var isAppForeground = false

    /** Symbols the visible screen shows live: the chart's symbol on the chart tab, the watchlist on the home tab. */
    private fun publishAppActive() {
        val symbols = when (_selectedTabIndex.value) {
            TAB_CHART -> listOf(_activeChartSymbol.value)
            TAB_HOME -> settings.value.selectedSymbols
            TAB_SETTINGS -> settings.value.overlaySymbols   // the floating window's live preview
            else -> emptyList()
        }
        marketDataRepository.setAppActive(active = isAppForeground, appSymbols = symbols)
    }

    fun selectTab(index: Int) {
        // 1.x builds had a separate "guide" tab (4); it now lives in the settings tab.
        val tab = index.coerceIn(TAB_HOME, TAB_SETTINGS)
        _selectedTabIndex.value = tab
        uiPrefs.edit().putInt("tab", tab).apply()
        publishAppActive()
    }

    // an alert notification opens the chart on the alert's interval; the chart consumes it once
    private val _pendingChartInterval = MutableStateFlow<String?>(null)
    val pendingChartInterval: StateFlow<String?> = _pendingChartInterval.asStateFlow()
    fun showChartInterval(interval: String) { if (ChartInterval.isValid(interval)) _pendingChartInterval.value = interval }
    fun chartIntervalShown() { _pendingChartInterval.value = null }

    fun selectChartSymbol(symbol: String) {
        val upper = symbol.uppercase()
        _activeChartSymbol.value = upper
        uiPrefs.edit().putString("chartSymbol", upper).apply()
        publishAppActive()
    }

    fun setAppForegroundActive(active: Boolean) {
        isAppForeground = active
        FloatingOverlayService.appInFront.value = active
        publishAppActive()
    }

    /** Opens the chart tab on a symbol (watchlist rows). */
    fun openChart(symbol: String) {
        selectChartSymbol(symbol)
        selectTab(TAB_CHART)
    }

    private val _sparklines = MutableStateFlow<Map<String, List<Float>>>(emptyMap())
    /** Closing prices of the last 24 h (5-minute candles, the same the chart's market briefing reads) per watchlist symbol, for the home screen's small charts. */
    val sparklines: StateFlow<Map<String, List<Float>>> = _sparklines.asStateFlow()

    private val sparklineFetchedAt = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val sparklinesInFlight = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<String, Boolean>())
    private val sparklineGate = Semaphore(4)
    private val tickerFetchedAt = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val tickersInFlight = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<String, Boolean>())
    private var searchJob: Job? = null

    fun refreshSparklines(maxAgeMs: Long = 120_000L) {
        val now = System.currentTimeMillis()
        val symbols = settings.value.selectedSymbols.map { it.uppercase() }
        val stale = symbols.filter { s ->
            Exchange.of(s) != Exchange.VARIATIONAL &&
                (_sparklines.value[s] == null || now - (sparklineFetchedAt[s] ?: 0L) >= maxAgeMs) &&
                sparklinesInFlight.add(s)
        }
        if (stale.isEmpty()) return
        viewModelScope.launch {
            try {
                val fetched = coroutineScope {
                    stale.map { s ->
                        async {
                            try {
                                val closes = sparklineGate.withPermit {
                                    marketDataRepository.fetchKlines(s, "5m", 289)
                                }.map { it.close }
                                if (closes.size >= 2) s to closes else null
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                null
                            } finally {
                                sparklinesInFlight.remove(s)
                            }
                        }
                    }.awaitAll().filterNotNull()
                }
                val doneAt = System.currentTimeMillis()
                val liveSymbols = settings.value.selectedSymbols.mapTo(HashSet()) { it.uppercase() }
                _sparklines.update { cur ->
                    val out = cur.filterKeys { it in liveSymbols }.toMutableMap()
                    for ((s, closes) in fetched) {
                        if (s in liveSymbols) {
                            out[s] = closes
                            sparklineFetchedAt[s] = doneAt
                        }
                    }
                    out
                }
            } catch (e: CancellationException) {
                stale.forEach { sparklinesInFlight.remove(it) }
                throw e
            }
        }
    }

    /** 24h change for every watchlist symbol (home screen). */
    fun refreshWatchlistTickers(maxAgeMs: Long = 60_000L) {
        val now = System.currentTimeMillis()
        settings.value.selectedSymbols.forEach { raw ->
            val s = raw.uppercase()
            if (Exchange.of(s) == Exchange.VARIATIONAL) return@forEach
            if (now - (tickerFetchedAt[s] ?: 0L) >= maxAgeMs && tickersInFlight.add(s)) {
                viewModelScope.launch {
                    try {
                        val res = marketDataRepository.load24hTicker(s)
                        if (res != null) tickerFetchedAt[s] = System.currentTimeMillis()
                    } finally {
                        tickersInFlight.remove(s)
                    }
                }
            }
        }
    }

    fun load24hTicker(symbol: String) {
        viewModelScope.launch {
            marketDataRepository.load24hTicker(symbol)
        }
    }

    fun loadFundingInfo(symbol: String) {
        viewModelScope.launch {
            marketDataRepository.loadFundingInfo(symbol)
        }
    }

    fun searchSymbols(query: String): List<SymbolInfo> {
        return marketDataRepository.searchSymbols(query)
    }

    fun refreshPermissions() {
        val hadOverlay = _hasOverlayPermission.value
        _hasOverlayPermission.value = checkOverlayPermission()
        _hasNotificationPermission.value = checkNotificationPermission()
        // Permission granted (again) while the window is meant to be on: restore it right away, like on app start.
        if (!hadOverlay && _hasOverlayPermission.value && settings.value.isServiceEnabled && settings.value.isOverlayVisible &&
            !FloatingOverlayService.isServiceActive.value && !isStartingService
        ) {
            startService(announce = false)
        }
    }

    private fun checkOverlayPermission(): Boolean {
        return Settings.canDrawOverlays(getApplication())
    }

    private fun checkNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                getApplication(),
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private var isStartingService = false

    /** [announce]: show the "starting" toast; off when the app silently restores a window that was already on. */
    fun startService(announce: Boolean = true) {
        val context: Context = getApplication()
        if (!checkOverlayPermission()) {
            android.widget.Toast.makeText(
                context,
                "다른 앱 위에 표시 권한을 먼저 허용해주세요. (권한이 꺼질 경우 앱 정보 > 점 3개 > 제한된 설정 허용 필요)",
                android.widget.Toast.LENGTH_LONG
            ).show()
            return
        }
        if (FloatingOverlayService.isServiceActive.value || isStartingService) {
            return
        }
        isStartingService = true
        val intent = Intent(context, FloatingOverlayService::class.java).apply {
            action = FloatingOverlayService.ACTION_START
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            viewModelScope.launch {
                settingsRepository.updateServiceEnabled(true)
                settingsRepository.updateOverlayVisible(true)
            }
            if (announce) android.widget.Toast.makeText(context, "CoinFloat 시세창을 시작합니다.", android.widget.Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            android.util.Log.e("SettingsViewModel", "Failed to start service: ${e.message}", e)
            android.widget.Toast.makeText(context, "시세창 시작 실패: ${e.localizedMessage}", android.widget.Toast.LENGTH_LONG).show()
        } finally {
            viewModelScope.launch {
                kotlinx.coroutines.delay(1000L)
                isStartingService = false
            }
        }
    }

    fun stopService() {
        val context: Context = getApplication()
        val intent = Intent(context, FloatingOverlayService::class.java).apply {
            action = FloatingOverlayService.ACTION_STOP
        }
        try {
            context.startService(intent)
        } catch (e: Exception) {
            android.util.Log.e("SettingsViewModel", "Failed to stop service: ${e.message}", e)
        }
        viewModelScope.launch {
            settingsRepository.updateServiceEnabled(false)
        }
        android.widget.Toast.makeText(context, "CoinFloat 시세창을 종료했습니다.", android.widget.Toast.LENGTH_SHORT).show()
    }

    fun hideOverlay() {
        val context: Context = getApplication()
        val intent = Intent(context, FloatingOverlayService::class.java).apply {
            action = FloatingOverlayService.ACTION_HIDE
        }
        try {
            context.startService(intent)
        } catch (e: Exception) {
            android.util.Log.e("SettingsViewModel", "Failed to hide overlay: ${e.message}", e)
        }
        viewModelScope.launch {
            settingsRepository.updateOverlayVisible(false)
        }
        android.widget.Toast.makeText(context, "시세창을 숨겼어요.", android.widget.Toast.LENGTH_SHORT).show()
    }

    fun showOverlay() {
        val context: Context = getApplication()
        if (!checkOverlayPermission()) {
            android.widget.Toast.makeText(
                context,
                "다른 앱 위에 표시 권한을 먼저 허용해주세요. (권한이 꺼질 경우 앱 정보 > 점 3개 > 제한된 설정 허용 필요)",
                android.widget.Toast.LENGTH_LONG
            ).show()
            return
        }

        if (!FloatingOverlayService.isServiceActive.value) {
            startService()
            return
        }

        val intent = Intent(context, FloatingOverlayService::class.java).apply {
            action = FloatingOverlayService.ACTION_SHOW
        }
        try {
            context.startService(intent)
        } catch (e: Exception) {
            android.util.Log.e("SettingsViewModel", "Failed to show overlay: ${e.message}", e)
        }
        viewModelScope.launch {
            settingsRepository.updateOverlayVisible(true)
        }
        android.widget.Toast.makeText(context, "시세창을 표시합니다.", android.widget.Toast.LENGTH_SHORT).show()
    }

    fun onSearchQueryChanged(query: String) {
        _searchQuery.value = query
        searchJob?.cancel()
        if (query.isBlank()) {
            _searchResults.value = emptyList()
        } else {
            searchJob = viewModelScope.launch {
                val hits = withContext(Dispatchers.Default) { marketDataRepository.searchSymbols(query) }
                if (_searchQuery.value == query) _searchResults.value = hits
            }
        }
    }

    fun addSymbol(symbol: String) {
        viewModelScope.launch {
            settingsRepository.addSymbol(symbol)
            _searchQuery.value = ""
            _searchResults.value = emptyList()
        }
    }

    val marketTickers = marketDataRepository.marketTickers
    val radarItems = marketDataRepository.radarItems

    /** The chart tab's market list is open: refresh its 24 h snapshot (at most every 20 s). */
    fun refreshMarketTickers() {
        viewModelScope.launch { marketDataRepository.loadMarketTickers() }
    }

    /** Home screen is visible: refresh the 3-row market radar (at most every 3 min). */
    fun refreshMarketRadar() {
        viewModelScope.launch { marketDataRepository.loadMarketRadar() }
    }

    /** A favorite added from the chart: in the watchlist, but not on the floating window until its eye is turned on. */
    fun addChartFavorite(symbol: String) {
        viewModelScope.launch {
            settingsRepository.addSymbol(symbol, onOverlay = false)
        }
    }

    /** The eye on the home screen: whether a watchlist symbol also shows on the floating window. */
    fun setOnOverlay(symbol: String, shown: Boolean) {
        viewModelScope.launch {
            settingsRepository.setOnOverlay(symbol, shown)
        }
    }

    fun removeSymbol(symbol: String) {
        viewModelScope.launch {
            settingsRepository.removeSymbol(symbol)
        }
    }

    fun moveSymbolTo(symbol: String, target: Int) {
        viewModelScope.launch {
            settingsRepository.moveSymbolTo(symbol, target)
        }
    }

    fun moveSymbolUp(symbol: String) {
        viewModelScope.launch {
            settingsRepository.moveSymbolUp(symbol)
        }
    }

    fun moveSymbolDown(symbol: String) {
        viewModelScope.launch {
            settingsRepository.moveSymbolDown(symbol)
        }
    }

    fun updateSymbolDisplayMode(mode: SymbolDisplayMode) {
        viewModelScope.launch {
            settingsRepository.updateSymbolDisplayMode(mode)
        }
    }

    fun updateFontSize(fontSizeSp: Float) {
        viewModelScope.launch {
            settingsRepository.updateFontSize(fontSizeSp)
        }
    }

    // The overlay has its own (configurable) refresh rate; the app screens only need ~4 updates/s, and nothing at all
    // while no screen is collecting (WhileSubscribed), so the app UI never redraws faster than the eye needs.
    @OptIn(kotlinx.coroutines.FlowPreview::class)
    val marketPrices: StateFlow<Map<String, com.coinfloat.app.market.MarketPrice>> = marketDataRepository.marketPrices
        .sample(UI_PRICE_SAMPLE_MS)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(1_000), marketDataRepository.marketPrices.value)
    val symbolInfoMap = marketDataRepository.symbolInfoCache

    init {
        viewModelScope.launch(Dispatchers.IO) {
            marketDataRepository.loadExchangeInfoIfNeeded()
        }
        viewModelScope.launch {
            symbolInfoMap.collectLatest {
                val q = _searchQuery.value
                if (q.isNotBlank()) {
                    val hits = withContext(Dispatchers.Default) { marketDataRepository.searchSymbols(q) }
                    if (_searchQuery.value == q) _searchResults.value = hits
                }
            }
        }
        // One-shot startup restore: never re-runs on later setting edits so an explicit stop cannot be undone by a race.
        viewModelScope.launch {
            val s = settingsRepository.awaitSettings()
            if (s.isServiceEnabled && s.isOverlayVisible && !FloatingOverlayService.isServiceActive.value && !isStartingService && checkOverlayPermission()) {
                startService(announce = false)
            }
        }
        viewModelScope.launch {
            settings.collectLatest {
                // watchlist / window coin edits change what the home and settings screens stream
                if (_selectedTabIndex.value == TAB_HOME || _selectedTabIndex.value == TAB_SETTINGS) publishAppActive()
            }
        }
    }

    fun updateUpDownScheme(scheme: com.coinfloat.app.settings.UpDownScheme) {
        viewModelScope.launch { settingsRepository.updateUpDownScheme(scheme) }
    }

    fun updateTextOutline(on: Boolean) {
        viewModelScope.launch { settingsRepository.updateTextOutline(on) }
    }

    fun updatePriceColorByChange(on: Boolean) {
        viewModelScope.launch { settingsRepository.updatePriceColorByChange(on) }
    }

    fun updateShow24hChange(show: Boolean) {
        viewModelScope.launch { settingsRepository.updateShow24hChange(show) }
    }

    fun updateTextColor(colorHex: String) {
        viewModelScope.launch {
            settingsRepository.updateTextColor(colorHex)
        }
    }

    fun updateTextOpacity(opacity: Float) {
        viewModelScope.launch {
            settingsRepository.updateTextOpacity(opacity)
        }
    }

    fun updateBackgroundColor(colorHex: String) {
        viewModelScope.launch {
            settingsRepository.updateBackgroundColor(colorHex)
        }
    }

    fun updateBackgroundOpacity(opacity: Float) {
        viewModelScope.launch {
            settingsRepository.updateBackgroundOpacity(opacity)
        }
    }

    fun updatePadding(paddingDp: Int) {
        viewModelScope.launch {
            settingsRepository.updatePadding(paddingDp)
        }
    }

    fun updateChartEnabled(enabled: Boolean) {
        viewModelScope.launch {
            settingsRepository.updateChartEnabled(enabled)
        }
    }

    fun updateChartInterval(interval: String) {
        viewModelScope.launch {
            settingsRepository.updateChartInterval(interval)
        }
    }

    fun updateChartSizeProfile(profile: ChartSizeProfile) {
        viewModelScope.launch {
            settingsRepository.updateChartSizeProfile(profile)
        }
    }

    fun updateCustomChartSize(widthDp: Int, heightDp: Int) {
        viewModelScope.launch {
            settingsRepository.updateCustomChartSize(widthDp, heightDp)
        }
    }

    fun updateRefreshMs(ms: Long) {
        viewModelScope.launch {
            settingsRepository.updateRefreshMs(ms)
        }
    }

    fun updateChartRefreshMs(ms: Long) {
        viewModelScope.launch {
            settingsRepository.updateChartRefreshMs(ms)
        }
    }
}

