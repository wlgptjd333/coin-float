package com.coinfloat.app

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.coinfloat.app.ui.collectWhileStarted
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Home's prices are read only while the app is on screen: behind other apps nothing stays subscribed. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CollectWhileStartedTest {
    @get:Rule val rule = createComposeRule()

    private class Owner : LifecycleOwner {
        val registry = LifecycleRegistry.createUnsafe(this)
        override val lifecycle: Lifecycle get() = registry
    }

    @Test
    fun `behind other apps the flow is let go, back on screen it is read again`() {
        val flow = MutableStateFlow(1)
        val owner = Owner().apply { registry.currentState = Lifecycle.State.RESUMED }
        var shown = 0
        rule.setContent {
            @Suppress("DEPRECATION")
            CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                val v by flow.collectWhileStarted()
                shown = v
            }
        }
        rule.waitForIdle()
        assertEquals(1, flow.subscriptionCount.value)

        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.CREATED }   // another app on top
        rule.waitForIdle()
        assertEquals(0, flow.subscriptionCount.value)
        flow.value = 2
        rule.waitForIdle()
        assertEquals(1, shown)

        rule.runOnIdle { owner.registry.currentState = Lifecycle.State.RESUMED }   // back
        rule.waitForIdle()
        assertEquals(1, flow.subscriptionCount.value)
        assertEquals(2, shown)
    }
}
