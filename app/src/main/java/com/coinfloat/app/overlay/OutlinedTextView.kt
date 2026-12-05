package com.coinfloat.app.overlay

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.widget.TextView

/**
 * A TextView that can draw a crisp outline (stroke) behind its text: 설정 › 시세창 › 글자 테두리. A blurred shadow was
 * too faint to see on a phone. The outline is drawn from the plain text, so coloured spans (the 24 h change) don't tint it.
 */
class OutlinedTextView(context: Context) : TextView(context) {
    private var outlineColor = 0
    private var outlineWidth = 0f
    private var cache: StaticLayout? = null
    private var cacheKey = ""

    fun setOutline(color: Int, widthPx: Float) {
        if (color == outlineColor && widthPx == outlineWidth) return
        outlineColor = color; outlineWidth = widthPx; cache = null
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val l = layout
        if (outlineWidth > 0f && l != null && text.isNotEmpty()) {
            val plain = text.toString()
            val key = "$plain|${l.width}|$textSize|$outlineColor|$outlineWidth"
            val sl = cache?.takeIf { cacheKey == key } ?: run {
                val p = TextPaint(paint).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = outlineWidth
                    strokeJoin = Paint.Join.ROUND
                    color = outlineColor
                    clearShadowLayer()
                }
                @Suppress("DEPRECATION")
                StaticLayout(plain, p, l.width, Layout.Alignment.ALIGN_NORMAL, lineSpacingMultiplier, lineSpacingExtra, includeFontPadding)
                    .also { cache = it; cacheKey = key }
            }
            canvas.save()
            canvas.translate(compoundPaddingLeft.toFloat(), extendedPaddingTop.toFloat())
            sl.draw(canvas)
            canvas.restore()
        }
        super.onDraw(canvas)
    }
}
