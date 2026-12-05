package com.coinfloat.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.remember
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material3.Icon
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.withStyle
import com.coinfloat.app.market.dayChangePercent
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.coinfloat.app.market.ConnectionState
import com.coinfloat.app.market.MarketPrice
import com.coinfloat.app.market.PriceFormatter
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.Ticker24h
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.subtitleOf
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.SymbolDisplayMode
import com.coinfloat.app.ui.components.CoinAvatar
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.Notice
import com.coinfloat.app.ui.components.PillButton
import com.coinfloat.app.ui.components.ScreenHeader
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.components.SwitchRow
import com.coinfloat.app.ui.theme.Cf
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

@Composable
fun HomeContent(
    settings: OverlaySettings,
    isServiceActive: Boolean,
    connectionState: ConnectionState,
    regionBlocked: Boolean,
    hasOverlayPermission: Boolean,
    hasNotificationPermission: Boolean,
    prices: StateFlow<Map<String, MarketPrice>>,
    tickers: Map<String, Ticker24h>,
    symbolInfo: Map<String, SymbolInfo>,
    onStartService: () -> Unit,
    onStopService: () -> Unit,
    onShowOverlay: () -> Unit,
    onHideOverlay: () -> Unit,
    onOpenOverlayPermission: () -> Unit,
    onShowPermissionHelp: () -> Unit,
    onRequestNotificationPermission: () -> Unit,
    onOpenChart: (String) -> Unit,
    onEditSymbols: () -> Unit,
    onRefreshTickers: () -> Unit,
    onToggleOverlay: (String, Boolean) -> Unit = { _, _ -> },
    sparklines: StateFlow<Map<String, List<Float>>>? = null,
    onRefreshSparklines: () -> Unit = {}
) {
    // 24h change for the watchlist: a REST snapshot seeds it; the live stream keeps it current afterwards.
    // The small charts (last 24 h) are fetched with it, every 5 minutes while the screen is open.
    val refresh by rememberUpdatedState(onRefreshTickers)
    val refreshLines by rememberUpdatedState(onRefreshSparklines)
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(settings.selectedSymbols) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                refresh()
                refreshLines()
                delay(300_000L)
            }
        }
    }
    val lines by (sparklines ?: remember { kotlinx.coroutines.flow.MutableStateFlow(emptyMap<String, List<Float>>()) }).collectAsState()

    Column {
        ScreenHeader(title = "CoinFloat", brand = true) {
            val (label, color) = when {
                regionBlocked -> "접속 제한" to Cf.Warn
                !isServiceActive -> "시세창 꺼짐" to Cf.TextMuted
                connectionState == ConnectionState.CONNECTED -> "실시간" to Cf.Brand
                connectionState == ConnectionState.DISCONNECTED -> "대기 중" to Cf.TextMuted
                else -> "연결 중" to Cf.Warn
            }
            LiveDot(label, color)
        }

        if (regionBlocked) {
            Spacer(Modifier.height(8.dp))
            Notice(
                icon = Icons.Outlined.Layers,
                title = "이 지역에서는 시세를 받을 수 없어요",
                body = "Binance가 이 지역(미국 등)의 접속을 막고 있어요."
            )
        }

        if (!hasOverlayPermission) {
            Spacer(Modifier.height(8.dp))
            Notice(
                icon = Icons.Outlined.Layers,
                title = "다른 앱 위에 표시 권한이 필요해요",
                body = "시세창을 다른 앱 위에 띄우는 데 필요해요."
            ) {
                PillButton("권한 허용", onOpenOverlayPermission)
                PillButton("허용이 안 될 때", onShowPermissionHelp, primary = false)
            }
        } else if (!hasNotificationPermission) {
            Spacer(Modifier.height(8.dp))
            Notice(
                icon = Icons.Outlined.NotificationsNone,
                title = "알림을 허용하면 더 편해요",
                body = "알림창에서 시세창을 숨기거나 끌 수 있어요.",
                tint = Cf.Accent
            ) {
                PillButton("알림 허용", onRequestNotificationPermission)
            }
        }

        // One switch for the floating window, up top where the thumb finds it first.
        // "Shown" = service running AND window visible. Hidden from the notification counts as off here;
        // turning it on shows it again (or starts the service). Off stops the service entirely.
        val overlayOn = isServiceActive && settings.isOverlayVisible
        Spacer(Modifier.height(8.dp))
        Group {
            SwitchRow(
                title = "시세창",
                subtitle = when {
                    overlayOn -> "다른 앱 위에 ${settings.overlaySymbols.size}개 코인 표시 중"
                    isServiceActive -> "알림에서 숨겨 둠 · 켜면 다시 보여요"
                    else -> "켜면 다른 앱 위에 작은 가격 창이 떠요"
                },
                checked = overlayOn,
                enabled = hasOverlayPermission || isServiceActive,
                onCheckedChange = { if (it) onShowOverlay() else onStopService() }
            )
        }
        Spacer(Modifier.height(4.dp))

        // The first coin of the watchlist, big: what most people open the app to see.
        val hero = settings.selectedSymbols.firstOrNull()?.uppercase()
        if (hero != null) {
            Spacer(Modifier.height(4.dp))
            HeroCard(hero, prices, tickers, symbolInfo, lines[hero], onOpenChart)
            summaryOf(symbolInfo[hero]?.baseAsset ?: Exchange.baseOf(hero), lines[hero])?.let { line ->
                Spacer(Modifier.height(10.dp))
                OneLine(line)
            }
        }

        SectionLabel("관심 종목") {
            Text(
                "편집",
                style = MaterialTheme.typography.labelLarge,
                color = Cf.Accent,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClick = onEditSymbols)
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            )
        }
        Watchlist(settings, prices, tickers, symbolInfo, lines, onOpenChart, onToggleOverlay)
        Text(
            "+ 종목 추가",
            style = MaterialTheme.typography.labelLarge,
            color = Cf.Accent,
            modifier = Modifier
                .padding(horizontal = 12.dp, vertical = 4.dp)
                .clip(RoundedCornerShape(8.dp))
                .clickable(onClick = onEditSymbols)
                .padding(horizontal = 8.dp, vertical = 10.dp)
        )

        Spacer(Modifier.height(24.dp))
    }
}

/** Connection state as a small dot and a word (quieter than a pill next to the big price below it). */
@Composable
private fun LiveDot(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 4.dp)) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(6.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted)
    }
}

/** The first watchlist coin: big price, 24 h change, the last 24 h as a line. Tapping it opens the chart. */
@Composable
private fun HeroCard(
    symbol: String,
    pricesFlow: StateFlow<Map<String, MarketPrice>>,
    tickers: Map<String, Ticker24h>,
    symbolInfo: Map<String, SymbolInfo>,
    line: List<Float>?,
    onOpenChart: (String) -> Unit
) {
    val prices by pricesFlow.collectAsState()
    val info = symbolInfo[symbol]
    val base = info?.baseAsset ?: Exchange.baseOf(symbol)
    val mp = prices[symbol]
    val change = mp?.dayChangePercent() ?: tickers[symbol]?.priceChangePercent
    val diff = run {
        val p = mp?.price?.toDouble(); val o = mp?.dayOpen?.toDouble()
        if (p != null && o != null) (p - o) else tickers[symbol]?.priceChange?.toDouble()
    }
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val dirColor = when {
        change == null -> Cf.TextMuted
        change >= 0f -> updown.up
        else -> updown.down
    }
    Column(
        modifier = Modifier
            .padding(horizontal = 16.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Cf.Surface)
            .clickable(onClickLabel = "차트 열기") { onOpenChart(symbol) }
    ) {
        Column(Modifier.padding(start = 18.dp, end = 18.dp, top = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "$base · ${subtitleOf(symbol, info)}",
                    style = MaterialTheme.typography.labelLarge,
                    color = Cf.TextMuted,
                    maxLines = 1,
                    modifier = Modifier.weight(1f)
                )
                Text("차트 ›", style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted)
            }
            Spacer(Modifier.height(4.dp))
            Text(
                PriceFormatter.formatPrice(mp?.price, info?.tickSize),
                fontSize = 36.sp,
                lineHeight = 40.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = (-0.5).sp,
                color = Cf.Text,
                style = MaterialTheme.typography.headlineSmall.copy(fontFeatureSettings = "tnum")
            )
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    buildString {
                        if (change == null) append("—") else {
                            append(if (change >= 0f) "▲ " else "▼ ")
                            if (diff != null) append(PriceFormatter.formatPrice(java.math.BigDecimal.valueOf(kotlin.math.abs(diff)), info?.tickSize)).append(" (")
                            append("%.2f%%".format(kotlin.math.abs(change)))
                            if (diff != null) append(")")
                        }
                    },
                    style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.Bold,
                    color = dirColor
                )
                Spacer(Modifier.width(6.dp))
                Text("24시간", style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted)
            }
            Spacer(Modifier.height(10.dp))
        }
        if (line != null) {
            Sparkline(line, dirColor, fill = true, modifier = Modifier.fillMaxWidth().height(56.dp))
        } else {
            Spacer(Modifier.height(14.dp))
        }
    }
}

/** One plain sentence about the first coin, from its last 24 h: the last hour and where it sits in the day's range. */
private fun summaryOf(base: String, line: List<Float>?): String? {
    if (line == null || line.size < 3) return null
    val last = line.last()
    val hourAgo = line[line.size - 3]                      // 30-minute candles: two back is one hour ago
    if (hourAgo <= 0f) return null
    val hour = (last - hourAgo) / hourAgo * 100f
    val hi = line.max(); val lo = line.min()
    val pos = if (hi > lo) (last - lo) / (hi - lo) else 0.5f
    val where = when {
        pos >= 0.8f -> "하루 범위의 위쪽(고점 근처)"
        pos <= 0.2f -> "하루 범위의 아래쪽(저점 근처)"
        else -> "하루 범위의 가운데"
    }
    val move = when {
        kotlin.math.abs(hour) < 0.15f -> "최근 1시간 거의 그대로"
        hour > 0f -> "최근 1시간 %.2f%% 올랐고".format(hour)
        else -> "최근 1시간 %.2f%% 내렸고".format(-hour)
    }
    val joint = if (kotlin.math.abs(hour) < 0.15f) "이고" else ""
    return "$base $move$joint, 지금은 ${where}예요."
}

@Composable
private fun OneLine(text: String) {
    Row(
        modifier = Modifier
            .padding(horizontal = 16.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Cf.Surface)
            .padding(horizontal = 18.dp, vertical = 13.dp),
        verticalAlignment = Alignment.Top
    ) {
        Box(Modifier.padding(top = 7.dp).size(6.dp).clip(CircleShape).background(Cf.Accent))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = Cf.Text)
    }
}

/** A price line; with [fill] a soft wash under it fading down. */
@Composable
fun Sparkline(values: List<Float>, color: Color, modifier: Modifier = Modifier, fill: Boolean = false) {
    androidx.compose.foundation.Canvas(modifier) {
        if (values.size < 2) return@Canvas
        val lo = values.min(); val hi = values.max()
        val span = (hi - lo).takeIf { it > 0f } ?: 1f
        val pad = 2.dp.toPx()
        val stepX = size.width / (values.size - 1)
        fun y(v: Float) = pad + (size.height - pad * 2) * (1f - (v - lo) / span)
        val path = androidx.compose.ui.graphics.Path().apply {
            moveTo(0f, y(values[0]))
            for (i in 1 until values.size) lineTo(i * stepX, y(values[i]))
        }
        if (fill) {
            val area = androidx.compose.ui.graphics.Path().apply {
                addPath(path)
                lineTo(size.width, size.height)
                lineTo(0f, size.height)
                close()
            }
            drawPath(area, Brush.verticalGradient(listOf(color.copy(alpha = 0.22f), color.copy(alpha = 0f))))
        }
        drawPath(
            path, color,
            style = androidx.compose.ui.graphics.drawscope.Stroke(
                width = 1.8.dp.toPx(),
                cap = androidx.compose.ui.graphics.StrokeCap.Round,
                join = androidx.compose.ui.graphics.StrokeJoin.Round
            )
        )
    }
}

@Composable
private fun Watchlist(
    settings: OverlaySettings,
    pricesFlow: StateFlow<Map<String, MarketPrice>>,
    tickers: Map<String, Ticker24h>,
    symbolInfo: Map<String, SymbolInfo>,
    lines: Map<String, List<Float>>,
    onOpenChart: (String) -> Unit,
    onToggleOverlay: (String, Boolean) -> Unit
) {
    // Collected here so a price tick recomposes only the list.
    val prices by pricesFlow.collectAsState()
    val symbols = settings.selectedSymbols
    val shownCount = settings.overlaySymbols.size
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    Group {
        symbols.forEachIndexed { i, sym -> key(sym) {
            val upper = sym.uppercase()
            val info = symbolInfo[upper]
            val base = info?.baseAsset ?: Exchange.baseOf(upper)
            val price = prices[upper]?.price
            val change = prices[upper]?.dayChangePercent() ?: tickers[upper]?.priceChangePercent
            val onOverlay = settings.isOnOverlay(upper)
            // the last one shown stays (the window never goes empty)
            val canHide = !onOverlay || shownCount > 1
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 60.dp)
                    .clickable { onOpenChart(upper) }
                    .padding(start = 16.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                CoinAvatar(base, size = 30)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.width(72.dp)) {
                    Text(base, style = MaterialTheme.typography.titleSmall, color = Cf.Text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(subtitleOf(upper, info), style = MaterialTheme.typography.labelSmall, color = Cf.TextFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                val line = lines[upper]
                Box(Modifier.weight(1f).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                    if (line != null) {
                        Sparkline(
                            line,
                            if (change == null) Cf.TextMuted else if (change >= 0f) updown.up else updown.down,
                            modifier = Modifier.width(60.dp).height(22.dp)
                        )
                    }
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        PriceFormatter.formatPrice(price, info?.tickSize),
                        // fixed-width digits: prices do not jitter as they tick
                        style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum", fontSize = 15.sp),
                        color = Cf.Text
                    )
                    Spacer(Modifier.height(2.dp))
                    ChangeTag(change)
                }
                Spacer(Modifier.width(10.dp))
                OverlayChip(on = onOverlay, enabled = canHide) { onToggleOverlay(upper, !onOverlay) }
            }
            if (i < symbols.size - 1) GroupDivider(startInset = 16)
        } }
    }
}

/** On the floating window or not, as a labelled chip ("시세창"): clearer than an eye icon. */
@Composable
private fun OverlayChip(on: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(14.dp))
            .clickable(enabled = enabled, onClickLabel = if (on) "시세창에서 숨기기" else "시세창에 표시", onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Text(
            "시세창",
            style = MaterialTheme.typography.labelSmall,
            fontWeight = if (on) FontWeight.Bold else FontWeight.Medium,
            color = if (on) Cf.Accent else Cf.TextMuted,
            modifier = Modifier
                .clip(RoundedCornerShape(14.dp))
                .then(
                    if (on) Modifier.background(Cf.Accent.copy(alpha = 0.16f))
                    else Modifier.border(1.dp, Cf.Line, RoundedCornerShape(14.dp))
                )
                .padding(horizontal = 10.dp, vertical = 6.dp)
        )
    }
}

@Composable
private fun ChangeTag(change: Float?) {
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val color = when {
        change == null -> Cf.TextFaint
        change >= 0f -> updown.up
        else -> updown.down
    }
    Text(
        text = when {
            change == null -> "—"
            change >= 0f -> "▲ %.2f%%".format(change)
            else -> "▼ %.2f%%".format(-change)
        },
        style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
        fontWeight = FontWeight.SemiBold,
        color = color
    )
}

/** The floating window as it will look, on a mock phone wallpaper. */
@Composable
fun OverlayPreview(settings: OverlaySettings, modifier: Modifier = Modifier) {
    fun parse(hex: String, alpha: Float, fallback: Color): Color = runCatching {
        val c = android.graphics.Color.parseColor(hex)
        Color(android.graphics.Color.red(c) / 255f, android.graphics.Color.green(c) / 255f, android.graphics.Color.blue(c) / 255f, alpha)
    }.getOrDefault(fallback)

    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val bg = parse(settings.backgroundColorHex, settings.backgroundOpacity.coerceIn(0f, 1f), Color(0xCC1E2024))
    val text = parse(settings.textColorHex, settings.textOpacity.coerceIn(0.1f, 1f), Color(0xFF65D69A))
    val stroke = parse(settings.backgroundColorHex, (settings.backgroundOpacity.coerceIn(0f, 1f) * 1.5f).coerceIn(0.2f, 0.85f), Color.Gray)

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(132.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Brush.linearGradient(listOf(Color(0xFF2B3A55), Color(0xFF1B2333), Color(0xFF3A2F45))))
    ) {
        // a hint of app content behind the window
        Column(Modifier.padding(start = 16.dp, top = 54.dp)) {
            repeat(3) { r ->
                Box(
                    Modifier
                        .padding(bottom = 8.dp)
                        .width((150 - r * 30).dp)
                        .height(8.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color.White.copy(alpha = 0.08f))
                )
            }
        }
        Box(
            modifier = Modifier
                .padding(12.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(bg)
                .border(1.dp, stroke, RoundedCornerShape(6.dp))
                .padding(horizontal = (settings.paddingDp * 1.5f + 4f).dp, vertical = (settings.paddingDp + 2f).dp)
        ) {
            Column {
                listOf(
                    Triple("BTCUSDT", "BTC", "85,136.70") to 0.99f,
                    Triple("ETHUSDT", "ETH", "3,240.20") to -1.42f
                ).forEach { (row, change) ->
                    val (full, short, p) = row
                    val label = when (settings.symbolDisplayMode) {
                        SymbolDisplayMode.FULL -> "$full "
                        SymbolDisplayMode.SHORT -> "$short "
                        SymbolDisplayMode.HIDDEN -> ""
                    }
                    val line = buildAnnotatedString {
                        append(label)
                        if (settings.priceColorByChange) {
                            withStyle(SpanStyle(color = (if (change >= 0f) updown.up else updown.down).copy(alpha = text.alpha))) { append(p) }
                        } else append(p)
                        if (settings.show24hChange) {
                            withStyle(SpanStyle(color = (if (change >= 0f) updown.up else updown.down).copy(alpha = text.alpha))) {
                                append(" %+.2f%%".format(change))
                            }
                        }
                    }
                    Text(
                        line,
                        color = text,
                        fontSize = settings.fontSizeSp.sp,
                        fontFamily = FontFamily.Monospace,
                        lineHeight = settings.fontSizeSp.sp * 1.25f
                    )
                }
            }
        }
    }
}
