package com.coinfloat.app.market

import android.util.Log
import com.coinfloat.app.settings.RefreshInterval
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

class BinanceFuturesClient(
    private val scope: CoroutineScope
) : PriceFeed {
    companion object {
        private const val TAG = "BinanceFuturesClient"
        private const val WS_URL = "wss://fstream.binance.com/market/stream"
        private const val EXCHANGE_INFO_URL = "https://fapi.binance.com/fapi/v1/exchangeInfo"

        private const val WATCHDOG_CHECK_MS = 5_000L
        private const val SILENCE_LIMIT_MS = 15_000L
        // the home screen asks for its rows right after the radar's every-contract download; the chart's stats every 30 s
        const val DAY_STATS_MAX_AGE_MS = 15_000L

        // a silent socket is asked to answer (see [silenceStep]); no answer within this long and it is replaced
        private const val PROBE_WAIT_MS = 10_000L

        enum class Silence { NONE, PROBE, RECONNECT }

        /**
         * What the watchdog does about a socket last heard from at [lastMessageAt]. A coin in ticker mode is only pushed
         * when its figures change, and a quiet contract (a stock on a weekend, a thin listing) can say nothing for longer
         * than [SILENCE_LIMIT_MS]: a reconnect then reached nothing but a new TLS handshake every 15-45 s for as long as
         * the screen showed it. So the socket is first asked to answer: the subscriptions are sent again (that also
         * restores one the server dropped), and Binance confirms each request at once. Only when that confirmation does
         * not come within [PROBE_WAIT_MS] ([probeAt] is when the request went out, 0 for none) is the socket dead.
         */
        fun silenceStep(now: Long, lastMessageAt: Long, probeAt: Long): Silence = when {
            now - lastMessageAt <= SILENCE_LIMIT_MS -> Silence.NONE
            probeAt <= lastMessageAt -> Silence.PROBE
            now - probeAt > PROBE_WAIT_MS -> Silence.RECONNECT
            else -> Silence.NONE
        }

        /** The stream that carries a coin's price with [feed] (none in TICKER mode: its mini ticker does). */
        fun priceStreamOf(feed: RefreshInterval.Feed, symbol: String): String? = when (feed) {
            RefreshInterval.Feed.TRADES -> symbol.lowercase() + "@aggTrade"
            RefreshInterval.Feed.CANDLE -> symbol.lowercase() + "@kline_1m"
            RefreshInterval.Feed.TICKER -> null
        }

        /**
         * The streams to drop and to add on the open socket when the price feed changes from [old] to [new]; the mini
         * chart's [extra] stream stays (it may be one of them, the 1 m candles).
         */
        fun feedSwap(symbols: Collection<String>, old: RefreshInterval.Feed, new: RefreshInterval.Feed, extra: String?): Pair<List<String>, List<String>> {
            val before = symbols.mapNotNull { priceStreamOf(old, it) }.toSet()
            val after = symbols.mapNotNull { priceStreamOf(new, it) }.toSet()
            return (before - after - setOfNotNull(extra)).toList() to (after - before - setOfNotNull(extra)).toList()
        }

        /**
         * A trade message read straight from the text: the same event [parseAggTrade] builds, or null to let it parse.
         * With the trade feed (refresh under 0.2 s) every trade is a message, dozens to hundreds a second while the
         * market moves, and each one used to build two JSON objects just to read four fields.
         */
        fun fastAggTrade(text: String): AggTradeEvent? {
            if (!text.contains("\"e\":\"aggTrade\"")) return null
            val symbol = JsonText.string(text, "s") ?: return null
            val price = JsonText.string(text, "p") ?: return null
            val eventTime = JsonText.long(text, "E") ?: return null
            val tradeTime = JsonText.long(text, "T") ?: return null
            return AggTradeEvent("aggTrade", eventTime, symbol, price, tradeTime)
        }

        /**
         * [serverTime] (on the clock of a server whose own now was [serverNow] when the phone's was [phoneNow]) on the
         * phone's clock. Offsets under 2 s are taken as none (see [HyperliquidClient.clockOffset]); 0 stays 0 (unknown).
         */
        fun onPhoneClock(serverTime: Long, serverNow: Long?, phoneNow: Long): Long =
            if (serverTime <= 0L) serverTime else serverTime - HyperliquidClient.clockOffset(serverNow, phoneNow, 0L)

        /** Binance answers 451 from the countries it does not serve (the United States, for one). */
        fun isRegionBlock(code: Int?) = code == 451

        /** Label for the traditional-finance contracts; plain coins have none. */
        fun groupOf(contractType: String, underlyingType: String): String = when {
            contractType != "TRADIFI_PERPETUAL" -> ""
            underlyingType == "EQUITY" -> "주식"
            underlyingType == "KR_EQUITY" -> "한국 주식"
            underlyingType == "HK_EQUITY" -> "홍콩 주식"
            underlyingType == "CN_EQUITY" -> "중국 주식"
            underlyingType == "COMMODITY" -> "원자재"
            underlyingType == "FX" -> "외환"
            underlyingType == "PREMARKET" -> "상장 전"
            else -> "전통자산"
        }
    }

    // Built on first use, not when the repository is created in Application.onCreate on the main thread (every
    // process start, alarm wakeups included).
    private val httpClient by lazy {
        HttpClients.shared.newBuilder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
    }

    @Volatile
    private var webSocket: WebSocket? = null
    private val requestId = AtomicInteger(1)

    // Identifies the live socket. Every close/reconnect bumps it, so late callbacks from a socket we
    // already replaced (onClosed/onFailure arrive asynchronously) cannot tear down its successor or
    // schedule a spurious reconnect.
    private val socketGeneration = AtomicInteger(0)

    private val _connectionState = MutableStateFlow(ConnectionState.DISCONNECTED)
    override val connectionState: StateFlow<ConnectionState> = _connectionState.asStateFlow()

    // Binance refuses this network's location: no retry can help, and the empty prices need an explanation.
    private val _regionBlocked = MutableStateFlow(false)
    val regionBlocked: StateFlow<Boolean> = _regionBlocked.asStateFlow()

    private fun noteHttp(code: Int) {
        if (isRegionBlock(code)) _regionBlocked.value = true else if (code in 200..299) _regionBlocked.value = false
    }

    /** One REST GET to fapi. Fails at once while Binance asked to wait (429/418); every answer is noted. */
    private suspend fun get(url: String): Response {
        HttpClients.binanceRest.check()
        val response = httpClient.newCall(Request.Builder().url(url).get().build()).await()
        noteHttp(response.code)
        HttpClients.binanceRest.note(response.code, response.header("Retry-After"))
        return response
    }

    private val _tradeEvents = MutableSharedFlow<AggTradeEvent>(
        replay = 0,
        extraBufferCapacity = 64,
        onBufferOverflow = BufferOverflow.DROP_OLDEST
    )
    override val tradeEvents: SharedFlow<AggTradeEvent> = _tradeEvents.asSharedFlow()

    private val _dayEvents = MutableSharedFlow<DayTickerEvent>(
        replay = 0,
        extraBufferCapacity = 32,
        onBufferOverflow = BufferOverflow.DROP_OLDEST
    )
    override val dayEvents: SharedFlow<DayTickerEvent> = _dayEvents.asSharedFlow()

    private val _klineEvents = MutableSharedFlow<KlineEvent>(
        replay = 0,
        extraBufferCapacity = 16,
        onBufferOverflow = BufferOverflow.DROP_OLDEST
    )
    override val klineEvents: SharedFlow<KlineEvent> = _klineEvents.asSharedFlow()

    // One extra stream on top of the per-symbol ones: the candle stream of the open mini chart (null when none).
    private var extraStream: String? = null

    fun setExtraStream(stream: String?) {
        val old: String?
        synchronized(lock) {
            old = extraStream
            if (old == stream) return
            extraStream = stream
        }
        val base = synchronized(lock) { activeSymbols.map { priceStream(it) }.toSet() }
        if (old != null && old !in base) sendStreams("UNSUBSCRIBE", listOf(old))
        if (stream != null && stream !in base) sendStreams("SUBSCRIBE", listOf(stream))
    }

    private fun sendStreams(method: String, streams: List<String>) {
        val ws = webSocket ?: return               // not connected: onOpen subscribes the current extra stream
        val json = JSONObject()
        json.put("method", method)
        json.put("params", JSONArray(streams))
        json.put("id", requestId.getAndIncrement())
        ws.send(json.toString())
    }

    private val activeSymbols = mutableSetOf<String>()
    private val lock = Any()

    private var reconnectJob: Job? = null

    @Volatile
    private var reconnectAttempt = 0
    // when the live socket opened (0 while none is open): only a socket that stayed up resets the backoff
    private var openedAt = 0L
    private var isPaused = false

    override fun connect(symbols: List<String>) {
        synchronized(lock) {
            isPaused = false
            activeSymbols.clear()
            activeSymbols.addAll(symbols.map { it.uppercase() })
            reconnectAttempt = 0
            cancelReconnectJobLocked()
        }
        initiateConnection()
    }

    override fun pause() {
        val oldWs: WebSocket?
        synchronized(lock) {
            isPaused = true
            cancelReconnectJobLocked()
            _connectionState.value = ConnectionState.DISCONNECTED
            oldWs = detachWebSocketLocked()
        }
        closeQuietly(oldWs)
        Log.d(TAG, "BinanceFuturesClient paused (screen off/conserving battery)")
    }

    override fun updateSubscriptions(newSymbols: List<String>) {
        val uppercaseNew = newSymbols.map { it.uppercase() }.toSet()
        val toSubscribe: List<String>
        val toUnsubscribe: List<String>

        synchronized(lock) {
            toSubscribe = (uppercaseNew - activeSymbols).toList()
            toUnsubscribe = (activeSymbols - uppercaseNew).toList()

            activeSymbols.clear()
            activeSymbols.addAll(uppercaseNew)
        }

        if (toUnsubscribe.isNotEmpty()) {
            sendSubscriptionCommand("UNSUBSCRIBE", toUnsubscribe)
        }
        if (toSubscribe.isNotEmpty()) {
            sendSubscriptionCommand("SUBSCRIBE", toSubscribe)
        }
    }

    private fun initiateConnection(force: Boolean = false) {
        val oldWs: WebSocket?
        val request = Request.Builder().url(WS_URL).build()
        synchronized(lock) {
            if (isPaused || activeSymbols.isEmpty()) {
                _connectionState.value = ConnectionState.DISCONNECTED
                return
            }
            if (!force && _connectionState.value == ConnectionState.CONNECTING) return
            oldWs = detachWebSocketLocked() // bumps generation and invalidates prior socket callbacks
            _connectionState.value = if (reconnectAttempt > 0) ConnectionState.RECONNECTING else ConnectionState.CONNECTING
            val generation = socketGeneration.get()
            fun isCurrent() = generation == socketGeneration.get()

            Log.d(TAG, "Initiating WebSocket connection to $WS_URL")
            webSocket = httpClient.newWebSocket(request, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    synchronized(lock) {
                        if (!isCurrent() || isPaused) {
                            runCatching { webSocket.close(1000, "Stale or paused") }
                            return
                        }
                        Log.d(TAG, "WebSocket connected successfully")
                        _connectionState.value = ConnectionState.CONNECTED
                        _regionBlocked.value = false
                        openedAt = System.currentTimeMillis()
                        lastMessageAt = openedAt
                        probeAt = 0L
                        startWatchdogLocked(generation)
                        // sent under the lock (send only queues), so a price-feed change cannot slip in between and
                        // leave the old feed's streams subscribed as well
                        subscribeAllLocked(webSocket)
                    }
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (!isCurrent()) return
                    lastMessageAt = System.currentTimeMillis()
                    handleMessage(text)
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    Log.d(TAG, "WebSocket closing: $code / $reason")
                    webSocket.close(1000, null)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    Log.d(TAG, "WebSocket closed: $code / $reason")
                    if (isCurrent()) handleDisconnect()
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    Log.e(TAG, "WebSocket failure: ${t.message}")
                    if (isCurrent()) {
                        if (isRegionBlock(response?.code)) {
                            // Stop infinite 451 reconnect storm until network changes or user explicitly reconnects
                            synchronized(lock) {
                                _regionBlocked.value = true
                                cancelReconnectJobLocked()
                                _connectionState.value = ConnectionState.DISCONNECTED
                                detachWebSocketLocked()
                            }
                            return
                        }
                        // 429/418 on the handshake: too many connections from this IP; wait as long as Binance asks
                        handleDisconnect(minDelayMs = RateLimitGate.retryAfterMs(response?.code, response?.header("Retry-After")))
                    }
                }
            })
        }
        closeQuietly(oldWs)
    }

    /** [silent]: the watchdog gave up on a socket that is open but says nothing; it is dropped now, so a late failure
     *  of that socket cannot push the scheduled reconnect back. */
    private fun handleDisconnect(silent: Boolean = false, minDelayMs: Long = 0L) {
        var stale: WebSocket? = null
        synchronized(lock) {
            reconnectAttempt = Reconnect.attemptAfterDrop(reconnectAttempt, openedAt, System.currentTimeMillis())
            openedAt = 0L
            if (silent) stale = detachWebSocketLocked()
            if (!isPaused) {
                _connectionState.value = ConnectionState.RECONNECTING
                scheduleReconnectLocked(minDelayMs)
            } else {
                _connectionState.value = ConnectionState.DISCONNECTED
            }
        }
        closeQuietly(stale)
    }

    private fun scheduleReconnectLocked(minDelayMs: Long) {
        cancelReconnectJobLocked()
        reconnectJob = scope.launch {
            val baseDelay = calculateBackoff(reconnectAttempt)
            val jitter = Random.nextLong(0, 500)
            val totalDelay = maxOf(baseDelay + jitter, minDelayMs)
            Log.d(TAG, "Reconnecting in ${totalDelay}ms (attempt $reconnectAttempt)")
            delay(totalDelay)
            reconnectAttempt++
            if (isActive) {
                initiateConnection(force = true)
            }
        }
    }

    fun calculateBackoff(attempt: Int): Long = Reconnect.delayMs(attempt)

    private fun cancelReconnectJobLocked() {
        reconnectJob?.cancel()
        reconnectJob = null
    }

    // Every subscribed coin sends a mini-ticker each second, so a long silence means the socket is dead even though it
    // looks open (half-open TCP after a network switch, a dropped subscription): replace it instead of showing
    // frozen prices as live.
    @Volatile
    private var lastMessageAt = 0L
    // when the watchdog last asked the silent socket to answer (0: not since it opened)
    private var probeAt = 0L
    private var watchdogJob: Job? = null

    /** Subscribes everything the socket should carry: every coin's streams and the mini chart's. */
    private fun subscribeAllLocked(ws: WebSocket) {
        val symbols = activeSymbols.toList()
        if (symbols.isNotEmpty()) ws.send(buildSubscriptionPayload("SUBSCRIBE", symbols, requestId.getAndIncrement()))
        val extra = extraStream
        if (extra != null && symbols.none { priceStream(it) == extra }) {
            ws.send(JSONObject().put("method", "SUBSCRIBE").put("params", JSONArray(listOf(extra))).put("id", requestId.getAndIncrement()).toString())
        }
    }

    private fun startWatchdogLocked(generation: Int) {
        watchdogJob?.cancel()
        watchdogJob = scope.launch {
            while (isActive && generation == socketGeneration.get()) {
                delay(WATCHDOG_CHECK_MS)
                if (generation != socketGeneration.get()) break
                val step = synchronized(lock) {
                    if (activeSymbols.isEmpty() || isPaused || generation != socketGeneration.get()) Silence.NONE
                    else silenceStep(System.currentTimeMillis(), lastMessageAt, probeAt).also { st ->
                        if (st == Silence.PROBE) {
                            probeAt = System.currentTimeMillis()
                            webSocket?.let { subscribeAllLocked(it) }
                        }
                    }
                }
                if (step == Silence.RECONNECT) {
                    Log.w(TAG, "No answer from Binance: reconnecting with backoff")
                    handleDisconnect(silent = true)
                    break
                }
            }
        }
    }

    /** Replaces the socket right away (keeps the subscriptions). Ignored while paused or disconnected on purpose. */
    override fun reconnectNow() {
        synchronized(lock) {
            if (isPaused || activeSymbols.isEmpty()) return
            cancelReconnectJobLocked()
            reconnectAttempt = 0
        }
        initiateConnection(force = true)
    }

    private fun detachWebSocketLocked(): WebSocket? {
        socketGeneration.incrementAndGet()
        openedAt = 0L
        watchdogJob?.cancel()
        watchdogJob = null
        val old = webSocket
        webSocket = null
        return old
    }

    private fun closeQuietly(ws: WebSocket?) {
        try {
            ws?.close(1000, "Normal closure")
        } catch (_: Exception) {}
    }

    // Price source, chosen from the floating window's refresh interval (RefreshInterval.priceFeed). Every trade
    // (aggTrade) arrives as its own message: a handful per second when the market is calm, dozens to hundreds when it
    // moves. The 1m candle stream carries the latest price at most every 250 ms whatever the activity. The mini ticker,
    // subscribed anyway for the 24 h open, also carries the latest price ("c") every 500 ms; for an interval of half a
    // second or more it is the only stream, which removes up to 4 of every 6 messages per coin with nothing visible lost.
    @Volatile
    var priceFeed = RefreshInterval.Feed.CANDLE
        private set

    private fun priceStream(symbol: String): String? = priceStreamOf(priceFeed, symbol)

    /**
     * Swaps the price streams on the open socket (each coin's mini ticker stays). It used to close the socket and open a
     * new one, a TLS handshake and a moment without prices for every change of the refresh interval that crossed a
     * feed. A socket that is not open yet subscribes with the new feed when it opens.
     */
    fun setPriceFeed(feed: RefreshInterval.Feed) {
        synchronized(lock) {
            val old = priceFeed
            if (feed == old) return
            priceFeed = feed
            val ws = webSocket ?: return
            if (_connectionState.value != ConnectionState.CONNECTED) return
            val (drop, add) = feedSwap(activeSymbols, old, feed, extraStream)
            if (drop.isNotEmpty()) ws.send(JSONObject().put("method", "UNSUBSCRIBE").put("params", JSONArray(drop)).put("id", requestId.getAndIncrement()).toString())
            if (add.isNotEmpty()) ws.send(JSONObject().put("method", "SUBSCRIBE").put("params", JSONArray(add)).put("id", requestId.getAndIncrement()).toString())
        }
    }

    fun buildSubscriptionPayload(method: String, symbols: List<String>, id: Int): String {
        val json = JSONObject()
        json.put("method", method)
        val params = JSONArray()
        for (symbol in symbols) {
            priceStream(symbol)?.let { params.put(it) }
            // every 500 ms with the rolling 24 h open (live 24 h change) and, in TICKER mode, the price itself
            params.put("${symbol.lowercase()}@miniTicker")
        }
        json.put("params", params)
        json.put("id", id)
        return json.toString()
    }

    private fun sendSubscriptionCommand(method: String, symbols: List<String>) {
        if (symbols.isEmpty()) return
        val ws = webSocket ?: return
        val id = requestId.getAndIncrement()
        val payload = buildSubscriptionPayload(method, symbols, id)
        Log.d(TAG, "Sending WS command: $payload")
        ws.send(payload)
    }

    fun parseAggTrade(text: String): AggTradeEvent? {
        return try {
            val json = JSONObject(text)
            val targetJson = if (json.has("data") && json.optJSONObject("data") != null) {
                json.getJSONObject("data")
            } else {
                json
            }
            val eventType = targetJson.optString("e", "")
            if (eventType == "aggTrade") {
                val symbol = targetJson.getString("s")
                val price = targetJson.getString("p")
                val eventTime = targetJson.optLong("E", 0L)
                val tradeTime = targetJson.optLong("T", 0L)
                AggTradeEvent(
                    eventType = eventType,
                    eventTime = eventTime,
                    symbol = symbol,
                    price = price,
                    tradeTime = tradeTime
                )
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    fun parseDayTicker(text: String): DayTickerEvent? {
        return try {
            val json = JSONObject(text)
            val data = json.optJSONObject("data") ?: json
            if (data.optString("e", "") != "24hrMiniTicker") return null
            DayTickerEvent(symbol = data.getString("s"), open = data.getString("o"), close = data.optString("c").ifEmpty { null })
        } catch (_: Exception) {
            null
        }
    }

    fun parseKline(text: String): KlineEvent? {
        return try {
            val json = JSONObject(text)
            val data = json.optJSONObject("data") ?: json
            if (data.optString("e", "") != "kline") return null
            val k = data.getJSONObject("k")
            KlineEvent(
                symbol = k.getString("s"),
                interval = k.getString("i"),
                closeText = k.getString("c"),
                item = KlineItem(
                    openTime = k.getLong("t"),
                    open = k.getString("o").toFloat(),
                    high = k.getString("h").toFloat(),
                    low = k.getString("l").toFloat(),
                    close = k.getString("c").toFloat(),
                    volume = k.getString("v").toFloat()
                )
            )
        } catch (_: Exception) {
            null
        }
    }

    internal fun handleMessage(text: String) {          // internal for tests
        if (text.contains("\"e\":\"kline\"")) {
            // Only the open mini chart's own stream needs the whole candle. With a mini chart open in CANDLE mode,
            // every coin's 1 m candles (four a second each) used to be parsed whole and handed to the floating window,
            // one main-thread post each, to be dropped there as another coin's.
            val extra = synchronized(lock) { extraStream }
            val needFullKline = extra != null && (JsonText.string(text, "stream")?.let { it == extra } ?: true)
            val candlePrices = priceFeed == RefreshInterval.Feed.CANDLE
            if (!needFullKline && candlePrices) {
                val sym = JsonText.string(text, "s")
                val kPos = text.indexOf("\"k\":")
                val iv = if (kPos >= 0) JsonText.string(text, "i", kPos) else null
                val close = if (kPos >= 0) JsonText.string(text, "c", kPos) else null
                if (sym != null && iv == "1m" && !close.isNullOrEmpty()) {
                    val now = System.currentTimeMillis()
                    _tradeEvents.tryEmit(AggTradeEvent("kline", now, sym.uppercase(), close, now))
                    return
                }
            }
            val k = parseKline(text) ?: return
            _klineEvents.tryEmit(k)
            // the mini chart's own candles carry prices only in CANDLE mode, so one source never races another
            if (candlePrices && k.interval == "1m" && k.closeText.isNotEmpty()) {
                val now = System.currentTimeMillis()
                _tradeEvents.tryEmit(AggTradeEvent("kline", now, k.symbol, k.closeText, now))
            }
            return
        }
        // cheap pre-check instead of parsing every message twice
        if (text.contains("\"24hrMiniTicker\"")) {
            // read the three fields straight from the text (twice a second per coin; no JSONObject)
            val sym = JsonText.string(text, "s")
            val open = JsonText.string(text, "o")
            val day = if (sym != null && !open.isNullOrEmpty()) DayTickerEvent(sym, open, JsonText.string(text, "c"))
                else parseDayTicker(text) ?: return
            _dayEvents.tryEmit(day)
            if (priceFeed == RefreshInterval.Feed.TICKER && !day.close.isNullOrEmpty()) {
                val now = System.currentTimeMillis()
                _tradeEvents.tryEmit(AggTradeEvent("ticker", now, day.symbol.uppercase(), day.close, now))
            }
            return
        }
        val event = fastAggTrade(text) ?: parseAggTrade(text)
        if (event != null) {
            _tradeEvents.tryEmit(event)
        }
    }

    suspend fun fetchExchangeInfo(): List<SymbolInfo> = withContext(Dispatchers.IO) {
        get(EXCHANGE_INFO_URL).use { response ->
            if (!response.isSuccessful) {
                throw Exception("Failed to fetch exchangeInfo: HTTP ${response.code}")
            }
            val body = response.body?.string() ?: throw Exception("Empty body")
            parseExchangeInfo(body)
        }
    }

    fun parseExchangeInfo(jsonStr: String): List<SymbolInfo> {
        val root = JSONObject(jsonStr)
        val symbolsArray = root.getJSONArray("symbols")
        val result = mutableListOf<SymbolInfo>()

        for (i in 0 until symbolsArray.length()) {
            val symObj = symbolsArray.getJSONObject(i)
            val contractType = symObj.optString("contractType", "")
            val quoteAsset = symObj.optString("quoteAsset", "")
            val status = symObj.optString("status", "")

            // USDT perpetuals that trade. Stocks, ETFs and commodities (TSLAUSDT, SOXLUSDT, XAUUSDT) are perpetuals of
            // their own contract type, TRADIFI_PERPETUAL.
            if ((contractType == "PERPETUAL" || contractType == "TRADIFI_PERPETUAL") && quoteAsset == "USDT" && status == "TRADING") {
                val symbol = symObj.getString("symbol")
                val pair = symObj.optString("pair", symbol)
                val baseAsset = symObj.optString("baseAsset", "")
                val pricePrecision = symObj.optInt("pricePrecision", 2)

                var tickSize = "0.01"
                val filtersArray = symObj.optJSONArray("filters")
                if (filtersArray != null) {
                    for (f in 0 until filtersArray.length()) {
                        val filter = filtersArray.getJSONObject(f)
                        if (filter.optString("filterType") == "PRICE_FILTER") {
                            tickSize = filter.optString("tickSize", "0.01")
                            break
                        }
                    }
                }

                result.add(
                    SymbolInfo(
                        symbol = symbol,
                        pair = pair,
                        baseAsset = baseAsset,
                        quoteAsset = quoteAsset,
                        tickSize = tickSize,
                        pricePrecision = pricePrecision,
                        group = groupOf(contractType, symObj.optString("underlyingType", ""))
                    )
                )
            }
        }
        return result
    }

    suspend fun fetchKlines(
        symbol: String,
        interval: String = "15m",
        limit: Int = 30
    ): List<KlineItem> = withContext(Dispatchers.IO) {
        get("https://fapi.binance.com/fapi/v1/klines?symbol=${symbol.uppercase()}&interval=$interval&limit=$limit").use { response ->
            if (!response.isSuccessful) {
                throw Exception("Failed to fetch klines: HTTP ${response.code}")
            }
            val body = response.body?.string() ?: throw Exception("Empty klines response")
            parseKlines(body)
        }
    }

    fun parseKlines(jsonStr: String): List<KlineItem> {
        val root = JSONArray(jsonStr)
        val list = ArrayList<KlineItem>(root.length())
        for (i in 0 until root.length()) {
            val item = root.getJSONArray(i)
            list.add(
                KlineItem(
                    openTime = item.getLong(0),
                    open = item.getString(1).toFloatOrNull() ?: 0f,
                    high = item.getString(2).toFloatOrNull() ?: 0f,
                    low = item.getString(3).toFloatOrNull() ?: 0f,
                    close = item.getString(4).toFloatOrNull() ?: 0f,
                    volume = item.getString(5).toFloatOrNull() ?: 0f
                )
            )
        }
        return list
    }

    // The last every-contract answer (market list, home radar) as 24 h stats, so rows asked for right after it (the home
    // watchlist, the chart's stats) need no request of their own.
    internal val dayStats = Expiring<Map<String, Ticker24h>>(DAY_STATS_MAX_AGE_MS)

    suspend fun fetch24hTicker(symbol: String): Ticker24h? = withContext(Dispatchers.IO) {
        dayStats.get()?.get(symbol.uppercase())?.let { return@withContext it }
        try {
            get("https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${symbol.uppercase()}").use { response ->
                if (!response.isSuccessful) return@withContext null
                val body = response.body?.string() ?: return@withContext null
                parse24hTicker(body)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "Failed to fetch 24h ticker for $symbol: ${e.message}")
            null
        }
    }

    /** Every contract's 24 h price change and turnover in one request (the market list). */
    suspend fun fetchAllTickers(): List<MarketTicker> = withContext(Dispatchers.IO) {
        get("https://fapi.binance.com/fapi/v1/ticker/24hr").use { response ->
            if (!response.isSuccessful) throw Exception("Failed to fetch tickers: HTTP ${response.code}")
            val arr = JSONArray(response.body?.string() ?: throw Exception("Empty body"))
            parseAllDayStats(arr).takeIf { it.isNotEmpty() }?.let { dayStats.put(it) }
            parseAllTickers(arr)
        }
    }

    fun parseAllTickers(jsonStr: String): List<MarketTicker> = parseAllTickers(JSONArray(jsonStr))

    fun parseAllTickers(arr: JSONArray): List<MarketTicker> {
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val price = o.optString("lastPrice").toDoubleOrNull() ?: return@mapNotNull null
            MarketTicker(
                symbol = o.optString("symbol"),
                price = price,
                changePercent = o.optString("priceChangePercent").toDoubleOrNull(),
                quoteVolume = o.optString("quoteVolume").toDoubleOrNull() ?: 0.0
            )
        }
    }

    /** The every-contract answer as the same 24 h stats a one-contract request gives, by symbol. */
    fun parseAllDayStats(arr: JSONArray): Map<String, Ticker24h> {
        val out = HashMap<String, Ticker24h>(arr.length() * 2)
        for (i in 0 until arr.length()) {
            val t = parse24hTicker(arr.optJSONObject(i) ?: continue) ?: continue
            out[t.symbol.uppercase()] = t
        }
        return out
    }

    /** Every contract's current funding rate (in %, e.g. 0.01 = 0.01%) in one request, for the home market radar. */
    suspend fun fetchAllFundingRates(): Map<String, Double> = withContext(Dispatchers.IO) {
        get("https://fapi.binance.com/fapi/v1/premiumIndex").use { response ->
            if (!response.isSuccessful) throw Exception("Failed to fetch premiumIndex: HTTP ${response.code}")
            parseAllFundingRates(response.body?.string() ?: throw Exception("Empty body"))
        }
    }

    fun parseAllFundingRates(jsonStr: String): Map<String, Double> {
        val arr = JSONArray(jsonStr)
        val out = HashMap<String, Double>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val sym = o.optString("symbol")
            val rate = o.optString("lastFundingRate").toDoubleOrNull() ?: continue
            if (sym.isNotEmpty()) out[sym] = rate * 100.0
        }
        return out
    }

    fun parse24hTicker(jsonStr: String): Ticker24h? =
        runCatching { JSONObject(jsonStr) }.getOrNull()?.let { parse24hTicker(it) }

    fun parse24hTicker(obj: JSONObject): Ticker24h? {
        return try {
            val symbol = obj.getString("symbol")
            val priceChange = obj.optString("priceChange", "0").toFloatOrNull() ?: 0f
            val priceChangePercent = obj.optString("priceChangePercent", "0").toFloatOrNull() ?: 0f
            val highPrice = obj.optString("highPrice", "0").toFloatOrNull() ?: 0f
            val lowPrice = obj.optString("lowPrice", "0").toFloatOrNull() ?: 0f
            val volume = obj.optString("volume", "0").toFloatOrNull() ?: 0f
            val quoteVolume = obj.optString("quoteVolume", "0").toFloatOrNull() ?: 0f
            Ticker24h(
                symbol = symbol,
                priceChange = priceChange,
                priceChangePercent = priceChangePercent,
                highPrice = highPrice,
                lowPrice = lowPrice,
                volume = volume,
                quoteVolume = quoteVolume
            )
        } catch (_: Exception) {
            null
        }
    }

    suspend fun fetchFundingInfo(symbol: String): FundingInfo? = withContext(Dispatchers.IO) {
        try {
            get("https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol.uppercase()}").use { response ->
                if (!response.isSuccessful) return@withContext null
                val body = response.body?.string() ?: return@withContext null
                parseFundingInfo(body, System.currentTimeMillis(), response.headers.getDate("Date")?.time)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "Failed to fetch funding info for $symbol: ${e.message}")
            null
        }
    }

    /**
     * [phoneNow]: when the answer arrived on the phone's clock; [dateHeader]: the answer's Date header. Binance's
     * nextFundingTime is on Binance's clock and the chart counts down to it with the phone's, so a phone clock a few
     * minutes off showed the countdown that many minutes off (and 00:00:00 while the settlement was still ahead). It is
     * moved onto the phone's clock here, by the offset the answer's own time ("time", else the Date header) shows.
     */
    fun parseFundingInfo(jsonStr: String, phoneNow: Long = System.currentTimeMillis(), dateHeader: Long? = null): FundingInfo? {
        return try {
            val obj = JSONObject(jsonStr)
            val symbol = obj.getString("symbol")
            val fundingRate = obj.optString("lastFundingRate", "0").toFloatOrNull() ?: 0f
            val serverNow = obj.optLong("time", 0L).takeIf { it > 0L } ?: dateHeader
            val nextFundingTime = onPhoneClock(obj.optLong("nextFundingTime", 0L), serverNow, phoneNow)
            val markPrice = obj.optString("markPrice", "0").toFloatOrNull() ?: 0f
            val indexPrice = obj.optString("indexPrice", "0").toFloatOrNull() ?: 0f
            FundingInfo(
                symbol = symbol,
                fundingRate = fundingRate,
                nextFundingTime = nextFundingTime,
                markPrice = markPrice,
                indexPrice = indexPrice
            )
        } catch (_: Exception) {
            null
        }
    }
}
