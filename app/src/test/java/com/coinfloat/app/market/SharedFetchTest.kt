package com.coinfloat.app.market

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

class SharedFetchTest {

    @Test
    fun screensAskingAtOnceShareOneDownload() = runTest {
        // before: the market list and the home radar each downloaded every contract's 24 h stats
        var now = 1_000L
        val shared = SharedFetch<List<Int>>(15_000L, clock = { now })
        var downloads = 0
        val gate = CompletableDeferred<Unit>()
        val load: suspend () -> List<Int> = { downloads++; gate.await(); listOf(downloads) }
        val callers = List(3) { async { shared.get(load) } }
        yield()
        gate.complete(Unit)
        assertEquals(List(3) { listOf(1) }, callers.awaitAll())
        assertEquals(1, downloads)
        now += 14_999L
        assertEquals(listOf(1), shared.get(load))                     // right after: the same answer
        assertEquals(1, downloads)
        now += 1L
        assertEquals(listOf(2), shared.get(load))                     // older: downloaded again
        assertEquals(2, downloads)
    }

    @Test
    fun aFailureOrARefusedAnswerIsNotKept() = runTest {
        val shared = SharedFetch<List<Int>>(15_000L, keep = { it.isNotEmpty() }, clock = { 0L })
        try {
            shared.get { throw java.io.IOException("down") }
            fail()
        } catch (_: java.io.IOException) {
        }
        assertEquals(emptyList<Int>(), shared.get { emptyList() })
        assertEquals(listOf(7), shared.get { listOf(7) })
        assertEquals(listOf(7), shared.get { listOf(8) })
    }
}
