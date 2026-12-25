package com.coinfloat.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlin.math.roundToInt
import androidx.compose.ui.zIndex
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Color
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.material.icons.filled.DragHandle
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.shortSubtitleOf
import com.coinfloat.app.ui.components.Caption
import com.coinfloat.app.ui.components.CoinAvatar
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.ListRow
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.theme.Cf

@Composable
fun SymbolsContent(
    onBack: () -> Unit,
    overlaySymbols: List<String>,
    onToggleOverlay: (String, Boolean) -> Unit,
    selectedSymbols: List<String>,
    searchQuery: String,
    searchResults: List<SymbolInfo>,
    isLoadingSymbols: Boolean,
    symbolInfo: Map<String, SymbolInfo>,
    onSearchQueryChange: (String) -> Unit,
    onAddSymbol: (String) -> Unit,
    onRemoveSymbol: (String) -> Unit,
    onMoveTo: (String, Int) -> Unit
) {
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 4.dp, end = 16.dp, top = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onBack, modifier = Modifier.size(48.dp)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "홈으로", tint = Cf.Text)
            }
            Text("관심 종목 편집", style = MaterialTheme.typography.headlineSmall, color = Cf.Text, modifier = Modifier.semantics { heading() })
        }
        SearchField(searchQuery, onSearchQueryChange)

        if (searchQuery.isNotBlank()) {
            // the same ticker often trades on several venues: scrollable chips never clip long venue names on 360dp
            var venue by rememberSaveable { mutableStateOf("") }
            val venues = remember { listOf("" to "전체") + Exchange.entries.map { it.name to it.label } }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                venues.forEach { (value, label) ->
                    val on = venue == value
                    Box(
                        modifier = Modifier
                            .heightIn(min = 36.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (on) Cf.AccentSoft else Cf.Surface)
                            .border(1.dp, if (on) Cf.Accent else Cf.Line, RoundedCornerShape(10.dp))
                            .selectable(selected = on, role = Role.RadioButton, onClick = { venue = value })
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            label,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (on) Cf.Text else Cf.TextMuted,
                            maxLines = 1
                        )
                    }
                }
            }
            val shown = if (venue.isEmpty()) searchResults else searchResults.filter { it.exchange.name == venue }
            SectionLabel(if (shown.isEmpty()) "검색 결과" else "검색 결과 ${shown.size}")
            when {
                // the spinner only while nothing is found yet: a background refresh used to hide results already shown
                isLoadingSymbols && searchResults.isEmpty() -> Group {
                    Row(Modifier.fillMaxWidth().padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(18.dp), color = Cf.Accent, strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("불러오는 중…", style = MaterialTheme.typography.bodyMedium, color = Cf.TextMuted)
                    }
                }
                // found elsewhere, just not on the picked venue: say so, instead of "no match" for a coin that exists
                shown.isEmpty() && searchResults.isNotEmpty() -> Caption("'$searchQuery' 종목이 이 거래소에는 없어요.")
                shown.isEmpty() -> Caption("'$searchQuery' 검색 결과가 없어요.")
                else -> {
                    Group {
                        shown.take(40).forEachIndexed { i, info ->
                            val added = selectedSymbols.any { it.equals(info.symbol, ignoreCase = true) }
                            ListRow(
                                title = info.baseAsset,
                                subtitle = info.subtitle(),
                                subtitleMaxLines = 1,
                                onClick = if (added) null else ({ onAddSymbol(info.symbol) }),
                                leading = { CoinAvatar(info.baseAsset) },
                                trailing = {
                                    if (added) {
                                        Icon(Icons.Default.Check, contentDescription = "추가됨", tint = Cf.TextMuted, modifier = Modifier.size(20.dp))
                                    } else {
                                        Box(
                                            Modifier.size(30.dp).clip(CircleShape).background(Cf.AccentSoft),
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Icon(Icons.Default.Add, contentDescription = "추가", tint = Cf.Accent, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            )
                            if (i < minOf(shown.size, 40) - 1) GroupDivider(startInset = 64)
                        }
                    }
                    if (shown.size > 40) {
                        Caption("상위 40개만 표시했어요. 검색어를 더 입력해 보세요.")
                    }
                }
            }
        } else {
            SectionLabel("관심 종목 ${selectedSymbols.size}") {
                Text("✓ 시세창에 표시", style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted, modifier = Modifier.padding(end = 4.dp))
            }
            // reorder by dragging the handle (≡); compact horizontal spacing keeps coin names wide on 360dp phones
            var dragKey by remember { mutableStateOf<String?>(null) }
            var dragDy by remember { mutableFloatStateOf(0f) }
            var rowH by remember { mutableIntStateOf(1) }
            val current by rememberUpdatedState(selectedSymbols)
            Group {
                selectedSymbols.forEachIndexed { index, symbol -> key(symbol) {
                    val info = symbolInfo[symbol.uppercase()]
                    val base = info?.baseAsset ?: Exchange.baseOf(symbol)
                    val shown = overlaySymbols.contains(symbol.uppercase()) || overlaySymbols.contains(symbol)
                    // the last coin on the floating window stays (the window never goes empty)
                    val canUncheck = !shown || overlaySymbols.size > 1
                    val dragging = dragKey == symbol
                    val minDy = -index * rowH.toFloat()
                    val maxDy = (selectedSymbols.size - 1 - index).coerceAtLeast(0) * rowH.toFloat()
                    Box(
                        Modifier
                            .onSizeChanged { if (it.height > 0) rowH = it.height }
                            .zIndex(if (dragging) 2f else 0f)
                            .graphicsLayer {
                                translationY = if (dragging) dragDy.coerceIn(minDy, maxDy) else 0f
                                shadowElevation = if (dragging) 6.dp.toPx() else 0f
                            }
                            .background(if (dragging) Cf.SurfaceHigh else Color.Transparent)
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 58.dp)
                                .padding(start = 6.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Checkbox(
                                checked = shown,
                                onCheckedChange = { onToggleOverlay(symbol.uppercase(), it) },
                                enabled = canUncheck,
                                colors = CheckboxDefaults.colors(
                                    checkedColor = Cf.Accent,
                                    uncheckedColor = Cf.TextMuted,
                                    checkmarkColor = Cf.OnAccent,
                                    disabledCheckedColor = Cf.Accent.copy(alpha = 0.5f)
                                ),
                                modifier = Modifier.semantics { contentDescription = "$base 시세창에 표시" }
                            )
                            CoinAvatar(base, size = 30)
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    base,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = Cf.Text,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Spacer(Modifier.height(2.dp))
                                Text(
                                    shortSubtitleOf(symbol, info),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = Cf.TextMuted,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Spacer(Modifier.width(4.dp))
                            SmallIcon(Icons.Default.Close, "삭제", selectedSymbols.size > 1) { onRemoveSymbol(symbol) }
                            if (selectedSymbols.size > 1) {
                                Spacer(Modifier.width(6.dp))
                                Box(
                                    Modifier
                                        .size(44.dp)
                                        .pointerInput(symbol) {
                                            detectDragGestures(
                                                onDragStart = { dragKey = symbol; dragDy = 0f },
                                                onDragEnd = {
                                                    val list = current
                                                    val from = list.indexOf(symbol)
                                                    val to = (from + (dragDy / rowH).roundToInt()).coerceIn(0, list.size - 1)
                                                    if (from >= 0 && to != from) onMoveTo(symbol, to)
                                                    dragKey = null; dragDy = 0f
                                                },
                                                onDragCancel = { dragKey = null; dragDy = 0f },
                                                onDrag = { change, amount ->
                                                    change.consume()
                                                    val list = current
                                                    val from = list.indexOf(symbol).coerceAtLeast(0)
                                                    val lo = -from * rowH.toFloat()
                                                    val hi = (list.size - 1 - from).coerceAtLeast(0) * rowH.toFloat()
                                                    dragDy = (dragDy + amount.y).coerceIn(lo, hi)
                                                }
                                            )
                                        }
                                        .semantics {
                                            contentDescription = "$base 순서"
                                            // TalkBack and switch users cannot drag: the same move as two actions
                                            val list = current
                                            val at = list.indexOf(symbol)
                                            customActions = buildList {
                                                if (at > 0) add(CustomAccessibilityAction("위로") { onMoveTo(symbol, at - 1); true })
                                                if (at >= 0 && at < list.size - 1) add(CustomAccessibilityAction("아래로") { onMoveTo(symbol, at + 1); true })
                                            }
                                        },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(Icons.Default.DragHandle, contentDescription = null, tint = Cf.TextMuted, modifier = Modifier.size(22.dp))
                                }
                            }
                        }
                    }
                    if (index < selectedSymbols.size - 1) GroupDivider(startInset = 16)
                } }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun SmallIcon(icon: ImageVector, description: String, enabled: Boolean, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(40.dp)) {
        Icon(icon, contentDescription = description, tint = if (enabled) Cf.TextMuted else Cf.Line, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun SearchField(query: String, onChange: (String) -> Unit) {
    Row(
        modifier = Modifier
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .fillMaxWidth()
            .heightIn(min = 46.dp) // grows with a large font instead of clipping the text and cursor
            .clip(RoundedCornerShape(12.dp))
            .background(Cf.Surface)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(Icons.Default.Search, contentDescription = null, tint = Cf.TextMuted, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        // the padding sits on the box, so the hint and the typed text share one line (the hint sat above the icon)
        Box(Modifier.weight(1f).padding(vertical = 11.dp), contentAlignment = Alignment.CenterStart) {
            if (query.isEmpty()) {
                Text("종목 검색: SOL, TSLA, GOLD", style = MaterialTheme.typography.bodyLarge, color = Cf.TextMuted)
            }
            BasicTextField(
                value = query,
                onValueChange = onChange,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = Cf.Text),
                cursorBrush = SolidColor(Cf.Accent),
                // the placeholder is a separate Text, so the field had no name for TalkBack
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "종목 검색" }
            )
        }
        if (query.isNotEmpty()) {
            IconButton(onClick = { onChange("") }, modifier = Modifier.size(40.dp)) {
                Icon(Icons.Default.Close, contentDescription = "지우기", tint = Cf.TextMuted, modifier = Modifier.size(18.dp))
            }
        }
    }
}

/** "BTC 삭제됨 · 되돌리기", or "3개 삭제됨 · 되돌리기" for a quick run: small, at the bottom, the whole pill undoes. */
@Composable
fun UndoPill(removed: List<com.coinfloat.app.settings.RemovedSymbol>, onUndo: () -> Unit, modifier: Modifier = Modifier) {
    // keeps the last text while it fades out, so the pill does not go blank on its way out (a plain holder:
    // writing snapshot state here would recompose this again)
    val last = remember { arrayOf(removed) }
    if (removed.isNotEmpty()) last[0] = removed
    androidx.compose.animation.AnimatedVisibility(
        visible = removed.isNotEmpty(),
        enter = androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(160)) +
            androidx.compose.animation.slideInVertically(androidx.compose.animation.core.tween(200)) { it / 2 },
        exit = androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(160)),
        modifier = modifier.padding(bottom = 16.dp)
    ) {
        val what = undoLabel(last[0])
        Row(
            Modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(Cf.Text.copy(alpha = 0.92f))
                .clickable(role = androidx.compose.ui.semantics.Role.Button, onClickLabel = "되돌리기", onClick = onUndo)
                .padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(what, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Medium, color = Cf.Bg)
            Spacer(Modifier.width(12.dp))
            Text("되돌리기", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = Cf.Bg)
        }
    }
}

/** One coin by its short name, several by their count. */
internal fun undoLabel(removed: List<com.coinfloat.app.settings.RemovedSymbol>): String =
    if (removed.size == 1) "${Exchange.baseOf(removed[0].symbol)} 삭제됨" else "${removed.size}개 삭제됨"

