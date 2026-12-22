package com.coinfloat.app.overlay

import kotlin.math.abs

/**
 * How far one finger has dragged a floating window, in screen pixels, from its first touch.
 *
 * Android reports a gesture's raw position (getRawX / getRawY) for the finger at index 0. When that finger lifts while
 * another one stays down, index 0 becomes the other finger, so measured from the first touch the window jumped by the
 * distance between the two fingers. A move by another finger ([pointerId] of index 0 changed) only takes up the new
 * position, and the window keeps going from where it is.
 */
class DragGesture(private val slop: Int) {
    /** True once the finger has left the touch slop: a drag, not a tap. */
    var moved = false
        private set
    var dx = 0
        private set
    var dy = 0
        private set

    private var lastX = 0f
    private var lastY = 0f
    private var sumX = 0f
    private var sumY = 0f
    private var pointer = 0

    /** [pointerId]: event.getPointerId(0), the finger whose raw position the event reports. */
    fun down(pointerId: Int, rawX: Float, rawY: Float) {
        pointer = pointerId
        lastX = rawX; lastY = rawY
        sumX = 0f; sumY = 0f
        dx = 0; dy = 0
        moved = false
    }

    /** A move to ([rawX], [rawY]) of [pointerId]; true when the window should follow ([dx], [dy] since the first touch). */
    fun move(pointerId: Int, rawX: Float, rawY: Float): Boolean {
        if (pointerId == pointer) {
            sumX += rawX - lastX
            sumY += rawY - lastY
        }
        pointer = pointerId
        lastX = rawX; lastY = rawY
        dx = sumX.toInt(); dy = sumY.toInt()
        if (!moved && abs(dx) <= slop && abs(dy) <= slop) return false
        moved = true
        return true
    }
}
