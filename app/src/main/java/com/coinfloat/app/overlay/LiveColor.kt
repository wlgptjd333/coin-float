package com.coinfloat.app.overlay

/**
 * The floating mini chart's live color (1.98.5): the header price, the price line and its badge all take the forming
 * candle's color, up while the price is at or above the candle's open, exactly as the candle itself is drawn. Before,
 * the line and the header each followed the direction of their own last tick, so they could show the opposite color
 * of the candle and of each other.
 */
object LiveColor {
    fun of(open: Float, price: Float, up: Int, down: Int): Int = if (price >= open) up else down
}
