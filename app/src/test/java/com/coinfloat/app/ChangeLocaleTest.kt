package com.coinfloat.app

import com.coinfloat.app.ui.changeSpoken
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class ChangeLocaleTest {
    @Test
    fun theHomeScreenWritesPercentagesLikeEveryOtherScreen() {
        val was = Locale.getDefault()
        try {
            // before: the phone's locale, "상승 1,23%" on a German phone while the chart showed 1.23%
            for (l in listOf(Locale.GERMANY, Locale.FRANCE, Locale.forLanguageTag("ar-EG"), Locale.KOREA)) {
                Locale.setDefault(l)
                assertEquals("상승 1.23%", changeSpoken(1.234f))
                assertEquals("하락 4.50%", changeSpoken(-4.5f))
            }
        } finally {
            Locale.setDefault(was)
        }
    }
}
