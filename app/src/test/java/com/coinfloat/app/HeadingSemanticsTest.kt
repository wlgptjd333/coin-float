package com.coinfloat.app

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.coinfloat.app.ui.components.ListRow
import com.coinfloat.app.ui.components.ScreenHeader
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.theme.CoinFloatTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Screen titles and section labels are headings, so TalkBack can jump between them; rows are not. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class HeadingSemanticsTest {
    @get:Rule val rule = createComposeRule()

    private val isHeading = SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)

    @Test
    fun `titles and section labels are headings`() {
        rule.setContent {
            CoinFloatTheme {
                Column {
                    ScreenHeader("설정")
                    SectionLabel("플로팅 창")
                    ListRow(title = "테마", onClick = {})
                }
            }
        }
        rule.onNodeWithText("설정").assert(isHeading)
        rule.onNodeWithText("플로팅 창").assert(isHeading)
        rule.onNodeWithText("테마", useUnmergedTree = true).assert(!isHeading)
    }
}
