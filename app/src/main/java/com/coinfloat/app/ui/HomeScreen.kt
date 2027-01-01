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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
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
import com.coinfloat.app.market.shortSubtitleOf
import com.coinfloat.app.market.shownPercent
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.SymbolDisplayMode
import com.coinfloat.app.ui.components.CoinAvatar
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.LinkSwitchRow
import com.coinfloat.app.ui.components.Notice
import com.coinfloat.app.ui.components.PillButton
import com.coinfloat.app.ui.components.ScreenHeader
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.components.SwitchRow
import com.coinfloat.app.ui.theme.Cf
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map

@Composable
fun HomeContent(
    settings: OverlaySettings,
    isServiceActive: Boolean,
    connectionState: ConnectionState,
    regionBlocked: Boolean,
    hasOverlayPermission: Boolean,
    hasNotificationPermission: Boolean,
    alertNotifReachable: Boolean = true,
    prices: StateFlow<Map<String, MarketPrice>>,
    tickers: Map<String, Ticker24h>,
    symbolInfo: Map<String, SymbolInfo>,
    onStopService: () -> Unit,
    onShowOverlay: () -> Unit,
    onOpenOverlayPermission: () -> Unit,
    onShowPermissionHelp: () -> Unit,
    onRequestNotificationPermission: () -> Unit,
    onOpenChart: (String) -> Unit,
    onOpenBrief: (String) -> Unit = onOpenChart,
    onEditSymbols: () -> Unit,
    onOpenFloating: () -> Unit = {},
    onRefreshTickers: () -> Unit,
    sparklines: StateFlow<Map<String, List<Float>>>,
    onRefreshSparklines: () -> Unit = {},
    radarItems: StateFlow<List<com.coinfloat.app.market.RadarItem>>,
    onRefreshRadar: () -> Unit = {},
    onOpenRadar: () -> Unit = {},
    alertsOn: Boolean = true,
    alertsCount: Int = 0,
    onAlertsChange: (Boolean) -> Unit = {},
    onRefreshAlerts: () -> Unit = {}
) {
    // 24h change for the watchlist: a REST snapshot seeds it; the live stream keeps it current afterwards.
    // The small charts (last 24 h) are fetched with it, every 5 minutes while the screen is open.
    val refresh by rememberUpdatedState(onRefreshTickers)
    val refreshLines by rememberUpdatedState(onRefreshSparklines)
    val refreshRadar by rememberUpdatedState(onRefreshRadar)
    val refreshAlerts by rememberUpdatedState(onRefreshAlerts)
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(settings.selectedSymbols) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            refreshAlerts()                                  // the chart page may have switched alerts on or off
            while (true) {
                refresh()
                refreshLines()
                refreshRadar()
                delay(300_000L)
            }
        }
    }
    val lines by sparklines.collectAsState()
    val radar by radarItems.collectAsState()

    Column {
        ScreenHeader(title = "CoinFloat", brand = true) {
            val (label, color) = when {
                regionBlocked -> "접속 제한" to Cf.Warn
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
                body = "Binance가 이 지역의 접속을 막고 있어요."
            )
        }

        // the permission ask shows once the floating window's switch was tapped without it, not to everyone who opens
        // the app for the chart only
        var wantsOverlay by androidx.compose.runtime.saveable.rememberSaveable { androidx.compose.runtime.mutableStateOf(false) }
        // back from the system screen with the permission: finish what the tap asked for, instead of leaving the switch
        // off and making the user tap it a second time
        val showOverlayNow by rememberUpdatedState(onShowOverlay)
        LaunchedEffect(hasOverlayPermission) {
            if (hasOverlayPermission && wantsOverlay) {
                wantsOverlay = false
                showOverlayNow()
            }
        }
        if (!hasOverlayPermission && wantsOverlay) {
            Spacer(Modifier.height(8.dp))
            Notice(
                icon = Icons.Outlined.Layers,
                title = "다른 앱 위에 표시 권한이 필요해요",
                body = "플로팅 창을 다른 앱 위에 띄우는 데 필요해요."
            ) {
                PillButton("권한 허용", onOpenOverlayPermission)
                PillButton("허용이 안 될 때", onShowPermissionHelp, primary = false)
            }
        } else if ((!hasNotificationPermission && (alertsOn && alertsCount > 0 || isServiceActive)) ||
            (hasNotificationPermission && !alertNotifReachable && alertsOn && alertsCount > 0)
        ) {
            val channelOnly = hasNotificationPermission && !alertNotifReachable
            Spacer(Modifier.height(8.dp))
            Notice(
                icon = Icons.Outlined.NotificationsNone,
                title = when {
                    channelOnly -> "차트 알람 알림이 꺼져 있어요"
                    alertsOn && alertsCount > 0 -> "알림 권한이 꺼져 있어요"
                    else -> "알림 권한이 필요해요"
                },
                body = if (alertsOn && alertsCount > 0) "알림을 허용해야 알람이 울려요." else "알림을 허용하면 알림창에서 플로팅 창을 끌 수 있어요.",
                tint = Cf.Accent
            ) {
                PillButton(if (channelOnly) "알림 설정" else "알림 허용", onRequestNotificationPermission)
            }
        }

        // One switch for the floating window, up top where the thumb finds it first.
        // "Shown" = service running AND window visible. Hidden from the notification counts as off here;
        // turning it on shows it again (or starts the service). Off stops the service entirely.
        val overlayOn = isServiceActive && settings.isOverlayVisible && hasOverlayPermission
        // landscape / tablet: the switch moves under the big card (left column), so the list starts right under the header
        val wide = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 680 && settings.selectedSymbols.size > 1
        val switchPart: @Composable () -> Unit = { Group {
            // the text opens its settings, the switch turns it on: two targets with a line between them
            LinkSwitchRow(
                title = "플로팅 창",
                link = "설정 ›",
                onOpen = onOpenFloating,
                subtitle = when {
                    overlayOn -> "종목 ${settings.overlaySymbols.size}개 표시 중"
                    isServiceActive && hasOverlayPermission -> "숨겨 둠"
                    else -> "다른 앱 위에 가격을 띄워요"
                },
                checked = overlayOn,
                onCheckedChange = {
                    when {
                        !it -> onStopService()
                        hasOverlayPermission -> onShowOverlay()
                        else -> { wantsOverlay = true; onOpenOverlayPermission() }
                    }
                }
            )
            GroupDivider()
            // every alert in one switch, next to the floating window's: the two things that run while the app is closed
            SwitchRow(
                title = "알람",
                subtitle = when {
                    !alertsOn -> "모두 꺼짐"
                    alertsCount == 0 -> "켜진 알람 없음"
                    else -> "${alertsCount}개 켜짐"
                },
                checked = alertsOn,
                onCheckedChange = onAlertsChange
            )
        } }
        if (!wide) {
            Spacer(Modifier.height(8.dp))
            switchPart()
            Spacer(Modifier.height(4.dp))
        }

        SectionLabel("관심 종목") {
            Box(
                modifier = Modifier
                    .heightIn(min = 40.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClick = onEditSymbols)
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "편집",
                    style = MaterialTheme.typography.labelLarge,
                    color = Cf.Accent
                )
            }
        }
        // The first coin of the watchlist, big: what most people open the app to see.
        val hero = settings.selectedSymbols.firstOrNull()?.uppercase()
        val heroPart: @Composable () -> Unit = {
            if (hero != null) {
                HeroCard(hero, prices, tickers, symbolInfo, lines[hero], onOpenChart)
                val canBrief = Exchange.of(hero) == Exchange.BINANCE
                summaryOf(symbolInfo[hero]?.baseAsset ?: Exchange.baseOf(hero), lines[hero])?.let { line ->
                    Spacer(Modifier.height(10.dp))
                    OneLine(line, cta = if (canBrief) "브리핑 ›" else "차트 ›") {
                        if (canBrief) onOpenBrief(hero) else onOpenChart(hero)
                    }
                }
            }
        }
        // the rest of the watchlist (the first coin is the card above: listing it again would only repeat it)
        val listPart: @Composable () -> Unit = {
            if (settings.selectedSymbols.size > 1) Watchlist(settings, prices, tickers, symbolInfo, lines, onOpenChart)
        }
        Box {
            if (wide) {
                // landscape / tablet: the big card and the list side by side instead of one narrow column with empty sides
                Row(verticalAlignment = Alignment.Top) {
                    Column(Modifier.weight(1f)) { heroPart(); Spacer(Modifier.height(12.dp)); switchPart() }
                    Column(Modifier.weight(1f)) { listPart() }
                }
            } else {
                Column {
                    heroPart()
                    if (settings.selectedSymbols.size > 1) Spacer(Modifier.height(12.dp))
                    listPart()
                }
            }
        }
        if (radar.isNotEmpty()) {
            Spacer(Modifier.height(14.dp))
            // the whole line opens the full radar
            SectionLabel("시장 레이더", Modifier.heightIn(min = 44.dp).clickable(role = Role.Button, onClick = onOpenRadar)) {
                Text("전체 ›", style = MaterialTheme.typography.labelLarge, color = Cf.Accent, modifier = Modifier.padding(horizontal = 10.dp))
            }
            MarketRadarCard(radar, symbolInfo, onOpenChart)
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun MarketRadarCard(
    items: List<com.coinfloat.app.market.RadarItem>,
    symbolInfo: Map<String, SymbolInfo>,
    onOpenChart: (String) -> Unit
) {
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    Group {
        items.forEachIndexed { idx, item ->
            if (idx > 0) GroupDivider()
            val base = symbolInfo[item.symbol]?.baseAsset ?: Exchange.baseOf(item.symbol)
            val valColor = when (item.positive) {
                true -> updown.up
                false -> updown.down
                null -> Cf.TextMuted
            }
            RadarRow(base, item.tag, item.value, valColor) { onOpenChart(item.symbol) }
        }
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
    val mp by pricesFlow.collectSymbolWhileStarted(symbol)
    val info = symbolInfo[symbol]
    val base = info?.baseAsset ?: Exchange.baseOf(symbol)
    // as shown (two decimals): a -0.004% day is "▲ 0.00%" like the floating window, not a red "▼ 0.00%"
    val change = (mp?.dayChangePercent() ?: tickers[symbol]?.priceChangePercent)?.let(::shownPercent)
    val diff = run {
        val p = mp?.price?.toDouble(); val o = mp?.dayOpen?.toDouble()
        (if (p != null && o != null) (p - o) else tickers[symbol]?.priceChange?.toDouble())?.takeIf { it.isFinite() }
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
                    "$base · ${shortSubtitleOf(symbol, info)}",
                    style = MaterialTheme.typography.labelLarge,
                    color = Cf.TextMuted,
                    maxLines = 1,
                    modifier = Modifier.weight(1f)
                )
                Text("차트 ›", style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted)
            }
            Spacer(Modifier.height(4.dp))
            val priceText = PriceFormatter.formatPrice(mp?.price ?: line?.lastOrNull()?.takeIf { it.isFinite() }?.toBigDecimal(), info?.tickSize)
            val heroSize = when {
                priceText.length > 12 -> 26.sp
                priceText.length > 10 -> 30.sp
                else -> 36.sp
            }
            Text(
                priceText,
                fontSize = heroSize,
                lineHeight = heroSize * 1.12f,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = (-0.5).sp,
                color = Cf.Text,
                maxLines = 1,
                softWrap = false,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.headlineSmall.copy(fontFeatureSettings = "tnum")
            )
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    buildString {
                        // nothing yet: the big price above already shows a dash (a space keeps the line's height)
                        if (change == null) append(" ") else {
                            // Omit a negative price diff when shownPercent rounded -0.004% to +0.00% (avoids green "▲ 4.00 (0.00%)").
                            val showDiff = diff != null && (change > 0f && diff >= 0.0 || change < 0f && diff <= 0.0 || change == 0f && diff == 0.0)
                            append(if (change >= 0f) "▲ " else "▼ ")
                            if (showDiff) append(PriceFormatter.formatPrice(java.math.BigDecimal.valueOf(kotlin.math.abs(diff!!)), info?.tickSize)).append(" (")
                            append(pct("%.2f%%", kotlin.math.abs(change)))
                            if (showDiff) append(")")
                        }
                    },
                    style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.Bold,
                    color = dirColor,
                    modifier = Modifier.semantics { contentDescription = changeSpoken(change) }
                )
                Spacer(Modifier.width(6.dp))
                if (change != null) Text("24시간", style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted)
            }
            Spacer(Modifier.height(10.dp))
        }
        if (line != null) {
            Sparkline(line, dirColor, fill = true, modifier = Modifier.fillMaxWidth().height(56.dp))
        } else {
            // Reserve the sparkline height while loading so the Watchlist below never jumps mid-tap.
            Box(Modifier.fillMaxWidth().height(56.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.padding(horizontal = 18.dp).fillMaxWidth().height(1.dp).background(Cf.Line))
            }
        }
    }
}

/** One short line about the first coin, from its last 24 h: the last hour and where it sits in the day's range. */
private fun summaryOf(base: String, line: List<Float>?): String? {
    if (line == null || line.size < 13) return null
    val last = line.last()
    // 5-minute candles: twelve back is one hour ago, the same reference the chart's market briefing uses
    val hourAgo = line[line.size - 13]
    if (hourAgo <= 0f) return null
    val hour = (last - hourAgo) / hourAgo * 100f
    val hi = line.max(); val lo = line.min()
    val pos = if (hi > lo) (last - lo) / (hi - lo) else 0.5f
    val where = when {
        pos >= 0.8f -> "하루 고점 근처"
        pos <= 0.2f -> "하루 저점 근처"
        else -> "하루 중간쯤"
    }
    val move = if (kotlin.math.abs(hour) < 0.15f) "1시간 거의 그대로" else pct("1시간 %+.2f%%", hour)
    return "$base $move · $where"
}

@Composable
private fun OneLine(text: String, cta: String = "브리핑 ›", onClick: () -> Unit) {
    // tapping the summary opens the chart's market briefing (or the chart directly on non-Binance venues)
    Row(
        modifier = Modifier
            .padding(horizontal = 16.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Cf.Surface)
            .clickable(onClickLabel = if (cta.startsWith("브리핑")) "시장 브리핑 열기" else "차트 열기", onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(6.dp).clip(CircleShape).background(Cf.Accent))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = Cf.Text, modifier = Modifier.weight(1f))
        Text(cta, style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted, modifier = Modifier.padding(start = 8.dp))
    }
}

/** A price line; with [fill] a soft wash under it fading down. */
@Composable
fun Sparkline(values: List<Float>, color: Color, modifier: Modifier = Modifier, fill: Boolean = false) {
    // Memoize drawWithCache on (values, color, fill): without Strong Skipping in Compose 1.5.14, unstable List<Float>
    // otherwise allocates a new drawWithCache lambda at 4 Hz and rebuilds 289-point Paths and Brushes every tick.
    val cachedDraw = remember(values, color, fill) {
        Modifier.drawWithCache {
            if (values.size < 2) return@drawWithCache onDrawBehind {}
            var lo = values[0]
            var hi = values[0]
            for (i in 1 until values.size) {
                val v = values[i]
                if (v < lo) lo = v
                if (v > hi) hi = v
            }
            val span = (hi - lo).takeIf { it > 0f } ?: 1f
            val pad = 2.dp.toPx()
            val stepX = size.width / (values.size - 1)
            val usableH = size.height - pad * 2
            val path = androidx.compose.ui.graphics.Path().apply {
                moveTo(0f, pad + usableH * (1f - (values[0] - lo) / span))
                for (i in 1 until values.size) {
                    lineTo(i * stepX, pad + usableH * (1f - (values[i] - lo) / span))
                }
            }
            val area = if (fill) {
                androidx.compose.ui.graphics.Path().apply {
                    addPath(path)
                    lineTo(size.width, size.height)
                    lineTo(0f, size.height)
                    close()
                }
            } else null
            val fillBrush = if (fill) Brush.verticalGradient(listOf(color.copy(alpha = 0.22f), color.copy(alpha = 0f))) else null
            val stroke = androidx.compose.ui.graphics.drawscope.Stroke(
                width = 1.8.dp.toPx(),
                cap = androidx.compose.ui.graphics.StrokeCap.Round,
                join = androidx.compose.ui.graphics.StrokeJoin.Round
            )
            onDrawBehind {
                if (area != null && fillBrush != null) drawPath(area, fillBrush)
                drawPath(path, color, style = stroke)
            }
        }
    }
    Spacer(modifier.then(cachedDraw))
}

@Composable
private fun Watchlist(
    settings: OverlaySettings,
    pricesFlow: StateFlow<Map<String, MarketPrice>>,
    tickers: Map<String, Ticker24h>,
    symbolInfo: Map<String, SymbolInfo>,
    lines: Map<String, List<Float>>,
    onOpenChart: (String) -> Unit
) {
    val symbols = settings.selectedSymbols.drop(1)
    Group {
        symbols.forEachIndexed { i, sym -> key(sym) {
            val upper = sym.uppercase()
            WatchlistRow(
                upper = upper,
                pricesFlow = pricesFlow,
                ticker = tickers[upper],
                info = symbolInfo[upper],
                line = lines[upper],
                onOpenChart = onOpenChart
            )
            if (i < symbols.size - 1) GroupDivider(startInset = 16)
        } }
    }
}

/** Each row subscribes only to its own symbol's ticks so 4 Hz updates on one coin never recompose sibling rows. */
@Composable
private fun WatchlistRow(
    upper: String,
    pricesFlow: StateFlow<Map<String, MarketPrice>>,
    ticker: Ticker24h?,
    info: SymbolInfo?,
    line: List<Float>?,
    onOpenChart: (String) -> Unit
) {
    val mp by pricesFlow.collectSymbolWhileStarted(upper)
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val base = info?.baseAsset ?: Exchange.baseOf(upper)
    // no live tick yet (some markets trade rarely): the last 5-minute close instead of a blank
    val price = mp?.price ?: line?.lastOrNull()?.takeIf { it.isFinite() }?.toBigDecimal()
    val change = (mp?.dayChangePercent() ?: ticker?.priceChangePercent)?.let(::shownPercent)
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
        Column(Modifier.weight(1f)) {
            Text(base, style = MaterialTheme.typography.titleSmall, color = Cf.Text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(shortSubtitleOf(upper, info), style = MaterialTheme.typography.labelSmall, color = Cf.TextMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (line != null) {
            Spacer(Modifier.width(8.dp))
            Sparkline(
                line,
                if (change == null) Cf.TextMuted else if (change >= 0f) updown.up else updown.down,
                modifier = Modifier.width(50.dp).height(22.dp)
            )
        }
        Spacer(Modifier.width(10.dp))
        // as wide for a short price as for a long one, so the small charts stand in one column
        Column(Modifier.widthIn(min = 80.dp), horizontalAlignment = Alignment.End) {
            Text(
                PriceFormatter.formatPrice(price, info?.tickSize),
                // fixed-width digits: prices do not jitter as they tick
                style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum", fontSize = 15.sp),
                color = Cf.Text,
                maxLines = 1,
                softWrap = false
            )
            Spacer(Modifier.height(2.dp))
            ChangeTag(change)
        }
    }
}

@Composable
private fun ChangeTag(change: Float?) {
    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val color = when {
        change == null -> Cf.TextMuted
        change >= 0f -> updown.up
        else -> updown.down
    }
    Text(
        text = when {
            change == null -> "—"
            change >= 0f -> pct("▲ %.2f%%", change)
            else -> pct("▼ %.2f%%", -change)
        },
        style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
        fontWeight = FontWeight.SemiBold,
        color = color,
        modifier = Modifier.semantics { contentDescription = changeSpoken(change) }
    )
}

/** What TalkBack says for a change: "상승 1.23%", not "black up-pointing triangle 1.23%". */
/**
 * A percentage in the app's own number style (1.23%), like every other screen (Locale.US). String.format without a
 * locale took the phone's: "1,23%" on a German or French phone, while the chart and the floating window showed 1.23%.
 */
private fun pct(pattern: String, value: Float): String = String.format(java.util.Locale.US, pattern, value)

/**
 * This flow's value while the app is on screen (STARTED). collectAsState kept collecting behind other apps, and that kept
 * the view model's sampled price flow subscribed: its 250 ms ticker woke the app several times a second for a home screen
 * nobody could see. Back on screen the latest value comes at once.
 */
// value is only the first frame's; every later change comes through collect
@Suppress("StateFlowValueCalledInComposition")
@Composable
internal fun <T> StateFlow<T>.collectWhileStarted(): androidx.compose.runtime.State<T> {
    val owner = LocalLifecycleOwner.current
    return androidx.compose.runtime.produceState(initialValue = value, this, owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { collect { value = it } }
    }
}

@Suppress("StateFlowValueCalledInComposition")
@Composable
private fun StateFlow<Map<String, MarketPrice>>.collectSymbolWhileStarted(symbol: String): androidx.compose.runtime.State<MarketPrice?> {
    val owner = LocalLifecycleOwner.current
    return androidx.compose.runtime.produceState(initialValue = value[symbol], this, symbol, owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            map { it[symbol] }.distinctUntilChanged().collect { value = it }
        }
    }
}

internal fun changeSpoken(change: Float?): String = when {
    change == null -> "등락 정보 없음"
    change >= 0f -> pct("상승 %.2f%%", change)
    else -> pct("하락 %.2f%%", -change)
}

/** The floating window as it will look, on a mock phone wallpaper. */
@Composable
fun OverlayPreview(
    settings: OverlaySettings,
    modifier: Modifier = Modifier,
    pricesFlow: StateFlow<Map<String, MarketPrice>>? = null,
    symbolInfo: Map<String, SymbolInfo> = emptyMap()
) {
    // the coins really on the window, with their last prices (a dash before any has arrived)
    val live by (pricesFlow ?: remember { kotlinx.coroutines.flow.MutableStateFlow(emptyMap<String, MarketPrice>()) }).collectWhileStarted()
    fun parse(hex: String, alpha: Float, fallback: Color): Color = runCatching {
        val c = android.graphics.Color.parseColor(hex)
        Color(android.graphics.Color.red(c) / 255f, android.graphics.Color.green(c) / 255f, android.graphics.Color.blue(c) / 255f, alpha)
    }.getOrDefault(fallback)

    val updown = com.coinfloat.app.ui.theme.LocalUpDown.current
    val bg = parse(settings.backgroundColorHex, settings.backgroundOpacity.coerceIn(0f, 1f), Color(0xCC1E2024))
    val text = parse(settings.textColorHex, settings.textOpacity.coerceIn(0.1f, 1f), Color(0xFF65D69A))
    // 글자 테두리: the same outline as the real window (OverlayView.applyHalo / OutlinedTextView)
    val haloColor = if (!settings.textOutline) null else {
        val lum = 0.299f * text.red + 0.587f * text.green + 0.114f * text.blue
        (if (lum > 0.5f) Color.Black else Color.White).copy(alpha = text.alpha)
    }
    val strokePx = with(androidx.compose.ui.platform.LocalDensity.current) { (settings.fontSizeSp.sp.toPx() * 0.18f).coerceIn(2f, 8f) }
    val bgOpacity = settings.backgroundOpacity.coerceIn(0f, 1f)
    val stroke = parse(settings.backgroundColorHex, if (bgOpacity <= 0.005f) 0f else (bgOpacity * 1.5f).coerceIn(0.2f, 0.85f), Color.Gray)

    var lightWallpaper by remember { mutableStateOf(false) }
    val wallpaperBrush = if (lightWallpaper) {
        Brush.linearGradient(listOf(Color(0xFFE5ECF5), Color(0xFFF4F6FA), Color(0xFFE3E7F0)))
    } else {
        Brush.linearGradient(listOf(Color(0xFF2B3A55), Color(0xFF1B2333), Color(0xFF3A2F45)))
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 96.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(wallpaperBrush)
    ) {
        Box(
            modifier = Modifier
                .padding(start = 12.dp, end = 12.dp, top = 36.dp, bottom = 12.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(bg)
                .border(1.dp, stroke, RoundedCornerShape(6.dp))
                .padding(horizontal = (settings.paddingDp * 1.5f + 4f).dp, vertical = (settings.paddingDp + 2f).dp)
        ) {
            Column {
                val previewSymbols = settings.overlaySymbols.ifEmpty { listOf("BTCUSDT") }
                previewSymbols.take(3).forEach { sym ->
                    val key = sym.uppercase()
                    val mp = live[key]
                    val livePrice = mp?.price
                    val info = symbolInfo[key]
                    val short = info?.baseAsset ?: Exchange.baseOf(key)
                    val p = if (livePrice != null) PriceFormatter.formatPrice(livePrice, info?.tickSize) else "--,---.--"
                    val change = if (livePrice != null) mp.dayChangePercent()?.let(::shownPercent) else null
                    val label = when (settings.symbolDisplayMode) {
                        SymbolDisplayMode.FULL -> "$key "
                        SymbolDisplayMode.SHORT -> "$short "
                        SymbolDisplayMode.HIDDEN -> ""
                    }
                    val line = buildAnnotatedString {
                        append(label)
                        if (settings.priceColorByChange && change != null) {
                            withStyle(SpanStyle(color = (if (change >= 0f) updown.up else updown.down).copy(alpha = text.alpha))) { append(p) }
                        } else append(p)
                        if (settings.show24hChange && change != null) {
                            withStyle(SpanStyle(color = (if (change >= 0f) updown.up else updown.down).copy(alpha = text.alpha))) {
                                append(pct(" %+.2f%%", change))
                            }
                        }
                    }
                    Box {
                        if (haloColor != null) Text(
                            line.text,
                            color = haloColor,
                            fontSize = settings.fontSizeSp.sp,
                            fontFamily = FontFamily.Monospace,
                            lineHeight = settings.fontSizeSp.sp * 1.25f,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clearAndSetSemantics {},
                            style = androidx.compose.ui.text.TextStyle(
                                drawStyle = androidx.compose.ui.graphics.drawscope.Stroke(width = strokePx, join = androidx.compose.ui.graphics.StrokeJoin.Round)
                            )
                        )
                        Text(
                            line,
                            color = text,
                            fontSize = settings.fontSizeSp.sp,
                            fontFamily = FontFamily.Monospace,
                            lineHeight = settings.fontSizeSp.sp * 1.25f,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                if (previewSymbols.size > 3) {
                    Text(
                        "+${previewSymbols.size - 3}개 더",
                        color = text.copy(alpha = (text.alpha * 0.72f).coerceAtLeast(0.35f)),
                        fontSize = 11.sp,
                        modifier = Modifier.padding(top = 2.dp)
                    )
                }
            }
        }
        Box(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(8.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(if (lightWallpaper) Color(0xCC1B2333) else Color(0x99FFFFFF))
                .clickable(onClickLabel = "미리보기 배경 바꾸기") { lightWallpaper = !lightWallpaper }
                .padding(horizontal = 8.dp, vertical = 4.dp)
        ) {
            Text(
                if (lightWallpaper) "어두운 배경" else "밝은 배경",
                style = MaterialTheme.typography.labelSmall,
                color = if (lightWallpaper) Color.White else Color(0xFF15181E)
            )
        }
    }
}
