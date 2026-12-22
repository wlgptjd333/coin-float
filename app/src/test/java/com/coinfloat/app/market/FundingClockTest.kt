package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Test

class FundingClockTest {

    private val client = BinanceFuturesClient(CoroutineScope(Dispatchers.Unconfined))

    private fun body(next: Long, time: Long?) =
        "{\"symbol\":\"BTCUSDT\",\"markPrice\":\"100000\",\"indexPrice\":\"100000\",\"lastFundingRate\":\"0.0001\"," +
            "\"nextFundingTime\":$next" + (time?.let { ",\"time\":$it" } ?: "") + "}"

    @Test
    fun binancesSettlementIsMovedOntoThePhonesClock() {
        val server = 1_766_400_000_000L
        val next = server + 3_600_000L
        // the phone runs 5 minutes slow: the settlement is still an hour away on its clock
        val phone = server - 300_000L
        assertEquals(next - 300_000L, client.parseFundingInfo(body(next, server), phone)!!.nextFundingTime)
        // no "time" in the answer: the Date header gives the server's now
        assertEquals(next - 300_000L, client.parseFundingInfo(body(next, null), phone, dateHeader = server)!!.nextFundingTime)
        // a right clock (the header cut to whole seconds, a slow answer) changes nothing
        assertEquals(next, client.parseFundingInfo(body(next, server), server + 900L)!!.nextFundingTime)
        // nothing to tell the server's now by: kept as it came
        assertEquals(next, client.parseFundingInfo(body(next, null), phone)!!.nextFundingTime)
    }

    @Test
    fun anUnknownSettlementStaysUnknown() {
        assertEquals(0L, BinanceFuturesClient.onPhoneClock(0L, 1_766_400_000_000L, 1_766_399_000_000L))
    }

    @Test
    fun hyperliquidsHourIsItsOwn() {
        val hour = 3_600_000L
        val serverNow = 1_766_402_940_000L                // 29 min into an hour on Hyperliquid's clock
        val nextHour = (serverNow / hour + 1) * hour
        // the phone 40 minutes fast is already 9 minutes into the next hour
        val phone = serverNow + 2_400_000L
        assertEquals(nextHour + 2_400_000L, HyperliquidClient.nextFundingOnPhone(phone, -2_400_000L))
        assertEquals(31 * 60_000L, HyperliquidClient.nextFundingOnPhone(phone, -2_400_000L) - phone)
        // the next hour of the phone's own clock, used before, was 51 minutes away
        assertEquals(51 * 60_000L, (phone / hour + 1) * hour - phone)
        // a right clock
        assertEquals(nextHour, HyperliquidClient.nextFundingOnPhone(serverNow, 0L))
    }
}
