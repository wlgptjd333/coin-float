package com.coinfloat.app.market

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkChangeTest {

    private val wifi = "wifi#100"
    private val wifiAgain = "wifi#101"         // a reconnected Wi-Fi is a new Network
    private val mobile = "cell#102"

    private fun needs(previous: Any?, lost: Any?, network: Any, running: Boolean = true, live: Boolean = true) =
        MarketDataRepository.networkNeedsReconnect(previous, lost, network, running, live)

    @Test
    fun aSwitchToAnotherNetworkReconnects() {
        assertTrue(needs(previous = wifi, lost = null, network = mobile))
        assertFalse(needs(previous = wifi, lost = null, network = wifi))
    }

    @Test
    fun backAfterALossReconnectsEvenIfTheFeedStillLooksLive() {
        // before: after onLost the old socket still claimed "connected", so nothing reconnected and the prices froze
        // until a ping or the silence check gave up
        assertTrue(needs(previous = null, lost = wifi, network = wifiAgain, live = true))
        assertTrue(needs(previous = null, lost = wifi, network = mobile, live = true))
        assertFalse(needs(previous = null, lost = wifi, network = wifiAgain, running = false))
    }

    @Test
    fun theFirstReportOnlyRevivesAFeedThatIsDown() {
        assertFalse(needs(previous = null, lost = null, network = wifi, live = true))
        assertTrue(needs(previous = null, lost = null, network = wifi, live = false))
        assertFalse(needs(previous = null, lost = null, network = wifi, running = false, live = false))
    }
}
