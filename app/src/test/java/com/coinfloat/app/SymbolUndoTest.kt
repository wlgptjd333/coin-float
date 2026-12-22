package com.coinfloat.app

import com.coinfloat.app.settings.RemovedSymbol
import com.coinfloat.app.settings.SymbolUndo
import com.coinfloat.app.ui.undoLabel
import org.junit.Assert.assertEquals
import org.junit.Test

class SymbolUndoTest {
    @Test
    fun `a quick run of deletes comes back in the original order`() {
        val start = listOf("BTCUSDT", "ETHUSDT", "HL-HYPE", "VAR-SOXL", "SOLUSDT")
        // delete ETH (1), then SOXL (index 2 in the shorter list), then BTC (0)
        val removed = listOf(
            RemovedSymbol("ETHUSDT", 1, true),
            RemovedSymbol("VAR-SOXL", 2, false),
            RemovedSymbol("BTCUSDT", 0, true)
        )
        val (list, hidden) = SymbolUndo.restore(listOf("HL-HYPE", "SOLUSDT"), emptySet(), removed)
        assertEquals(start, list)
        assertEquals(setOf("VAR-SOXL"), hidden)
    }

    @Test
    fun `a coin added again meanwhile stays where it is, and a far index is clamped`() {
        val (list, _) = SymbolUndo.restore(
            listOf("SOLUSDT", "BTCUSDT"), emptySet(),
            listOf(RemovedSymbol("BTCUSDT", 0, true), RemovedSymbol("ETHUSDT", 9, true))
        )
        assertEquals(listOf("SOLUSDT", "BTCUSDT", "ETHUSDT"), list)
    }

    @Test
    fun `the pill names one coin and counts several`() {
        assertEquals("BTC 삭제됨", undoLabel(listOf(RemovedSymbol("BTCUSDT", 0, true))))
        assertEquals("2개 삭제됨", undoLabel(listOf(RemovedSymbol("BTCUSDT", 0, true), RemovedSymbol("ETHUSDT", 0, true))))
    }
}
