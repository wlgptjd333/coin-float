package com.coinfloat.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import com.coinfloat.app.market.Exchange
import com.coinfloat.app.settings.ChartSizeProfile
import com.coinfloat.app.settings.OverlaySettings
import com.coinfloat.app.settings.RefreshInterval
import com.coinfloat.app.settings.SymbolDisplayMode
import com.coinfloat.app.ui.components.BackHeader
import com.coinfloat.app.ui.components.Caption
import com.coinfloat.app.ui.components.Chevron
import com.coinfloat.app.ui.components.ControlBlock
import com.coinfloat.app.ui.components.Group
import com.coinfloat.app.ui.components.GroupDivider
import com.coinfloat.app.ui.components.ListRow
import com.coinfloat.app.ui.components.ScreenHeader
import com.coinfloat.app.ui.components.SectionLabel
import com.coinfloat.app.ui.components.Segmented
import com.coinfloat.app.ui.components.SmoothSlider
import com.coinfloat.app.ui.components.SwitchRow
import com.coinfloat.app.ui.theme.Cf

private val TEXT_COLORS = listOf("#65D69A", "#00E676", "#FFFFFF", "#FF5252", "#FFD600", "#40C4FF")
private val BG_COLORS = listOf("#1E2024", "#0B0E11", "#131722", "#000000", "#181A20", "#1E293B", "#1A1D24", "#EDEFF2")

@Composable
fun SettingsContent(
    settings: OverlaySettings,
    appVersion: String,
    onOpenFloating: () -> Unit,
    onOpenAccount: () -> Unit,
    onShowLicenses: () -> Unit,
    onShowPrivacy: () -> Unit,
    themeName: String = "",
    onOpenTheme: () -> Unit = {},
    /** 상승 · 하락 색 lives in the chart's settings (one list for candles, home and the floating window). */
    upDownName: String = "",
    onOpenUpDown: () -> Unit = {}
) {
    Column {
        ScreenHeader("설정")

        Spacer(Modifier.height(8.dp))
        Group {
            ListRow(title = "플로팅 창", subtitle = "띄울 종목 · 글자 · 미니 차트", onClick = onOpenFloating, trailing = { Chevron() })
        }

        SectionLabel("화면")
        Group {
            ListRow(
                title = "테마",
                onClick = onOpenTheme,
                leading = { ThemeSwatch() },
                trailing = {
                    Text(themeName.ifBlank { "기본" }, style = MaterialTheme.typography.bodyMedium, color = Cf.TextMuted)
                    Chevron()
                }
            )
            GroupDivider()
            ListRow(
                title = "상승 · 하락 색",
                onClick = onOpenUpDown,
                leading = { UpDownSwatch() },
                trailing = {
                    Text(upDownName.ifBlank { settings.upDownScheme.label }, style = MaterialTheme.typography.bodyMedium, color = Cf.TextMuted)
                    Chevron()
                }
            )
        }

        SectionLabel("계정")
        Group {
            ListRow(title = "Google 계정 · 동기화", onClick = onOpenAccount, trailing = { Chevron() })
        }

        SectionLabel("정보")
        Group {
            ListRow(title = "버전", trailing = { Text("v$appVersion", style = MaterialTheme.typography.bodyMedium, color = Cf.TextMuted) })
            GroupDivider()
            ListRow(title = "오픈소스 라이선스", onClick = onShowLicenses, trailing = { Chevron() })
            GroupDivider()
            ListRow(title = "개인정보 처리방침", onClick = onShowPrivacy, trailing = { Chevron() })
        }
        Caption(
            "정보 제공용이며 투자 권유가 아니에요. " +
                "시세는 지연되거나 틀릴 수 있어요."
        )
        Spacer(Modifier.height(28.dp))
    }
}

/** Everything about the floating window on one page: which coins, how it looks, its mini chart. On / off is home's switch. */
@Composable
fun FloatingContent(
    settings: OverlaySettings,
    onBack: () -> Unit,
    onToggleSymbol: (String, Boolean) -> Unit,
    onSymbolDisplayModeChange: (SymbolDisplayMode) -> Unit,
    onShow24hChangeChange: (Boolean) -> Unit,
    onPriceColorByChangeChange: (Boolean) -> Unit,
    onTextOutlineChange: (Boolean) -> Unit,
    onFontSizeChange: (Float) -> Unit,
    onTextColorChange: (String) -> Unit,
    onTextOpacityChange: (Float) -> Unit,
    onBackgroundColorChange: (String) -> Unit,
    onBackgroundOpacityChange: (Float) -> Unit,
    onPaddingChange: (Int) -> Unit,
    onChartEnabledChange: (Boolean) -> Unit,
    onChartIntervalChange: (String) -> Unit,
    onChartSizeProfileChange: (ChartSizeProfile) -> Unit,
    onCustomChartSizeChange: (widthDp: Int, heightDp: Int) -> Unit,
    onRefreshMsChange: (Long) -> Unit,
    onChartRefreshMsChange: (Long) -> Unit,
    onShowStabilityHelp: () -> Unit,
    prices: kotlinx.coroutines.flow.StateFlow<Map<String, com.coinfloat.app.market.MarketPrice>>? = null,
    symbolInfo: Map<String, com.coinfloat.app.market.SymbolInfo> = emptyMap(),
    scrollState: ScrollState? = null
) {
    val body: @Composable () -> Unit = {
        SectionLabel("띄울 종목")
        Group { FloatingCoins(settings, symbolInfo, onToggleSymbol) }

        // what most people change first (size, name) up front, the rest one tap deeper
        SectionLabel("모양")
        var more by rememberSaveable { mutableStateOf(false) }
        Group {
            ControlBlock("글자 크기", "${settings.fontSizeSp.roundToInt()}") {
                SmoothSlider(settings.fontSizeSp, { v -> val r = v.roundToInt().toFloat(); if (r != settings.fontSizeSp) onFontSizeChange(r) }, 3f..24f, steps = 20)
            }
            GroupDivider()
            ControlBlock("종목 이름") {
                Segmented(
                    options = listOf(SymbolDisplayMode.SHORT to "짧게", SymbolDisplayMode.FULL to "전체", SymbolDisplayMode.HIDDEN to "숨김"),
                    selected = settings.symbolDisplayMode,
                    onSelect = onSymbolDisplayModeChange
                )
            }
            GroupDivider()
            SwitchRow(
                title = "24시간 등락률",
                checked = settings.show24hChange,
                onCheckedChange = onShow24hChangeChange
            )
            GroupDivider()
            ListRow(
                title = if (more) "세부 설정 접기" else "세부 설정",
                onClick = { more = !more },
                trailing = {
                    val turn by animateFloatAsState(if (more) 180f else 0f, label = "moreArrow")
                    Icon(
                        Icons.Default.KeyboardArrowDown,
                        contentDescription = null, tint = Cf.TextMuted,
                        modifier = Modifier.graphicsLayer { rotationZ = turn }
                    )
                }
            )
            AnimatedVisibility(visible = more) {
                Column {
                    GroupDivider()
                    SwitchRow(
                        // the colours themselves are the "상승 · 하락 색" row in 설정
                        title = "가격에 상승 · 하락 색",
                        checked = settings.priceColorByChange,
                        onCheckedChange = onPriceColorByChangeChange
                    )
                    // with coloured prices this colour is only the coin name's: no row when the name is hidden too
                    if (!settings.priceColorByChange || settings.symbolDisplayMode != SymbolDisplayMode.HIDDEN) {
                        GroupDivider()
                        val colorLabel = if (settings.priceColorByChange) "종목 이름 색" else "글자 색"
                        ControlBlock(colorLabel) {
                            ColorRow(TEXT_COLORS, settings.textColorHex, colorLabel, onTextColorChange)
                        }
                    }
                    GroupDivider()
                    ControlBlock("글자 진하기", "${(settings.textOpacity * 100).roundToInt()}%") {
                        SmoothSlider(settings.textOpacity, { v -> val r = wholePercent(v); if (r != settings.textOpacity) onTextOpacityChange(r) }, 0.1f..1f)
                    }
                    GroupDivider()
                    SwitchRow(
                        title = "글자 테두리",
                        checked = settings.textOutline,
                        onCheckedChange = onTextOutlineChange
                    )
                    GroupDivider()
                    ControlBlock("배경 진하기", "${(settings.backgroundOpacity * 100).roundToInt()}%") {
                        SmoothSlider(settings.backgroundOpacity, { v -> val r = wholePercent(v); if (r != settings.backgroundOpacity) onBackgroundOpacityChange(r) }, 0f..1f)
                    }
                    // at 0 % there is no background, so a colour would change nothing: the row comes with the background,
                    // under the slider so nothing moves under the finger while it is dragged up from 0
                    AnimatedVisibility(visible = settings.backgroundOpacity > 0.005f) {
                        Column {
                            GroupDivider()
                            ControlBlock("배경 색") {
                                ColorRow(BG_COLORS, settings.backgroundColorHex, "배경 색", onBackgroundColorChange)
                            }
                        }
                    }
                    GroupDivider()
                    ControlBlock("여백", "${settings.paddingDp}") {
                        SmoothSlider(settings.paddingDp.toFloat(), { v -> val r = v.roundToInt(); if (r != settings.paddingDp) onPaddingChange(r) }, 0f..16f, steps = 15)
                    }
                    GroupDivider()
                    RefreshIntervalBlock(settings.refreshMs, onRefreshMsChange)
                }
            }
        }

        SectionLabel("미니 차트")
        Group {
            SwitchRow(
                title = "플로팅 창을 누르면 열기",
                checked = settings.isChartEnabled,
                onCheckedChange = onChartEnabledChange
            )
            if (settings.isChartEnabled) {
                GroupDivider()
                ControlBlock("봉 주기") {
                    // wraps onto a second line instead of hiding chips past the edge
                    @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
                    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        com.coinfloat.app.overlay.MiniIntervals.CHIPS.forEach { value ->
                            Chip(com.coinfloat.app.overlay.MiniIntervals.label(value), com.coinfloat.app.overlay.MiniIntervals.chipFor(settings.defaultChartInterval) == value) { onChartIntervalChange(value) }
                        }
                    }
                }
                GroupDivider()
                IntervalBlock(
                    title = "차트 갱신 간격",
                    ms = settings.chartRefreshMs,
                    presets = RefreshInterval.CHART_PRESETS,
                    tag = if (settings.chartRefreshMs <= RefreshInterval.CHART_MIN_MS) "실시간" else null,
                    rangeHint = "초 · 0.25 ~ 60",
                    parse = RefreshInterval::parseChartSeconds,
                    note = null,
                    onChange = onChartRefreshMsChange
                )
                GroupDivider()
                ControlBlock("차트 크기") {
                    Segmented(
                        options = listOf(ChartSizeProfile.SMALL to "작게", ChartSizeProfile.MEDIUM to "보통", ChartSizeProfile.LARGE to "크게", ChartSizeProfile.CUSTOM to "직접"),
                        selected = settings.chartSizeProfile,
                        onSelect = onChartSizeProfileChange
                    )
                }
                if (settings.chartSizeProfile == ChartSizeProfile.CUSTOM) {
                    GroupDivider()
                    ControlBlock("가로", "${settings.customChartWidthDp}") {
                        SmoothSlider(settings.customChartWidthDp.toFloat(), { v -> val r = v.roundToInt(); if (r != settings.customChartWidthDp) onCustomChartSizeChange(r, settings.customChartHeightDp) }, 160f..420f)
                    }
                    GroupDivider()
                    ControlBlock("세로", "${settings.customChartHeightDp}") {
                        SmoothSlider(settings.customChartHeightDp.toFloat(), { v -> val r = v.roundToInt(); if (r != settings.customChartHeightDp) onCustomChartSizeChange(settings.customChartWidthDp, r) }, 110f..360f)
                    }
                }
            }
        }

        Spacer(Modifier.height(22.dp))
        Group {
            ListRow(title = "플로팅 창이 자꾸 꺼질 때", onClick = onShowStabilityHelp, trailing = { Chevron() })
        }
        Spacer(Modifier.height(28.dp))
    }
    if (scrollState != null) {
        Column(Modifier.fillMaxSize()) {
            BackHeader("플로팅 창", onBack)
            Group { OverlayPreview(settings, Modifier.padding(12.dp), prices, symbolInfo) }
            Spacer(Modifier.height(10.dp))
            Box(Modifier.fillMaxWidth().height(1.dp).background(Cf.Line.copy(alpha = 0.6f)))
            Column(Modifier.weight(1f).verticalScroll(scrollState)) { body() }
        }
    } else {
        Column {
            BackHeader("플로팅 창", onBack)
            Group { OverlayPreview(settings, Modifier.padding(12.dp), prices, symbolInfo) }
            body()
        }
    }
}

/** The watchlist as chips; a lit one is on the floating window. The last lit one stays (the window never goes empty). */
@Composable
private fun FloatingCoins(
    settings: OverlaySettings,
    symbolInfo: Map<String, com.coinfloat.app.market.SymbolInfo>,
    onToggle: (String, Boolean) -> Unit
) {
    val coins = settings.selectedSymbols.map { it.uppercase() }
    val on = settings.overlaySymbols.map { it.uppercase() }
    fun base(s: String) = symbolInfo[s]?.baseAsset ?: Exchange.baseOf(s)
    val names = coins.groupingBy { base(it) }.eachCount()
    Column(Modifier.fillMaxWidth().padding(16.dp)) {
        @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
        androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            coins.forEach { sym ->
                val shown = sym in on
                // the same coin from two exchanges: the exchange's name tells them apart
                val label = if ((names[base(sym)] ?: 0) > 1) "${base(sym)} ${Exchange.of(sym).label}" else base(sym)
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (shown) Cf.AccentSoft else Cf.Bg)
                        .border(1.dp, if (shown) Cf.Accent else Cf.Line, RoundedCornerShape(10.dp))
                        .toggleable(value = shown, enabled = !shown || on.size > 1, role = Role.Checkbox, onValueChange = { onToggle(sym, it) })
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (shown) {
                        Icon(Icons.Default.Check, contentDescription = null, tint = Cf.Accent, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(label, style = MaterialTheme.typography.labelLarge, color = if (shown) Cf.Text else Cf.TextMuted, maxLines = 1)
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Text("관심 종목에 추가한 코인이 여기에 나와요.", style = MaterialTheme.typography.bodySmall, color = Cf.TextMuted)
    }
}

/** The current theme's background, panel and accent in one small round mark. */
@Composable
private fun ThemeSwatch() {
    Row(
        Modifier
            .clip(RoundedCornerShape(10.dp))
            .border(1.dp, Cf.Line, RoundedCornerShape(10.dp))
    ) {
        listOf(Cf.Bg, Cf.Surface, Cf.Accent).forEach { c ->
            Box(Modifier.size(width = 12.dp, height = 28.dp).background(c))
        }
    }
}

@Composable
private fun UpDownSwatch() {
    val ud = com.coinfloat.app.ui.theme.LocalUpDown.current
    Row(
        Modifier
            .clip(RoundedCornerShape(10.dp))
            .border(1.dp, Cf.Line, RoundedCornerShape(10.dp))
    ) {
        listOf(ud.up, ud.down).forEach { c ->
            Box(Modifier.size(width = 18.dp, height = 28.dp).background(c))
        }
    }
}

/**
 * How often the floating window redraws: presets plus any value typed in seconds. The line under it says what the
 * chosen interval does in one short line; the battery trade-off is in the stability help, not on the screen.
 */
@Composable
private fun RefreshIntervalBlock(ms: Long, onChange: (Long) -> Unit) {
    val tag = if (ms < 200L) "실시간" else null
    IntervalBlock(
        title = "시세 갱신 간격",
        ms = ms,
        presets = RefreshInterval.PRESETS,
        tag = tag,
        rangeHint = "초 · 0.1 ~ 60",
        parse = RefreshInterval::parseSeconds,
        note = refreshIntervalNote(ms),
        onChange = onChange
    )
}

/** Preset chips plus "직접" (typed seconds); only values [parse] accepts reach [onChange]. */
@Composable
private fun IntervalBlock(
    title: String,
    ms: Long,
    presets: List<Long>,
    tag: String?,
    rangeHint: String,
    parse: (String) -> Long?,
    note: String?,
    onChange: (Long) -> Unit
) {
    var typing by rememberSaveable(title) { mutableStateOf(false) }
    // a preset tapped while typing wins: the typed number is not saved when the field closes after it
    val presetPicked = remember { booleanArrayOf(false) }
    val custom = ms !in presets
    ControlBlock(title, RefreshInterval.label(ms) + (tag?.let { " · $it" } ?: "")) {
        @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
        androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            presets.forEach { preset ->
                Chip(RefreshInterval.label(preset), ms == preset && !typing) { presetPicked[0] = true; typing = false; onChange(preset) }
            }
            Chip(if (custom && !typing) "직접 ${RefreshInterval.label(ms)}" else "직접", typing || custom) { presetPicked[0] = false; typing = true }
        }
        if (typing) {
            Spacer(Modifier.height(8.dp))
            var text by rememberSaveable(title) { mutableStateOf((ms / 1000.0).toString().removeSuffix(".0")) }
            val parsed = parse(text)
            // saved once the number is finished (Done, or a short pause), not on every key: typing "15" used to
            // switch the window to 1 s and then 15 s, restarting its price stream each time
            // also when the field goes away first (another tab, Back within the pause): the typed number was dropped
            val save by rememberUpdatedState(onChange)
            val latest by rememberUpdatedState(parsed)
            val sent = remember { longArrayOf(ms) }
            val commit = { latest?.let { if (it != sent[0]) { sent[0] = it; save(it) } } }
            LaunchedEffect(parsed) {
                kotlinx.coroutines.delay(INTERVAL_TYPING_SAVE_MS)
                commit()
            }
            DisposableEffect(Unit) { onDispose { if (!presetPicked[0]) commit() } }
            // the keyboard comes up with the field, instead of a second tap
            val focus = remember { FocusRequester() }
            LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Cf.Bg)
                    .border(1.dp, if (text.isNotBlank() && parsed == null) Cf.Down else Cf.Line, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                BasicTextField(
                    value = text,
                    onValueChange = { v -> text = v.take(6) },
                    singleLine = true,
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Decimal,
                        imeAction = androidx.compose.ui.text.input.ImeAction.Done
                    ),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { commit(); typing = false }),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = Cf.Text, fontFamily = FontFamily.Monospace),
                    cursorBrush = SolidColor(Cf.Accent),
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(focus)
                )
                Text(rangeHint, style = MaterialTheme.typography.labelMedium, color = Cf.TextMuted)
            }
        }
        if (note != null) {
            Spacer(Modifier.height(6.dp))
            Text(note, style = MaterialTheme.typography.bodySmall, color = Cf.TextMuted)
        }
    }
}

/** One short line on what [ms] does, in plain words: battery and data detail live in the stability help. */
private const val INTERVAL_TYPING_SAVE_MS = 700L

/** A slider's 0..1 value in whole percents, as its label shows it: a drag then saves once per percent, not per frame. */
internal fun wholePercent(v: Float): Float = (v * 100).roundToInt() / 100f

internal fun refreshIntervalNote(ms: Long): String = when {
    ms < 200L -> "체결될 때마다 바로 바뀌어요."
    ms < RefreshInterval.PULSE_FROM_MS -> "가격이 바뀌면 ${RefreshInterval.label(ms)} 안에 보여 줘요."
    else -> "${RefreshInterval.label(ms)}마다 잠깐 연결해 새 가격을 받아요."
}

@Composable
private fun Chip(label: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .heightIn(min = 38.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) Cf.AccentSoft else Cf.Bg)
            .border(1.dp, if (selected) Cf.Accent else Cf.Line, RoundedCornerShape(8.dp))
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = if (selected) Cf.Text else Cf.TextMuted)
    }
}

/** Preset swatches plus "직접", which opens the full color picker. */
@Composable
private fun ColorRow(presets: List<String>, current: String, title: String, onPick: (String) -> Unit) {
    var showPicker by rememberSaveable { mutableStateOf(false) }
    // wraps (the 직접 chip was cut off at the right edge on a narrow phone)
    @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
    androidx.compose.foundation.layout.FlowRow(
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        presets.forEachIndexed { i, hex ->
            val color = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(Color.Gray)
            val on = current.equals(hex, ignoreCase = true)
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    // TalkBack read every swatch as an unlabeled button with no selected state
                    .selectable(selected = on, role = Role.RadioButton, onClick = { onPick(hex) })
                    .semantics { contentDescription = "$title ${i + 1}" }
                    .padding(5.dp)
                    .clip(CircleShape)
                    .border(2.dp, if (on) Cf.Accent else Color.Transparent, CircleShape)
                    .padding(3.dp)
                    .clip(CircleShape)
                    .background(color)
                    .border(1.dp, Cf.TextMuted.copy(alpha = 0.45f), CircleShape)
            )
        }
        // a custom color shows as its own swatch next to the "직접" button
        val isCustom = presets.none { it.equals(current, ignoreCase = true) }
        Row(
            Modifier
                .heightIn(min = 38.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(if (isCustom) Cf.AccentSoft else Cf.Bg)
                .border(1.dp, if (isCustom) Cf.Accent else Cf.Line, RoundedCornerShape(8.dp))
                .clickable { showPicker = true }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (isCustom) {
                val c = runCatching { Color(android.graphics.Color.parseColor(current)) }.getOrDefault(Color.Gray)
                Box(Modifier.size(14.dp).clip(CircleShape).background(c).border(1.dp, Cf.TextMuted.copy(alpha = 0.45f), CircleShape))
                Spacer(Modifier.width(6.dp))
            }
            Text("직접", style = MaterialTheme.typography.labelMedium, color = if (isCustom) Cf.Text else Cf.TextMuted)
        }
    }
    if (showPicker) {
        com.coinfloat.app.ui.components.ColorPickerSheet(
            title = title,
            initialHex = current,
            presets = presets,
            onPick = onPick,
            onDismiss = { showPicker = false }
        )
    }
}
