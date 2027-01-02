package com.coinfloat.app

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performTouchInput
import com.coinfloat.app.ui.SymbolsContent
import com.coinfloat.app.ui.theme.CoinFloatTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A dragged watchlist row stays where it was dropped, although the saved order comes back only a moment later. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-mdpi")
class WatchlistDragTest {
    @get:Rule val rule = createComposeRule()

    private val names = listOf("BTC", "ETH", "SOL")
    private var list by mutableStateOf(names.map { it + "USDT" })
    private val moves = mutableListOf<Pair<String, Int>>()

    private fun top(name: String) = rule.onNodeWithContentDescription("$name 순서").fetchSemanticsNode().boundsInRoot.top

    private fun order() = names.sortedBy(::top)

    /** Drags [name] one row down and lets go; the frame after that is on screen, no animation has run on. */
    private fun dropOneDown(name: String, rowH: Float) {
        rule.onNodeWithContentDescription("$name 순서").performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, (rowH + 20f) / 10f)) }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithContentDescription("$name 순서").performTouchInput { up() }
        repeat(2) { rule.mainClock.advanceTimeByFrame() }
    }

    @Test
    fun `the rows stand in the new order right after the drop, before and after it is saved`() {
        rule.setContent {
            CoinFloatTheme {
                Column {
                    SymbolsContent({}, list, "", emptyList(), false, emptyMap(), {}, {}, {}, { s, to -> moves += s to to })
                }
            }
        }
        rule.waitForIdle()
        val slots = names.map(::top)
        val rowH = slots[1] - slots[0]

        dropOneDown("BTC", rowH)
        assertEquals(listOf("BTCUSDT" to 1), moves)
        assertEquals("not saved yet", listOf("ETH", "BTC", "SOL"), order())
        assertEquals("not saved yet", slots, listOf("ETH", "BTC", "SOL").map(::top))

        list = listOf("ETHUSDT", "BTCUSDT", "SOLUSDT")          // saved
        repeat(2) { rule.mainClock.advanceTimeByFrame() }
        assertEquals("saved", slots, listOf("ETH", "BTC", "SOL").map(::top))

        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        dropOneDown("BTC", rowH)                                // the same row once more
        assertEquals("BTCUSDT" to 2, moves.last())
        assertEquals("second drag", slots, listOf("ETH", "SOL", "BTC").map(::top))
    }
}
