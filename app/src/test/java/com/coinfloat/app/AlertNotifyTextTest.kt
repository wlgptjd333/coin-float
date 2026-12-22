package com.coinfloat.app

import com.coinfloat.app.alerts.AlertEvent
import com.coinfloat.app.alerts.AlertNotifier
import com.coinfloat.app.alerts.Signal
import org.junit.Assert.assertEquals
import org.junit.Test

/** The notification shows one short line (1.92.0); the full detail stays in the history. */
class AlertNotifyTextTest {
    @Test fun briefWinsOverDetail() {
        val s = Signal(0, "k", "거래량 3.2배", "양봉 +0.52% · 직전 20봉 평균 대비 3.2배", "V", brief = "양봉 +0.52% · 97,300")
        assertEquals("양봉 +0.52% · 97,300", s.notifyText)
    }

    @Test fun withoutBriefTheDetailIsCut() {
        assertEquals("가격 저점 ↓ · RSI 저점 ↑", Signal.shortLine("가격 저점 ↓ · RSI 저점 ↑ (7봉 간격)"))
        assertEquals("a · b", Signal.shortLine("a · b · c\nsecond line"))
        assertEquals("RSI 65.0 → 71.2", Signal.shortLine("RSI 65.0 → 71.2"))
    }

    @Test fun notificationLineStartsWithTheInterval() {
        val e = AlertEvent("r", "BTCUSDT", "5m", 0, 0, "거래량 4.5배", "d", "m", brief = "양봉 +0.52% · 96,821.2")
        assertEquals("5분봉 · 양봉 +0.52% · 96,821.2", AlertNotifier.contentText(e))
        assertEquals("일봉 진행 중 · 양봉 +0.52% · 96,821.2", AlertNotifier.contentText(e.copy(interval = "1d", live = true)))
    }

    @Test fun olderEventsWithoutBrief() {
        val old = AlertEvent("r", "BTCUSDT", "15m", 0, 0, "t", "거래량 평균의 3배로 신저가 · RSI 30 · 🚫 추격 숏 금지\n되돌림 구간", "m")
        assertEquals("거래량 평균의 3배로 신저가 · RSI 30", AlertNotifier.notifyText(old))
        val now = old.copy(brief = "신저가 97,100 · 꼬리 45% 회복")
        assertEquals("신저가 97,100 · 꼬리 45% 회복", AlertNotifier.notifyText(AlertEvent.fromJson(now.toJson())))
    }
}
