package com.coinfloat.app.market

/**
 * Compact on-disk form of a venue's symbol list. Binance's exchangeInfo is ~1.1 MB of JSON (900+ contracts with all
 * their filters); the app only needs a few fields of the ~750 USDT perpetuals, so they are kept as a small TSV and the
 * full document is downloaded at most once a day instead of on every app start. Hyperliquid's list is
 * kept the same way in its own file.
 */
object SymbolInfoCache {
    // v2 added the venue, market group and name (v1 files, which also lacked Binance's stock and commodity contracts,
    // are simply downloaded again)
    private const val HEADER = "coinfloat-symbols-v2"
    const val MAX_AGE_MS = 24 * 60 * 60 * 1000L

    data class Snapshot(val savedAt: Long, val symbols: List<SymbolInfo>)

    private fun clean(s: String) = s.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ')

    fun encode(symbols: List<SymbolInfo>, savedAt: Long): String = buildString {
        append(HEADER).append('\t').append(savedAt).append('\n')
        for (s in symbols) {
            append(s.symbol).append('\t').append(clean(s.pair)).append('\t').append(clean(s.baseAsset)).append('\t')
                .append(s.quoteAsset).append('\t').append(s.tickSize).append('\t').append(s.pricePrecision).append('\t')
                .append(s.exchange.name).append('\t').append(clean(s.group)).append('\t').append(clean(s.name)).append('\n')
        }
    }

    /**
     * A Binance contract's price tick as the exchange writes it ("0.10"), for the chart page's footprint, which otherwise
     * downloads the whole exchangeInfo for it. "" when [symbols] lacks the contract (or it is not Binance's): the page
     * then asks the exchange itself.
     */
    fun binanceTick(symbols: Map<String, SymbolInfo>, symbol: String?): String {
        val info = symbols[symbol.orEmpty()] ?: return ""
        if (info.exchange != Exchange.BINANCE) return ""
        return if ((info.tickSize.toBigDecimalOrNull()?.signum() ?: 0) > 0) info.tickSize else ""
    }

    /** null when the text is not a cache this version wrote (or is damaged): the caller just downloads again. */
    fun decode(text: String): Snapshot? {
        val lines = text.split('\n').filter { it.isNotEmpty() }
        val head = lines.firstOrNull()?.split('\t') ?: return null
        if (head.size != 2 || head[0] != HEADER) return null
        val savedAt = head[1].toLongOrNull() ?: return null
        val symbols = lines.drop(1).mapNotNull { line ->
            val f = line.split('\t')
            if (f.size != 9) return@mapNotNull null
            val exchange = runCatching { Exchange.valueOf(f[6]) }.getOrNull() ?: return@mapNotNull null
            SymbolInfo(f[0], f[1], f[2], f[3], f[4], f[5].toIntOrNull() ?: 2, exchange, f[7], f[8])
        }
        return if (symbols.isEmpty()) null else Snapshot(savedAt, symbols)
    }
}
