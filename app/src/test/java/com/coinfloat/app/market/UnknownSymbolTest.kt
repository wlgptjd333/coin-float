package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class UnknownSymbolTest {

    @Test
    fun onlyBinancesInvalidSymbolAnswerCounts() {
        assertTrue(BinanceFuturesClient.isUnknownSymbol(400, """{"code":-1121,"msg":"Invalid symbol."}"""))
        assertFalse(BinanceFuturesClient.isUnknownSymbol(400, """{"code":-1120,"msg":"Invalid interval."}"""))
        assertFalse(BinanceFuturesClient.isUnknownSymbol(400, null))
        // rate limits, region blocks and server trouble say nothing about the coin
        for (code in listOf(418, 429, 451, 500, 502, 503)) assertFalse(BinanceFuturesClient.isUnknownSymbol(code, """{"code":-1121}"""))
    }

    @Test
    fun aRefusedCoinIsNotAskedForAgainForAWhile() = runBlocking {
        val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))
        client.unknownSymbols.failed("OLDUSDT")
        // answered without a request (there is no network in this test: a request would fail some other way)
        try {
            client.fetchKlines("oldusdt", "5m", 289)
            fail("a refused coin must not be fetched")
        } catch (_: UnknownSymbolException) {
        }
        assertNull(client.fetch24hTicker("OLDUSDT"))
        assertNull(client.fetchFundingInfo("OLDUSDT"))
        assertTrue(client.unknownSymbols.blocked("OLDUSDT"))
        assertFalse(client.unknownSymbols.blocked("BTCUSDT"))
    }
}
