package com.coinfloat.app.ui.components

import android.content.Context
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The coins' own logos, fetched by base asset from Binance's image server (the exchange the app shows), with CoinCap
 * as a second source. Each logo is downloaded once and kept on the device for [MAX_AGE_MS]; a coin with no logo is not
 * asked for again for [MISS_RETRY_MS]. New listings need no app update.
 */
object CoinIcons {
    private const val MAX_AGE_MS = 30L * 24 * 60 * 60 * 1000
    private const val MISS_RETRY_MS = 24L * 60 * 60 * 1000
    // A logo that could not be had for another reason (offline, a server error, no answer) is tried again after this
    // long, not every time its row is drawn again: scrolling a long list offline started two requests per row each time.
    private const val FAIL_RETRY_MS = 2L * 60 * 1000
    private const val SIZE_PX = 96                       // decoded size: crisp at 36-44 dp, small in memory
    private const val MAX_ICON_BYTES = 512 * 1024        // cap download size so a broken CDN can't OOM the app

    private val PREFIX_RE = Regex("^(1000000|100000|10000|1000|100|1M)(?=[A-Z])")
    private val memory = LruCache<String, ImageBitmap>(200)
    private val iconScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val inFlight = HashMap<String, Deferred<ImageBitmap?>>()
    private val gate = Semaphore(4)                      // a long search list must not open dozens of connections
    private val failures = com.coinfloat.app.market.RecentFailures(FAIL_RETRY_MS)
    // A whole-call limit as well: a logo that trickled in (8 s allowed per read) held one of the [gate]'s four places for
    // minutes, and every other row's logo waited behind it.
    private const val CALL_LIMIT_MS = 20_000L
    private val http by lazy {
        com.coinfloat.app.market.HttpClients.restClient(
            com.coinfloat.app.market.HttpClients.shared.newBuilder()
                .connectTimeout(8, TimeUnit.SECONDS)
                .readTimeout(8, TimeUnit.SECONDS)
                .build(),
            CALL_LIMIT_MS
        )
    }

    /** "1000PEPE" → "PEPE", "1MBABYDOGE" → "BABYDOGE": futures multiples carry the plain coin's logo. */
    fun logoName(base: String): String {
        val b = base.uppercase()
        val stripped = b.replace(PREFIX_RE, "")
        return stripped.ifEmpty { b }
    }

    private fun cacheKey(base: String): String =
        logoName(base).filter { it in 'A'..'Z' || it in '0'..'9' }

    fun cached(base: String): ImageBitmap? =
        cacheKey(base).takeIf { it.isNotEmpty() }?.let { memory.get(it) }

    suspend fun load(context: Context, base: String): ImageBitmap? {
        val name = cacheKey(base)
        if (name.isEmpty()) return null
        memory.get(name)?.let { return it }
        if (failures.blocked(name)) return null
        val appCtx = context.applicationContext
        val deferred = synchronized(inFlight) {
            inFlight[name] ?: iconScope.async {
                try {
                    val icon = try {
                        fetch(appCtx, name)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        null
                    }
                    if (icon != null) {
                        memory.put(name, icon)
                        failures.succeeded(name)
                    } else {
                        failures.failed(name)
                    }
                    icon
                } finally {
                    synchronized(inFlight) { inFlight.remove(name) }
                }
            }.also { inFlight[name] = it }
        }
        return deferred.await()
    }

    private suspend fun fetch(context: Context, name: String): ImageBitmap? = withContext(Dispatchers.IO) {
        val dir = File(context.filesDir, "coin_icons").apply { mkdirs() }
        val file = File(dir, "$name.png")
        val miss = File(dir, "$name.miss")
        val now = System.currentTimeMillis()
        if (file.exists() && com.coinfloat.app.market.ageWithin(file.lastModified(), now, MAX_AGE_MS)) decode(file)?.let { return@withContext it }
        if (miss.exists() && com.coinfloat.app.market.ageWithin(miss.lastModified(), now, MISS_RETRY_MS)) return@withContext null
        val urls = listOf(
            "https://bin.bnbstatic.com/static/assets/logos/$name.png",
            "https://assets.coincap.io/assets/icons/${name.lowercase()}@2x.png"
        )
        var definitiveMissCount = 0
        for (url in urls) {
            val bytes = gate.withPermit {
                try {
                    com.coinfloat.app.market.awaitCall(http.newCall(Request.Builder().url(url).build())).use { r ->
                        val type = r.header("Content-Type").orEmpty()
                        when {
                            r.isSuccessful && type.startsWith("image/") -> {
                                val body = r.body
                                if (body == null || body.contentLength() > MAX_ICON_BYTES) {
                                    null
                                } else {
                                    val src = body.byteStream()
                                    val buf = ByteArray(8192)
                                    val out = java.io.ByteArrayOutputStream()
                                    var total = 0
                                    var tooBig = false
                                    while (true) {
                                        val n = src.read(buf)
                                        if (n <= 0) break
                                        total += n
                                        if (total > MAX_ICON_BYTES) {
                                            tooBig = true
                                            break
                                        }
                                        out.write(buf, 0, n)
                                    }
                                    if (tooBig || total == 0) null else out.toByteArray()
                                }
                            }
                            r.code == 404 || r.code == 410 || (r.isSuccessful && !type.startsWith("image/")) -> {
                                definitiveMissCount++
                                null
                            }
                            else -> null
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    null
                }
            } ?: continue
            val img = runCatching {
                val tmp = File(dir, "$name.tmp")
                tmp.writeBytes(bytes)
                val decoded = decode(tmp)
                if (decoded != null) {
                    if (tmp.renameTo(file) || run { file.delete(); tmp.renameTo(file) }) {
                        miss.delete()
                    } else {
                        tmp.delete()
                    }
                    decoded
                } else {
                    tmp.delete()
                    null
                }
            }.getOrNull()
            if (img != null) return@withContext img
        }
        // keep an expired logo rather than nothing when the servers are unreachable
        if (file.exists()) decode(file)?.let { return@withContext it }
        // Only write 24h .miss cache when every source confirmed the icon does not exist (never on offline/5xx).
        if (definitiveMissCount == urls.size) runCatching { miss.writeText(now.toString()) }
        null
    }

    private fun decode(file: File): ImageBitmap? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        val dim = maxOf(bounds.outWidth, bounds.outHeight)
        if (dim <= 0) return@runCatching null
        var sample = 1
        while (dim / (sample * 2) >= SIZE_PX) sample *= 2
        BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
    }.getOrNull()
}
