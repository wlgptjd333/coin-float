package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HyperliquidUnsubscribeTest {

    @Test
    fun aStreamEndsUnderTheNameItStartedWithAndIsForgotten() {
        val hl = HyperliquidClient(CoroutineScope(Dispatchers.Unconfined))
        var listed: String? = null
        hl.coinOf = { listed }
        // subscribed before the listing was in: the guessed name
        assertEquals("KPEPE", hl.ctxSubscription("HL-KPEPE").getString("coin"))
        listed = "kPEPE"
        // the unsubscribe names what the server has, not the corrected name
        assertEquals("KPEPE", hl.ctxUnsubscription("HL-KPEPE").getString("coin"))
        assertTrue(hl.sentCoins.isEmpty())
        // never subscribed: the listed name
        assertEquals("kPEPE", hl.ctxUnsubscription("HL-KPEPE").getString("coin"))
    }
}
