package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.InetAddress

@OptIn(ExperimentalCoroutinesApi::class)
class SocketRaceTest {
    private class Fake(val listener: WebSocketListener) : WebSocket {
        val sent = mutableListOf<String>()
        var cancelled = false
        var closed = false
        override fun request(): Request = Request.Builder().url("https://example.com/").build()
        override fun queueSize(): Long = 0L
        override fun send(text: String): Boolean = sent.add(text)
        override fun send(bytes: ByteString): Boolean = false
        override fun close(code: Int, reason: String?): Boolean { closed = true; return true }
        override fun cancel() { cancelled = true }
        fun opens() = listener.onOpen(this, answer(101))
        fun fails(response: Response? = null) = listener.onFailure(this, IOException("x"), response)
        fun answer(code: Int): Response = Response.Builder().request(request()).protocol(Protocol.HTTP_1_1).code(code).message("m").build()
    }

    private class Heard : WebSocketListener() {
        val events = mutableListOf<String>()
        override fun onOpen(webSocket: WebSocket, response: Response) { events.add("open") }
        override fun onMessage(webSocket: WebSocket, text: String) { events.add(text) }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { events.add("closed") }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { events.add("failed " + response?.code) }
    }

    private val test = TestScope(StandardTestDispatcher())
    private val made = mutableListOf<Fake>()
    private val heard = Heard()

    private fun race(scope: CoroutineScope = test): WebSocket =
        SocketRace.open(scope, heard, pace = null, hedgeMs = 1_000L) { _, l -> Fake(l).also { made.add(it) } }

    private fun pass(ms: Long) {
        test.advanceTimeBy(ms)
        test.runCurrent()
    }

    @Test
    fun aConnectionThatOpensInTimeIsTheOnlyOne() {
        val ws = race()
        pass(400)
        made[0].opens()
        pass(60_000)
        assertEquals(1, made.size)
        ws.send("hello")
        assertEquals(listOf("hello"), made[0].sent)
        made[0].listener.onMessage(made[0], "price")
        assertEquals(listOf("open", "price"), heard.events)
    }

    @Test
    fun aHangingConnectionGetsCompanyAndTheFirstToOpenWins() {
        val ws = race()
        pass(1_000)
        assertEquals(2, made.size)
        assertFalse(made[0].cancelled)                  // it may only be slow
        made[1].opens()
        assertTrue(made[0].cancelled)
        made[0].fails()                                 // the end of the one just dropped is no failure
        made[1].listener.onMessage(made[1], "price")
        pass(60_000)
        assertEquals(2, made.size)
        assertEquals(listOf("open", "price"), heard.events)
        ws.close(1000, null)
        assertTrue(made[1].closed)
    }

    @Test
    fun aSlowFirstConnectionStillWins() {
        race()
        pass(5_000)
        assertEquals(3, made.size)                      // never more than three
        made[0].opens()
        assertEquals(listOf("open"), heard.events)
        assertFalse(made[0].cancelled)
        assertTrue(made[1].cancelled && made[2].cancelled)
    }

    @Test
    fun theFailureIsReportedOnceWhenNoneIsLeft() {
        race()
        pass(1_000)
        made[0].fails()
        assertEquals(emptyList<String>(), heard.events)
        made[1].fails()
        assertEquals(listOf("failed null"), heard.events)
        pass(60_000)
        assertEquals(2, made.size)
    }

    @Test
    fun aRefusalByTheServerEndsItAtOnce() {
        race()
        pass(1_000)
        made[0].fails(made[0].answer(429))
        assertEquals(listOf("failed 429"), heard.events)
        assertTrue(made[1].cancelled)
    }

    @Test
    fun givenUpBeforeItOpenedNothingGoesOn() {
        val ws = race()
        ws.close(1000, null)
        assertTrue(made[0].cancelled)
        made[0].fails()
        pass(60_000)
        assertEquals(1, made.size)
        assertEquals(emptyList<String>(), heard.events)
    }

    @Test
    fun theWaitFollowsTheNetwork() {
        val pace = ConnectPace()
        assertEquals(ConnectPace.FIRST_MS, pace.hedgeMs())
        repeat(20) { pace.note(200) }
        assertEquals(ConnectPace.MIN_MS, pace.hedgeMs())
        pace.reset()
        pace.note(1_200)
        repeat(20) { pace.note(1_200) }
        assertTrue(pace.hedgeMs() in 1_200L..1_400L)
        repeat(10) { pace.note(9_000) }
        assertEquals(ConnectPace.MAX_MS, pace.hedgeMs())
    }

    @Test
    fun theSecondTryUsesAnotherAddress() {
        val a = InetAddress.getByName("192.0.2.1")
        val b = InetAddress.getByName("192.0.2.2")
        val six = InetAddress.getByName("2001:db8::1")
        assertEquals(listOf(b, a), AlternateDns.reorder(listOf(a, b)))
        assertEquals(listOf(a, b, six), AlternateDns.reorder(listOf(six, a, b)))
        assertEquals(listOf(a), AlternateDns.reorder(listOf(a)))
    }

    @Test
    fun whatANewDefaultNetworkMeans() {
        assertNull(AppNetwork.changeTo(null, false, "wifi"))
        assertNull(AppNetwork.changeTo("wifi", false, "wifi"))
        assertEquals(AppNetwork.Change.SWITCHED, AppNetwork.changeTo("wifi", false, "mobile"))
        assertEquals(AppNetwork.Change.UP, AppNetwork.changeTo("wifi", true, "wifi"))
    }
}
