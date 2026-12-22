package com.coinfloat.app

import com.coinfloat.app.alerts.AlertNotifier
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertNotifyOkTest {
    @Test fun aBlockedAlertChannelCountsAsOff() {
        assertTrue(AlertNotifier.canNotify(appEnabled = true, channelImportance = 4))
        assertTrue(AlertNotifier.canNotify(appEnabled = true, channelImportance = null))     // made at the first alert
        assertFalse(AlertNotifier.canNotify(appEnabled = true, channelImportance = 0))       // "turn off this category"
        assertFalse(AlertNotifier.canNotify(appEnabled = false, channelImportance = 4))
    }

    @Test fun theChannelPageOpensOnlyWhenOnlyTheChannelIsOff() {
        assertTrue(AlertNotifier.onlyChannelOff(appEnabled = true, channelImportance = 0))
        assertFalse(AlertNotifier.onlyChannelOff(appEnabled = false, channelImportance = 0))
        assertFalse(AlertNotifier.onlyChannelOff(appEnabled = true, channelImportance = 4))
    }
}
