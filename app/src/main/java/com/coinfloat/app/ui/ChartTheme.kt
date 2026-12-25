package com.coinfloat.app.ui

import android.content.Context
import android.content.res.Configuration
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The chart page's colour theme (설정 → 테마), reported by the page through `AndroidBridge.themeColors`. The whole app
 * takes it (ui/theme/Cf): home, settings, sheets, the bars and the chart are one palette.
 */
@Immutable
data class ChartPalette(
    val bg: Color,
    val panel: Color,
    val line: Color,
    val text: Color,
    val muted: Color,
    val accent: Color,
    val strong: Color,
    val light: Boolean,
    /** The theme's display name ("Ayu Dark"); empty before the page has reported one. */
    val name: String = "",
    /** The chart's up / down candle colours (차트 설정 › 상승 / 하락 색): home and the floating window use the same. */
    val up: Color? = null,
    val down: Color? = null,
    /** That setting's name as the chart shows it ("테마 색", "빨강 / 파랑"). */
    val upDownName: String = ""
) {
    /** The tab bar: between the background and the panels, like the page's own toolbars. */
    val bar: Color get() = Color(
        red = bg.red + (panel.red - bg.red) * 0.5f,
        green = bg.green + (panel.green - bg.green) * 0.5f,
        blue = bg.blue + (panel.blue - bg.blue) * 0.5f
    )

    companion object {
        /** 상승 / 하락 색 › 테마 색 */
        const val THEME_UPDOWN = "테마 색"

        val Default = ChartPalette(
            bg = Color(0xFF1A1E26), panel = Color(0xFF232831), line = Color(0xFF30363F), text = Color(0xFFD6DBE3),
            muted = Color(0xFFAFB5BC), accent = Color(0xFF6E8FEF), strong = Color.White, light = false,
            name = "Soft Dark", up = Color(0xFF27B892), down = Color(0xFFF57050), upDownName = THEME_UPDOWN
        )

        val SoftDark = ChartPalette(
            bg = Color(0xFF1A1E26), panel = Color(0xFF232831), line = Color(0xFF30363F), text = Color(0xFFD6DBE3),
            muted = Color(0xFFAFB5BC), accent = Color(0xFF6E8FEF), strong = Color.White, light = false,
            name = "Auto · Soft Dark", up = Color(0xFF27B892), down = Color(0xFFF57050), upDownName = THEME_UPDOWN
        )

        val Paper = ChartPalette(
            bg = Color(0xFFF4F1EA), panel = Color(0xFFEAE6DE), line = Color(0xFFD6D1C6), text = Color(0xFF1C1F25),
            muted = Color(0xFF575B62), accent = Color(0xFF2F64CC), strong = Color(0xFF121418), light = true,
            name = "Auto · Paper", up = Color(0xFF167956), down = Color(0xFFB8321A), upDownName = THEME_UPDOWN
        )

        private fun hex(o: org.json.JSONObject, k: String, d: Color): Color = hexOrNull(o, k) ?: d
        private fun hexOrNull(o: org.json.JSONObject, k: String): Color? {
            val s = o.optString(k)
            if (!Regex("^#[0-9A-Fa-f]{6}$").matches(s)) return null
            return Color(0xFF000000 or s.substring(1).toLong(16))
        }

        fun parse(json: String?): ChartPalette? {
            val o = runCatching { org.json.JSONObject(json.orEmpty()) }.getOrNull() ?: return null
            val d = Default
            return ChartPalette(
                bg = hex(o, "bg", d.bg), panel = hex(o, "panel", d.panel), line = hex(o, "line", d.line),
                text = hex(o, "text", d.text), muted = hex(o, "muted", d.muted), accent = hex(o, "accent", d.accent),
                strong = hex(o, "strong", d.strong), light = o.optBoolean("light", false),
                name = o.optString("name", "").take(40),
                up = hexOrNull(o, "up"), down = hexOrNull(o, "down"),
                upDownName = o.optString("palName", "").take(20)
            )
        }
    }
}

/** The current chart theme, kept across launches so the bars have the right colour before the page has loaded. */
object ChartTheme {
    private const val PREFS = "chart_theme"
    private const val KEY = "palette"
    private var loaded = false

    var palette by mutableStateOf(ChartPalette.Default)
        private set

    private val _paletteFlow = MutableStateFlow(ChartPalette.Default)
    val paletteFlow: StateFlow<ChartPalette> = _paletteFlow.asStateFlow()

    fun load(ctx: Context) {
        if (loaded) return
        loaded = true
        val json = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        ChartPalette.parse(json)?.let {
            palette = it
            _paletteFlow.value = it
        }
    }

    /** Reconciles an "Auto" theme with Android's current system dark/light mode before the Chart tab opens. */
    fun syncSystemDark(ctx: Context) {
        load(ctx)
        val cur = palette
        if (!cur.name.startsWith("Auto")) return
        val isDark = (ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        if (cur.light != isDark) return
        val base = if (isDark) ChartPalette.SoftDark else ChartPalette.Paper
        val next = if (cur.upDownName == ChartPalette.THEME_UPDOWN || cur.up == null || cur.down == null) {
            base
        } else {
            base.copy(up = cur.up, down = cur.down, upDownName = cur.upDownName)
        }
        palette = next
        _paletteFlow.value = next
    }

    /** From the page (main thread). */
    fun update(ctx: Context, json: String) {
        val p = ChartPalette.parse(json) ?: return
        loaded = true
        if (p == palette) return
        palette = p
        _paletteFlow.value = p
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
    }
}

/** Up / down colours for the app (home, floating window, mini chart): the chart's choice once the page has reported it. */
object UpDown {
    fun colors(ctx: Context, s: com.coinfloat.app.settings.OverlaySettings): Pair<Int, Int> {
        ChartTheme.load(ctx)
        val p = ChartTheme.palette
        val u = p.up; val d = p.down
        return if (u != null && d != null) argb(u) to argb(d) else s.upDownScheme.up to s.upDownScheme.down
    }
    private fun argb(c: Color): Int = android.graphics.Color.argb((c.alpha * 255).toInt(), (c.red * 255).toInt(), (c.green * 255).toInt(), (c.blue * 255).toInt())
}
