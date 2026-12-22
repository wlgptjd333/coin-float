package com.coinfloat.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import com.coinfloat.app.ui.ChartTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * CoinFloat design tokens. They follow the theme picked in the chart (설정 → 테마: Ayu Dark, Night Owl, Nord, light ...), so
 * the home screen, the settings, the sheets and the chart are one surface in one palette. The values are read through
 * getters from [ChartTheme.palette] (snapshot state): a theme change recomposes every screen that uses them.
 */
object Cf {
    private val p get() = ChartTheme.palette
    val Bg: Color get() = p.bg
    val Surface: Color get() = p.panel
    val SurfaceHigh: Color get() = lerp(p.panel, p.text, if (p.light) 0.06f else 0.08f)
    /** The picked segment or tab: on light themes [SurfaceHigh] was nearly the track's colour, so it is a step darker there. */
    val Selected: Color get() = if (p.light) lerp(p.panel, p.text, 0.13f) else SurfaceHigh
    val Line: Color get() = p.line
    val Text: Color get() = lerp(p.text, p.strong, 0.55f)
    val TextMuted: Color get() = p.muted
    val TextFaint: Color get() = lerp(p.muted, p.bg, 0.12f)
    val Accent: Color get() = p.accent
    /** Text and icons on an [Accent] fill: dark on bright/mid-bright accents, white on dark accents. */
    val OnAccent: Color get() = if (p.accent.luminance() > 0.22f) Color(0xFF15181E) else Color.White
    val AccentSoft: Color get() = lerp(p.bg, p.accent, 0.18f)
    /** "live" green; a deeper green on light themes so it reads on white. */
    val Brand: Color get() = if (p.light) Color(0xFF0E9F72) else Color(0xFF3DDC97)
    val Up = Color(0xFF0ECB81)
    val Down = Color(0xFFF6465D)
    val Warn: Color get() = if (p.light) Color(0xFFB07800) else Color(0xFFF0B90B)
}

/** Up / down colors chosen in settings (green-red or red-blue); provided at the app root. */
data class UpDownColors(val up: Color, val down: Color)
val LocalUpDown = staticCompositionLocalOf { UpDownColors(Cf.Up, Cf.Down) }


// Korean wraps at the spaces between words (Android 13+), not in the middle of one: "지연되 / 거나" read badly
private val KoreanWrap = androidx.compose.ui.text.style.LineBreak.Paragraph.copy(
    wordBreak = androidx.compose.ui.text.style.LineBreak.WordBreak.Phrase
)

private val AppTypography = Typography(
    headlineSmall = TextStyle(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.2).sp, lineBreak = KoreanWrap),
    titleLarge = TextStyle(fontSize = 19.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold, lineBreak = KoreanWrap),
    titleMedium = TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, lineBreak = KoreanWrap),
    titleSmall = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, lineBreak = KoreanWrap),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 23.sp, lineBreak = KoreanWrap),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, lineBreak = KoreanWrap),
    bodySmall = TextStyle(fontSize = 13.5.sp, lineHeight = 19.sp, lineBreak = KoreanWrap),
    labelLarge = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, lineBreak = KoreanWrap),
    labelMedium = TextStyle(fontSize = 13.5.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, lineBreak = KoreanWrap),
    labelSmall = TextStyle(fontSize = 12.5.sp, lineHeight = 17.sp, fontWeight = FontWeight.Medium, lineBreak = KoreanWrap)
)

@Composable
fun CoinFloatTheme(content: @Composable () -> Unit) {
    val pal = ChartTheme.palette
    val scheme = remember(pal) { schemeOf(pal.light) }
    MaterialTheme(colorScheme = scheme, typography = AppTypography, content = content)
}

private fun schemeOf(light: Boolean): ColorScheme {
    val base = if (light) lightColorScheme() else darkColorScheme()
    return base.copy(
        primary = Cf.Accent,
        onPrimary = Cf.OnAccent,
        primaryContainer = Cf.AccentSoft,
        onPrimaryContainer = Cf.Text,
        secondary = Cf.Accent,
        onSecondary = Cf.OnAccent,
        secondaryContainer = Cf.AccentSoft,
        onSecondaryContainer = Cf.Text,
        tertiary = Cf.Warn,
        background = Cf.Bg,
        onBackground = Cf.Text,
        surface = Cf.Bg,
        onSurface = Cf.Text,
        surfaceVariant = Cf.SurfaceHigh,
        onSurfaceVariant = Cf.TextMuted,
        surfaceContainer = Cf.Surface,
        surfaceContainerHigh = Cf.SurfaceHigh,
        surfaceContainerHighest = Cf.SurfaceHigh,
        surfaceContainerLow = Cf.Surface,
        surfaceContainerLowest = Cf.Bg,
        outline = Cf.Line,
        outlineVariant = Cf.Line,
        error = Cf.Down,
        onError = Color.White
    )
}
