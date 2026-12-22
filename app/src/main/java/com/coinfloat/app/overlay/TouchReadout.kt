package com.coinfloat.app.overlay

/**
 * The touched candle's time and prices, as much as fits [maxW]: time + OHLC, then time + HLC, then time + close, then
 * the close alone. Before, a narrow chart had only the first two, so on a 160 dp chart the text was cut mid-number
 * ("12:30  H 104523.4  L 1044") and read like a wrong price.
 */
object TouchReadout {
    fun text(time: String, o: String, h: String, l: String, c: String, maxW: Float, measure: (String) -> Float): String {
        val full = "$time  O $o  H $h  L $l  C $c"
        if (measure(full) <= maxW) return full
        val hlc = "$time  H $h  L $l  C $c"
        if (measure(hlc) <= maxW) return hlc
        val tc = "$time  C $c"
        if (measure(tc) <= maxW) return tc
        return "C $c"
    }
}
