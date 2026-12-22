package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Test

class SocketPingTest {

    @Test
    fun hyperliquidPriceSocketIsPingedSoADeadOneIsFound() {
        // before: no protocol ping, so a half-open socket kept showing frozen prices as live for up to 105 s
        val client = HyperliquidClient(CoroutineScope(Dispatchers.Unconfined))
        assertEquals(20_000, client.socketClient.pingIntervalMillis)
        // REST calls keep the shared client (no pings needed there)
        assertEquals(0, HttpClients.shared.pingIntervalMillis)
    }
}
