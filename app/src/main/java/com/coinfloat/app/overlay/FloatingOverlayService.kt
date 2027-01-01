package com.coinfloat.app.overlay

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.os.Build
import android.os.IBinder
import android.util.Log
import com.coinfloat.app.market.ConnectionState
import com.coinfloat.app.market.MarketDataRepository
import com.coinfloat.app.notification.CoinFloatNotification
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.SettingsRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class FloatingOverlayService : Service() {

    companion object {
        private const val TAG = "FloatingOverlayService"

        const val ACTION_START = "com.coinfloat.app.action.START"
        const val ACTION_STOP = "com.coinfloat.app.action.STOP"
        const val ACTION_HIDE = "com.coinfloat.app.action.HIDE"
        const val ACTION_SHOW = "com.coinfloat.app.action.SHOW"
        // Price refresh of the notification. Every post costs System UI ~30 ms of CPU (measured), plus every app that
        // listens to notifications. While the floating window is on screen it already shows the live price, so the
        // notification follows more slowly then.
        private const val NOTIFICATION_PRICE_OVERLAY_MS = 10_000L
        // pulse mode: a brief connection ends once every coin was heard from, this long after it is up, or at the cap
        private const val PULSE_QUIET_GRACE_MS = 1_500L
        private const val PULSE_OPEN_MAX_MS = 8_000L
        private const val PULSE_MIN_REST_MS = 2_000L
        private const val PULSE_RETRY_MS = 13_000L
        // On the lock screen the notification is the only price in view; 5s keeps battery friendly on brief peeks.
        private const val NOTIFICATION_PRICE_LOCKED_MS = 5_000L

        private val _isServiceActive = MutableStateFlow(false)
        val isServiceActive: StateFlow<Boolean> = _isServiceActive.asStateFlow()

        /** True while one of CoinFloat's own screens is in front: the window steps aside there (the app shows the prices). */
        val appInFront = MutableStateFlow(false)
    }

    private val serviceScope = CoroutineScope(Dispatchers.Main + SupervisorJob())
    private lateinit var settingsRepository: SettingsRepository
    private lateinit var marketDataRepository: MarketDataRepository
    private lateinit var overlayController: OverlayController
    private lateinit var notificationManager: NotificationManager

    private var priceUpdateJob: Job? = null
    private var lastSubscribedSymbols: List<String>? = null
    @Volatile
    private var isServiceRunning = false

    // The market feed only has a consumer while the screen is on AND the overlay is visible. Keeping the socket
    // open for a hidden or screen-off overlay only burns radio and battery; resuming takes a few hundred ms.
    // A screen that is on but locked still counts: the lock screen shows the notification's prices, which would
    // otherwise be frozen at the moment the phone was locked.
    private var feedScreenOn = true
    private var feedOverlayVisible = true
    private var feedRunning: Boolean? = null
    private var keyguardLocked = false
    private var pendingOverlayVisibility: Boolean? = null

    private fun syncFeed() {
        if (!isServiceRunning) return
        val wanted = feedScreenOn && feedOverlayVisible
        if (wanted && !feedWanted) pulseKick.trySend(Unit)      // just shown / screen on: fetch now, not at the next pulse
        feedWanted = wanted
        val shouldRun = wanted && feedPulseOpen
        if (shouldRun == feedRunning) return
        feedRunning = shouldRun
        if (shouldRun) marketDataRepository.resume() else marketDataRepository.pause()
    }

    // --- Pulse mode (refresh interval of RefreshInterval.PULSE_FROM_MS or more) ---
    // A socket that stays open keeps the phone's radio awake: on mobile data the modem stays in its high-power state
    // for about 10 s after every packet, and Binance pushes a mini ticker every 500 ms, so it never gets to rest. With a
    // long interval the window gains nothing from that, so the feed is opened once per interval, closed again as soon
    // as every shown coin has been heard from, and the radio can drop to idle in between. The overlay keeps looking live
    // between pulses as long as the last one worked. An open mini chart pulses too when its own interval is that long
    // (1.91.1; it kept the socket open before): its candle stream is subscribed with the prices, and a pulse also waits
    // for that candle.
    private var feedWanted = false
    @Volatile private var feedPulseOpen = true
    private var pulseJob: Job? = null
    private var pulseMs = 0L
    @Volatile private var miniChartOpen = false
    @Volatile private var lastKlineAt = 0L
    private val pulseKick = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)
    private val pulseHealthy = MutableStateFlow(false)
    private val pulsing = MutableStateFlow(false)

    /** The feed's state as the window and notification show it (see the combine in onCreate). */
    private fun shownState(): ConnectionState =
        if (pulsing.value && pulseHealthy.value) ConnectionState.CONNECTED else marketDataRepository.connectionState.value

    private fun stopPulse() {
        pulseJob?.cancel()
        pulseJob = null
        pulseMs = 0L
        pulsing.value = false
        pulseHealthy.value = false
        feedPulseOpen = true
        feedWanted = false
    }

    private fun updatePulse(refreshMs: Long, chartMs: Long) {
        // with the mini chart open, the faster of the two intervals decides whether the feed may close in between
        val every = if (miniChartOpen) minOf(refreshMs, chartMs) else refreshMs
        val want = com.coinfloat.app.settings.RefreshInterval.pulses(every)
        val ms = if (want) every else 0L
        if (ms == pulseMs && (pulseJob?.isActive == true) == want) return
        pulseMs = ms
        pulseJob?.cancel()
        pulseJob = null
        pulsing.value = want
        if (!want) {
            feedPulseOpen = true
            syncFeed()
            return
        }
        pulseJob = serviceScope.launch {
            // Nothing to show: the screen is off, the window hidden, or one of the app's screens is in front (the window
            // steps aside there and the app streams what it shows itself). Before, pulses went on while the app was in
            // front, each polling every 100 ms for up to 8 s for coins the app was not streaming.
            fun idle() = !(feedScreenOn && feedOverlayVisible) || appInFront.value
            var failed = 0                              // pulses in a row that did not connect
            while (true) {
                if (idle()) {
                    failed = 0
                    feedPulseOpen = false
                    // no window to draw (the permission was taken away, or it is hidden): no pulses run, so the last one
                    // says nothing about now. The notification said live over frozen prices instead of "일시정지".
                    if (!feedOverlayVisible) pulseHealthy.value = false
                    syncFeed()
                    pulseKick.receive()                 // nothing to show: wait until the screen / window comes back
                    continue
                }
                if (com.coinfloat.app.market.NetworkGate.offline) {
                    // no network at all: a pulse could only poll for 8 s for prices that cannot come (and its socket
                    // try fail); the next one starts when a network comes up (the network callback kicks it)
                    pulseHealthy.value = false
                    feedPulseOpen = false
                    syncFeed()
                    pulseKick.receive()
                    continue
                }
                val wallStart = System.currentTimeMillis()
                val monoStart = android.os.SystemClock.elapsedRealtime()
                feedPulseOpen = true
                syncFeed()
                val symbols = settingsRepository.settingsFlow.value.overlaySymbols
                // done once every shown coin has a fresh message; a quiet coin (a stock out of hours) may send none,
                // so a pulse also ends a moment after the feed is up, and never stays open long
                var connectedAt = 0L
                var stopped = false
                while (true) {
                    if (idle()) { stopped = true; break }     // the screen went off (or the app came up) mid-pulse
                    val monoNow = android.os.SystemClock.elapsedRealtime()
                    val connected = marketDataRepository.connectionState.value == ConnectionState.CONNECTED
                    if (connected && connectedAt == 0L) connectedAt = monoNow
                    val heard = symbols.all { marketDataRepository.heardSince(it, wallStart) } && (!miniChartOpen || lastKlineAt >= wallStart)
                    if (heard || (connectedAt > 0L && monoNow - connectedAt >= PULSE_QUIET_GRACE_MS) || monoNow - monoStart >= PULSE_OPEN_MAX_MS) break
                    delay(100L)
                }
                if (!stopped) pulseHealthy.value = connectedAt > 0L
                feedPulseOpen = false
                syncFeed()
                if (stopped) continue
                // a pulse that did not connect left the window without a price for the whole interval (minutes, when it is
                // set long): the next one starts 13 s after its start, then 26, 52 ... up to the interval
                failed = if (connectedAt > 0L) 0 else failed + 1
                val gap = if (failed > 0) minOf(pulseMs, PULSE_RETRY_MS shl (failed - 1).coerceAtMost(6)) else pulseMs
                val rest = (gap - (android.os.SystemClock.elapsedRealtime() - monoStart)).coerceIn(PULSE_MIN_REST_MS, pulseMs)
                kotlinx.coroutines.withTimeoutOrNull(rest) { pulseKick.receive() }
            }
        }
    }

    private val screenStateReceiver = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    Log.d(TAG, "Screen OFF detected: pausing market data to conserve battery")
                    pendingNotifyJob?.cancel(); pendingNotifyJob = null
                    feedScreenOn = false
                    syncFeed()
                    com.coinfloat.app.market.HttpClients.dropIdle()
                    com.coinfloat.app.alerts.LiveAlertMonitor.setScreenOn(false)
                    com.coinfloat.app.alerts.AlertScheduler.schedule(applicationContext)    // short rules move to the batch
                    overlayController.onScreenStateChanged(false)
                }
                Intent.ACTION_SCREEN_ON -> {
                    // Brief lock-screen peeks (unrelated notifications) should not spin up live alert sockets; wait for unlock.
                    keyguardLocked = isKeyguardLocked()
                    Log.d(TAG, "Screen ON detected (locked=$keyguardLocked)")
                    overlayController.onScreenStateChanged(!keyguardLocked)
                    feedScreenOn = true
                    syncFeed()
                    if (!keyguardLocked) {
                        com.coinfloat.app.alerts.LiveAlertMonitor.setScreenOn(true)
                        com.coinfloat.app.alerts.AlertScheduler.schedule(applicationContext)
                    }
                }
                Intent.ACTION_USER_PRESENT -> {
                    Log.d(TAG, "Unlocked: resuming market data")
                    keyguardLocked = false
                    overlayController.onScreenStateChanged(true)
                    feedScreenOn = true
                    syncFeed()
                    com.coinfloat.app.alerts.LiveAlertMonitor.setScreenOn(true)
                    com.coinfloat.app.alerts.AlertScheduler.schedule(applicationContext)
                    // catch the overlay up with prices that arrived while it was hidden behind the lock screen
                    if (overlayController.isShowing()) {
                        overlayController.updatePrices(
                            marketDataRepository.marketPrices.value,
                            marketDataRepository.symbolInfoCache.value
                        )
                    }
                }
            }
        }
    }

    // The phone (Play Protect, a maker's security update) or the user can take "display over other apps" away while the
    // window is up. Android only hides the window then, so say so, and bring the window back once it is allowed again.
    private val overlayOpListener = android.app.AppOpsManager.OnOpChangedListener { _, _ ->
        serviceScope.launch { onOverlayPermissionChanged() }
    }
    private var overlayAllowed = true

    private suspend fun onOverlayPermissionChanged() {
        delay(500L)                                     // canDrawOverlays can lag behind the switch
        val allowed = android.provider.Settings.canDrawOverlays(this)
        if (allowed == overlayAllowed || !isServiceRunning) return
        overlayAllowed = allowed
        val settings = settingsRepository.settingsFlow.value
        val visible = pendingOverlayVisibility ?: settings.isOverlayVisible
        // Nothing can be drawn without the permission: the feed pauses like for a hidden window (the notification then
        // says "paused · last price"). Before, the socket kept streaming for a window that could not be shown until the
        // permission came back, which may be never.
        feedOverlayVisible = visible && allowed
        syncFeed()
        if (!allowed) pulseKick.trySend(Unit)          // pulse mode: the loop goes idle now, not after its rest
        if (allowed) {
            notificationManager.cancel(CoinFloatNotification.PERMISSION_NOTIFICATION_ID)
            if (visible) showOverlay(settings)
        } else {
            overlayController.hide()
            if (visible && androidx.core.app.NotificationManagerCompat.from(this).areNotificationsEnabled()) {
                notificationManager.notify(
                    CoinFloatNotification.PERMISSION_NOTIFICATION_ID,
                    CoinFloatNotification.buildPermissionNotification(this)
                )
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        Log.d(TAG, "FloatingOverlayService onCreate")

        com.coinfloat.app.ui.ChartTheme.syncSystemDark(this)
        settingsRepository = SettingsRepository.getInstance(this)
        marketDataRepository = MarketDataRepository.getInstance()
        overlayController = OverlayController(this).apply {
            coroutineScope = serviceScope
            // a chart reloaded (every 5 minutes, each unlock, after a gap in live data) downloads only its newest
            // candles and keeps the rest: the same 80 candles, a few hundred bytes instead of about 10 KB each time
            klineFetcher = { symbol, interval ->
                marketDataRepository.recentKlines(symbol, interval, 80)
            }
            onChartStreamChanged = { symbol, interval ->
                marketDataRepository.setMiniChartStream(symbol, interval)
                miniChartOpen = symbol != null
                if (isServiceRunning) settingsRepository.settingsFlow.value.let { updatePulse(it.refreshMs, it.chartRefreshMs) }
            }
            onMiniChartResizedListener = { wDp, hDp ->
                serviceScope.launch {
                    settingsRepository.updateCustomChartSize(wDp, hDp)
                }
            }
        }
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // The service can be (re)started while the screen is off; no screen event will arrive to tell us.
        feedScreenOn = (getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isInteractive
        keyguardLocked = isKeyguardLocked()
        overlayController.onScreenStateChanged(feedScreenOn && !keyguardLocked)

        CoinFloatNotification.createNotificationChannel(this)

        val screenFilter = android.content.IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        registerReceiver(screenStateReceiver, screenFilter)
        registerNetworkCallback()
        overlayAllowed = android.provider.Settings.canDrawOverlays(this)
        notificationManager.cancel(CoinFloatNotification.PERMISSION_NOTIFICATION_ID)     // left over from a killed process
        (getSystemService(Context.APP_OPS_SERVICE) as android.app.AppOpsManager).startWatchingMode(
            android.app.AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, packageName, overlayOpListener
        )

        // Observe settings changes
        serviceScope.launch {
            settingsRepository.settingsFlow.collectLatest { settings ->
                handleSettingsChanged(settings)
            }
        }

        // Observe chart theme/palette changes so overlay & mini chart up/down colors update immediately
        serviceScope.launch {
            var skipFirst = true
            com.coinfloat.app.ui.ChartTheme.paletteFlow.collectLatest {
                if (skipFirst) { skipFirst = false; return@collectLatest }
                if (isServiceRunning) {
                    handleSettingsChanged(settingsRepository.awaitSettings())
                }
            }
        }

        // Observe connection state to update notification and dim the overlay while the feed is down
        serviceScope.launch {
            kotlinx.coroutines.flow.combine(marketDataRepository.connectionState, pulsing, pulseHealthy) { state, p, ok ->
                // between two working pulses the feed is closed on purpose: still live, not "paused"
                if (p && ok) ConnectionState.CONNECTED else state
            }.collectLatest { state ->
                overlayController.setLive(state == ConnectionState.CONNECTED)
                // in the app the feed follows the visible screen, not the window: its state says nothing about the window
                if (!appInFront.value) updateNotification(state)
            }
        }

        serviceScope.launch {
            appInFront.collectLatest { front ->
                overlayController.setSuppressed(front)
                if (front) {
                    pendingNotifyJob?.cancel()
                } else {
                    // pulse mode: fetch the window's coins now, not at the next pulse. Not when the app was left by turning
                    // the screen off: SCREEN_OFF can arrive after this, and the pulse opened the feed for a dark screen.
                    if ((getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isInteractive) pulseKick.trySend(Unit)
                    updateNotification(shownState())
                }
            }
        }

        // Live candles for the open mini chart
        serviceScope.launch {
            marketDataRepository.klineEvents.collect { lastKlineAt = System.currentTimeMillis(); overlayController.onKline(it) }
        }

        // Preload exchangeInfo in background
        serviceScope.launch(Dispatchers.IO) {
            marketDataRepository.loadExchangeInfoIfNeeded()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        val action = intent?.action ?: ACTION_START
        Log.d(TAG, "onStartCommand with action: $action")

        if (action == ACTION_STOP) {
            handleStop()
            return START_NOT_STICKY
        }

        // A stale "hide" (e.g. from an old notification) must not leave a foreground service running
        // with nothing to show.
        if (action == ACTION_HIDE && !isServiceRunning && startJob?.isActive != true) {
            stopWhenSaved()
            return START_NOT_STICKY
        }

        // CRITICAL FIX: Ensure startForeground() is called immediately (within <5ms)
        // to satisfy Android's 5.0-second startForegroundService() contract and prevent
        // ForegroundServiceDidNotStartInTimeException / OS crash loop.
        val promoted = ensureForegroundNotification()
        if (!promoted) {
            Log.e(TAG, "Failed to promote to foreground service. Stopping immediately to avoid OS crash.")
            handleStop()
            return START_NOT_STICKY
        }

        // Without "display over other apps" nothing can be shown: a running service would only keep a "watching"
        // notification and the socket alive for nothing. Stop; the saved on/off state is kept, so the app brings the
        // window back by itself once the permission is granted again.
        if ((action == ACTION_START || action == ACTION_SHOW) && !android.provider.Settings.canDrawOverlays(this)) {
            Log.w(TAG, "Overlay permission missing: not starting")
            stopWithoutForgetting()
            return START_NOT_STICKY
        }

        when (action) {
            ACTION_START -> handleStart()
            ACTION_HIDE -> handleHide()
            ACTION_SHOW -> handleShow()
        }

        return START_NOT_STICKY
    }

    private fun ensureForegroundNotification(): Boolean {
        return try {
            val currentSettings = settingsRepository.settingsFlow.value
            val state = marketDataRepository.connectionState.value
            val initialNotification = CoinFloatNotification.buildNotification(
                context = this,
                symbols = currentSettings.overlaySymbols,
                connectionState = state,
                isOverlayVisible = currentSettings.isOverlayVisible,
                content = CoinFloatNotification.content(
                    currentSettings.overlaySymbols, state, currentSettings.isOverlayVisible,
                    marketDataRepository.marketPrices.value, marketDataRepository.symbolInfoCache.value
                )
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    CoinFloatNotification.NOTIFICATION_ID,
                    initialNotification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(CoinFloatNotification.NOTIFICATION_ID, initialNotification)
            }
            // This post skips what updateNotification knows (the state between pulses, a hide still being saved): the
            // next update must post again, even when its text equals the one it posted last. Before, a start or show
            // while running could leave "일시정지" up in pulse mode until a price changed.
            lastNotificationKey = null
            true
        } catch (e: Exception) {
            Log.e(TAG, "Failed to startForeground: ${e.message}", e)
            false
        }
    }

    private var startJob: Job? = null
    private var stopJob: Job? = null
    // The newest command handled. Every stop passes it to stopSelf: a start that is already on its way (the switch turned
    // back on while "off" was still being saved) has a newer id, so the service stays for it. A plain stopSelf() ended the
    // service anyway: the window did not come up although it had just been turned on, and since that start came through
    // startForegroundService, Android counted the service ending before its startForeground as a crash of the app.
    private var lastStartId = 0

    /** [visible] false: a hide came while the start was still loading the settings, and live alert rules need the service (see [handleHide]). */
    private fun handleStart(visible: Boolean = true) {
        Log.d(TAG, "handleStart: starting foreground service and overlay")
        stopJob?.cancel(); stopJob = null
        startJob?.cancel()
        _isServiceActive.value = true
        overlayAllowed = true                           // onStartCommand checked it
        feedOverlayVisible = visible
        pendingOverlayVisibility = visible
        feedRunning = null

        startJob = serviceScope.launch {
            // On a cold start DataStore may not have been read yet: wait for real settings before setting isServiceRunning
            // so settingsFlow's placeholder defaults never flash at (-1, -1) with BTC/ETH.
            val saved = settingsRepository.awaitSettings()
            settingsRepository.updateServiceEnabled(true)
            settingsRepository.updateOverlayVisible(visible)
            val currentSettings = saved.copy(isServiceEnabled = true, isOverlayVisible = visible)
            lastSubscribedSymbols = currentSettings.overlaySymbols
            isServiceRunning = true
            marketDataRepository.setPriceFeed(com.coinfloat.app.settings.RefreshInterval.priceFeed(currentSettings.refreshMs))

            updateNotification(shownState())
            val shouldRun = feedScreenOn && feedOverlayVisible
            feedWanted = shouldRun
            feedPulseOpen = true
            marketDataRepository.setOverlayRunning(true, currentSettings.overlaySymbols, paused = !shouldRun)
            feedRunning = shouldRun
            updatePulse(currentSettings.refreshMs, currentSettings.chartRefreshMs)
            if (visible) showOverlay(currentSettings)
            startPriceObserving()
            com.coinfloat.app.alerts.LiveAlertMonitor.setScreenOn(feedScreenOn && !keyguardLocked)
            com.coinfloat.app.alerts.LiveAlertMonitor.start(this@FloatingOverlayService)
        }
    }

    private fun handleHide() {
        Log.d(TAG, "Hiding overlay view, pausing the market feed")
        val wasStarting = startJob?.isActive == true
        startJob?.cancel(); startJob = null
        pendingNotifyJob?.cancel(); pendingNotifyJob = null
        overlayController.hide()
        feedOverlayVisible = false
        pendingOverlayVisibility = false
        syncFeed()
        // Play specialUse policy: do not keep an idle foreground service running when both overlay and live alerts are inactive.
        // the switched-on live rules, whether notifications reach the user now or not: the monitor pauses on its own while
        // they are off, and a service stopped then never brought the live checks back once they were on again
        val hasLiveRules = com.coinfloat.app.alerts.AlertStore(this).let { s -> s.enabled && s.rules().any { it.on && it.live } }
        if (!hasLiveRules) {
            // Stop only once "hidden" is saved, as handleStop does: stopSelf right away destroyed the service, and the
            // cancelled scope could drop the write (DataStore runs the edit in the caller's context). The window then
            // came back by itself on the next boot or app start although it had been hidden.
            tearDown()
            stopJob?.cancel()
            stopJob = serviceScope.launch {
                try {
                    settingsRepository.updateOverlayVisible(false)
                } finally {
                    // cancelled by a newer hide / stop: that one ends the service once its own save is written
                    if (isActive && !_isServiceActive.value && !isServiceRunning) stopSelf(lastStartId)
                }
            }
            return
        }
        if (wasStarting && !isServiceRunning) {
            // Hidden while the start still waited for the settings: the start never finished, so the live alerts were
            // never started and the service sat in the foreground for nothing until the next show. Finish it hidden.
            handleStart(visible = false)
            return
        }
        serviceScope.launch {
            settingsRepository.updateOverlayVisible(false)
        }
        updateNotification(shownState(), force = wasStarting)
    }

    private fun handleShow() {
        Log.d(TAG, "Showing overlay view with latest prices")
        if (!isServiceRunning) {
            handleStart()
            return
        }
        pendingOverlayVisibility = true
        serviceScope.launch {
            settingsRepository.updateOverlayVisible(true)
        }
        feedOverlayVisible = true
        syncFeed()
        val currentSettings = settingsRepository.settingsFlow.value.copy(isOverlayVisible = true)
        showOverlay(currentSettings)
        updateNotification(shownState())
    }

    /** Stops like [handleStop] but leaves "service enabled" as it is (used when the permission is missing). */
    private fun stopWithoutForgetting() {
        tearDown()
        stopWhenSaved()
    }

    /**
     * Ends the service, unless a hide or stop is still saving its state: that one ends the service once it is written.
     * Ending it now destroyed the service and cancelled the save (a second tap on the notification's hide), so the window
     * came back by itself on the next boot or app start although it had been hidden or turned off.
     */
    private fun stopWhenSaved() {
        if (stopJob?.isActive != true) stopSelf(lastStartId)
    }

    private fun tearDown() {
        startJob?.cancel(); startJob = null
        isServiceRunning = false
        _isServiceActive.value = false
        pendingNotifyJob?.cancel(); pendingNotifyJob = null
        com.coinfloat.app.alerts.LiveAlertMonitor.stop()
        overlayController.hide()
        stopPulse()
        marketDataRepository.stop()
        priceUpdateJob?.cancel()
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    private fun handleStop() {
        Log.d(TAG, "Stopping service and shutting down WebSocket connection")
        tearDown()
        stopJob?.cancel()
        stopJob = serviceScope.launch {
            try {
                settingsRepository.updateServiceEnabled(false)
            } finally {
                if (isActive && !_isServiceActive.value && !isServiceRunning) stopSelf(lastStartId)
            }
        }
    }

    private fun showOverlay(settings: OverlaySettings) {
        overlayController.show(
            settings = settings.forOverlay(),
            symbolInfoMap = marketDataRepository.symbolInfoCache.value,
            prices = marketDataRepository.marketPrices.value,
            onPositionChanged = { newX, newY ->
                serviceScope.launch {
                    settingsRepository.updateOverlayPosition(newX, newY)
                }
            }
        )
    }

    private fun handleSettingsChanged(settings: OverlaySettings) {
        if (!isServiceRunning) return
        marketDataRepository.setPriceFeed(com.coinfloat.app.settings.RefreshInterval.priceFeed(settings.refreshMs))
        updatePulse(settings.refreshMs, settings.chartRefreshMs)

        // Update WebSocket subscriptions only when the symbol list changes (not on every style tweak / slider tick)
        if (settings.overlaySymbols != lastSubscribedSymbols) {
            lastSubscribedSymbols = settings.overlaySymbols
            marketDataRepository.updateSymbols(settings.overlaySymbols)
        }

        // Update overlay view with new styling/symbols (respect pending hide/show until DataStore catches up)
        val pendingVis = pendingOverlayVisibility
        if (pendingVis != null && settings.isOverlayVisible == pendingVis) {
            pendingOverlayVisibility = null
        }
        val effectiveVisible = pendingOverlayVisibility ?: settings.isOverlayVisible
        if (feedOverlayVisible != (effectiveVisible && overlayAllowed)) {
            feedOverlayVisible = effectiveVisible && overlayAllowed
            syncFeed()
        }
        if (effectiveVisible && overlayAllowed) {
            if (!overlayController.isShowing()) {
                showOverlay(settings)
            } else {
                overlayController.updateSettings(
                    settings = settings.forOverlay(),
                    symbolInfoMap = marketDataRepository.symbolInfoCache.value
                )
            }
        } else {
            overlayController.hide()
        }

        updateNotification(shownState())
    }

    private fun startPriceObserving() {
        priceUpdateJob?.cancel()
        priceUpdateJob = serviceScope.launch {
            // Throttled UI rendering loop (~150ms):
            // StateFlow already conflates intermediate values during delay(150L).
            // Caps redraw rate to ~6.7 FPS, saving ~75% CPU and conserving battery.
            marketDataRepository.marketPrices
                .collect { prices ->
                    // behind the lock screen nobody sees the window; it catches up on unlock (ACTION_USER_PRESENT)
                    if (!keyguardLocked && overlayController.isShowing()) {
                        overlayController.updatePrices(
                            prices = prices,
                            symbolInfoMap = marketDataRepository.symbolInfoCache.value
                        )
                    }
                    if (!appInFront.value) updateNotification(shownState(), priceOnly = true)
                    val refreshMs = settingsRepository.settingsFlow.value.refreshMs
                    // in pulse mode prices only arrive once per interval anyway: draw them as soon as they come
                    delay(if (pulsing.value) 150L else refreshMs)
                }
        }
    }

    private data class NotificationKey(
        val symbols: List<String>,
        val state: ConnectionState,
        val overlayVisible: Boolean,
        val content: CoinFloatNotification.Content
    )

    private var lastNotificationKey: NotificationKey? = null
    private var lastNotifyAt = 0L
    private var pendingNotifyJob: Job? = null

    /**
     * The ongoing notification shows the coins' prices. Re-posting a notification is relatively expensive for the
     * system (the shade redraws, Android rate-limits updates), so price-only changes go out at most every
     * [NOTIFICATION_PRICE_OVERLAY_MS] ([NOTIFICATION_PRICE_LOCKED_MS] on the lock screen); state changes (connect / hide / coin list) go out at once. Nothing is re-posted when the
     * text did not change, and with the screen off the feed is paused, so prices do not change either.
     */
    private fun updateNotification(state: ConnectionState, priceOnly: Boolean = false, force: Boolean = false) {
        if (!isServiceRunning && !force) return
        val settings = settingsRepository.settingsFlow.value
        val effectiveVisible = pendingOverlayVisibility ?: settings.isOverlayVisible
        // When hidden, the notification says "숨김 · 마지막 가격" — never spam SystemUI with live price refreshes.
        if (priceOnly && !effectiveVisible) return
        if (priceOnly && lastNotifyAt > 0L) {
            val every = if (keyguardLocked) NOTIFICATION_PRICE_LOCKED_MS else NOTIFICATION_PRICE_OVERLAY_MS
            val wait = every - (android.os.SystemClock.elapsedRealtime() - lastNotifyAt)
            if (wait > 0L) {
                // Skip expensive price formatting until the throttle window expires
                if (pendingNotifyJob?.isActive != true) {
                    pendingNotifyJob = serviceScope.launch {
                        delay(wait)
                        if (appInFront.value) return@launch
                        updateNotification(shownState(), priceOnly = true)
                    }
                }
                return
            }
        }
        val content = CoinFloatNotification.content(
            settings.overlaySymbols, state, effectiveVisible,
            marketDataRepository.marketPrices.value, marketDataRepository.symbolInfoCache.value
        )
        val key = NotificationKey(settings.overlaySymbols, state, effectiveVisible, content)
        if (key == lastNotificationKey) return
        pendingNotifyJob?.cancel()
        lastNotificationKey = key
        lastNotifyAt = android.os.SystemClock.elapsedRealtime()
        val notification = CoinFloatNotification.buildNotification(
            context = this,
            symbols = settings.overlaySymbols,
            connectionState = state,
            isOverlayVisible = effectiveVisible,
            content = content
        )
        if (!androidx.core.app.NotificationManagerCompat.from(this).areNotificationsEnabled()) return
        notificationManager.notify(CoinFloatNotification.NOTIFICATION_ID, notification)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // an "Auto" theme has other rise / fall colors by day and by night: follow the switch without the app being opened
        com.coinfloat.app.ui.ChartTheme.syncSystemDark(this)
        overlayController.onConfigurationChanged()
    }

    override fun onDestroy() {
        Log.d(TAG, "FloatingOverlayService onDestroy")
        isServiceRunning = false
        _isServiceActive.value = false
        try {
            unregisterReceiver(screenStateReceiver)
        } catch (_: Exception) {}
        (getSystemService(Context.APP_OPS_SERVICE) as android.app.AppOpsManager).stopWatchingMode(overlayOpListener)
        notificationManager.cancel(CoinFloatNotification.PERMISSION_NOTIFICATION_ID)
        networkCallback?.let { cb ->
            runCatching { (getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager).unregisterNetworkCallback(cb) }
        }
        networkCallback = null
        // nobody reports the network any more: a screen of the app still using a feed goes back to its own retries
        com.coinfloat.app.market.NetworkGate.reset()
        marketDataRepository.resumeAfterNetwork()
        com.coinfloat.app.alerts.LiveAlertMonitor.stop()
        overlayController.hide()
        marketDataRepository.setMiniChartStream(null, null)
        marketDataRepository.stop()
        priceUpdateJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    // Wi-Fi <-> mobile switches leave the old socket half-open until a ping times out (tens of seconds of frozen
    // prices). Reconnect as soon as a different network becomes the default one.
    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null
    @Volatile
    private var currentNetwork: android.net.Network? = null
    // the default network that went away with nothing to replace it (cleared when a network comes up)
    @Volatile
    private var lostNetwork: android.net.Network? = null

    private fun registerNetworkCallback() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return
        val cb = object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: android.net.Network) {
                val previous = currentNetwork
                val lost = lostNetwork
                currentNetwork = network
                lostNetwork = null
                val wasOffline = com.coinfloat.app.market.NetworkGate.available()
                val live = marketDataRepository.connectionState.value == ConnectionState.CONNECTED
                val needsReconnect = MarketDataRepository.networkNeedsReconnect(previous, lost, network, isServiceRunning, live)
                if (wasOffline || needsReconnect) {
                    com.coinfloat.app.market.HttpClients.dropIdle()
                    com.coinfloat.app.market.ConnectPace.sockets.reset()
                }
                if (needsReconnect) {
                    Log.d(TAG, "Default network available/changed: reconnecting the market feed")
                    marketDataRepository.reconnectNow()
                    com.coinfloat.app.alerts.LiveAlertMonitor.reconnectNow()
                }
                // a feed that waited for a network and was not reconnected above (the same network back) connects now
                marketDataRepository.resumeAfterNetwork()
                com.coinfloat.app.alerts.LiveAlertMonitor.resumeAfterNetwork()
                if (wasOffline) pulseKick.trySend(Unit)        // pulse mode: prices now, not at the end of the rest
            }

            override fun onLost(network: android.net.Network) {
                if (currentNetwork == network) {
                    currentNetwork = null
                    lostNetwork = network
                    com.coinfloat.app.market.NetworkGate.lost()
                }
            }
        }
        // Read before registering: the callback reports a network that is up at once (and one that comes up later), so
        // it always has the last word; read after, a network arriving in between could be overwritten as missing.
        if (runCatching { cm.activeNetwork == null }.getOrDefault(false)) com.coinfloat.app.market.NetworkGate.lost()
        runCatching { cm.registerDefaultNetworkCallback(cb) }
            .onSuccess { networkCallback = cb }
            .onFailure { com.coinfloat.app.market.NetworkGate.reset() }
    }

    private fun isKeyguardLocked(): Boolean =
        (getSystemService(Context.KEYGUARD_SERVICE) as? android.app.KeyguardManager)?.isKeyguardLocked == true

    // The window only knows "its" list: the watchlist without the symbols hidden from it.
    private fun OverlaySettings.forOverlay() = copy(selectedSymbols = overlaySymbols, hiddenOverlaySymbols = emptySet())

    override fun onBind(intent: Intent?): IBinder? = null
}
