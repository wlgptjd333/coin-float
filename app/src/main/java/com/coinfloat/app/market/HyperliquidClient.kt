package com.coinfloat.app.market

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/**
 * Hyperliquid perpetuals: the main crypto market and the builder-deployed (HIP-3) markets, where stocks, indices and
 * commodities trade ("xyz:TSLA", "xyz:GOLD"). Public API only, no account. Prices come from each coin's asset-context
 * stream (mid price about once a second, plus the price 24 h ago).
 */
class HyperliquidClient(
    private val scope: CoroutineScope
) : PriceFeed {
    companion object {
        private const val TAG = "HyperliquidClient"
        private const val WS_URL = "wss://api.hyperliquid.xyz/ws"
        private const val INFO_URL = "https://api.hyperliquid.xyz/info"

        // The server drops a socket that says nothing for a minute; quiet markets (stocks at night) may send nothing
        // for that long, so the client pings and treats a missing pong as a dead socket.
        private const val PING_MS = 30_000L
        private const val ANSWER_WAIT_MS = 3_000L
        private const val SILENCE_LIMIT_MS = 75_000L
        private const val CTX_MAX_AGE_MS = 15_000L
        // the list of HIP-3 market groups changes rarely (a new deployer now and then)
        private const val DEX_LIST_MAX_AGE_MS = 3_600_000L
        private val JSON_TYPE = "application/json".toMediaType()

        /** Candle intervals Hyperliquid serves. */
        val INTERVALS = setOf("1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "8h", "12h", "1d", "3d", "1w", "1M")

        /** The interval to ask Hyperliquid for: the same one, or the nearest it has (it has no 6 h candles). */
        fun supportedInterval(interval: String): String = when {
            interval in INTERVALS -> interval
            interval == "6h" -> "4h"
            else -> "15m"
        }

        fun intervalMs(interval: String): Long {
            val n = interval.dropLast(1).toLongOrNull() ?: 15L
            return when (interval.last()) {
                'm' -> n * 60_000L
                'h' -> n * 3_600_000L
                'd' -> n * 86_400_000L
                'w' -> n * 7 * 86_400_000L
                'M' -> n * 30 * 86_400_000L
                else -> 15 * 60_000L
            }
        }

        /** A string field that holds a number, as [num] takes it; null when absent, null or not a number. */
        private fun numText(text: String, key: String): String? =
            JsonText.string(text, key)?.takeIf { it.toDoubleOrNull() != null }

        /**
         * A price message (activeAssetCtx) read straight from the text: coin, price (mid, else mark; null when neither)
         * and the price 24 h ago. Each coin sends one about every second, and each used to become a JSON object of a
         * dozen fields (and an array) for three of them. Null for anything else, or a shape it does not expect (the 24 h
         * price missing or not a quoted number), which is then parsed as JSON.
         */
        fun fastCtx(text: String): Triple<String, String?, String>? {
            if (!text.startsWith("{\"channel\":\"activeAssetCtx\"")) return null
            val coin = JsonText.string(text, "coin") ?: return null
            val prev = numText(text, "prevDayPx") ?: return null
            // no mid price is written as null; anything else that is not a quoted number goes to the parser
            val mid = numText(text, "midPx") ?: if (text.contains("\"midPx\":null")) null else return null
            return Triple(coin, mid ?: numText(text, "markPx"), prev)
        }

        /** Price decimals Hyperliquid allows for a perpetual: 6 minus the size decimals. */
        fun tickSizeFor(szDecimals: Int): String {
            val d = (6 - szDecimals).coerceIn(0, 8)
            return if (d == 0) "1" else "0." + "0".repeat(d - 1) + "1"
        }

        /** Coin for a key when the listing is not at hand: "HL-XYZ-TSLA" -> "xyz:TSLA", "HL-BTC" -> "BTC". */
        fun guessCoin(key: String): String {
            val parts = key.uppercase().removePrefix(Exchange.HYPERLIQUID.prefix).split('-')
            return if (parts.size >= 2) parts[0].lowercase() + ":" + parts.drop(1).joinToString("-") else parts[0]
        }

        /** The market group (HIP-3 deployer) a coin belongs to; "" for the main market. */
        fun dexOf(coin: String): String = if (':' in coin) coin.substringBefore(':') else ""

        fun parseMeta(json: String, dexLabel: String): List<SymbolInfo> {
            val universe = JSONObject(json).optJSONArray("universe") ?: return emptyList()
            val out = ArrayList<SymbolInfo>(universe.length())
            for (i in 0 until universe.length()) {
                val a = universe.optJSONObject(i) ?: continue
                if (a.optBoolean("isDelisted", false)) continue
                val coin = a.optString("name").takeIf { it.isNotEmpty() } ?: continue
                val sz = a.optInt("szDecimals", 2)
                out.add(
                    SymbolInfo(
                        symbol = Exchange.hyperliquidKey(coin),
                        pair = coin,
                        baseAsset = coin.substringAfter(':'),
                        quoteAsset = "USD",
                        tickSize = tickSizeFor(sz),
                        pricePrecision = (6 - sz).coerceIn(0, 8),
                        exchange = Exchange.HYPERLIQUID,
                        group = dexLabel
                    )
                )
            }
            return out
        }

        /**
         * The listing from the main market and each HIP-3 group's coins (null where that group's request failed). A
         * failed group used to drop out of the list, which is then saved as fresh for a day: one 429 during the daily
         * refresh left that group's coins unsearchable, without their names or price steps, until the next day. Its coins
         * from [previous] stay instead.
         */
        fun universeOf(main: List<SymbolInfo>, groups: List<Pair<String, List<SymbolInfo>?>>, previous: Collection<SymbolInfo>): List<SymbolInfo> =
            main + groups.flatMap { (name, coins) -> coins ?: previous.filter { it.exchange == Exchange.HYPERLIQUID && dexOf(it.pair) == name } }

        /**
         * The HIP-3 groups (name, full name) of the list in use, for a refresh whose perpDexs request failed: that one
         * failure used to fail the whole listing, the main market included.
         */
        fun groupsIn(previous: Collection<SymbolInfo>): List<Pair<String, String>> =
            previous.asSequence()
                .filter { it.exchange == Exchange.HYPERLIQUID }
                .mapNotNull { s -> dexOf(s.pair).takeIf { it.isNotEmpty() }?.let { it to s.group.ifEmpty { it } } }
                .distinctBy { it.first }
                .toList()

        /** perpDexs as (name, full name) of each HIP-3 market group; the main market (a null entry) is left out. */
        fun parseDexes(json: String): List<Pair<String, String>> {
            val arr = JSONArray(json)
            return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.mapNotNull { d ->
                val name = d.optString("name").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                name to d.optString("fullName", name).ifEmpty { name }
            }
        }

        /** Each coin's asset context in a metaAndAssetCtxs answer, by coin name. */
        fun ctxByCoin(arr: JSONArray): Map<String, JSONObject> {
            val universe = arr.optJSONObject(0)?.optJSONArray("universe") ?: return emptyMap()
            val ctxs = arr.optJSONArray(1) ?: return emptyMap()
            val map = HashMap<String, JSONObject>()
            for (i in 0 until minOf(universe.length(), ctxs.length())) {
                val name = universe.optJSONObject(i)?.optString("name")?.takeIf { it.isNotEmpty() } ?: continue
                ctxs.optJSONObject(i)?.let { map[name] = it }
            }
            return map
        }

        /** metaAndAssetCtxs of one market group as market-list rows (delisted coins left out). */
        fun parseAssetCtxs(json: String): List<MarketTicker> = parseAssetCtxs(JSONArray(json))

        fun parseAssetCtxs(arr: JSONArray): List<MarketTicker> {
            val universe = arr.optJSONObject(0)?.optJSONArray("universe") ?: return emptyList()
            val ctxs = arr.optJSONArray(1) ?: return emptyList()
            val out = ArrayList<MarketTicker>()
            for (i in 0 until minOf(universe.length(), ctxs.length())) {
                val u = universe.optJSONObject(i) ?: continue
                if (u.optBoolean("isDelisted", false)) continue
                val coinName = u.optString("name").takeIf { it.isNotEmpty() } ?: continue
                val c = ctxs.optJSONObject(i) ?: continue
                fun d(key: String) = if (c.isNull(key)) null else c.optString(key).toDoubleOrNull()
                val price = d("midPx") ?: d("markPx") ?: continue
                val prev = d("prevDayPx")
                out.add(
                    MarketTicker(
                        symbol = Exchange.hyperliquidKey(coinName),
                        price = price,
                        changePercent = if (prev != null && prev > 0.0) (price - prev) / prev * 100.0 else null,
                        quoteVolume = d("dayNtlVlm") ?: 0.0
                    )
                )
            }
            return out
        }

        /** candleSnapshot rows as [open time, open, high, low, close, volume]. */
        fun parseCandles(json: String): List<DoubleArray> {
            val a = JSONArray(json)
            val out = ArrayList<DoubleArray>(a.length())
            for (i in 0 until a.length()) {
                val c = a.optJSONObject(i) ?: continue
                val o = c.optString("o").toDoubleOrNull() ?: continue
                val h = c.optString("h").toDoubleOrNull() ?: continue
                val l = c.optString("l").toDoubleOrNull() ?: continue
                val cl = c.optString("c").toDoubleOrNull() ?: continue
                val v = c.optString("v").toDoubleOrNull() ?: 0.0
                out.add(doubleArrayOf(c.optLong("t").toDouble(), o, h, l, cl, v))
            }
            return out.sortedBy { it[0] }
        }

        fun candleSnapshotBody(coin: String, interval: String, startTime: Long, endTime: Long): String =
            JSONObject().put("type", "candleSnapshot").put(
                "req", JSONObject().put("coin", coin).put("interval", interval).put("startTime", startTime).put("endTime", endTime)
            ).toString()

        // whole-call limit: see [HttpClients.REST_CALL_LIMIT_MS] (a group's 24 h stats are fetched under a lock)
        internal val restClient: OkHttpClient
            get() = HttpClients.rest

        /** Hyperliquid's clock minus the phone's, from the last answer's Date header (0 within its 1 s resolution). */
        @Volatile
        var clockOffsetMs = 0L
            private set

        /** The offset an answer dated [serverMs] (whole seconds) and received at [phoneMs] shows; null keeps the last one. */
        fun clockOffset(serverMs: Long?, phoneMs: Long, last: Long): Long {
            serverMs ?: return last
            val d = serverMs - phoneMs
            return if (kotlin.math.abs(d) < 2_000L) 0L else d
        }

        fun noteServerDate(serverMs: Long?, phoneMs: Long) {
            clockOffsetMs = clockOffset(serverMs, phoneMs, clockOffsetMs)
        }

        /**
         * Hyperliquid's next hourly settlement on the phone's clock ([offsetMs]: Hyperliquid's clock minus the phone's).
         * The next hour of the phone's own clock was used: with the phone a few minutes off, the countdown was too.
         */
        fun nextFundingOnPhone(phoneNow: Long, offsetMs: Long): Long {
            val serverNow = phoneNow + offsetMs
            return (serverNow / 3_600_000L + 1) * 3_600_000L - offsetMs
        }

        /**
         * The candleSnapshot window for the newest [limit] candles at [serverNow] (the exchange's time): it ends one
         * candle after now, so a phone clock running slow (taken as now before the offset was known) still gets the
         * forming candle, which a window ending at the phone's now left out until the stream brought it.
         */
        fun candleWindow(serverNow: Long, intervalMs: Long, limit: Int): Pair<Long, Long> =
            (serverNow - intervalMs * limit) to (serverNow + intervalMs)

        /** One info request (cancellable on coroutine timeout). Fails at once while Hyperliquid asked to wait (429). */
        suspend fun post(body: String, http: OkHttpClient = restClient): String {
            HttpClients.hyperliquidRest.check()
            val req = Request.Builder().url(INFO_URL).post(body.toRequestBody(JSON_TYPE)).build()
            val answer = try {
                http.newCall(req).await()
            } catch (e: java.io.IOException) {
                HttpClients.noteFailure(e)
                throw e
            }
            answer.use { r ->
                HttpClients.hyperliquidRest.note(r.code, r.header("Retry-After"))
                noteServerDate(r.headers.getDate("Date")?.time, System.currentTimeMillis())
                if (!r.isSuccessful) throw Exception("Hyperliquid HTTP ${r.code}")
                return r.body?.string() ?: throw Exception("Empty body")
            }
        }
    }

    private val httpClient: OkHttpClient
        get() = restClient

    // The price socket. OkHttp pings it every 20 s and fails it when the pong does not come back, so a socket left
    // half-open by a network change (TCP still "open", nothing arriving) is replaced within about 40 s. Before, only
    // the silence check below noticed, after 75-105 s of frozen prices shown as live; the floating window's network
    // callback does not run while only the app is open. The live alerts' Hyperliquid socket has pinged like this since 1.37.
    internal val socketClient: OkHttpClient by lazy {
        HttpClients.shared.newBuilder().pingInterval(20, java.util.concurrent.TimeUnit.SECONDS).build()
    }

    /** Exact coin name of a key ("HL-KPEPE" -> "kPEPE"), from the loaded listing; set by the repository. */
    var coinOf: (String) -> String? = { null }
    private fun coin(key: String) = coinOf(key) ?: guessCoin(key)

    @Volatile
    private var webSocket: WebSocket? = null
    private val socketGeneration = AtomicInteger(0)

    private val _connectionState = MutableStateFlow(ConnectionState.DISCONNECTED)
    override val connectionState: StateFlow<ConnectionState> = _connectionState.asStateFlow()

    private val _tradeEvents = MutableSharedFlow<AggTradeEvent>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    override val tradeEvents: SharedFlow<AggTradeEvent> = _tradeEvents.asSharedFlow()

    private val _dayEvents = MutableSharedFlow<DayTickerEvent>(extraBufferCapacity = 32, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    override val dayEvents: SharedFlow<DayTickerEvent> = _dayEvents.asSharedFlow()

    private val _klineEvents = MutableSharedFlow<KlineEvent>(extraBufferCapacity = 16, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    override val klineEvents: SharedFlow<KlineEvent> = _klineEvents.asSharedFlow()

    private val lock = Any()
    private val activeSymbols = linkedSetOf<String>()
    private var isPaused = false
    // no socket is opened or retried while [NetworkGate.offline]; set when one was wanted then. Guarded by [lock].
    private var waitingForNetwork = false

    /** Whether the feed waits for a network instead of retrying (tests). */
    internal val waitsForNetwork: Boolean get() = synchronized(lock) { waitingForNetwork }

    // The open mini chart's candles: key, the interval it asked for, the interval Hyperliquid streams.
    private data class CandleStream(val key: String, val interval: String, val hlInterval: String)
    private var candleStream: CandleStream? = null

    private var reconnectJob: Job? = null
    private var pingJob: Job? = null
    @Volatile
    private var reconnectAttempt = 0
    @Volatile
    private var lastMessageAt = 0L
    // when the live socket opened (0 while none is open): only a socket that stayed up resets the backoff
    private var openedAt = 0L

    override fun connect(symbols: List<String>) {
        synchronized(lock) {
            isPaused = false
            activeSymbols.clear()
            activeSymbols.addAll(symbols.map { it.uppercase() })
            // a new socket subscribes these afresh; names of coins left behind (the feed was paused) are no use
            sentCoins.keys.retainAll(activeSymbols)
            reconnectAttempt = 0
            cancelReconnectJobLocked()
        }
        initiateConnection()
    }

    override fun updateSubscriptions(newSymbols: List<String>) {
        val next = newSymbols.map { it.uppercase() }.toSet()
        synchronized(lock) {
            val toAdd = (next - activeSymbols).toList()
            val toRemove = (activeSymbols - next).toList()
            activeSymbols.clear()
            activeSymbols.addAll(next)
            if (!sendableLocked()) {
                // onOpen subscribes the current set; names of coins dropped meanwhile are no use
                sentCoins.keys.retainAll(activeSymbols)
                return
            }
            // sent under the lock (send only queues), like the Binance socket: two changes in a row from different
            // threads (or one racing onOpen) could interleave and leave a removed coin subscribed
            toRemove.forEach { sendLocked("unsubscribe", ctxUnsubscription(it)) }
            toAdd.forEach { sendLocked("subscribe", ctxSubscription(it)) }
        }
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
        runCatching { oldWs?.close(1000, "Normal closure") }
    }

    override fun reconnectNow() {
        synchronized(lock) {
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

    /** The mini chart that is open on a Hyperliquid coin (or null): its candles stream only while it is on screen. */
    fun setCandleStream(symbol: String?, interval: String?) {
        val next = if (symbol != null && interval != null) CandleStream(symbol.uppercase(), interval, supportedInterval(interval)) else null
        synchronized(lock) {
            val old = candleStream
            if (old == next) return
            candleStream = next
            if (!sendableLocked()) return                // onOpen subscribes the current one
            old?.let { sendLocked("unsubscribe", candleUnsubscription(it)) }
            next?.let { sendLocked("subscribe", candleSubscription(it)) }
        }
    }

    // The coin name each key was last subscribed under, to tell whether a guessed name has to be corrected.
    internal val sentCoins = ConcurrentHashMap<String, String>()
    private var sentCandleCoin: String? = null

    internal fun ctxSubscription(key: String): JSONObject {
        val c = coin(key)
        sentCoins[key] = c
        return JSONObject().put("type", "activeAssetCtx").put("coin", c)
    }

    /**
     * Ends a key's price stream under the name it was subscribed with (a guess made before the listing arrived can
     * differ from the listed name, and the server only drops the exact subscription), and forgets that name: every coin
     * ever streamed used to stay in [sentCoins] for the life of the process.
     */
    internal fun ctxUnsubscription(key: String): JSONObject =
        JSONObject().put("type", "activeAssetCtx").put("coin", sentCoins.remove(key) ?: coin(key))

    /** The listing arrived: reconnect only if a subscription went out under a guessed name that was wrong ("kPEPE"). */
    fun listingLoaded() {
        val wrong = synchronized(lock) {
            val ctxWrong = activeSymbols.any { k ->
                val sent = sentCoins[k]
                sent != null && coinOf(k)?.let { it != sent } == true
            }
            val cs = candleStream
            val candleWrong = cs != null && sentCandleCoin != null && coinOf(cs.key)?.let { it != sentCandleCoin } == true
            ctxWrong || candleWrong
        }
        if (wrong) reconnectNow()
    }
    private fun candleSubscription(s: CandleStream): JSONObject {
        val c = coin(s.key)
        sentCandleCoin = c
        return JSONObject().put("type", "candle").put("coin", c).put("interval", s.hlInterval)
    }
    private fun candleUnsubscription(s: CandleStream): JSONObject {
        val c = sentCandleCoin ?: coin(s.key)
        sentCandleCoin = null
        return JSONObject().put("type", "candle").put("coin", c).put("interval", s.hlInterval)
    }

    /**
     * Whether changes go out now. Not before the socket is open: a message sent then waits in OkHttp's queue and goes out
     * ahead of onOpen's subscriptions, so an unsubscribe could precede the subscribe it was meant to undo and leave the
     * coin streaming. onOpen subscribes the state of that moment instead. Not on a socket that dropped either.
     */
    private fun sendableLocked(): Boolean = webSocket != null && _connectionState.value == ConnectionState.CONNECTED

    private fun sendLocked(method: String, subscription: JSONObject) {
        webSocket?.send(JSONObject().put("method", method).put("subscription", subscription).toString())
        expectAnswerLocked()
    }

    // Opens a socket (tests swap in a fake).
    internal var openSocket: (WebSocketListener) -> WebSocket = { listener ->
        SocketRace.open(scope, listener) { i, l ->
            (if (i == 1) alternateClient else socketClient).newWebSocket(Request.Builder().url(WS_URL).build(), l)
        }
    }
    private val alternateClient by lazy { socketClient.newBuilder().dns(AlternateDns).build() }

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


    private fun initiateConnection(force: Boolean = false) {
        val oldWs: WebSocket?
        synchronized(lock) {
            if (isPaused || activeSymbols.isEmpty()) {
                _connectionState.value = ConnectionState.DISCONNECTED
                return
            }
            if (!force && _connectionState.value == ConnectionState.CONNECTING) return
            oldWs = detachWebSocketLocked()
            _connectionState.value = if (reconnectAttempt > 0) ConnectionState.RECONNECTING else ConnectionState.CONNECTING
            waitingForNetwork = NetworkGate.offline
            if (waitingForNetwork) return@synchronized      // [resumeAfterNetwork] opens it when a network comes up

            val generation = socketGeneration.get()
            fun isCurrent() = generation == socketGeneration.get()

            webSocket = openSocket(object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    synchronized(lock) {
                        if (!isCurrent() || isPaused || activeSymbols.isEmpty()) {
                            runCatching { webSocket.close(1000, "Stale or paused") }
                            return
                        }
                        _connectionState.value = ConnectionState.CONNECTED
                        openedAt = System.currentTimeMillis()
                        lastMessageAt = openedAt
                        startPingLocked(generation)
                        // under the lock: a change made meanwhile is either in this set or sent after it, never before
                        for (key in activeSymbols) {
                            webSocket.send(JSONObject().put("method", "subscribe").put("subscription", ctxSubscription(key)).toString())
                        }
                        candleStream?.let { webSocket.send(JSONObject().put("method", "subscribe").put("subscription", candleSubscription(it)).toString()) }
                    }
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (!isCurrent()) return
                    lastMessageAt = System.currentTimeMillis()
                    handleMessage(text)
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(1000, null)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    if (isCurrent()) handleDisconnect(generation)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    Log.e(TAG, "WebSocket failure: ${t.message}")
                    // a 429 on the handshake (too many connections): wait as long as the server asks
                    if (isCurrent()) handleDisconnect(generation, RateLimitGate.retryAfterMs(response?.code, response?.header("Retry-After")))
                }
            })
            if (isCurrent()) startOpenTimerLocked(generation)
        }
        runCatching { oldWs?.close(1000, "Normal closure") }
    }

    /**
     * [silent]: the watchdog gave up on a socket that is open but says nothing. Either way the socket is dropped here: one
     * that failed or closed used to stay attached with its ping loop running until the reconnect, pinging the dead socket
     * every 30 s and, once it had been quiet for 75 s, giving up on it as silent, which rescheduled the reconnect without
     * the wait a 429 had asked for.
     */
    private fun handleDisconnect(expectedGeneration: Int, minDelayMs: Long = 0L, silent: Boolean = false) {
        val stale: WebSocket?
        synchronized(lock) {
            if (expectedGeneration != socketGeneration.get()) return
            // a silent socket counts as up only until it last spoke: it went quiet 75 s ago, so its open time alone
            // always looked stable and reset the backoff
            reconnectAttempt = if (silent) Reconnect.attemptAfterSilence(reconnectAttempt, openedAt, lastMessageAt)
            else Reconnect.attemptAfterDrop(reconnectAttempt, openedAt, System.currentTimeMillis())
            openedAt = 0L
            stale = detachWebSocketLocked()
            if (isPaused || activeSymbols.isEmpty()) {
                _connectionState.value = ConnectionState.DISCONNECTED
                stale?.let { runCatching { it.close(1000, "Normal closure") } }
                return
            }
            _connectionState.value = ConnectionState.RECONNECTING
            cancelReconnectJobLocked()
            // no network at all: every try would fail; [resumeAfterNetwork] connects when one comes up
            waitingForNetwork = NetworkGate.offline
            if (!waitingForNetwork) reconnectJob = scope.launch {
                delay(maxOf(Reconnect.delayMs(reconnectAttempt) + Random.nextLong(0, 500), minDelayMs))
                if (isActive) {
                    reconnectAttempt++
                    initiateConnection(force = true)
                }
            }
        }
        stale?.let { runCatching { it.close(1000, "Normal closure") } }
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

    /** Whether the ping loop is running (tests). */
    internal val pingRunning: Boolean get() = synchronized(lock) { pingJob?.isActive == true }

    private fun startPingLocked(generation: Int) {
        pingJob?.cancel()
        pingJob = scope.launch {
            while (isActive && generation == socketGeneration.get()) {
                delay(PING_MS)
                if (generation != socketGeneration.get()) break
                if (System.currentTimeMillis() - lastMessageAt > SILENCE_LIMIT_MS) {
                    // not reconnectNow(): that starts the backoff over, so a server that accepts the socket and then
                    // says nothing had a new socket (a TLS handshake) every 75-105 s for as long as the screen was on
                    Log.w(TAG, "No answer from Hyperliquid: reconnecting with backoff")
                    handleDisconnect(generation, silent = true)
                    break
                }
                webSocket?.send("{\"method\":\"ping\"}")
            }
        }
    }

    private fun cancelReconnectJobLocked() {
        reconnectJob?.cancel()
        reconnectJob = null
    }

    private fun detachWebSocketLocked(): WebSocket? {
        socketGeneration.incrementAndGet()
        openTimer?.cancel()
        openTimer = null
        answerJob?.cancel()
        answerJob = null
        openedAt = 0L
        sentCandleCoin = null
        pingJob?.cancel()
        pingJob = null
        val old = webSocket
        webSocket = null
        return old
    }

    internal fun handleMessage(text: String) {          // internal for tests
        fastCtx(text)?.let { (coin, price, prev) ->
            val key = Exchange.hyperliquidKey(coin)
            val now = System.currentTimeMillis()
            if (price != null) _tradeEvents.tryEmit(AggTradeEvent("ctx", now, key, price, now))
            _dayEvents.tryEmit(DayTickerEvent(key, prev))
            return
        }
        val o = runCatching { JSONObject(text) }.getOrNull() ?: return
        when (o.optString("channel")) {
            "activeAssetCtx" -> {
                val d = o.optJSONObject("data") ?: return
                val ctx = d.optJSONObject("ctx") ?: return
                val coin = d.optString("coin").takeIf { it.isNotEmpty() } ?: return
                val key = Exchange.hyperliquidKey(coin)
                val price = num(ctx, "midPx") ?: num(ctx, "markPx")
                val now = System.currentTimeMillis()
                if (price != null) _tradeEvents.tryEmit(AggTradeEvent("ctx", now, key, price, now))
                num(ctx, "prevDayPx")?.let { _dayEvents.tryEmit(DayTickerEvent(key, it)) }
            }
            "candle" -> {
                val c = o.optJSONObject("data") ?: return
                val stream = synchronized(lock) { candleStream } ?: return
                val key = Exchange.hyperliquidKey(c.optString("s"))
                if (key != stream.key || c.optString("i") != stream.hlInterval) return
                val close = c.optString("c")
                val item = runCatching {
                    KlineItem(
                        openTime = c.getLong("t"),
                        open = c.getString("o").toFloat(),
                        high = c.getString("h").toFloat(),
                        low = c.getString("l").toFloat(),
                        close = close.toFloat(),
                        volume = c.getString("v").toFloat()
                    )
                }.getOrNull() ?: return
                _klineEvents.tryEmit(KlineEvent(stream.key, stream.interval, item, close))
            }
        }
    }

    private fun num(o: JSONObject, key: String): String? =
        if (o.isNull(key)) null else o.optString(key).takeIf { it.isNotEmpty() && it.toDoubleOrNull() != null }

    // ---- REST -------------------------------------------------------------------------------------------------------
    private val dexGate = Semaphore(4)

    // The market groups, kept for an hour: the market list asked for them on every refresh (every 30 s while open).
    // Shared while it downloads: the symbol list and the market list ask for it together at start.
    private val dexList = SharedFetch<List<Pair<String, String>>>(DEX_LIST_MAX_AGE_MS)

    private suspend fun dexes(): List<Pair<String, String>> =
        dexList.get { parseDexes(post("{\"type\":\"perpDexs\"}", httpClient)) }

    /**
     * Every listed perpetual: the main market and each HIP-3 market. A market group that fails keeps its coins from
     * [previous] (the list in use), and is left out when there is none. When the list of groups itself fails, the
     * groups of [previous] are asked for.
     */
    suspend fun fetchUniverse(previous: Collection<SymbolInfo> = emptyList()): List<SymbolInfo> = withContext(Dispatchers.IO) {
        val named = runCatching { dexes() }.onFailure { if (it is CancellationException) throw it }.getOrElse { groupsIn(previous) }
        val main = parseMeta(post("{\"type\":\"meta\"}", httpClient), "")
        val others = coroutineScope {
            named.map { (name, fullName) ->
                async {
                    name to dexGate.withPermit {
                        runCatching {
                            parseMeta(post(JSONObject().put("type", "meta").put("dex", name).toString(), httpClient), fullName)
                        }.onFailure { if (it is CancellationException) throw it }.getOrNull()
                    }
                }
            }.awaitAll()
        }
        universeOf(main, others, previous)
    }

    /** 24 h change and turnover of every market (main and HIP-3) for the market list. A group that fails is left out. */
    suspend fun fetchAllTickers(): List<MarketTicker> = withContext(Dispatchers.IO) {
        val named = runCatching { dexes() }.onFailure { if (it is CancellationException) throw it }.getOrNull().orEmpty()
        val names = listOf("") + named.map { it.first }
        coroutineScope {
            names.map { dex ->
                async {
                    dexGate.withPermit {
                        runCatching {
                            val body = JSONObject().put("type", "metaAndAssetCtxs").apply { if (dex.isNotEmpty()) put("dex", dex) }.toString()
                            val arr = JSONArray(post(body, httpClient))
                            // the same answer the chart's 24 h stats and funding read: they need not fetch it again
                            ctxByCoin(arr).takeIf { it.isNotEmpty() }?.let { ctxCache[dex] = System.currentTimeMillis() to it }
                            parseAssetCtxs(arr)
                        }.onFailure { if (it is CancellationException) throw it }.getOrElse { emptyList() }
                    }
                }
            }.awaitAll().flatten()
        }
    }

    suspend fun fetchKlines(symbol: String, interval: String, limit: Int): List<KlineItem> = withContext(Dispatchers.IO) {
        val iv = supportedInterval(interval)
        val (start, end) = candleWindow(System.currentTimeMillis() + clockOffsetMs, intervalMs(iv), limit)
        val rows = parseCandles(post(candleSnapshotBody(coin(symbol), iv, start, end), httpClient))
        rows.takeLast(limit).map {
            KlineItem(it[0].toLong(), it[1].toFloat(), it[2].toFloat(), it[3].toFloat(), it[4].toFloat(), it[5].toFloat())
        }
    }

    // Asset contexts of one market group, shared for a few seconds (the chart asks for 24 h stats and funding together).
    // Several coins of one group asked at once (the home screen refreshes every row together) share one download.
    private val ctxCache = ConcurrentHashMap<String, Pair<Long, Map<String, JSONObject>>>()
    private val ctxLocks = ConcurrentHashMap<String, Mutex>()

    private suspend fun assetCtx(symbol: String): JSONObject? = withContext(Dispatchers.IO) {
        val c = coin(symbol)
        val dex = dexOf(c)
        ctxLocks.getOrPut(dex) { Mutex() }.withLock { groupCtx(dex) }[c]
    }

    private suspend fun groupCtx(dex: String): Map<String, JSONObject> {
        val cached = ctxCache[dex]
        if (cached != null && ageWithin(cached.first, System.currentTimeMillis(), CTX_MAX_AGE_MS)) return cached.second
        val body = JSONObject().put("type", "metaAndAssetCtxs").apply { if (dex.isNotEmpty()) put("dex", dex) }.toString()
        val arr = JSONArray(post(body, httpClient))
        // a malformed answer fails here as before instead of caching an empty group
        arr.getJSONObject(0).getJSONArray("universe")
        arr.getJSONArray(1)
        val map = ctxByCoin(arr)
        ctxCache[dex] = System.currentTimeMillis() to map
        return map
    }

    suspend fun fetch24hTicker(symbol: String): Ticker24h? = runCatching {
        val ctx = assetCtx(symbol) ?: return null
        val mark = (num(ctx, "midPx") ?: num(ctx, "markPx"))?.toFloat() ?: return null
        val prev = num(ctx, "prevDayPx")?.toFloat() ?: 0f
        Ticker24h(
            symbol = symbol.uppercase(),
            priceChange = if (prev > 0f) mark - prev else 0f,
            priceChangePercent = if (prev > 0f) (mark - prev) / prev * 100f else 0f,
            volume = num(ctx, "dayBaseVlm")?.toFloat() ?: 0f,
            quoteVolume = num(ctx, "dayNtlVlm")?.toFloat() ?: 0f
        )
    }.onFailure { if (it is CancellationException) throw it }
        .getOrElse { Log.e(TAG, "24h stats failed for $symbol: ${it.message}"); null }

    /** Hyperliquid pays funding every hour, on the hour (its hour: see [nextFundingOnPhone]). */
    suspend fun fetchFundingInfo(symbol: String): FundingInfo? = runCatching {
        val ctx = assetCtx(symbol) ?: return null
        FundingInfo(
            symbol = symbol.uppercase(),
            fundingRate = num(ctx, "funding")?.toFloat() ?: 0f,
            nextFundingTime = nextFundingOnPhone(System.currentTimeMillis(), clockOffsetMs),
            markPrice = num(ctx, "markPx")?.toFloat() ?: 0f,
            indexPrice = num(ctx, "oraclePx")?.toFloat() ?: 0f
        )
    }.onFailure { if (it is CancellationException) throw it }
        .getOrElse { Log.e(TAG, "Funding failed for $symbol: ${it.message}"); null }
}
