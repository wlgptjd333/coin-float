package com.coinfloat.app.notification

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.coinfloat.app.MainActivity
import com.coinfloat.app.R
import com.coinfloat.app.market.ConnectionState
import com.coinfloat.app.market.MarketPrice
import com.coinfloat.app.market.PriceFormatter
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.dayChangePercent
import java.util.Locale
import com.coinfloat.app.overlay.FloatingOverlayService

object CoinFloatNotification {

    const val CHANNEL_ID = "coinfloat_overlay_service"
    const val NOTIFICATION_ID = 1001
    const val PERMISSION_NOTIFICATION_ID = 1002

    fun createNotificationChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val name = context.getString(R.string.channel_name)
            val descriptionText = context.getString(R.string.channel_description)
            val importance = NotificationManager.IMPORTANCE_LOW

            val channel = NotificationChannel(CHANNEL_ID, name, importance).apply {
                description = descriptionText
                setShowBadge(false)
                enableLights(false)
                enableVibration(false)
                setSound(null, null)
            }

            val notificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.createNotificationChannel(channel)
        }
    }

    /** What the notification shows: the first coin as the title, the others below, and the feed state if not live. */
    data class Content(val title: String, val text: String, val lines: List<String>)

    fun content(
        symbols: List<String>,
        connectionState: ConnectionState,
        isOverlayVisible: Boolean,
        prices: Map<String, MarketPrice>,
        info: Map<String, SymbolInfo>
    ): Content {
        fun line(symbol: String): String {
            val upper = symbol.uppercase()
            val base = info[upper]?.baseAsset ?: com.coinfloat.app.market.Exchange.baseOf(upper)
            val p = prices[upper] ?: return "$base\u00A0—"
            val price = PriceFormatter.formatPrice(p.price, info[upper]?.tickSize)
            // no-break spaces: one coin never splits across lines ("-8.57%" alone on the next line)
            val change = p.dayChangePercent()?.let { String.format(Locale.US, "\u00A0\u00A0%+.2f%%", it) } ?: ""
            return "$base\u00A0$price$change"
        }
        val lines = symbols.map(::line)
        // the price is only live while the window is shown and connected (the feed pauses otherwise)
        val status = when {
            !isOverlayVisible -> "숨김\u00A0·\u00A0마지막\u00A0가격"
            connectionState == ConnectionState.CONNECTED -> null
            connectionState == ConnectionState.DISCONNECTED -> "일시정지\u00A0·\u00A0마지막\u00A0가격"
            else -> "연결 중…"
        }
        val title = lines.firstOrNull() ?: "CoinFloat"
        // the collapsed view fits two more coins on a phone (a third was cut to "SOXL 37.70…"): those, then "외 N개" (the
        // expanded view lists them all); wide gaps instead of "·" separators, which ended up alone at a line's start or end
        val more = lines.drop(1)
        val rest = (more.take(2) + listOfNotNull(if (more.size > 2) "외\u00A0${more.size - 2}개" else null)).joinToString("   ")
        val text = listOfNotNull(rest.ifEmpty { null }, status).joinToString("   ").ifEmpty { "실시간" }
        return Content(title, text, lines + listOfNotNull(status))
    }

    // Cache static PendingIntents so 1Hz-0.1Hz notification price updates avoid 3 synchronous Binder IPCs per tick.
    @Volatile private var cachedOpenPi: PendingIntent? = null
    @Volatile private var cachedStopPi: PendingIntent? = null
    @Volatile private var cachedHidePi: PendingIntent? = null
    @Volatile private var cachedShowPi: PendingIntent? = null

    private fun openPi(context: Context): PendingIntent = cachedOpenPi ?: synchronized(this) {
        cachedOpenPi ?: PendingIntent.getActivity(
            context.applicationContext, 1,
            Intent(context.applicationContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        ).also { cachedOpenPi = it }
    }

    private fun stopPi(context: Context): PendingIntent = cachedStopPi ?: synchronized(this) {
        cachedStopPi ?: PendingIntent.getService(
            context.applicationContext, 2,
            Intent(context.applicationContext, FloatingOverlayService::class.java).setAction(FloatingOverlayService.ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        ).also { cachedStopPi = it }
    }

    private fun togglePi(context: Context, isOverlayVisible: Boolean): PendingIntent =
        if (isOverlayVisible) {
            cachedHidePi ?: synchronized(this) {
                cachedHidePi ?: PendingIntent.getService(
                    context.applicationContext, 3,
                    Intent(context.applicationContext, FloatingOverlayService::class.java).setAction(FloatingOverlayService.ACTION_HIDE),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                ).also { cachedHidePi = it }
            }
        } else {
            cachedShowPi ?: synchronized(this) {
                cachedShowPi ?: PendingIntent.getService(
                    context.applicationContext, 4,
                    Intent(context.applicationContext, FloatingOverlayService::class.java).setAction(FloatingOverlayService.ACTION_SHOW),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                ).also { cachedShowPi = it }
            }
        }

    /** Shown while the floating window is on but its permission was taken away; a tap opens the permission screen. */
    fun buildPermissionNotification(context: Context): Notification {
        val open = PendingIntent.getActivity(
            context.applicationContext, 5,
            Intent(
                android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                android.net.Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(context.getString(R.string.overlay_permission_lost))
            .setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    fun buildNotification(
        context: Context,
        symbols: List<String>,
        connectionState: ConnectionState,
        isOverlayVisible: Boolean,
        content: Content? = null
    ): Notification {
        val openSettingsPendingIntent = openPi(context)
        val stopPendingIntent = stopPi(context)
        val togglePendingIntent = togglePi(context, isOverlayVisible)

        val c = content ?: content(symbols, connectionState, isOverlayVisible, emptyMap(), emptyMap())

        val toggleTitle = if (isOverlayVisible) {
            context.getString(R.string.action_hide)
        } else {
            context.getString(R.string.action_show)
        }

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(c.title)
            .setContentText(c.text)
            .setStyle(NotificationCompat.InboxStyle().also { st -> c.lines.forEach { st.addLine(it) } })
            .setShowWhen(false)
            .setSilent(true)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openSettingsPendingIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)

        // Actions: [숨기기 / 표시], [종료]. Tapping the notification itself opens the app (a "설정" button did the same).
        builder.addAction(
            0,
            toggleTitle,
            togglePendingIntent
        )
        builder.addAction(
            0,
            context.getString(R.string.action_stop),
            stopPendingIntent
        )

        return builder.build()
    }
}
