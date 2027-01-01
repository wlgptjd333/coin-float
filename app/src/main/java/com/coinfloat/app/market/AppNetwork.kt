package com.coinfloat.app.market

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import com.coinfloat.app.overlay.FloatingOverlayService
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow

/**
 * The network as the app's own screens need it, listened to only while one of them is on screen (the floating window's
 * service has its own listener). Without it an open chart learned of a new network only when its connections timed out.
 */
object AppNetwork {
    enum class Change { UP, SWITCHED, DOWN }

    private val _changes = MutableSharedFlow<Change>(extraBufferCapacity = 4, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val changes: SharedFlow<Change> = _changes

    private var callback: ConnectivityManager.NetworkCallback? = null

    /** What a network that became the default means after [last] (null: none so far), [down] when it had gone away. */
    fun <T> changeTo(last: T?, down: Boolean, next: T): Change? = when {
        down -> Change.UP
        last == null || last == next -> null            // the first report after starting to listen, or a repeat
        else -> Change.SWITCHED
    }

    fun start(context: Context) {
        // Idle REST connections kept from before: the phone slept or changed networks meanwhile, and one that died without
        // a word takes the next request with it for 10 s. A new one costs a few hundred bytes and one round trip.
        HttpClients.dropIdle()
        val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        stop(context)
        val cb = object : ConnectivityManager.NetworkCallback() {
            private var last: Network? = null
            // Seed from activeNetwork before registering so starting offline and later coming online emits Change.UP.
            private var down = runCatching { cm.activeNetwork == null }.getOrDefault(false)

            override fun onAvailable(network: Network) {
                val change = changeTo(last, down, network)
                last = network
                down = false
                if (change == null) return
                HttpClients.dropIdle()
                ConnectPace.sockets.reset()
                // the floating window's service does this itself while it runs
                if (!FloatingOverlayService.isServiceActive.value) MarketDataRepository.getInstance().reconnectNow()
                _changes.tryEmit(change)
            }

            override fun onLost(network: Network) {
                if (network != last) return
                down = true
                _changes.tryEmit(Change.DOWN)
            }
        }
        runCatching { cm.registerDefaultNetworkCallback(cb) }.onSuccess { callback = cb }
    }

    fun stop(context: Context) {
        val cb = callback ?: return
        callback = null
        HttpClients.dropIdle()           // nothing left for the server to close later, which would wake the radio
        val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        runCatching { cm.unregisterNetworkCallback(cb) }
    }
}
