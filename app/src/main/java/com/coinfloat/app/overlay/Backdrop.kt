package com.coinfloat.app.overlay

/** What the mini chart's text and lines are drawn on; its colors follow from it. */
enum class Backdrop {
    DARK, LIGHT,

    /** Mostly see-through: any app, light or dark, may be behind it, so only tones that read on both are used. */
    SEE_THROUGH;

    companion object {
        /** [luminance] of the chosen background color, 0..1. */
        fun of(luminance: Double, opacity: Float): Backdrop = when {
            opacity <= 0.45f -> SEE_THROUGH
            luminance > 0.55 -> LIGHT
            else -> DARK
        }
    }
}
