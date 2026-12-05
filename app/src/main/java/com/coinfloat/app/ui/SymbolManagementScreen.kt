package com.coinfloat.app.ui

import androidx.compose.foundation.background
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.market.SymbolInfo
import com.coinfloat.app.market.subtitleOf
import com.coinfloat.app.ui.components.Segmented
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
            Text("관심 종목 편집", style = MaterialTheme.typography.headlineSmall, color = Cf.Text)
        }
        SearchField(searchQuery, onSearchQueryChange)

        if (searchQuery.isNotBlank()) {
            // the same ticker often trades on several venues: narrow the list to one
            var venue by rememberSaveable { mutableStateOf("") }
            Box(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                Segmented(
                    options = listOf("" to "전체") + Exchange.entries.map { it.name to it.label },
                    selected = venue,
                    onSelect = { venue = it }
                )
            }
            val shown = if (venue.isEmpty()) searchResults else searchResults.filter { it.exchange.name == venue }
            SectionLabel(if (shown.isEmpty()) "검색 결과" else "검색 결과 ${shown.size}")
            when {
                isLoadingSymbols -> Group {
                    Row(Modifier.fillMaxWidth().padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(18.dp), color = Cf.Accent, strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("거래소 종목 정보를 불러오는 중…", style = MaterialTheme.typography.bodyMedium, color = Cf.TextMuted)
                    }
                }
                shown.isEmpty() -> Caption("'$searchQuery'와 일치하는 종목이 없어요.")
                else -> Group {
                    shown.take(40).forEachIndexed { i, info ->
                        val added = selectedSymbols.contains(info.symbol)
                        ListRow(
                            title = info.baseAsset,
                            subtitle = info.subtitle(),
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
            }
        } else {
            SectionLabel("내 종목 ${selectedSymbols.size}") {
                Text("✓ 시세창에 표시", style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted, modifier = Modifier.padding(end = 4.dp))
            }
            // reorder by dragging the handle (≡); one row, one remove button: the old ↑ ↓ ✕ trio was crowded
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
                    Box(
                        Modifier
                            .onSizeChanged { if (it.height > 0) rowH = it.height }
                            .zIndex(if (dragging) 1f else 0f)
                            .graphicsLayer { translationY = if (dragging) dragDy else 0f }
                            .background(if (dragging) Cf.SurfaceHigh else Color.Transparent)
                    ) {
                    ListRow(
                        title = base,
                        subtitle = subtitleOf(symbol, info),
                        leading = {
                            Checkbox(
                                checked = shown,
                                onCheckedChange = { onToggleOverlay(symbol.uppercase(), it) },
                                enabled = canUncheck,
                                colors = CheckboxDefaults.colors(checkedColor = Cf.Accent, uncheckedColor = Cf.TextMuted, checkmarkColor = Cf.OnAccent, disabledCheckedColor = Cf.Accent.copy(alpha = 0.5f)),
                                modifier = Modifier.semantics { contentDescription = "$base 시세창에 표시" }
                            )
                            CoinAvatar(base)
                        },
                        trailing = {
                            SmallIcon(Icons.Default.Close, "삭제", selectedSymbols.size > 1) { onRemoveSymbol(symbol) }
                            if (selectedSymbols.size > 1) {
                                // a gap so a drag that starts a little off the handle doesn't hit 삭제
                                androidx.compose.foundation.layout.Spacer(Modifier.width(20.dp))
                                Box(
                                    Modifier
                                        .size(40.dp)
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
                                                onDrag = { change, amount -> change.consume(); dragDy += amount.y }
                                            )
                                        }
                                        .semantics { contentDescription = "$base 순서 바꾸기 (끌기)" },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(Icons.Default.DragHandle, contentDescription = null, tint = Cf.TextMuted, modifier = Modifier.size(22.dp))
                                }
                            }
                        }
                    )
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
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(36.dp)) {
        Icon(icon, contentDescription = description, tint = if (enabled) Cf.TextMuted else Cf.Line, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun SearchField(query: String, onChange: (String) -> Unit) {
    Row(
        modifier = Modifier
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .fillMaxWidth()
            .height(46.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Cf.Surface)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(Icons.Default.Search, contentDescription = null, tint = Cf.TextMuted, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f)) {
            if (query.isEmpty()) {
                Text("종목 검색 (예: SOL, TSLA, GOLD)", style = MaterialTheme.typography.bodyLarge, color = Cf.TextFaint)
            }
            BasicTextField(
                value = query,
                onValueChange = onChange,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = Cf.Text),
                cursorBrush = SolidColor(Cf.Accent),
                modifier = Modifier.fillMaxWidth()
            )
        }
        if (query.isNotEmpty()) {
            IconButton(onClick = { onChange("") }, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Default.Close, contentDescription = "지우기", tint = Cf.TextMuted, modifier = Modifier.size(18.dp))
            }
        }
    }
}
