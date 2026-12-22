package com.coinfloat.app.overlay

import java.math.BigDecimal

/**
 * The mini chart header's price text. Every frame and every coin's tick ask for it, but the price changes far less
 * often: the same candle close (or the same feed price instance) at the same tick size gives back the text made before.
 */
class HeaderPriceText(
    private val formatClose: (Float, String?) -> String,
    private val formatFeed: (BigDecimal?, String?) -> String
) {
    private var fromCandle = false
    private var close = Float.NaN
    private var feed: BigDecimal? = null
    private var tick: String? = null
    private var made = false
    private var text = ""

    fun ofClose(c: Float, tickSize: String?): String {
        if (!made || !fromCandle || c != close || tickSize != tick) {
            text = formatClose(c, tickSize)
            made = true; fromCandle = true; close = c; feed = null; tick = tickSize
        }
        return text
    }

    fun ofFeed(price: BigDecimal?, tickSize: String?): String {
        if (!made || fromCandle || price !== feed || tickSize != tick) {
            text = formatFeed(price, tickSize)
            made = true; fromCandle = false; close = Float.NaN; feed = price; tick = tickSize
        }
        return text
    }
}
