package com.coinfloat.app.market

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class ProbeResubscribeTest {
    private fun read(msgs: List<String>) = msgs.map {
        val o = JSONObject(it)
        val p = o.getJSONArray("params")
        o.getString("method") + " " + (0 until p.length()).joinToString(",") { i -> p.getString(i) }
    }

    @Test
    fun aProbeDuringAWaitingChangeStillDropsTheOldStreams() {
        var id = 0
        // a new socket: one SUBSCRIBE of everything, as before
        assertEquals(listOf("SUBSCRIBE btcusdt@miniTicker"), read(BinanceFuturesClient.resubscribePayloads(emptySet(), setOf("btcusdt@miniTicker")) { ++id }))
        // the chart moved from BTC to ETH and that change waits for its turn when the probe asks everything again.
        // before: only the SUBSCRIBE went out and BTC's trades kept streaming until the next reconnect
        val sent = setOf("btcusdt@aggTrade", "btcusdt@miniTicker")
        val wanted = setOf("ethusdt@aggTrade", "ethusdt@miniTicker")
        assertEquals(
            listOf("UNSUBSCRIBE btcusdt@aggTrade,btcusdt@miniTicker", "SUBSCRIBE ethusdt@aggTrade,ethusdt@miniTicker"),
            read(BinanceFuturesClient.resubscribePayloads(sent, wanted) { ++id })
        )
        // nothing changed: the probe is the one SUBSCRIBE
        assertEquals(listOf("SUBSCRIBE ethusdt@aggTrade,ethusdt@miniTicker"), read(BinanceFuturesClient.resubscribePayloads(wanted, wanted) { ++id }))
        assertEquals(4, id)
    }
}
