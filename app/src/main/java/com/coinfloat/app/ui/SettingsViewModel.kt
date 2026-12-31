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
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.sample
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

class SettingsViewModel(application: Application) : AndroidViewModel(application) {

    companion object {
        /** How long the undo pill stays after the last ✕. */
        const val UNDO_SHOWN_MS = 4_000L
        private const val UI_PRICE_SAMPLE_MS = 250L
        const val TAB_HOME = 0
        const val TAB_CHART = 1
        const val TAB_SYMBOLS = 2
        const val TAB_SETTINGS = 3
        /** The full market radar, opened from home (not on the tab bar). */
        const val TAB_RADAR = 4
        /** Everything about the floating window, opened from home and from 설정 (not on the tab bar). */
        const val TAB_FLOATING = 5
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

    private val _alertNotifReachable = MutableStateFlow(com.coinfloat.app.alerts.AlertNotifier.reachable(application))
    val alertNotifReachable: StateFlow<Boolean> = _alertNotifReachable.asStateFlow()

    // the one switch for every alert (1.92.0), also on the home screen next to the floating window's switch (1.92.1)
    // starts from the stored flag (off by default since 1.95), not "on": the home row used to show 켜짐 for a moment
    private val _alertsOn = MutableStateFlow(
        application.getSharedPreferences("cf_alerts", Context.MODE_PRIVATE).getBoolean("enabled", false)
    )
    val alertsOn: StateFlow<Boolean> = _alertsOn.asStateFlow()
    private val _alertsCount = MutableStateFlow(0)
    val alertsCount: StateFlow<Int> = _alertsCount.asStateFlow()

    // one at a time: two quick taps, or a tap during the resume refresh, could land out of order and leave
    // the switch showing off while alerts stayed on (or the reverse)
    private val alertsLock = Mutex()
    // both counters are read and written on the main thread only
    private var alertsWrites = 0
    private var alertsPending = 0

    /** Reads the switch and how many alerts are on (the chart page may have changed them). */
    fun refreshAlerts() {
        val writesBefore = alertsWrites
        viewModelScope.launch {
            val (enabled, count) = withContext(Dispatchers.IO) {
                alertsLock.withLock {
                    val store = com.coinfloat.app.alerts.AlertStore(getApplication())
                    store.enabled to store.rules().count { it.on }
                }
            }
            // a tap that came in meanwhile, or is still being saved, wins over what this read found
            if (alertsPending == 0 && alertsWrites == writesBefore) _alertsOn.value = enabled
            _alertsCount.value = count
        }
    }

    fun setAlertsOn(on: Boolean) {
        _alertsOn.value = on
        alertsWrites++
        alertsPending++
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    alertsLock.withLock {
                        val app = getApplication<Application>()
                        val want = _alertsOn.value // the latest tap, if several queued up
                        com.coinfloat.app.alerts.AlertStore(app).enabled = want
                        com.coinfloat.app.alerts.AlertScheduler.schedule(app)
                        com.coinfloat.app.alerts.LiveAlertMonitor.refresh(app)
                    }
                }
            } finally {
                alertsPending--
            }
        }
    }

    private val _searchQuery = MutableStateFlow("")
    val searchQuery: StateFlow<String> = _searchQuery.asStateFlow()

    private val _searchResults = MutableStateFlow<List<SymbolInfo>>(emptyList())
    val searchResults: StateFlow<List<SymbolInfo>> = _searchResults.asStateFlow()

    val isLoadingSymbols: StateFlow<Boolean> = marketDataRepository.isLoadingSymbols

    // the tab and chart coin last open come back after the app restarts (an update used to reopen it on BTC)
    private val uiPrefs = application.getSharedPreferences("ui_state", Context.MODE_PRIVATE)
    private val _selectedTabIndex = MutableStateFlow(uiPrefs.getInt("tab", 0).let { if (it == TAB_CHART || it == TAB_SETTINGS) it else TAB_HOME })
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
            TAB_FLOATING -> settings.value.overlaySymbols   // the floating window's live preview
            else -> emptyList()
        }
        marketDataRepository.setAppActive(active = isAppForeground, appSymbols = symbols)
    }

    fun selectTab(index: Int) {
        val tab = index.coerceIn(TAB_HOME, TAB_FLOATING)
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
        val upper = symbol.trim().uppercase()
        if (!Regex("^[A-Z0-9][A-Z0-9-]{1,39}$").matches(upper)) return
        _activeChartSymbol.value = upper
        uiPrefs.edit().putString("chartSymbol", upper).apply()
        publishAppActive()
    }

    fun setAppForegroundActive(active: Boolean) {
        isAppForeground = active
        FloatingOverlayService.appInFront.value = active
        if (active) marketDataRepository.retryAfterRegionBlock()
        publishAppActive()
        // the screen may have stayed alive in the background for days: a day-old symbol list is renewed on the way in
        // (no network while it is fresh)
        if (active) viewModelScope.launch(Dispatchers.IO) { marketDataRepository.loadExchangeInfoIfNeeded() }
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
            (_sparklines.value[s] == null || !com.coinfloat.app.market.ageWithin(sparklineFetchedAt[s] ?: 0L, now, maxAgeMs)) &&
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
                                    marketDataRepository.recentKlines(s, "5m", 289)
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
        val due = MarketDataRepository.watchlistTickersDue(
            settings.value.selectedSymbols, tickerFetchedAt, marketDataRepository.marketPrices.value, System.currentTimeMillis(), maxAgeMs
        ).filter { tickersInFlight.add(it) }
        if (due.isEmpty()) return
        viewModelScope.launch {
            try {
                // Binance rows are read from the radar's every-contract download when it has just run: one request
                // instead of one per row
                if (due.any { Exchange.of(it) == Exchange.BINANCE }) marketDataRepository.loadMarketRadar()
                coroutineScope {
                    due.forEach { s ->
                        launch {
                            if (marketDataRepository.load24hTicker(s) != null) tickerFetchedAt[s] = System.currentTimeMillis()
                        }
                    }
                }
            } finally {
                due.forEach { tickersInFlight.remove(it) }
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
        _alertNotifReachable.value = com.coinfloat.app.alerts.AlertNotifier.reachable(getApplication())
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
        // the app's notifications switched off in the system settings count too (any Android): alerts pause then
        if (!androidx.core.app.NotificationManagerCompat.from(getApplication<Application>()).areNotificationsEnabled()) return false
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
    private var startingResetJob: kotlinx.coroutines.Job? = null

    /** [announce]: show the "starting" toast; off when the app silently restores a window that was already on. */
    fun startService(announce: Boolean = true) {
        val context: Context = getApplication()
        if (!checkOverlayPermission()) {
            android.widget.Toast.makeText(
                context,
                "'다른 앱 위에 표시' 권한을 먼저 허용해 주세요",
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
        var started = false
        try {
            context.startForegroundService(intent)
            started = true
            viewModelScope.launch {
                settingsRepository.updateServiceEnabled(true)
                settingsRepository.updateOverlayVisible(true)
            }
            if (announce) android.widget.Toast.makeText(context, "플로팅 창을 켰어요", android.widget.Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            android.util.Log.e("SettingsViewModel", "Failed to start service: ${e.message}", e)
            android.widget.Toast.makeText(context, "플로팅 창을 열 수 없어요", android.widget.Toast.LENGTH_LONG).show()
        }
        startingResetJob?.cancel()
        if (started) {
            startingResetJob = viewModelScope.launch {
                kotlinx.coroutines.delay(1000L)
                isStartingService = false
            }
        } else {
            isStartingService = false
        }
    }

    fun stopService() {
        startingResetJob?.cancel()
        startingResetJob = null
        isStartingService = false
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
        android.widget.Toast.makeText(context, "플로팅 창을 껐어요", android.widget.Toast.LENGTH_SHORT).show()
    }

    fun showOverlay() {
        val context: Context = getApplication()
        if (!checkOverlayPermission()) {
            android.widget.Toast.makeText(
                context,
                "'다른 앱 위에 표시' 권한을 먼저 허용해 주세요",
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
        android.widget.Toast.makeText(context, "플로팅 창을 켰어요", android.widget.Toast.LENGTH_SHORT).show()
    }

    fun onSearchQueryChanged(query: String) {
        if (query.isNotEmpty()) dismissUndo() // out of the way once the user moves on to adding coins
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

    /** 관심 종목 and the floating window are two lists to the user: a coin added here is not put on the window. */
    fun addSymbol(symbol: String) {
        viewModelScope.launch {
            settingsRepository.addSymbol(symbol, onOverlay = false)
            _searchQuery.value = ""
            _searchResults.value = emptyList()
        }
    }

    val marketTickers = marketDataRepository.marketTickers
    val marketFailed = marketDataRepository.marketFailed
    val symbolsFailed = marketDataRepository.symbolsFailed
    val radarItems = marketDataRepository.radarItems
    val radarBoard = marketDataRepository.radarBoard

    /** The chart tab's market list is open: refresh its 24 h snapshot (at most every 20 s). */
    fun refreshMarketTickers() {
        viewModelScope.launch { marketDataRepository.loadMarketTickers() }
    }

    /** The market list's 다시 시도 after a failed download. */
    fun retryMarketList() {
        viewModelScope.launch(Dispatchers.IO) { marketDataRepository.retryMarketList() }
    }

    /** Home or the full radar is visible: refresh the market radar (at most every 3 min). */
    fun refreshMarketRadar() {
        viewModelScope.launch { marketDataRepository.loadMarketRadar() }
    }

    /** A favorite added from the chart: in the watchlist, but not on the floating window until it is picked there. */
    fun addChartFavorite(symbol: String) {
        viewModelScope.launch {
            settingsRepository.addSymbol(symbol, onOverlay = false)
        }
    }

    /** 플로팅 창 › 띄울 종목: whether a watchlist symbol also shows on the floating window. */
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

    // The watchlist editor's ✕ can be undone: quick deletes in a row gather in one small pill ("3개 삭제됨"),
    // which goes away a few seconds after the last one, or as soon as anything else happens on the screen.
    private val _removedSymbols = MutableStateFlow<List<com.coinfloat.app.settings.RemovedSymbol>>(emptyList())
    val removedSymbols: StateFlow<List<com.coinfloat.app.settings.RemovedSymbol>> = _removedSymbols.asStateFlow()
    private var undoTimer: Job? = null

    private val removals = mutableListOf<Job>()   // ✕ taps still being saved (main thread only)
    private var undoGen = 0                        // bumped whenever the pill is cleared

    fun removeWatchlistSymbol(symbol: String) {
        val gen = undoGen
        val job = viewModelScope.launch {
            val r = settingsRepository.removeSymbol(symbol) ?: return@launch
            if (gen != undoGen) return@launch // the pill was cleared meanwhile: no lone pill coming back for this one
            _removedSymbols.update { it + r }
            undoTimer?.cancel()
            undoTimer = viewModelScope.launch {
                kotlinx.coroutines.delay(UNDO_SHOWN_MS)
                _removedSymbols.value = emptyList()
            }
        }
        removals += job
        job.invokeOnCompletion { removals.remove(job) }
    }

    fun undoRemovals() {
        // a ✕ still being saved belongs to this undo too: wait for it, then put the whole run back
        val inFlight = removals.toList()
        viewModelScope.launch {
            inFlight.joinAll()
            val batch = _removedSymbols.value
            dismissUndo()
            if (batch.isNotEmpty()) settingsRepository.restoreSymbols(batch)
        }
    }

    fun dismissUndo() {
        undoGen++
        undoTimer?.cancel()
        _removedSymbols.value = emptyList()
    }

    fun moveSymbolTo(symbol: String, target: Int) {
        dismissUndo() // reordering would move the places the deleted coins come back to
        viewModelScope.launch {
            settingsRepository.moveSymbolTo(symbol, target)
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
                // watchlist / window coin edits change what the home and floating window screens stream
                if (_selectedTabIndex.value == TAB_HOME || _selectedTabIndex.value == TAB_FLOATING) publishAppActive()
            }
        }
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

