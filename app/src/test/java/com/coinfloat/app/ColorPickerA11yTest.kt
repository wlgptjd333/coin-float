package com.coinfloat.app

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.coinfloat.app.ui.components.ColorPickerPanel
import com.coinfloat.app.ui.components.HsvColor
import com.coinfloat.app.ui.theme.CoinFloatTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The colour picker works without dragging: named preset swatches with a selected state, and the hue as a slider. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ColorPickerA11yTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `swatches are named and selectable, the hue can be set without a drag`() {
        val state = HsvColor("#FF0000")
        rule.setContent { CoinFloatTheme { ColorPickerPanel(state, "#FF0000", listOf("#FF0000", "#00FF00")) } }

        rule.onNodeWithContentDescription("색 1").assertIsSelected()
        rule.onNodeWithContentDescription("색 2").assertIsNotSelected().performClick()
        rule.waitForIdle()
        assertEquals("#00FF00", state.hex.uppercase())
        rule.onNodeWithContentDescription("색 2").assertIsSelected()

        rule.onNodeWithContentDescription("색상")
            .assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo))
            .performSemanticsAction(SemanticsActions.SetProgress) { it(240f) }
        rule.waitForIdle()
        assertEquals(240f, state.hue, 0.5f)
    }
}
