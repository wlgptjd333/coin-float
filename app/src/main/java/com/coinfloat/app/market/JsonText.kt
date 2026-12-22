package com.coinfloat.app.market

/**
 * Reads a field or two straight from an exchange's compact socket message, for the messages that arrive many times a
 * second. A message in any other shape gives null, and the caller parses it as JSON instead.
 */
object JsonText {
    /** The first string value of [key] at or after [startAt] ("s":"BTCUSDT" -> BTCUSDT), or null. */
    fun string(text: String, key: String, startAt: Int = 0): String? {
        val needle = "\"$key\":\""
        val i = text.indexOf(needle, startAt)
        if (i < 0) return null
        val vStart = i + needle.length
        val vEnd = text.indexOf('"', vStart)
        return if (vEnd > vStart) text.substring(vStart, vEnd) else null
    }

    /** The first whole-number value of [key] ("E":1700000000000), or null. */
    fun long(text: String, key: String): Long? {
        val needle = "\"$key\":"
        val i = text.indexOf(needle)
        if (i < 0) return null
        var p = i + needle.length
        var n = 0L
        var digits = 0
        while (p < text.length && text[p] in '0'..'9' && digits < 19) {
            n = n * 10 + (text[p] - '0')
            p++
            digits++
        }
        return if (digits > 0 && (p == text.length || text[p] == ',' || text[p] == '}')) n else null
    }
}
