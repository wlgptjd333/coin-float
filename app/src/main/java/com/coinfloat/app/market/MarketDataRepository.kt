package com.coinfloat.app.market

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.math.BigDecimal

class MarketDataRepository(
    private val clientScope: CoroutineScope = CoroutineScope(Dispatchers.Default + SupervisorJob())
) {
    companion object {
        private const val TAG = "MarketDataRepository"
        private const val PUBLISH_INTERVAL_MS = 100L
        // prices over REST while the socket is not up: when they start, how often, for how many coins
        private const val PRICE_FALLBACK_AFTER_MS = 2_500L
        private const val PRICE_FALLBACK_MS = 2_000L
        private const val PRICE_FALLBACK_MAX_MS = 30_000L
        // an open socket that says nothing about a coin is looked into after this long, later each time nothing was missed
        const val PRICE_QUIET_MS = 6_000L
        const val PRICE_QUIET_MAX_MS = 30_000L

        /**
         * How long a coin may go unheard before it is asked about over REST. Without a socket: 2.5 s at first, then every
         * 2 s for the chart's one coin and 1 s per coin for a list, doubling with each failure in a row ([fails]) up to
         * 30 s. With one ([up]): [quietMs], which grows for a coin that simply does not trade.
         */
        fun fallbackWaitMs(up: Boolean, askedBefore: Boolean, coins: Int, quietMs: Long, fails: Int): Long {
            val step = if (!askedBefore) PRICE_FALLBACK_AFTER_MS else maxOf(PRICE_FALLBACK_MS, coins * 1_000L)
            val base = if (up) maxOf(quietMs, step) else step
            return if (fails == 0) base else maxOf(base, minOf(PRICE_FALLBACK_MAX_MS, base shl minOf(fails, 4)))
        }
        // candle lists handed out by recentKlines are kept this long after they were last asked for
        private const val RECENT_CANDLES_KEEP_MS = 3_600_000L

        @Volatile
        private var instance: MarketDataRepository? = null

        fun getInstance(): MarketDataRepository {
            return instance ?: synchronized(this) {
                instance ?: MarketDataRepository().also { instance = it }
            }
        }

        /** Overall state of the feeds in use: live only when every one of them is. */
        /**
         * Now on [exchange]'s clock, for working out which candle is forming there. The phone's own clock was used: with
         * it more than one candle behind the exchange, the newest cached candle looked like it was in the future and every
         * small chart was downloaded in full on every refresh.
         */
        fun exchangeNow(exchange: Exchange, phoneNow: Long): Long = phoneNow + when (exchange) {
            Exchange.BINANCE -> BinanceFuturesClient.clockOffsetMs
            Exchange.HYPERLIQUID -> HyperliquidClient.clockOffsetMs
        }

        fun combinedState(states: List<ConnectionState>): ConnectionState = when {
            states.isEmpty() -> ConnectionState.DISCONNECTED
            states.all { it == ConnectionState.CONNECTED } -> ConnectionState.CONNECTED
            states.any { it == ConnectionState.RECONNECTING } -> ConnectionState.RECONNECTING
            states.any { it == ConnectionState.CONNECTING } -> ConnectionState.CONNECTING
            else -> ConnectionState.DISCONNECTED
        }

        /**
         * Whether the default network the system just reported needs fresh sockets. A switch (Wi-Fi <-> mobile) does.
         * So does a network that comes up after the last one was lost ([lost]): sockets opened on the lost network can
         * still look connected but nothing reaches them, until a ping or the silence check gives up (15 s to minutes of
         * frozen prices). The very first report reconnects only a feed that is down.
         */
        fun networkNeedsReconnect(previous: Any?, lost: Any?, network: Any, running: Boolean, live: Boolean): Boolean = when {
            previous != null -> previous != network
            lost != null -> running && lost != network
            else -> running && !live
        }

        /**
         * The watchlist rows that need a 24 h snapshot now. A row fetched within [maxAgeMs] waits;
         * and a row whose live price already carries the 24 h open ([MarketPrice.dayChangePercent]) shows the live change,
         * not the snapshot, so its request would only be thrown away.
         */
        fun watchlistTickersDue(
            symbols: Collection<String>,
            fetchedAt: Map<String, Long>,
            live: Map<String, MarketPrice>,
            now: Long,
            maxAgeMs: Long
        ): List<String> = symbols.map { it.uppercase() }.distinct().filter { s ->
            !ageWithin(fetchedAt[s] ?: 0L, now, maxAgeMs) &&
                live[s]?.dayChangePercent() == null
        }

        /**
         * Whether the chart needs the 24 h snapshot of a symbol: always while its stats row is open (high, low, volume);
         * with the row folded only the header's 24 h change uses it, and only until the live price carries the 24 h open.
         */
        fun dayStatsWanted(statsOpen: Boolean, live: MarketPrice?): Boolean = statsOpen || live?.dayChangePercent() == null

        /** How long the radar's last funding rates stand in for a funding download that failed. */
        const val RADAR_FUNDING_KEEP_MS = 30 * 60_000L

        /** Funding rates move slowly: the radar downloads them again only after this long, not with every price refresh. */
        const val RADAR_FUNDING_FRESH_MS = 14 * 60_000L

        /**
         * The funding rates a radar refresh uses: the ones it just got, else the last ones that came within
         * [RADAR_FUNDING_KEEP_MS] ([kept]). A failed funding download (one 429 or timeout) used to work the radar out with
         * none, so its funding rows vanished until the next refresh, 3 to 5 minutes later.
         */
        fun radarFunding(fetched: Map<String, Double>?, kept: Map<String, Double>?): Map<String, Double> =
            fetched ?: kept.orEmpty()

        /** After a failed symbol-list download, the next try waits this long. */
        const val VENUE_RETRY_MS = 300_000L

        /**
         * Whether a venue's symbol list has to be loaded now. A list in use is kept unless [refreshStale] and it is a day
         * old ([freshAt] is when it was downloaded): the app process can live for weeks behind the floating window, and
         * the list used to be read once per process, so new listings stayed unsearchable until the process died.
         */
        fun venueNeedsLoad(loaded: Boolean, freshAt: Long?, failedAt: Long?, now: Long, refreshStale: Boolean): Boolean = when {
            loaded && (!refreshStale || freshAt == null || ageWithin(freshAt, now, SymbolInfoCache.MAX_AGE_MS)) -> false
            failedAt != null && ageWithin(failedAt, now, VENUE_RETRY_MS) -> false
            else -> true
        }

        /**
         * The symbols to stream. While one of the app's own screens is in front the floating window is hidden
         * (FloatingOverlayService.appInFront), so its coins are not streamed for it: only what the visible screen shows is
         * (the settings tab passes the window's coins for its preview). On leaving the app they come back with the next tick.
         */
        fun symbolsToStream(overlayLive: Boolean, overlay: Collection<String>, appActive: Boolean, app: Collection<String>): List<String> =
            when {
                appActive -> app.toList()
                overlayLive -> overlay.toList()
                else -> emptyList()
            }

        /**
         * Whether the app's screens now want something else. Compared as sets: a watchlist with the same coin twice
         * (or once in lower case) used to count as a change on every call, so every settings edit re-ran the reconcile.
         */
        fun appDemandChanged(wasActive: Boolean, active: Boolean, before: Set<String>, next: Set<String>): Boolean =
            wasActive != active || next != before

        /** The market group of a key: "" for Binance and Hyperliquid's main market, the HIP-3 group ("HL-XYZ-TSLA" -> "XYZ"). */
        fun marketGroupOf(key: String): String {
            if (Exchange.of(key) != Exchange.HYPERLIQUID) return ""
            val rest = key.uppercase().removePrefix(Exchange.HYPERLIQUID.prefix)
            return if ('-' in rest) rest.substringBefore('-') else ""
        }

        /**
         * The market list after a refresh. [parts] holds each venue's new rows, null where the download failed; only what
         * the app lists is taken ([known], once the venue's list is in). The rows of a market group that brought none
         * stay as they were: Hyperliquid's download is one request per group, and a group that fails (a 429, a timeout)
         * comes back as no rows, so the whole venue used to vanish from the list when every group failed at once (and
         * that counted as a fresh list for 20 s), and one group's markets whenever that group failed.
         */
        fun mergeMarketRows(cur: Map<String, MarketTicker>, parts: Map<Exchange, List<MarketTicker>?>, known: Map<String, SymbolInfo>): Map<String, MarketTicker> {
            val next = cur.toMutableMap()
            for ((exchange, rows) in parts) {
                if (rows.isNullOrEmpty()) continue
                // only what the app lists: Binance also reports settling, quarterly and USDC contracts
                val hasVenueCache = known.values.any { it.exchange == exchange }
                val taken = rows.filter { !hasVenueCache || it.symbol in known }
                if (taken.isEmpty()) continue
                val groups = taken.mapTo(HashSet()) { marketGroupOf(it.symbol) }
                next.keys.removeAll { Exchange.of(it) == exchange && marketGroupOf(it) in groups }
                taken.forEach { next[it.symbol] = it }
            }
            return next
        }

        /**
         * The venues whose market-list download brought nothing (offline, refused, every group failed). The coin picker
         * says so with a retry instead of loading forever.
         */
        fun failedVenues(parts: Map<Exchange, List<MarketTicker>?>): Set<Exchange> = parts.filterValues { it.isNullOrEmpty() }.keys

        /**
         * A 24 h open heard from longer ago than this belongs to an earlier connection: while a socket is up, a coin
         * whose price moves brings a fresh one every 0.5-1 s (Binance's mini ticker, Hyperliquid's context with the price).
         */
        const val DAY_OPEN_FRESH_MS = 60_000L

        /** The longest a new price waits for its fresh 24 h open (see [holdForFreshOpen]). */
        const val FRESH_OPEN_WAIT_MS = 1_500L

        /**
         * Whether a new price waits for the 24 h open that comes with it. After a pause (screen off, the app in the
         * background) Binance's candle and trade streams bring the first price up to half a second before the mini ticker
         * brings the 24 h open; that price used to be shown against the open cached before the pause, hours old, so the
         * 24 h change showed a wrong figure and jumped half a second later. [openAt]: when the cached open was heard.
         */
        fun holdForFreshOpen(now: Long, openAt: Long?): Boolean = openAt != null && now - openAt > DAY_OPEN_FRESH_MS

        /** A symbol that no screen has asked for in this long loses its cached price, 24 h open and stats. */
        const val PRICE_KEEP_MS = 30 * 60_000L

        /**
         * The cached symbols to forget: not wanted now ([wantedNow]: the floating window's coins and the visible screen's,
         * streamed or not, so nothing that can be on screen loses its last price) and last wanted at least [keepMs] ago
         * ([lastWanted]; a symbol never recorded there counts as long gone). The process can live for weeks behind the
         * floating window: every chart symbol ever opened stayed in the price map, which is copied whole on each publish
         * (every 100 ms while prices move), and came back hours later showing its old price and 24 h open as live.
         */
        fun symbolsToForget(cached: Collection<String>, wantedNow: Set<String>, lastWanted: Map<String, Long>, now: Long, keepMs: Long): List<String> =
            cached.filter { s -> s !in wantedNow && (lastWanted[s]?.let { now - it >= keepMs } ?: true) }
    }

    private val binanceClient = BinanceFuturesClient(clientScope)
    private val hyperliquidClient = HyperliquidClient(clientScope).also { hl ->
        hl.coinOf = { key -> _symbolInfoCache.value[key.uppercase()]?.pair }
    }
    private val feeds: Map<Exchange, PriceFeed> = mapOf(
        Exchange.BINANCE to binanceClient,
        Exchange.HYPERLIQUID to hyperliquidClient
    )

    // Venues that have symbols subscribed right now; only those count for the connection state.
    private val activeFeeds = MutableStateFlow<Set<Exchange>>(emptySet())

    val connectionState: StateFlow<ConnectionState> = combine(
        binanceClient.connectionState, hyperliquidClient.connectionState, activeFeeds
    ) { b, h, active ->
        combinedState(active.map { when (it) { Exchange.BINANCE -> b; Exchange.HYPERLIQUID -> h } })
    }.stateIn(clientScope, SharingStarted.Eagerly, ConnectionState.DISCONNECTED)

    val regionBlocked: StateFlow<Boolean> = binanceClient.regionBlocked

    /** Live candles of the floating mini chart's symbol/interval (see [setMiniChartStream]). */
    val klineEvents: Flow<KlineEvent> = merge(binanceClient.klineEvents, hyperliquidClient.klineEvents)

    /** Which Binance stream carries prices; follows the floating window's refresh interval (RefreshInterval.priceFeed). */
    fun setPriceFeed(feed: com.coinfloat.app.settings.RefreshInterval.Feed) = binanceClient.setPriceFeed(feed)

    // When each symbol last got a price message, changed or not (a brief connection in pulse mode is done once every
    // shown symbol has been heard from).
    private val heardAt = java.util.concurrent.ConcurrentHashMap<String, Long>()

    fun heardSince(symbol: String, since: Long): Boolean = (heardAt[symbol.uppercase()] ?: 0L) >= since

    /** Drops the current sockets and connects again right away (network changed). No-op while paused/stopped. */
    fun reconnectNow() = feeds.values.forEach { it.reconnectNow() }

    /** A network came up after none was reported ([NetworkGate]): feeds that waited for one connect. */
    fun resumeAfterNetwork() = feeds.values.forEach { it.resumeAfterNetwork() }

    /** The app came back to the front: Binance is asked again if it refused this region (see [BinanceFuturesClient.connect]). */
    fun retryAfterRegionBlock() = binanceClient.retryAfterRegionBlock()

    /** The mini chart that is open (or null): its candle stream is subscribed only while it is on screen. */
    fun setMiniChartStream(symbol: String?, interval: String?) {
        val exchange = symbol?.let { Exchange.of(it) }
        binanceClient.setExtraStream(if (symbol != null && exchange == Exchange.BINANCE && interval != null) "${symbol.lowercase()}@kline_$interval" else null)
        hyperliquidClient.setCandleStream(if (exchange == Exchange.HYPERLIQUID) symbol else null, interval)
    }

    private val priceCache = java.util.concurrent.ConcurrentHashMap<String, MarketPrice>()
    private val dayOpenCache = java.util.concurrent.ConcurrentHashMap<String, BigDecimal>()
    // when each symbol's 24 h open was last heard (changed or not), and the new prices waiting for a fresh one
    private val dayOpenAt = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val waitingForOpen = java.util.concurrent.ConcurrentHashMap<String, AggTradeEvent>()
    private val waitRelease = java.util.concurrent.atomic.AtomicBoolean(false)
    internal var clock: () -> Long = { System.currentTimeMillis() }     // for tests
    internal val binanceFeedForTest: BinanceFuturesClient get() = binanceClient
    // the price text each symbol last published with (an unchanged tick allocates nothing)
    private val lastPriceStr = java.util.concurrent.ConcurrentHashMap<String, String>()
    // when each symbol was last among the wanted ones (see [forgetUnwanted]); guarded by [reconcileLock]
    private val lastWanted = HashMap<String, Long>()
    private var wantedBefore: Set<String> = emptySet()
    private val publishPending = Channel<Unit>(Channel.CONFLATED)

    private val _marketPrices = MutableStateFlow<Map<String, MarketPrice>>(emptyMap())
    val marketPrices: StateFlow<Map<String, MarketPrice>> = _marketPrices.asStateFlow()

    private val _symbolInfoCache = MutableStateFlow<Map<String, SymbolInfo>>(emptyMap())
    val symbolInfoCache: StateFlow<Map<String, SymbolInfo>> = _symbolInfoCache.asStateFlow()

    private val _isLoadingSymbols = MutableStateFlow(false)
    val isLoadingSymbols: StateFlow<Boolean> = _isLoadingSymbols.asStateFlow()

    // the last symbol-list load ended with no list at all (see [retryMarketList])
    private val _symbolsFailed = MutableStateFlow(false)
    val symbolsFailed: StateFlow<Boolean> = _symbolsFailed.asStateFlow()

    private val _ticker24hMap = MutableStateFlow<Map<String, Ticker24h>>(emptyMap())
    val ticker24hMap: StateFlow<Map<String, Ticker24h>> = _ticker24hMap.asStateFlow()

    private val _fundingInfoMap = MutableStateFlow<Map<String, FundingInfo>>(emptyMap())
    val fundingInfoMap: StateFlow<Map<String, FundingInfo>> = _fundingInfoMap.asStateFlow()

    // Multi-consumer state
    private val lock = Any()
    private val overlaySymbols = mutableSetOf<String>()
    private val appSymbols = mutableSetOf<String>()
    private var isOverlayRunning = false
    private var isOverlayPaused = false
    private var isAppActive = false

    // the Binance coins of the app's screen in front; empty when none is (then nothing below runs)
    private val screenCoins = MutableStateFlow<List<String>>(emptyList())
    internal var priceNow: suspend (String) -> BinanceFuturesClient.Companion.PriceNow? = { binanceClient.fetchPriceNow(it) }   // for tests

    init {
        // Trade events update the cache immediately; UI listeners get at most one snapshot per PUBLISH_INTERVAL_MS.
        // The publisher is event driven: with no trades (screen off, feed paused) nothing is scheduled, so the process
        // does not wake up every 100 ms for nothing (the previous fixed-rate loop did exactly that, around the clock).
        clientScope.launch {
            launch {
                merge(binanceClient.tradeEvents, hyperliquidClient.tradeEvents).collect { event ->
                    heardAt[event.symbol] = System.currentTimeMillis()
                    val dayOpen = dayOpenCache[event.symbol]
                    val prev = priceCache[event.symbol]
                    // Fast path: identical price string & dayOpen (40-70% of ticks) -> zero BigDecimal/MarketPrice allocations
                    if (prev?.price != null && lastPriceStr[event.symbol] == event.price && prev.dayOpen == dayOpen) {
                        // the price shown is the latest again: a newer one waiting for its 24 h open is out of date
                        // (it used to be shown once the open came, until the price moved again)
                        if (!waitingForOpen.isEmpty()) waitingForOpen.remove(event.symbol)
                        return@collect
                    }
                    if (dayOpen != null && holdForFreshOpen(clock(), dayOpenAt[event.symbol])) {
                        waitingForOpen[event.symbol] = event
                        releaseWaitingLater()
                        return@collect
                    }
                    waitingForOpen.remove(event.symbol)
                    applyPrice(event)
                }
            }
            launch {
                merge(binanceClient.dayEvents, hyperliquidClient.dayEvents).collect { event ->
                    val open = event.open.toBigDecimalOrNull() ?: return@collect
                    dayOpenAt[event.symbol] = clock()
                    val waiting = waitingForOpen.remove(event.symbol)
                    if (dayOpenCache.put(event.symbol, open) == open && waiting == null) return@collect     // unchanged: nothing to redraw
                    if (waiting != null) {
                        applyPrice(waiting)                     // the new price with its own 24 h open, in one publish
                        return@collect
                    }
                    var updated = false
                    priceCache.computeIfPresent(event.symbol) { _, cur ->
                        if (cur.dayOpen == open) cur else {
                            updated = true
                            cur.copy(dayOpen = open)
                        }
                    }
                    if (updated) publishPending.trySend(Unit)
                }
            }

            launch { screenCoins.collectLatest { coins -> if (coins.isNotEmpty()) priceFallback(coins) } }

            for (signal in publishPending) {
                _marketPrices.value = priceCache.toMap()
                delay(PUBLISH_INTERVAL_MS)      // events arriving meanwhile collapse into the next single publish
            }
        }
    }

    /**
     * While the socket does not deliver, the screen's prices come over REST, which goes to another server: the price at the
     * top of the chart stood still for as long as the socket took. Runs only while a screen of the app is in front; a coin
     * the socket speaks for is not asked about (see [fallbackWaitMs]).
     */
    private suspend fun priceFallback(coins: List<String>) {
        val since = System.currentTimeMillis()
        val askedAt = HashMap<String, Long>()
        val quietMs = HashMap<String, Long>()
        var fails = 0
        while (true) {
            delay(1_000L)
            for (s in coins) {
                val state = binanceClient.connectionState.value
                if (state == ConnectionState.DISCONNECTED || NetworkGate.offline) break      // refused region, or no network at all
                val up = state == ConnectionState.CONNECTED
                val asked = askedAt[s] ?: 0L
                val now = System.currentTimeMillis()
                val wait = fallbackWaitMs(up, asked > 0L, coins.size, quietMs[s] ?: PRICE_QUIET_MS, fails)
                if (now - maxOf(heardAt[s] ?: 0L, since, asked) < wait) continue
                askedAt[s] = now
                val got = priceNow(s)
                if (got == null) {
                    fails++
                    break                                       // the others would fail the same way
                }
                fails = 0
                if (heardSince(s, now)) continue                // the socket spoke meanwhile: it is newer
                val news = lastPriceStr[s]?.toBigDecimalOrNull()?.compareTo(got.price.toBigDecimal()) != 0
                quietMs[s] = if (!up || news) PRICE_QUIET_MS else minOf(PRICE_QUIET_MAX_MS, (quietMs[s] ?: PRICE_QUIET_MS) * 2)
                got.open.toBigDecimalOrNull()?.let {
                    dayOpenCache[s] = it
                    dayOpenAt[s] = clock()
                }
                applyPrice(AggTradeEvent("rest", now, s, got.price, now))
            }
        }
    }

    /** Puts a new price into the cache with the latest 24 h open, and has it published. */
    private fun applyPrice(event: AggTradeEvent) {
        val bdPrice = try {
            BigDecimal(event.price)
        } catch (_: Exception) {
            null
        }
        var updated = false
        priceCache.compute(event.symbol) { _, cur ->
            val latestOpen = dayOpenCache[event.symbol] ?: cur?.dayOpen
            if (cur?.price != null && lastPriceStr[event.symbol] == event.price && cur.dayOpen == latestOpen) {
                cur
            } else {
                lastPriceStr[event.symbol] = event.price
                updated = true
                MarketPrice(
                    symbol = event.symbol,
                    price = bdPrice,
                    eventTime = event.eventTime,
                    dayOpen = latestOpen
                )
            }
        }
        if (updated) publishPending.trySend(Unit)
    }

    /** A price whose fresh 24 h open does not come within [FRESH_OPEN_WAIT_MS] is shown with the one there is. */
    private fun releaseWaitingLater() {
        if (!waitRelease.compareAndSet(false, true)) return
        clientScope.launch {
            delay(FRESH_OPEN_WAIT_MS)
            waitRelease.set(false)
            for ((symbol, event) in waitingForOpen) {
                if (waitingForOpen.remove(symbol, event)) applyPrice(event)
            }
        }
    }

    // --- Coordinated Subscription Management ---
    private val reconcileLock = Any()

    private fun reconcileSubscriptions() {
        synchronized(reconcileLock) {
            val neededSymbols: List<String>

            val wanted: Set<String>
            synchronized(lock) {
                neededSymbols = symbolsToStream(isOverlayRunning && !isOverlayPaused, overlaySymbols, isAppActive, appSymbols)
                wanted = overlaySymbols + appSymbols
            }
            forgetUnwanted(wanted, System.currentTimeMillis())

            if (neededSymbols.isEmpty()) {
                Log.d(TAG, "No active consumers; pausing every feed to conserve battery")
                activeFeeds.value = emptySet()
                feeds.values.forEach { it.pause() }
                return
            }

            for (sym in neededSymbols) {
                priceCache.putIfAbsent(sym, MarketPrice(symbol = sym, price = null))
            }
            publishPending.trySend(Unit)

            val byExchange = neededSymbols.groupBy { Exchange.of(it) }
            activeFeeds.value = byExchange.keys
            for ((exchange, feed) in feeds) {
                val symbols = byExchange[exchange].orEmpty()
                when {
                    symbols.isEmpty() -> feed.pause()
                    feed.connectionState.value == ConnectionState.DISCONNECTED -> {
                        Log.d(TAG, "Connecting ${exchange.label} for symbols: $symbols")
                        feed.connect(symbols)
                    }
                    else -> feed.updateSubscriptions(symbols)
                }
            }
        }
    }

    /** Drops what is cached for symbols no screen has wanted for [PRICE_KEEP_MS]. Called under [reconcileLock]. */
    private fun forgetUnwanted(wanted: Set<String>, now: Long) {
        // the symbols wanted until this moment were wanted until now, even if no reconcile ran for hours
        for (s in wantedBefore) lastWanted[s] = now
        for (s in wanted) lastWanted[s] = now
        wantedBefore = wanted
        val gone = symbolsToForget(lastWanted.keys + priceCache.keys + dayOpenCache.keys + heardAt.keys + _ticker24hMap.value.keys + _fundingInfoMap.value.keys,
            wanted, lastWanted, now, PRICE_KEEP_MS).toSet()
        recentCandles.entries.removeIf { now - it.value.first > RECENT_CANDLES_KEEP_MS }
        if (gone.isEmpty()) return
        for (s in gone) {
            priceCache.remove(s)
            dayOpenCache.remove(s)
            dayOpenAt.remove(s)
            waitingForOpen.remove(s)
            lastPriceStr.remove(s)
            heardAt.remove(s)
            lastWanted.remove(s)
        }
        if (_ticker24hMap.value.keys.any { it in gone }) _ticker24hMap.update { it - gone }
        if (_fundingInfoMap.value.keys.any { it in gone }) _fundingInfoMap.update { it - gone }
        publishPending.trySend(Unit)
    }

    // Called by FloatingOverlayService
    fun setOverlayRunning(running: Boolean, symbols: List<String>, paused: Boolean = false) {
        synchronized(lock) {
            isOverlayRunning = running
            isOverlayPaused = paused
            overlaySymbols.clear()
            overlaySymbols.addAll(symbols.map { it.uppercase() })
        }
        reconcileSubscriptions()
    }

    fun updateOverlaySymbols(symbols: List<String>) {
        synchronized(lock) {
            overlaySymbols.clear()
            overlaySymbols.addAll(symbols.map { it.uppercase() })
        }
        reconcileSubscriptions()
    }

    fun pauseOverlay() {
        synchronized(lock) {
            isOverlayPaused = true
        }
        reconcileSubscriptions()
    }

    fun resumeOverlay() {
        synchronized(lock) {
            isOverlayPaused = false
        }
        reconcileSubscriptions()
    }

    // Called by the app's screens: [appSymbols] are the symbols the visible screen shows live (chart symbol, watchlist);
    // empty when the visible screen needs none, so nothing is subscribed needlessly.
    fun setAppActive(active: Boolean, appSymbols: Collection<String> = emptyList()) {
        val changed: Boolean
        synchronized(lock) {
            val next = appSymbols.map { it.uppercase() }.toSet()
            changed = appDemandChanged(isAppActive, active, this.appSymbols, next)
            isAppActive = active
            this.appSymbols.clear()
            this.appSymbols.addAll(next)
            screenCoins.value = if (active) next.filter { Exchange.of(it) == Exchange.BINANCE } else emptyList()
        }
        if (changed) reconcileSubscriptions()
    }

    fun stop() {
        setOverlayRunning(false, emptyList())
    }

    fun pause() {
        pauseOverlay()
    }

    fun resume() {
        resumeOverlay()
    }

    fun updateSymbols(symbols: List<String>) {
        updateOverlaySymbols(symbols)
    }

    /** Candles for the mini chart. */
    suspend fun fetchKlines(symbol: String, interval: String = "15m", limit: Int = 30): List<KlineItem> = when (Exchange.of(symbol)) {
        Exchange.BINANCE -> binanceClient.fetchKlines(symbol, interval, limit)
        Exchange.HYPERLIQUID -> hyperliquidClient.fetchKlines(symbol, interval, limit)
    }

    // where [recentKlines] downloads candles (tests swap in a fake)
    internal var klinesSource: suspend (String, String, Int) -> List<KlineItem> = { s, iv, n -> fetchKlines(s, iv, n) }

    // The newest candles last handed out by [recentKlines], with when they were asked for (unused ones are dropped).
    private val recentCandles = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, List<KlineItem>>>()

    /**
     * The newest [count] candles, like [fetchKlines], but a list asked for before is only brought up to date: its newest
     * candles are downloaded and appended (see [CandleTail]), and everything only when that does not line up.
     */
    suspend fun recentKlines(symbol: String, interval: String, count: Int): List<KlineItem> {
        // Normalize Hyperliquid-unsupported intervals (e.g. "6h" -> "4h") before CandleTail so step/cache keys match fetched bars.
        val exchange = Exchange.of(symbol)
        val normInterval = if (exchange == Exchange.HYPERLIQUID) HyperliquidClient.supportedInterval(interval) else interval
        // one list per length: the home screen's 289 five-minute candles and a 5m mini chart's 80 of the same coin
        // would otherwise replace each other, and each would download everything after the other had asked
        val key = symbol.uppercase() + "|" + normInterval + "|" + count
        val now = System.currentTimeMillis()
        recentCandles.entries.removeIf { now - it.value.first > RECENT_CANDLES_KEEP_MS }
        val cached = recentCandles[key]?.second
        val ivMs = HyperliquidClient.intervalMs(normInterval)
        val tail = CandleTail.limit(cached, ivMs, exchangeNow(exchange, now), count)
        val merged = if (cached != null && tail != null) CandleTail.merge(cached, klinesSource(symbol, normInterval, tail), ivMs, count) else null
        val out = merged ?: klinesSource(symbol, normInterval, count)
        if (out.size >= count) recentCandles[key] = System.currentTimeMillis() to out else recentCandles.remove(key)
        return out
    }

    suspend fun load24hTicker(symbol: String): Ticker24h? {
        val ticker = when (Exchange.of(symbol)) {
            Exchange.BINANCE -> binanceClient.fetch24hTicker(symbol)
            Exchange.HYPERLIQUID -> hyperliquidClient.fetch24hTicker(symbol)
        }
        if (ticker != null) {
            val key = symbol.uppercase()
            _ticker24hMap.update { it + (key to ticker) }
        }
        return ticker
    }

    suspend fun loadFundingInfo(symbol: String): FundingInfo? {
        val info = when (Exchange.of(symbol)) {
            Exchange.BINANCE -> binanceClient.fetchFundingInfo(symbol)
            Exchange.HYPERLIQUID -> hyperliquidClient.fetchFundingInfo(symbol)
        }
        if (info != null) {
            val key = symbol.uppercase()
            _fundingInfoMap.update { it + (key to info) }
        }
        return info
    }

    // ---- the market list (chart tab): a 24 h snapshot of every venue, fetched only while the list is open ----------

    private val _marketTickers = MutableStateFlow<Map<String, MarketTicker>>(emptyMap())
    val marketTickers: StateFlow<Map<String, MarketTicker>> = _marketTickers.asStateFlow()
    private val marketMutex = kotlinx.coroutines.sync.Mutex()
    @Volatile
    private var marketLoadedAt = 0L
    private val _marketFailed = MutableStateFlow<Set<Exchange>>(emptySet())
    /** The venues whose last market-list download failed (see [failedVenues]). */
    val marketFailed: StateFlow<Set<Exchange>> = _marketFailed.asStateFlow()

    /** Refreshes the snapshot unless it is younger than [maxAgeMs]. Each venue that fails keeps its previous rows. */
    suspend fun loadMarketTickers(maxAgeMs: Long = 20_000L) = marketMutex.withLock {
        if (ageWithin(marketLoadedAt, System.currentTimeMillis(), maxAgeMs)) return@withLock
        val parts = coroutineScope {
            val b = async { runCatching { binanceClient.fetchAllTickers() }.onFailure { if (it is CancellationException) throw it }.getOrNull() }
            val h = async { runCatching { hyperliquidClient.fetchAllTickers() }.onFailure { if (it is CancellationException) throw it }.getOrNull() }
            buildMap {
                put(Exchange.BINANCE, b.await())
                put(Exchange.HYPERLIQUID, h.await())
            }
        }
        val known = _symbolInfoCache.value
        _marketTickers.update { cur -> mergeMarketRows(cur, parts, known) }
        _marketFailed.value = failedVenues(parts)
        if (parts.values.any { !it.isNullOrEmpty() }) marketLoadedAt = System.currentTimeMillis()
    }

    /**
     * The coin picker's retry: the market list at once, and the symbol list too when there is none, without the usual
     * wait after a failed try ([VENUE_RETRY_MS]). The failure marks are cleared first, so the picker shows it loading.
     */
    suspend fun retryMarketList() = coroutineScope {
        if (_symbolInfoCache.value.isEmpty()) {
            for (e in Exchange.entries) if (e !in loadedVenues) venueFailedAt.remove(e)
            _symbolsFailed.value = false
            launch { loadExchangeInfoIfNeeded() }
        }
        _marketFailed.value = emptySet()
        launch { loadMarketTickers(maxAgeMs = 0L) }
    }

    // ---- home market radar: top 3 anomalies (funding extremes & relative strength vs BTC), fetched only while Home is open ----

    private val _radarItems = MutableStateFlow<List<RadarItem>>(emptyList())
    val radarItems: StateFlow<List<RadarItem>> = _radarItems.asStateFlow()
    private val radarMutex = kotlinx.coroutines.sync.Mutex()
    @Volatile
    private var radarLoadedAt = 0L
    @Volatile
    private var radarFailedAt = 0L
    // the last funding rates that came, for a refresh whose funding download failed (they change slowly)
    private val keptFunding = Expiring<Map<String, Double>>(RADAR_FUNDING_KEEP_MS)
    private val freshFunding = Expiring<Map<String, Double>>(RADAR_FUNDING_FRESH_MS)
    private val _radarBoard = MutableStateFlow<RadarBoard?>(null)
    /** The full radar screen, from the same download as [radarItems]. */
    val radarBoard: StateFlow<RadarBoard?> = _radarBoard.asStateFlow()

    suspend fun loadMarketRadar(maxAgeMs: Long = 180_000L) = radarMutex.withLock {
        val now = System.currentTimeMillis()
        if (ageWithin(radarLoadedAt, now, maxAgeMs)) return@withLock
        if (ageWithin(radarFailedAt, now, 30_000L)) return@withLock
        // Radar only inspects Binance USDT contracts: fetch Binance tickers + funding in parallel.
        val useCachedTickers = ageWithin(marketLoadedAt, now, 60_000L) &&
            _marketTickers.value.values.any { Exchange.of(it.symbol) == Exchange.BINANCE }
        val (fetchedRows, fetchedFunding) = coroutineScope {
            val tDef = if (useCachedTickers) null else async {
                runCatching { binanceClient.fetchAllTickers() }
                    .onFailure { if (it is CancellationException) throw it }.getOrNull()
            }
            val fDef = if (freshFunding.get() != null) null else async {
                runCatching { binanceClient.fetchAllFundingRates() }
                    .onFailure { if (it is CancellationException) throw it }.getOrNull()
            }
            // an empty answer is no answer: it used to blank the radar for 3 minutes
            tDef?.await()?.takeIf { it.isNotEmpty() } to fDef?.await()?.takeIf { it.isNotEmpty() }
        }
        val hasBnTickers = fetchedRows != null || _marketTickers.value.values.any { Exchange.of(it.symbol) == Exchange.BINANCE }
        if (!hasBnTickers || (!useCachedTickers && fetchedRows == null && fetchedFunding == null)) {
            radarFailedAt = System.currentTimeMillis()
            return@withLock
        }
        if (fetchedFunding != null) {
            keptFunding.put(fetchedFunding)
            freshFunding.put(fetchedFunding)
        }
        val bnTickers = if (fetchedRows != null) {
            val known = _symbolInfoCache.value
            val hasBn = known.values.any { it.exchange == Exchange.BINANCE }
            val filtered = fetchedRows.filter { !hasBn || it.symbol in known }.associateBy { it.symbol }
            _marketTickers.update { cur -> cur + filtered }
            filtered
        } else {
            _marketTickers.value
        }
        val funding = radarFunding(fetchedFunding, keptFunding.get())
        // stocks, metals and currencies trade there too; a contract the symbol list does not know yet counts as a coin
        val infos = _symbolInfoCache.value
        val isCoin = { s: String -> infos[s]?.group.isNullOrEmpty() }
        _radarItems.value = computeRadarItems(bnTickers, funding, isCoin)
        _radarBoard.value = computeRadarBoard(bnTickers, funding, isCoin = isCoin)
        radarLoadedAt = System.currentTimeMillis()
    }

    /** Where the compact Binance symbol list is kept between app starts (set by the Application); the other venues'
     *  lists sit next to it. */
    @Volatile
    var symbolCacheFile: java.io.File? = null

    private fun cacheFileFor(exchange: Exchange): java.io.File? {
        val f = symbolCacheFile ?: return null
        return if (exchange == Exchange.BINANCE) f else java.io.File(f.parentFile, f.nameWithoutExtension + "-" + exchange.name.lowercase() + ".tsv")
    }

    // Per-venue mutexes so Hyperliquid alert lookups never wait on Binance's 1.1 MB download.
    private val venueMutex = Exchange.entries.associateWith { kotlinx.coroutines.sync.Mutex() }
    private val loadedVenues = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<Exchange, Boolean>())
    private val venueFailedAt = java.util.concurrent.ConcurrentHashMap<Exchange, Long>()
    // when the list in use was downloaded (its disk copy's time, or the download's)
    private val venueFreshAt = java.util.concurrent.ConcurrentHashMap<Exchange, Long>()
    private val activeSymbolLoads = java.util.concurrent.atomic.AtomicInteger(0)

    private fun needsLoad(exchange: Exchange, now: Long, refreshStale: Boolean) =
        venueNeedsLoad(exchange in loadedVenues, venueFreshAt[exchange], venueFailedAt[exchange], now, refreshStale)

    private suspend fun ensureVenueLoaded(exchange: Exchange, refreshStale: Boolean = false): Boolean = venueMutex.getValue(exchange).withLock {
        val loaded = exchange in loadedVenues
        if (!needsLoad(exchange, System.currentTimeMillis(), refreshStale)) return@withLock loaded
        // a list already in use is not read from disk again (it is that same copy): only the download is tried
        val freshAt = loadVenue(exchange, readDisk = !loaded)
        if (freshAt != null) {
            loadedVenues.add(exchange)
            venueFreshAt[exchange] = freshAt
        }
        val now = System.currentTimeMillis()
        if (freshAt == null || !ageWithin(freshAt, now, SymbolInfoCache.MAX_AGE_MS)) venueFailedAt[exchange] = now
        exchange in loadedVenues
    }

    /** Loads every venue's symbol list (disk copy first, then the network once a day). True when Binance's is there. */
    suspend fun loadExchangeInfoIfNeeded(): Boolean {
        val now = System.currentTimeMillis()
        val missing = Exchange.entries.filter { needsLoad(it, now, refreshStale = true) }
        if (missing.isEmpty()) return Exchange.BINANCE in loadedVenues
        activeSymbolLoads.incrementAndGet()
        if (_symbolInfoCache.value.isEmpty()) _isLoadingSymbols.value = true
        try {
            coroutineScope {
                missing.map { exchange -> async { ensureVenueLoaded(exchange, refreshStale = true) } }.forEach { it.await() }
            }
        } finally {
            if (activeSymbolLoads.decrementAndGet() == 0) {
                _isLoadingSymbols.value = false
                _symbolsFailed.value = _symbolInfoCache.value.isEmpty()
            }
        }
        return Exchange.BINANCE in loadedVenues
    }

    /** Loads only Hyperliquid's symbol list (used by background alert checks so they never wait on Binance). */
    suspend fun loadHyperliquidInfoIfNeeded(): Boolean = ensureVenueLoaded(Exchange.HYPERLIQUID)

    /** Publishes the venue's list; returns when the list now in use was downloaded, or null when there is none. */
    private suspend fun loadVenue(exchange: Exchange, readDisk: Boolean): Long? {
        // 1) the copy saved on disk (fresh for a day)
        val file = cacheFileFor(exchange)
        val cached = if (!readDisk) null else file?.let { f ->
            withContext(Dispatchers.IO) { runCatching { if (f.exists()) SymbolInfoCache.decode(f.readText()) else null }.getOrNull() }
        }
        if (cached != null) {
            publishVenue(exchange, cached.symbols)
            if (ageWithin(cached.savedAt, System.currentTimeMillis(), SymbolInfoCache.MAX_AGE_MS)) return cached.savedAt
        }
        val inUse = cached?.savedAt ?: venueFreshAt[exchange]

        // 2) download (also refreshes a day-old copy; on failure the old copy keeps working)
        return try {
            val list = when (exchange) {
                Exchange.BINANCE -> binanceClient.fetchExchangeInfo()
                Exchange.HYPERLIQUID -> hyperliquidClient.fetchUniverse(_symbolInfoCache.value.values.filter { it.exchange == Exchange.HYPERLIQUID })
            }
            if (list.isEmpty()) return inUse
            publishVenue(exchange, list)
            val downloadedAt = System.currentTimeMillis()
            Log.d(TAG, "Loaded ${list.size} ${exchange.label} symbols")
            if (file != null) withContext(Dispatchers.IO) {
                runCatching {
                    val tmp = java.io.File(file.parentFile, "${file.name}.tmp")
                    tmp.writeText(SymbolInfoCache.encode(list, downloadedAt))
                    if (!tmp.renameTo(file)) {
                        file.delete()
                        tmp.renameTo(file)
                    }
                }
            }
            downloadedAt
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "Failed to load ${exchange.label} symbols: ${e.message}")
            inUse
        }
    }

    private fun publishVenue(exchange: Exchange, list: List<SymbolInfo>) {
        synchronized(lock) {
            _symbolInfoCache.value = _symbolInfoCache.value.filterValues { it.exchange != exchange } + list.associateBy { it.symbol }
        }
        // Hyperliquid subscriptions made before the list was in may have guessed a coin's name wrongly ("kPEPE")
        if (exchange == Exchange.HYPERLIQUID) {
            hyperliquidClient.listingLoaded()
            com.coinfloat.app.alerts.LiveAlertMonitor.onListingLoaded()
        }
    }

    /**
     * Symbols matching [query], best matches first: exact name, then names starting with it, then the rest; Binance
     * before Hyperliquid within each rank. Matches names too ("gold", "strategy").
     */
    fun searchSymbols(query: String): List<SymbolInfo> = rankSymbols(_symbolInfoCache.value.values, query)

    fun getSymbolInfo(symbol: String): SymbolInfo? {
        return _symbolInfoCache.value[symbol.uppercase()]
    }
}

fun rankSymbols(all: Collection<SymbolInfo>, query: String, limit: Int = 80): List<SymbolInfo> {
    val q = query.trim().uppercase()
    if (q.isEmpty()) return emptyList()
    val qKey = q.filter { it in 'A'..'Z' || it in '0'..'9' }
    fun rank(s: SymbolInfo): Int {
        val base = s.baseAsset.uppercase()
        return when {
            base == q || s.symbol == q -> 0
            base.startsWith(q) || s.symbol.startsWith(q) -> 1
            qKey.isNotEmpty() && (base.contains(qKey) || s.symbol.contains(qKey)) -> 2
            s.name.uppercase().contains(q) || s.group.uppercase().contains(q) -> 3
            else -> -1
        }
    }
    return all.asSequence()
        .map { it to rank(it) }
        .filter { it.second >= 0 }
        .sortedWith(compareBy<Pair<SymbolInfo, Int>>({ it.second }, { it.first.exchange.ordinal }, { it.first.symbol.length }, { it.first.symbol }))
        .take(limit)
        .map { it.first }
        .toList()
}
