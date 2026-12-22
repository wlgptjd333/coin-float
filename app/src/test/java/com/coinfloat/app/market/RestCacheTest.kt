package com.coinfloat.app.market

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RestCacheTest {

    @Test
    fun expiringValueIsReusedUntilItsAgeRunsOut() {
        var now = 5_000L
        val v = Expiring<List<String>>(60_000L) { now }
        assertNull(v.get())
        v.put(listOf("xyz"))
        now += 59_999L
        assertEquals(listOf("xyz"), v.get())         // the market list's next refreshes ask the network nothing
        now += 1L
        assertNull(v.get())
        v.put(listOf("xyz", "flx"))
        now -= 10_000L                                // clock set back: not trusted, fetched again
        assertNull(v.get())
    }

    @Test
    fun marketGroupsAreReadWithoutTheMainMarket() {
        val dexes = HyperliquidClient.parseDexes(
            """[null,{"name":"xyz","fullName":"XYZ"},{"name":"flx","fullName":""},{"name":"","fullName":"broken"}]"""
        )
        assertEquals(listOf("xyz" to "XYZ", "flx" to "flx"), dexes)
    }

    @Test
    fun marketListAnswerAlsoFillsTheStatsCache() {
        val arr = JSONArray(
            """[{"universe":[{"name":"xyz:TSLA"},{"name":"xyz:GOLD"}]},
               [{"midPx":"404.0","funding":"0.0001"},{"midPx":"2650.5"}]]"""
        )
        val ctx = HyperliquidClient.ctxByCoin(arr)
        assertEquals(setOf("xyz:TSLA", "xyz:GOLD"), ctx.keys)
        assertEquals("0.0001", ctx.getValue("xyz:TSLA").optString("funding"))
        assertEquals(2, HyperliquidClient.parseAssetCtxs(arr).size)
        assertTrue(HyperliquidClient.ctxByCoin(JSONArray("[]")).isEmpty())
    }

    @Test
    fun variationalMarketListReusesThePollWithinAPeriod() {
        val at = 1_000_000L
        assertTrue(VariationalClient.isFresh(at, at + VariationalClient.POLL_MS - 1))
        assertFalse(VariationalClient.isFresh(at, at + VariationalClient.POLL_MS))
        assertFalse(VariationalClient.isFresh(0L, at))            // never fetched
        assertFalse(VariationalClient.isFresh(at, at - 1))         // clock set back
    }
}
