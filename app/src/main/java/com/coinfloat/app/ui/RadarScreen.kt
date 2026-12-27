package com.coinfloat.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.RadarBoard
import com.coinfloat.app.market.RadarCoin
import com.coinfloat.app.market.RadarDot
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.radarDots
import com.coinfloat.app.ui.components.Caption
import com.coinfloat.app.ui.components.CoinAvatar
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.Segmented
import com.coinfloat.app.ui.theme.Cf
import com.coinfloat.app.ui.theme.LocalUpDown
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import java.util.Locale
import kotlin.math.abs
import kotlin.math.min

/** The lists of the full radar; [meaning] is the line under the buttons. */
enum class RadarList(val label: String, val meaning: String) {
    CROWDED("쏠림", "펀딩비가 한쪽으로 치우친 코인이에요."),
    STRONG("강세", "하루 동안 BTC보다 4%p 넘게 강한 코인이에요."),
    WEAK("약세", "하루 동안 BTC보다 4%p 넘게 약한 코인이에요."),
    CONTRARY("청개구리", "오르는데 숏이 몰리거나, 내리는데 롱이 몰린 코인이에요.")
}

/**
 * The full market radar, opened from home. Everything on it comes from the download the home card already makes: opening it
 * asks for nothing new while that is fresh, and nothing on it streams or animates.
 */
@Composable
fun RadarContent(
    board: StateFlow<RadarBoard?>,
    symbolInfo: Map<String, SymbolInfo>,
    list: RadarList,
    onList: (RadarList) -> Unit,
    onRefresh: () -> Unit,
    onBack: () -> Unit,
    onOpenChart: (String) -> Unit
) {
    val refresh by rememberUpdatedState(onRefresh)
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                refresh()
                delay(300_000L)
            }
        }
    }
    val current by board.collectAsState()
    val nameOf = { s: String -> symbolInfo[s]?.baseAsset ?: Exchange.baseOf(s) }

    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 4.dp, end = 16.dp, top = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onBack, modifier = Modifier.size(48.dp)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "홈으로", tint = Cf.Text)
            }
            Text("시장 레이더", style = MaterialTheme.typography.headlineSmall, color = Cf.Text, modifier = Modifier.semantics { heading() })
        }
        val b = current
        if (b == null) {
            Caption("불러오는 중…")
            return@Column
        }
        Thermometer(b)
        val dots = remember(b) { radarDots(b) }
        if (dots.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            RoundRadar(dots, nameOf, onOpenChart)
        }
        Spacer(Modifier.height(16.dp))
        // the control's own track is the page colour, so it sits on a card like in the settings
        Group { Box(Modifier.padding(6.dp)) { Segmented(RadarList.entries.map { it to it.label }, list, onList) } }
        Caption(list.meaning)
        Spacer(Modifier.height(10.dp))
        val rows = when (list) {
            RadarList.CROWDED -> b.crowded
            RadarList.STRONG -> b.strong
            RadarList.WEAK -> b.weak
            RadarList.CONTRARY -> b.contrary
        }
        if (rows.isEmpty()) {
            Caption("지금은 없어요")
        } else {
            Group {
                rows.forEachIndexed { i, c ->
                    if (i > 0) GroupDivider()
                    CoinRow(c, list, nameOf(c.symbol)) { onOpenChart(c.symbol) }
                }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun CoinRow(c: RadarCoin, list: RadarList, name: String, onClick: () -> Unit) {
    val updown = LocalUpDown.current
    val funding = c.funding?.let { String.format(Locale.US, "%+.3f%%", it) } ?: ""
    val side = if ((c.funding ?: 0.0) > 0) "롱 쏠림" else "숏 쏠림"
    if (list == RadarList.CROWDED) {
        // the same colours as the home card
        RadarRow(name, side, funding, if ((c.funding ?: 0.0) > 0) updown.down else updown.up, onClick)
        return
    }
    val ch = c.change ?: 0.0
    val chShown = kotlin.math.round(ch * 10.0) / 10.0
    val chUp = chShown >= 0.0
    val tag = if (list == RadarList.CONTRARY) "$side · 펀딩비 $funding" else String.format(Locale.US, "BTC보다 %+.1f%%p", c.vsBtc ?: 0.0)
    RadarRow(
        name, tag, String.format(Locale.US, if (chUp) "▲ %.1f%%" else "▼ %.1f%%", abs(chShown)),
        if (chUp) updown.up else updown.down, onClick
    )
}

/** How many of the coins rose over the day, in one line and one bar. */
@Composable
private fun Thermometer(b: RadarBoard) {
    val updown = LocalUpDown.current
    Group {
        Column(Modifier.padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("코인 ${b.total}개 중 ${b.up}개 상승", style = MaterialTheme.typography.titleSmall, color = Cf.Text, modifier = Modifier.weight(1f))
                Text("24시간", style = MaterialTheme.typography.labelSmall, color = Cf.TextMuted)
            }
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)).background(Cf.Line)) {
                val flat = b.total - b.up - b.down
                if (b.up > 0) Box(Modifier.weight(b.up.toFloat()).fillMaxHeight().background(updown.up))
                if (flat > 0) Spacer(Modifier.weight(flat.toFloat()))
                if (b.down > 0) Box(Modifier.weight(b.down.toFloat()).fillMaxHeight().background(updown.down))
            }
        }
    }
}

/** BTC in the middle, the coins that move most differently from it further out. A tap on a coin opens its chart. */
@Composable
private fun RoundRadar(dots: List<RadarDot>, nameOf: (String) -> String, onOpenChart: (String) -> Unit) {
    val updown = LocalUpDown.current
    val measurer = rememberTextMeasurer()
    val nameStyle = MaterialTheme.typography.labelSmall.copy(color = Cf.Text)
    val sideStyle = MaterialTheme.typography.labelSmall.copy(color = Cf.TextMuted)
    val ring = Cf.Line
    val middle = Cf.Text
    val open by rememberUpdatedState(onOpenChart)
    val strongNames = dots.filter { it.strong }.joinToString { nameOf(it.coin.symbol) }
    val weakNames = dots.filter { !it.strong }.joinToString { nameOf(it.coin.symbol) }
    val spoken = buildString {
        append("가운데 BTC")
        if (strongNames.isNotEmpty()) append(". 강세 ").append(strongNames)
        if (weakNames.isNotEmpty()) append(". 약세 ").append(weakNames)
    }
    Group {
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(280.dp)
                .semantics { contentDescription = spoken }
                .pointerInput(dots) {
                    detectTapGestures { p ->
                        val cx = size.width / 2f
                        val cy = size.height / 2f
                        val r = radarRadius(size.width.toFloat(), size.height.toFloat(), density)
                        val maxDist = 28.dp.toPx()
                        val btcDist = (Offset(cx, cy) - p).getDistance()
                        val hit = dots.minByOrNull { (it.at(cx, cy, r) - p).getDistance() }
                        val hitDist = hit?.let { (it.at(cx, cy, r) - p).getDistance() } ?: Float.POSITIVE_INFINITY
                        if (btcDist <= maxDist && btcDist <= hitDist) open("BTCUSDT")
                        else if (hit != null && hitDist <= maxDist) open(hit.coin.symbol)
                    }
                }
        ) {
            val c = center
            val r = radarRadius(size.width, size.height, density)
            for (k in 1..3) drawCircle(ring, r * k / 3f, c, style = Stroke(1.dp.toPx()))
            drawLine(ring, Offset(c.x - r, c.y), Offset(c.x + r, c.y), 1.dp.toPx())
            val pad = 12.dp.toPx()
            drawText(measurer, "강세", Offset(pad, pad), sideStyle)
            val low = measurer.measure("약세", sideStyle)
            drawText(low, topLeft = Offset(pad, size.height - pad - low.size.height))

            // names go below, above or beside their dot, wherever nothing is yet; with no room the dot stays alone
            val taken = ArrayList<Rect>()
            val dotR = 5.dp.toPx()
            val gap = 3.dp.toPx()
            fun around(p: Offset) = Rect(p.x - dotR, p.y - dotR, p.x + dotR, p.y + dotR)
            taken.add(around(c))
            dots.forEach { taken.add(around(it.at(c.x, c.y, r))) }
            fun name(text: String, p: Offset, bold: Boolean) {
                val m = measurer.measure(text, if (bold) nameStyle.copy(fontWeight = FontWeight.Bold) else nameStyle, maxLines = 1)
                val w = m.size.width.toFloat()
                val h = m.size.height.toFloat()
                val spot = listOf(
                    Offset(p.x - w / 2, p.y + dotR), Offset(p.x - w / 2, p.y - dotR - h),
                    Offset(p.x + dotR + gap, p.y - h / 2), Offset(p.x - dotR - gap - w, p.y - h / 2)
                ).map { Rect(it, Size(w, h)) }.firstOrNull { s ->
                    s.left >= 0 && s.top >= 0 && s.right <= size.width && s.bottom <= size.height && taken.none { it.overlaps(s) }
                } ?: return
                taken.add(spot)
                drawText(m, topLeft = spot.topLeft)
            }
            drawCircle(middle, dotR, c)
            name("BTC", c, bold = true)
            dots.forEach { d ->
                val p = d.at(c.x, c.y, r)
                drawCircle(if (d.strong) updown.up else updown.down, dotR, p)
                name(nameOf(d.coin.symbol), p, bold = false)
            }
        }
    }
    Caption("멀리 있을수록 BTC와 다르게 움직여요.")
}

private fun radarRadius(w: Float, h: Float, density: Float): Float = min(w / 2 - 30 * density, h / 2 - 20 * density).coerceAtLeast(1f)

private fun RadarDot.at(cx: Float, cy: Float, r: Float) = Offset(cx + x * r, cy + y * r)

/** One coin of the radar: logo, name and why it is there, its figure on the right (home card and full radar). */
@Composable
internal fun RadarRow(name: String, tag: String, value: String, color: Color, onClick: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp)
    ) {
        CoinAvatar(name, size = 30)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.titleSmall, color = Cf.Text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(tag, style = MaterialTheme.typography.labelSmall, color = Cf.TextMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(12.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.SemiBold,
            color = color,
            maxLines = 1,
            softWrap = false,
            modifier = Modifier.semantics {
                contentDescription = when {
                    value.startsWith("▲ ") -> "상승 ${value.drop(2)}"
                    value.startsWith("▼ ") -> "하락 ${value.drop(2)}"
                    else -> value
                }
            }
        )
    }
}
