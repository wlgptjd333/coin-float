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

        private const val ANSWER_WAIT_MS = 3_000L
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
         * Every stream the socket should carry: each coin's price stream ([priceStreamOf]) and mini ticker (every 500 ms
         * with the rolling 24 h open and, in TICKER mode, the price itself), then the open mini chart's [extra] stream.
         */
        fun streamsFor(symbols: Collection<String>, feed: RefreshInterval.Feed, extra: String?): Set<String> {
            val out = LinkedHashSet<String>(symbols.size * 2 + 1)
            for (symbol in symbols) {
                priceStreamOf(feed, symbol)?.let { out.add(it) }
                out.add("${symbol.lowercase()}@miniTicker")
            }
            extra?.let { out.add(it) }
            return out
        }

        /** The streams to drop and to add when the socket carries [sent] and should carry [wanted]. */
        fun subscriptionDelta(sent: Set<String>, wanted: Set<String>): Pair<List<String>, List<String>> =
            sent.filter { it !in wanted } to wanted.filter { it !in sent }

        /**
         * The messages that make a socket carrying [sent] carry [wanted], asking for every wanted stream again (the
         * silence probe, see [silenceStep]; on a new socket [sent] is empty). A probe that came while a change waited for
         * its turn ([SEND_GAP_MS]) used to mark everything as sent without the change's UNSUBSCRIBE, so a coin left behind
         * (its trades, up to hundreds of messages a second) kept streaming until the next reconnect.
         */
        fun resubscribePayloads(sent: Set<String>, wanted: Set<String>, nextId: () -> Int): List<String> {
            val out = ArrayList<String>(2)
            val drop = sent.filter { it !in wanted }
            if (drop.isNotEmpty()) out.add(streamsPayload("UNSUBSCRIBE", drop, nextId()))
            if (wanted.isNotEmpty()) out.add(streamsPayload("SUBSCRIBE", wanted, nextId()))
            return out
        }

        fun streamsPayload(method: String, streams: Collection<String>, id: Int): String =
            JSONObject().put("method", method).put("params", JSONArray(streams)).put("id", id).toString()

        /**
         * Binance closes a socket that sends it more than 10 messages a second (requests, pongs and pings alike). Each
         * change of what is streamed was sent at once, up to two messages per change: flicking through the chart's coins
         * (an UNSUBSCRIBE and a SUBSCRIBE each), the mini chart's interval and the feed changing together could pass that
         * and lose the socket (a reconnect, a TLS handshake and seconds without prices). Changes are now sent at most every
         * [SEND_GAP_MS], the ones in between gathered into that one send (at most 8 messages a second).
         */
        const val SEND_GAP_MS = 250L

        /** How long a change made at [now] waits when the last send went out at [lastSendAt] (none: 0). */
        fun sendDelayMs(now: Long, lastSendAt: Long): Long = (lastSendAt + SEND_GAP_MS - now).coerceIn(0L, SEND_GAP_MS)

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

        /** Binance's clock minus the phone's, from the last REST answer's Date header (0 within its 1 s resolution). */
        @Volatile
        var clockOffsetMs = 0L
            private set

        fun noteServerDate(serverMs: Long?, phoneMs: Long) {
            clockOffsetMs = HyperliquidClient.clockOffset(serverMs, phoneMs, clockOffsetMs)
        }

        /**
         * Binance's answer for a contract it does not have (delisted, or settled): HTTP 400 with error code -1121
         * ("Invalid symbol."). A coin delisted while on the watchlist was asked for its candles and 24 h stats again on
         * every visit to the home screen, every edit of the list and every 5 minutes, refused each time; it is now left
         * alone for [REFUSED_RETRY_MS]. Only this answer counts: a network failure, 5xx, 429/418 or 451 says nothing about
         * the coin.
         */
        fun isUnknownSymbol(code: Int, body: String?): Boolean = code == 400 && body != null && body.contains("-1121")

        const val REFUSED_RETRY_MS = 10 * 60_000L

        /** A price and the 24 h open it is measured against, as the exchange wrote them. */
        data class PriceNow(val price: String, val open: String)

        /** The price and 24 h open in a ticker/24hr answer, null when it holds none. */
        fun priceNowOf(body: String?): PriceNow? = runCatching {
            val o = JSONObject(body.orEmpty())
            PriceNow(o.getString("lastPrice"), o.getString("openPrice"))
        }.getOrNull()?.takeIf { (it.price.toBigDecimalOrNull()?.signum() ?: 0) > 0 && it.open.toBigDecimalOrNull() != null }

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

    // The socket's client. Built on first use, not when the repository is created in Application.onCreate on the main
    // thread (every process start, alarm wakeups included).
    internal val httpClient by lazy {
        HttpClients.shared.newBuilder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
    }

    /**
     * REST calls go through their own client: the socket's one pings every 20 s, and OkHttp pings an HTTP/2 connection
     * with that interval for as long as it stays in the pool (5 minutes after the last call), so each refresh of the home
     * screen or the market list kept the radio waking every 20 s for 5 minutes with nothing to fetch. It also limits the
     * whole call ([HttpClients.REST_CALL_LIMIT_MS]).
     */
    internal val restHttp by lazy {
        HttpClients.restClient(HttpClients.shared.newBuilder().readTimeout(10, TimeUnit.SECONDS).build())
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

    internal fun noteHttp(code: Int) {                  // internal for tests
        if (isRegionBlock(code)) _regionBlocked.value = true
        else if (code in 200..299) {
            _regionBlocked.value = false
            // Binance answers this network again (a VPN came up): the socket the refusal held closed opens now, instead of
            // the prices staying empty without the notice until the app came back to the front
            if (regionHold) retryAfterRegionBlock()
        }
    }

    // contracts Binance just said it does not have (see [isUnknownSymbol])
    internal val unknownSymbols = RecentFailures(REFUSED_RETRY_MS)

    /** Notes a failed answer about [symbol]: remembered when it says the contract does not exist. */
    private fun noteRefusal(symbol: String, response: Response) {
        val body = runCatching { response.peekBody(512).string() }.getOrNull()
        if (isUnknownSymbol(response.code, body)) unknownSymbols.failed(symbol.uppercase())
    }

    /** One REST GET to fapi. Fails at once while Binance asked to wait (429/418); every answer is noted. */
    private suspend fun get(url: String): Response {
        HttpClients.binanceRest.check()
        val response = try {
            restHttp.newCall(Request.Builder().url(url).get().build()).await()
        } catch (e: java.io.IOException) {
            HttpClients.noteFailure(e)
            throw e
        }
        noteServerDate(response.headers.getDate("Date")?.time, System.currentTimeMillis())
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
        synchronized(lock) {
            if (extraStream == stream) return
            extraStream = stream
            requestSyncLocked()
        }
    }

    // What the open socket was asked to carry (empty while none is open), when that was last sent, and the send waiting
    // for its turn (see [SEND_GAP_MS]). Guarded by [lock].
    private val sentStreams = LinkedHashSet<String>()
    private var lastSendAt = 0L
    private var syncJob: Job? = null

    private fun wantedStreamsLocked(): Set<String> = streamsFor(activeSymbols, priceFeed, extraStream)

    /** Sends what changed in the streams wanted, now or (another send went out under [SEND_GAP_MS] ago) a little later. */
    private fun requestSyncLocked() {
        if (webSocket == null || _connectionState.value != ConnectionState.CONNECTED) return  // onOpen subscribes it all
        if (syncJob?.isActive == true) return                // the waiting send reads the latest state
        val wait = sendDelayMs(System.currentTimeMillis(), lastSendAt)
        if (wait == 0L) {
            syncStreamsLocked()
            return
        }
        val generation = socketGeneration.get()
        syncJob = scope.launch {
            delay(wait)
            synchronized(lock) {
                if (generation == socketGeneration.get()) {
                    syncJob = null
                    syncStreamsLocked()
                }
            }
        }
    }

    private fun syncStreamsLocked() {
        val ws = webSocket ?: return
        if (_connectionState.value != ConnectionState.CONNECTED) return
        val wanted = wantedStreamsLocked()
        val (drop, add) = subscriptionDelta(sentStreams, wanted)
        if (drop.isEmpty() && add.isEmpty()) return
        // send only queues: under the lock, so the next change cannot slip in between and leave a stream behind
        if (drop.isNotEmpty()) ws.send(streamsPayload("UNSUBSCRIBE", drop, requestId.getAndIncrement()))
        if (add.isNotEmpty()) ws.send(streamsPayload("SUBSCRIBE", add, requestId.getAndIncrement()))
        sentStreams.clear()
        sentStreams.addAll(wanted)
        lastSendAt = System.currentTimeMillis()
        expectAnswerLocked()
    }

    // A socket can be dead without either side knowing (the phone slept, a router forgot it). The server answers every
    // subscription at once, so a change nobody answers shows it: the socket is replaced then. The silence check takes 25 s
    // or more, and until then a coin just opened on a screen had no price.
    private var answerJob: Job? = null

    private fun expectAnswerLocked() {
        if (answerJob?.isActive == true) return
        val generation = socketGeneration.get()
        val sentAt = System.currentTimeMillis()
        answerJob = scope.launch {
            delay(ANSWER_WAIT_MS)
            if (generation != socketGeneration.get() || lastMessageAt >= sentAt) return@launch
            Log.w(TAG, "A subscription was not answered: replacing the socket")
            reconnectNow()
        }
    }

    private val activeSymbols = mutableSetOf<String>()
    private val lock = Any()

    private var reconnectJob: Job? = null

    @Volatile
    private var reconnectAttempt = 0
    // when the live socket opened (0 while none is open): only a socket that stayed up resets the backoff
    private var openedAt = 0L
    private var isPaused = false
    // no socket is opened or retried while [NetworkGate.offline]; set when one was wanted then. Guarded by [lock].
    private var waitingForNetwork = false

    /** Whether the feed waits for a network instead of retrying (tests). */
    internal val waitsForNetwork: Boolean get() = synchronized(lock) { waitingForNetwork }

    // Binance refused the socket's handshake with 451 (see [isRegionBlock]); no new socket is opened until something that
    // can change the answer happens: another network ([reconnectNow]) or the app coming back to the front
    // ([retryAfterRegionBlock]). Guarded by [lock].
    @Volatile
    private var regionHold = false

    /** Whether a refused handshake holds the socket closed (tests). */
    internal val heldByRegion: Boolean get() = synchronized(lock) { regionHold }

    /**
     * Every change of screen or coin list asks for the socket again ([MarketDataRepository] connects a feed that is
     * disconnected). After a 451 that was a new TLS handshake refused the same way each time, for nothing; while the
     * hold is on, the coins are only noted and the region notice stays.
     */
    override fun connect(symbols: List<String>) {
        synchronized(lock) {
            isPaused = false
            activeSymbols.clear()
            activeSymbols.addAll(symbols.map { it.uppercase() })
            reconnectAttempt = 0
            cancelReconnectJobLocked()
            if (regionHold) {
                _connectionState.value = ConnectionState.DISCONNECTED
                return
            }
        }
        initiateConnection()
    }

    /** The app came back to the front: a handshake Binance refused for the region is tried once more (if one is wanted). */
    fun retryAfterRegionBlock() {
        synchronized(lock) {
            if (!regionHold) return
            regionHold = false
            if (isPaused || activeSymbols.isEmpty()) return
            reconnectAttempt = 0
        }
        initiateConnection(force = true)
    }

    override fun pause() {
        val oldWs: WebSocket?
        synchronized(lock) {
            isPaused = true
            waitingForNetwork = false
            cancelReconnectJobLocked()
            _connectionState.value = ConnectionState.DISCONNECTED
            oldWs = detachWebSocketLocked()
        }
        closeQuietly(oldWs)
        Log.d(TAG, "BinanceFuturesClient paused (screen off/conserving battery)")
    }

    override fun updateSubscriptions(newSymbols: List<String>) {
        val uppercaseNew = newSymbols.map { it.uppercase() }.toSet()
        synchronized(lock) {
            if (uppercaseNew == activeSymbols) return
            activeSymbols.clear()
            activeSymbols.addAll(uppercaseNew)
            requestSyncLocked()
        }
    }

    // Opens a socket (tests swap in a fake).
    internal var openSocket: (Request, WebSocketListener) -> WebSocket = { request, listener ->
        SocketRace.open(scope, listener) { i, l -> (if (i == 1) alternateClient else httpClient).newWebSocket(request, l) }
    }
    private val alternateClient by lazy { httpClient.newBuilder().dns(AlternateDns).build() }

    /** Whether the silence watchdog is running (tests). */
    internal val watchdogRunning: Boolean get() = synchronized(lock) { watchdogJob?.isActive == true }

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
            waitingForNetwork = NetworkGate.offline
            if (waitingForNetwork) return@synchronized      // [resumeAfterNetwork] opens it when a network comes up
            val generation = socketGeneration.get()
            fun isCurrent() = generation == socketGeneration.get()

            Log.d(TAG, "Initiating WebSocket connection to $WS_URL")
            webSocket = openSocket(request, object : WebSocketListener() {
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
                    if (isCurrent()) handleDisconnect(generation)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    Log.e(TAG, "WebSocket failure: ${t.message}")
                    if (isCurrent()) {
                        if (isRegionBlock(response?.code)) {
                            // no reconnect, and no new socket for the next screen change either (see [regionHold])
                            synchronized(lock) {
                                if (!isCurrent()) return
                                _regionBlocked.value = true
                                regionHold = true
                                cancelReconnectJobLocked()
                                _connectionState.value = ConnectionState.DISCONNECTED
                                detachWebSocketLocked()
                            }
                            return
                        }
                        // 429/418 on the handshake: too many connections from this IP; wait as long as Binance asks
                        handleDisconnect(generation, minDelayMs = RateLimitGate.retryAfterMs(response?.code, response?.header("Retry-After")))
                    }
                }
            })
            if (isCurrent()) startOpenTimerLocked(generation)
        }
        closeQuietly(oldWs)
    }

    /**
     * [silent]: the watchdog gave up on a socket that is open but says nothing. Either way the socket is dropped now, so
     * a late failure of it cannot push the scheduled reconnect back. A socket that failed or closed used to stay attached
     * with its watchdog running until the reconnect: every 5 s it checked the dead socket, after 15 s re-sent the
     * subscriptions into it, and after 25 s gave up on it as silent, which put the reconnect off by a whole backoff step
     * again (a 30 s wait became about a minute while the connection kept failing).
     */
    private fun handleDisconnect(expectedGeneration: Int, silent: Boolean = false, minDelayMs: Long = 0L) {
        val stale: WebSocket?
        synchronized(lock) {
            if (expectedGeneration != socketGeneration.get()) return
            reconnectAttempt = if (silent) Reconnect.attemptAfterSilence(reconnectAttempt, openedAt, lastMessageAt)
            else Reconnect.attemptAfterDrop(reconnectAttempt, openedAt, System.currentTimeMillis())
            openedAt = 0L
            stale = detachWebSocketLocked()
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
        if (NetworkGate.offline) {
            // no network at all: every try would fail; [resumeAfterNetwork] connects when one comes up
            waitingForNetwork = true
            return
        }
        reconnectJob = scope.launch {
            val baseDelay = calculateBackoff(reconnectAttempt)
            val jitter = Random.nextLong(0, 500)
            val totalDelay = maxOf(baseDelay + jitter, minDelayMs)
            Log.d(TAG, "Reconnecting in ${totalDelay}ms (attempt $reconnectAttempt)")
            delay(totalDelay)
            if (isActive) {
                reconnectAttempt++
                initiateConnection(force = true)
            }
        }
    }

    // Gives up on a try that has not opened in time (see [Reconnect.OPEN_LIMIT_MS]); the retry follows after its backoff.
    private var openTimer: Job? = null

    private fun startOpenTimerLocked(generation: Int) {
        openTimer?.cancel()
        openTimer = scope.launch {
            delay(Reconnect.OPEN_LIMIT_MS)
            val hung = synchronized(lock) { webSocket.takeIf { generation == socketGeneration.get() && openedAt == 0L } }
            if (hung != null) {
                Log.w(TAG, "Not open after ${Reconnect.OPEN_LIMIT_MS}ms: trying again")
                handleDisconnect(generation)
                hung.cancel()          // close() alone would let the hung handshake go on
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

    /** Subscribes everything the socket should carry, in one message: every coin's streams and the mini chart's. */
    private fun subscribeAllLocked(ws: WebSocket) {
        val wanted = wantedStreamsLocked()
        resubscribePayloads(sentStreams, wanted) { requestId.getAndIncrement() }.forEach { ws.send(it) }
        sentStreams.clear()
        sentStreams.addAll(wanted)
        lastSendAt = System.currentTimeMillis()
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
                    handleDisconnect(generation, silent = true)
                    break
                }
            }
        }
    }

    /** Replaces the socket right away (keeps the subscriptions). Ignored while paused or disconnected on purpose. */
    override fun reconnectNow() {
        synchronized(lock) {
            regionHold = false                  // another network may be let in
            if (isPaused || activeSymbols.isEmpty()) return
            cancelReconnectJobLocked()
            reconnectAttempt = 0
        }
        initiateConnection(force = true)
    }

    override fun resumeAfterNetwork() {
        synchronized(lock) { if (!waitingForNetwork) return }
        reconnectNow()
    }

    private fun detachWebSocketLocked(): WebSocket? {
        socketGeneration.incrementAndGet()
        openTimer?.cancel()
        openTimer = null
        answerJob?.cancel()
        answerJob = null
        openedAt = 0L
        watchdogJob?.cancel()
        watchdogJob = null
        syncJob?.cancel()
        syncJob = null
        sentStreams.clear()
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

    /**
     * Swaps the price streams on the open socket (each coin's mini ticker stays). It used to close the socket and open a
     * new one, a TLS handshake and a moment without prices for every change of the refresh interval that crossed a
     * feed. A socket that is not open yet subscribes with the new feed when it opens.
     */
    fun setPriceFeed(feed: RefreshInterval.Feed) {
        synchronized(lock) {
            if (feed == priceFeed) return
            priceFeed = feed
            requestSyncLocked()
        }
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
            if (!needFullKline && !candlePrices) return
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
        if (unknownSymbols.blocked(symbol.uppercase())) throw UnknownSymbolException(symbol)
        get("https://fapi.binance.com/fapi/v1/klines?symbol=${symbol.uppercase()}&interval=$interval&limit=$limit").use { response ->
            if (!response.isSuccessful) {
                noteRefusal(symbol, response)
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

    /** The latest price and 24 h open over REST (weight 1), for a screen whose socket does not deliver; null when they did not come. */
    suspend fun fetchPriceNow(symbol: String): PriceNow? = withContext(Dispatchers.IO) {
        if (unknownSymbols.blocked(symbol.uppercase())) return@withContext null
        try {
            get("https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${symbol.uppercase()}").use { response ->
                if (!response.isSuccessful) {
                    noteRefusal(symbol, response)
                    return@withContext null
                }
                priceNowOf(response.body?.string())
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "Failed to fetch the price of $symbol: ${e.message}")
            null
        }
    }

    suspend fun fetch24hTicker(symbol: String): Ticker24h? = withContext(Dispatchers.IO) {
        dayStats.get()?.get(symbol.uppercase())?.let { return@withContext it }
        if (unknownSymbols.blocked(symbol.uppercase())) return@withContext null
        try {
            get("https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${symbol.uppercase()}").use { response ->
                if (!response.isSuccessful) {
                    noteRefusal(symbol, response)
                    return@withContext null
                }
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

    // The every-contract answer (about 300 KB, request weight 40) for both the market list and the home radar: opening the
    // list right after the home screen, or both asking at once, downloaded it twice.
    private val allTickers = SharedFetch<List<MarketTicker>>(DAY_STATS_MAX_AGE_MS, keep = { it.isNotEmpty() })

    /** Every contract's 24 h price change and turnover in one request (the market list, the home radar). */
    suspend fun fetchAllTickers(): List<MarketTicker> = allTickers.get { downloadAllTickers() }

    private suspend fun downloadAllTickers(): List<MarketTicker> = withContext(Dispatchers.IO) {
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
        if (unknownSymbols.blocked(symbol.uppercase())) return@withContext null
        try {
            get("https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol.uppercase()}").use { response ->
                if (!response.isSuccessful) {
                    noteRefusal(symbol, response)
                    return@withContext null
                }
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

/** Binance said lately that it has no such contract (see [BinanceFuturesClient.isUnknownSymbol]); nothing was sent. */
class UnknownSymbolException(symbol: String) : Exception("Unknown symbol $symbol")
