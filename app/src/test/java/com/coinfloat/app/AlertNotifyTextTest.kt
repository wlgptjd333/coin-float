package com.coinfloat.app

import com.coinfloat.app.alerts.AlertEngine
import com.coinfloat.app.alerts.AlertEvent
import com.coinfloat.app.alerts.AlertNotifier
import com.coinfloat.app.alerts.Signal
import org.junit.Assert.assertEquals
import org.junit.Test

/** The notification shows one short line (1.92.0); the full detail stays in the history. */
class AlertNotifyTextTest {
    @Test fun briefWinsOverDetail() {
        val s = Signal(0, "k", "거래량 3.2배", "양봉 +0.52% · 직전 20봉 평균 대비 3.2배", "V", brief = "+0.52% · 97,300")
        assertEquals("+0.52% · 97,300", s.notifyText)
    }

    @Test fun withoutBriefTheDetailIsCut() {
        assertEquals("가격 저점 ↓ · RSI 저점 ↑", Signal.shortLine("가격 저점 ↓ · RSI 저점 ↑ (7봉 간격)"))
        assertEquals("a · b", Signal.shortLine("a · b · c\nsecond line"))
        assertEquals("RSI 65.0 → 71.2", Signal.shortLine("RSI 65.0 → 71.2"))
    }

    /** The same strings as tools/jstest/alertnotify.test.js (alerts.js eventTitle / eventText). */
    @Test fun titleNamesCoinIntervalAndEvent() {
        val e = AlertEvent("r", "BTCUSDT", "5m", 0, 0, "거래량 4.5배", "d", "m", brief = "+0.52% · 96,821.2")
        assertEquals("BTC 5분 · 거래량 4.5배", AlertNotifier.contentTitle(e))
        assertEquals("+0.52% · 96,821.2", AlertNotifier.contentText(e))
        val live = e.copy(interval = "1d", live = true, title = "EMA50 돌파", brief = "62,857.8 위에서 거래 중")
        assertEquals("BTC 일봉 · EMA50 돌파", AlertNotifier.contentTitle(live))
        assertEquals("마감 전 · 62,857.8 위에서 거래 중", AlertNotifier.contentText(live))
        assertEquals("ETH 4시간 · 저점 소진", AlertNotifier.contentTitle(e.copy(symbol = "HL-ETH", interval = "4h", title = "저점 소진")))
        assertEquals("BTC 주봉 · 골든 크로스", AlertNotifier.contentTitle(e.copy(interval = "1w", title = "골든 크로스")))
    }

    @Test fun lineNameDropsThePriceOfOlderHorizontalLabels() {
        assertEquals("수평선", AlertEngine.lineName("수평선 60,600", flat = true))
        assertEquals("수평 레이", AlertEngine.lineName("수평 레이 0.0000082", flat = true))
        assertEquals("가격", AlertEngine.lineName("98.5", flat = true))
        assertEquals("가격", AlertEngine.lineName("", flat = true))
        assertEquals("추세선", AlertEngine.lineName("", flat = false))
        assertEquals("연장선", AlertEngine.lineName("연장선", flat = false))
    }

    @Test fun olderEventsWithoutBrief() {
        val old = AlertEvent("r", "BTCUSDT", "15m", 0, 0, "t", "거래량 평균의 3배로 신저가 · RSI 30 · 🚫 추격 숏 금지\n되돌림 구간", "m")
        assertEquals("거래량 평균의 3배로 신저가 · RSI 30", AlertNotifier.notifyText(old))
        val now = old.copy(brief = "신저가 97,100 · 꼬리 45% 회복")
        assertEquals("신저가 97,100 · 꼬리 45% 회복", AlertNotifier.notifyText(AlertEvent.fromJson(now.toJson())))
    }
}
