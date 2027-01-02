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

    private fun show() {
        rule.setContent {
            CoinFloatTheme {
                Column {
                    SymbolsContent({}, list, "", emptyList(), false, emptyMap(), {}, {}, {}, { s, to -> moves += s to to })
                }
            }
        }
        rule.waitForIdle()
    }

    /** Drags [name] one row down; the finger stays on it. */
    private fun dragOneDown(name: String) {
        val rowH = top(names[1]) - top(names[0])
        rule.onNodeWithContentDescription("$name 순서").performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, (kotlin.math.abs(rowH) + 20f) / 10f)) }
        }
        rule.waitForIdle()
    }

    private fun letGo(name: String) = rule.onNodeWithContentDescription("$name 순서").performTouchInput { up() }

    @Test
    fun `the new order stays before and after it is saved, for the same row twice`() {
        show()
        dragOneDown("BTC"); letGo("BTC")
        rule.waitForIdle()
        assertEquals(listOf("BTCUSDT" to 1), moves)
        assertEquals("not saved yet", listOf("ETH", "BTC", "SOL"), order())
        list = listOf("ETHUSDT", "BTCUSDT", "SOLUSDT")
        rule.waitForIdle()
        assertEquals("saved", listOf("ETH", "BTC", "SOL"), order())
        dragOneDown("BTC"); letGo("BTC")
        rule.waitForIdle()
        assertEquals("BTCUSDT" to 2, moves.last())
        assertEquals("second drag", listOf("ETH", "SOL", "BTC"), order())
    }

    @Test
    fun `right after the drop the rows stand exactly in their places, with no slide`() {
        show()
        val slots = names.map(::top)
        dragOneDown("BTC")
        rule.mainClock.autoAdvance = false
        letGo("BTC")
        rule.waitForIdle()                                      // the state is seen; the clock stands still
        repeat(2) { rule.mainClock.advanceTimeByFrame(); rule.waitForIdle() }
        assertEquals(slots, listOf("ETH", "BTC", "SOL").map(::top))
    }
}
