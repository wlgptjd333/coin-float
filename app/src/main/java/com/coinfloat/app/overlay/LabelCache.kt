package com.coinfloat.app.overlay

/** The label of the last price it was given; formats again only when that price changes. */
class LabelCache(private val format: (Float) -> String) {
    private var price = Float.NaN
    private var label = ""

    fun of(p: Float): String {
        if (p != price) {
            price = p
            label = format(p)
        }
        return label
    }

    /** The format changed (another tick size): the next call formats again. */
    fun clear() {
        price = Float.NaN
    }
}
