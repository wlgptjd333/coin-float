package com.coinfloat.app.overlay

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.widget.TextView

/**
 * A TextView that can draw a crisp outline (stroke) behind its text: 설정 › 플로팅 창 › 글자 테두리. A blurred shadow was
 * too faint to see on a phone. The outline is drawn from the plain text, so coloured spans (the 24 h change) don't tint it.
 */
class OutlinedTextView(context: Context) : TextView(context) {
    private var outlineColor = 0
    private var outlineWidth = 0f
    private var cache: StaticLayout? = null
    private var lastTextRef: CharSequence? = null
    private var lastText: String? = null
    private var lastWidth = -1
    private var lastTextSize = -1f
    private var lastOutlineColor = 0
    private var lastOutlineWidth = -1f
    private val outlinePaint = TextPaint()

    fun setOutline(color: Int, widthPx: Float) {
        if (color == outlineColor && widthPx == outlineWidth) return
        outlineColor = color; outlineWidth = widthPx; cache = null; lastTextRef = null
        val pad = kotlin.math.ceil(widthPx / 2f).toInt().coerceAtLeast(0)
        if (paddingLeft != pad || paddingTop != pad || paddingRight != pad || paddingBottom != pad) {
            setPadding(pad, pad, pad, pad)
        }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val l = layout
        if (outlineWidth > 0f && l != null && text.isNotEmpty()) {
            val cur = text
            val w = l.width
            val ts = textSize
            val sl = if (cache != null && lastWidth == w &&
                lastTextSize == ts && lastOutlineColor == outlineColor && lastOutlineWidth == outlineWidth &&
                (cur === lastTextRef || cur.toString() == lastText)
            ) {
                cache!!
            } else {
                val plain = cur.toString()
                outlinePaint.set(paint)
                outlinePaint.style = Paint.Style.STROKE
                outlinePaint.strokeWidth = outlineWidth
                outlinePaint.strokeJoin = Paint.Join.ROUND
                outlinePaint.color = outlineColor
                outlinePaint.clearShadowLayer()
                StaticLayout.Builder.obtain(plain, 0, plain.length, outlinePaint, w)
                    .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                    .setLineSpacing(lineSpacingExtra, lineSpacingMultiplier)
                    .setIncludePad(includeFontPadding)
                    .build()
                    .also {
                        cache = it
                        lastTextRef = cur
                        lastText = plain
                        lastWidth = w
                        lastTextSize = ts
                        lastOutlineColor = outlineColor
                        lastOutlineWidth = outlineWidth
                    }
            }
            canvas.save()
            canvas.translate(compoundPaddingLeft.toFloat(), extendedPaddingTop.toFloat())
            sl.draw(canvas)
            canvas.restore()
        }
        super.onDraw(canvas)
    }
}
