package com.coinfloat.app.settings

/** A watchlist coin as it was just before the ✕: where it stood and whether it was on the floating window. */
data class RemovedSymbol(val symbol: String, val index: Int, val onOverlay: Boolean)

object SymbolUndo {
    /**
     * Puts a run of deleted coins back where they were. They are re-inserted newest first, so each index means
     * what it meant when that coin was removed; a coin added again in the meantime is left where it is now.
     */
    fun restore(list: List<String>, hidden: Set<String>, removed: List<RemovedSymbol>): Pair<List<String>, Set<String>> {
        val out = list.toMutableList()
        val hid = hidden.toMutableSet()
        removed.asReversed().forEach { r ->
            if (r.symbol in out) return@forEach
            out.add(r.index.coerceIn(0, out.size), r.symbol)
            if (r.onOverlay) hid.remove(r.symbol) else hid.add(r.symbol)
        }
        return out to hid
    }
}
