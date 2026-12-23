package com.coinfloat.app

import com.coinfloat.app.alerts.AlertEngine
import com.coinfloat.app.alerts.AlertEvent
import com.coinfloat.app.alerts.AlertNotifier
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** The notification shows one short line under the title (1.92.0). */
class AlertNotifyTextTest {
    @Test fun olderDetailIsCutToOneLine() {
        assertEquals("가격 저점 ↓ · RSI 저점 ↑", AlertEvent.oldBrief("가격 저점 ↓ · RSI 저점 ↑ (7봉 간격)"))
        assertEquals("a · b", AlertEvent.oldBrief("a · b · c\nsecond line"))
        assertEquals("RSI 65.0 → 71.2", AlertEvent.oldBrief("RSI 65.0 → 71.2"))
    }

    /** The same strings as tools/jstest/alertnotify.test.js (alerts.js eventTitle / eventText). */
    @Test fun titleNamesCoinIntervalAndEvent() {
        val e = AlertEvent("r", "BTCUSDT", "5m", 0, 0, "거래량 4.5배", "+0.52% · 96,821.2")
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
        assertEquals("1차 목표 2", AlertEngine.lineName("1차 목표 2", flat = true))     // a name the user gave keeps its number
        assertEquals("98.5", AlertEngine.lineName("98.5", flat = true))
        assertEquals("가격", AlertEngine.lineName("", flat = true))
        assertEquals("추세선", AlertEngine.lineName("", flat = false))
        assertEquals("연장선", AlertEngine.lineName("연장선", flat = false))
    }

    @Test fun olderEventsWithoutBrief() {
        // stored before 1.92.0: a long detail and a marker, no brief
        val old = AlertEvent.fromJson(JSONObject().put("ruleId", "r").put("symbol", "BTCUSDT").put("interval", "15m").put("title", "t")
            .put("detail", "거래량 평균의 3배로 신저가 · RSI 30 · 🚫 추격 숏 금지\n되돌림 구간").put("marker", "m"))
        assertEquals("거래량 평균의 3배로 신저가 · RSI 30", AlertNotifier.contentText(old))
        val again = old.toJson()
        assertFalse(again.has("detail")); assertFalse(again.has("marker"))
        assertEquals(old, AlertEvent.fromJson(again))
        // a brief wins over an old detail
        val now = AlertEvent.fromJson(JSONObject(again.toString()).put("brief", "신저가 97,100 · 꼬리 45% 회복").put("detail", "x · y"))
        assertEquals("신저가 97,100 · 꼬리 45% 회복", AlertNotifier.contentText(now))
    }
}
