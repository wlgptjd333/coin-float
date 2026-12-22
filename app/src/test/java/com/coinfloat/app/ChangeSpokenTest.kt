package com.coinfloat.app

import com.coinfloat.app.ui.changeSpoken
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class ChangeSpokenTest {
    @Test
    fun `screen readers hear rise or fall in words, not the triangle symbol`() {
        val was = Locale.getDefault()
        Locale.setDefault(Locale.KOREA)
        try {
            assertEquals("상승 1.23%", changeSpoken(1.234f))
            assertEquals("상승 0.00%", changeSpoken(0f))
            assertEquals("하락 4.50%", changeSpoken(-4.5f))
            assertEquals("등락 정보 없음", changeSpoken(null))
        } finally {
            Locale.setDefault(was)
        }
    }
}
