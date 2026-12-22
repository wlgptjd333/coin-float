package com.coinfloat.app.market

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.asResponseBody
import okio.Buffer
import okio.ForwardingSource
import okio.Timeout
import okio.buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.coroutines.CoroutineContext

class AwaitCallTest {

    /** Runs coroutine steps only when asked, so a cancellation can land between a resume and the coroutine running. */
    private class StepDispatcher : CoroutineDispatcher() {
        val queue = ArrayDeque<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { queue.addLast(block) }
        fun runAll() { while (queue.isNotEmpty()) queue.removeFirst().run() }
    }

    private class FakeCall : Call {
        private val req = Request.Builder().url("https://example.invalid/x").build()
        var callback: Callback? = null
        var cancelled = false
        override fun request() = req
        override fun execute(): Response = throw UnsupportedOperationException()
        override fun enqueue(responseCallback: Callback) { callback = responseCallback }
        override fun cancel() { cancelled = true }
        override fun isExecuted() = callback != null
        override fun isCanceled() = cancelled
        override fun timeout() = Timeout.NONE
        override fun clone(): Call = FakeCall()
    }

    private var bodyClosed = false

    private fun response(call: Call): Response {
        val source = object : ForwardingSource(Buffer().writeUtf8("{}")) {
            override fun close() { bodyClosed = true; super.close() }
        }.buffer()
        return Response.Builder().request(call.request()).protocol(Protocol.HTTP_1_1).code(200).message("OK")
            .body(source.asResponseBody(null, 2L)).build()
    }

    @Test
    fun aResponseIsHandedOver() {
        val d = StepDispatcher()
        val call = FakeCall()
        var got: Response? = null
        CoroutineScope(d).launch { got = awaitCall(call) }
        d.runAll()
        call.callback!!.onResponse(call, response(call))
        d.runAll()
        assertEquals(200, got?.code)
        assertFalse(bodyClosed)
    }

    @Test
    fun cancelledBeforeTheAnswerClosesItAndCancelsTheCall() {
        val d = StepDispatcher()
        val call = FakeCall()
        val job = CoroutineScope(d).launch { awaitCall(call) }
        d.runAll()
        job.cancel()
        d.runAll()
        assertTrue(call.cancelled)
        call.callback!!.onResponse(call, response(call))
        assertTrue(bodyClosed)
    }

    @Test
    fun cancelledAfterTheAnswerArrivedButBeforeTheCoroutineRanClosesIt() {
        // before: the response was handed to a coroutine that was already cancelled and never closed (connection leak)
        val d = StepDispatcher()
        val call = FakeCall()
        var got: Response? = null
        val job = CoroutineScope(d).launch { got = awaitCall(call) }
        d.runAll()
        call.callback!!.onResponse(call, response(call))   // resumes: the coroutine is queued, not run yet
        job.cancel()
        d.runAll()
        assertEquals(null, got)
        assertTrue(bodyClosed)
    }
}
