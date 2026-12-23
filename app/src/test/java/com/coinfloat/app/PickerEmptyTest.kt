package com.coinfloat.app

import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.MarketDataRepository
import com.coinfloat.app.market.MarketTicker
import com.coinfloat.app.ui.PickerEmpty
import com.coinfloat.app.ui.pickerEmpty
import org.junit.Assert.assertEquals
import org.junit.Test

class PickerEmptyTest {

    @Test
    fun aFailedDownloadIsSaidAndNotShownAsLoading() {
        // before: "시세를 불러오는 중…" for as long as the sheet was open, offline
        assertEquals(PickerEmpty.LOADING_MARKET, pickerEmpty(false, 500, false, null, false, emptySet()))
        assertEquals(PickerEmpty.FAILED, pickerEmpty(false, 500, false, null, false, setOf(Exchange.BINANCE, Exchange.HYPERLIQUID)))
    }

    @Test
    fun oneVenueFilteredWhoseDownloadFailed() {
        // Binance came, Hyperliquid did not: the Hyperliquid ranking says so, Binance's has rows
        val failed = setOf(Exchange.HYPERLIQUID)
        assertEquals(PickerEmpty.FAILED, pickerEmpty(false, 500, false, Exchange.HYPERLIQUID, false, failed))
        assertEquals(PickerEmpty.LOADING_MARKET, pickerEmpty(false, 500, false, Exchange.HYPERLIQUID, false, emptySet()))
        assertEquals(PickerEmpty.NO_ROWS, pickerEmpty(false, 500, false, Exchange.BINANCE, true, failed))
    }

    @Test
    fun searchWithNoSymbolList() {
        assertEquals(PickerEmpty.LOADING_SYMBOLS, pickerEmpty(true, 0, false, null, true, emptySet()))
        assertEquals(PickerEmpty.FAILED, pickerEmpty(true, 0, true, null, true, emptySet()))
        assertEquals(PickerEmpty.NO_MATCH, pickerEmpty(true, 500, true, null, true, setOf(Exchange.BINANCE)))
    }

    @Test
    fun whichVenuesFailed() {
        val row = MarketTicker("BTCUSDT", 1.0, 1.0, 1.0)
        assertEquals(setOf(Exchange.HYPERLIQUID),
            MarketDataRepository.failedVenues(mapOf(Exchange.BINANCE to listOf(row), Exchange.HYPERLIQUID to emptyList())))
        assertEquals(setOf(Exchange.BINANCE, Exchange.HYPERLIQUID),
            MarketDataRepository.failedVenues(mapOf(Exchange.BINANCE to null, Exchange.HYPERLIQUID to emptyList())))
        assertEquals(emptySet<Exchange>(),
            MarketDataRepository.failedVenues(mapOf(Exchange.BINANCE to listOf(row), Exchange.HYPERLIQUID to listOf(row.copy(symbol = "HL-BTC")))))
    }
}
