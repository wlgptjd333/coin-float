package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test
import java.math.BigDecimal

class WatchlistTickerTest {

    private val rows = """[
        {"symbol":"BTCUSDT","priceChange":"1200.50","priceChangePercent":"1.412","lastPrice":"86000.1","highPrice":"87057.70",
         "lowPrice":"84683.30","volume":"45210.12","quoteVolume":"3881239821.50"},
        {"symbol":"SOXLUSDT","priceChange":"-0.4","priceChangePercent":"-1.2","lastPrice":"33.0","highPrice":"34.1",
         "lowPrice":"32.7","volume":"1000","quoteVolume":"33000"},
        {"symbol":"BROKEN"}
    ]"""

    @Test
    fun everyContractAnswerGivesTheSameStatsAsOneContractRequests() {
        val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))
        val arr = JSONArray(rows)
        val all = client.parseAllDayStats(arr)
        for (i in 0 until 2) {
            val one = client.parse24hTicker(arr.getJSONObject(i).toString())!!
            assertEquals(one, all[one.symbol])
        }
        // the market-list rows still come out of the same answer
        assertEquals(listOf("BTCUSDT", "SOXLUSDT"), client.parseAllTickers(arr).map { it.symbol })
    }

    @Test
    fun aRowRightAfterTheEveryContractDownloadNeedsNoRequest() = runBlocking {
        // before: the home screen asked for every Binance row on its own although the radar had just downloaded them all
        val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))
        val stats = client.parseAllDayStats(JSONArray(rows.replace("SOXLUSDT", "NOSUCHTESTUSDT")))
        client.dayStats.put(stats)
        // a contract that does not exist: only the kept answer can give it
        assertEquals(stats["NOSUCHTESTUSDT"], client.fetch24hTicker("nosuchtestusdt"))
    }

    @Test
    fun rowsShowingALiveChangeOrFetchedLatelyAreNotAskedFor() {
        val now = 10_000_000L
        val live = mapOf(
            "BTCUSDT" to MarketPrice("BTCUSDT", BigDecimal("86000"), dayOpen = BigDecimal("85000")),
            "ETHUSDT" to MarketPrice("ETHUSDT", BigDecimal("3000"))                 // no 24 h open yet
        )
        val due = MarketDataRepository.watchlistTickersDue(
            listOf("btcusdt", "ETHUSDT", "SOLUSDT", "XRPUSDT", "HL-BTC"),
            mapOf("XRPUSDT" to now - 10_000L, "SOLUSDT" to now - 60_000L),
            live, now, 60_000L
        )
        assertEquals(listOf("ETHUSDT", "SOLUSDT", "HL-BTC"), due)
    }

    @Test
    fun theChartAsksForTheSnapshotOnlyWhenItWouldBeShown() {
        // before: every symbol switch asked for it, also with the stats row folded and the live change on screen
        val live = MarketPrice("BTCUSDT", BigDecimal("86000"), dayOpen = BigDecimal("85000"))
        assertEquals(false, MarketDataRepository.dayStatsWanted(false, live))
        assertEquals(true, MarketDataRepository.dayStatsWanted(true, live))               // high, low, volume
        assertEquals(true, MarketDataRepository.dayStatsWanted(false, null))
        assertEquals(true, MarketDataRepository.dayStatsWanted(false, MarketPrice("BTCUSDT", BigDecimal("86000"))))
    }

    @Test
    fun `the price of a ticker answer is read as it is, anything else is none`() {
        assertEquals("47240.10", BinanceFuturesClient.lastPriceOf("{\"symbol\":\"BTCUSDT\",\"price\":\"47240.10\",\"time\":1}"))
        for (bad in listOf(null, "", "{}", "{\"price\":\"0\"}", "{\"code\":-1121}")) assertEquals(null, BinanceFuturesClient.lastPriceOf(bad))
    }
}
