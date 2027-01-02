package com.coinfloat.app.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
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

    @Test
    fun appNetworkChangeToCoversOfflineStartSwitchAndRecovery() {
        // Starting offline (down = true, last = null) and coming online emits UP so the chart recovers immediately.
        assertEquals(AppNetwork.Change.UP, AppNetwork.changeTo(last = null, down = true, next = wifi))
        // Starting online (down = false, last = null) ignores the initial report.
        assertNull(AppNetwork.changeTo(last = null, down = false, next = wifi))
        // Switching to a different default network emits SWITCHED; repeating the same network does nothing.
        assertEquals(AppNetwork.Change.SWITCHED, AppNetwork.changeTo(last = wifi, down = false, next = mobile))
        assertNull(AppNetwork.changeTo(last = wifi, down = false, next = wifi))
        // Recovering even on the same network after onLost emits UP.
        assertEquals(AppNetwork.Change.UP, AppNetwork.changeTo(last = wifi, down = true, next = wifi))
    }
}
