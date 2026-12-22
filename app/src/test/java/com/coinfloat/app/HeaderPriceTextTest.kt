package com.coinfloat.app

import com.coinfloat.app.overlay.HeaderPriceText
import org.junit.Assert.assertEquals
import org.junit.Test
import java.math.BigDecimal

class HeaderPriceTextTest {
    private var made = 0
    private val text = HeaderPriceText(
        { c, tick -> made++; "c$c/$tick" },
        { f, tick -> made++; "f$f/$tick" }
    )

    @Test fun theSameCloseIsFormattedOnce() {
        assertEquals("c1.5/0.1", text.ofClose(1.5f, "0.1"))
        assertEquals("c1.5/0.1", text.ofClose(1.5f, "0.1"))
        assertEquals(1, made)
        assertEquals("c1.6/0.1", text.ofClose(1.6f, "0.1"))
        assertEquals("c1.6/0.01", text.ofClose(1.6f, "0.01"))   // another tick size
        assertEquals(3, made)
    }

    @Test fun theFeedPriceIsComparedByInstance() {
        val p = BigDecimal("100.5")
        text.ofFeed(p, null); text.ofFeed(p, null)
        assertEquals(1, made)
        text.ofFeed(BigDecimal("100.5"), null)                    // a new tick, even with the same value
        assertEquals(2, made)
    }

    @Test fun switchingBetweenCandleAndFeedFormatsAgain() {
        assertEquals("fnull/null", text.ofFeed(null, null))
        assertEquals("c2.0/null", text.ofClose(2f, null))
        assertEquals("fnull/null", text.ofFeed(null, null))
        assertEquals(3, made)
    }
}
