package com.coinfloat.app.shots

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.coinfloat.app.settings.RemovedSymbol
import com.coinfloat.app.ui.ChartTheme
import com.coinfloat.app.ui.UndoPill
import com.coinfloat.app.ui.theme.Cf
import com.coinfloat.app.ui.theme.CoinFloatTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Renders the watchlist undo pill in a dark and a light theme to app/build/screens/ (CI keeps them as an artifact). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h640dp-xxhdpi")
class UndoPillShotTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val one = listOf(RemovedSymbol("BTCUSDT", 0, true))
    private val three = listOf(RemovedSymbol("BTCUSDT", 0, true), RemovedSymbol("ETHUSDT", 0, true), RemovedSymbol("HL-HYPE", 0, false))

    @After fun reset() = ChartTheme.update(ApplicationProvider.getApplicationContext(), Palettes.DARK)

    @Test fun dark() = shoot("undo-pill-dark", Palettes.DARK)

    @Test fun light() = shoot("undo-pill-light", Palettes.PAPER)

    private fun shoot(name: String, palette: String) {
        ChartTheme.update(ApplicationProvider.getApplicationContext(), palette)
        rule.setContent {
            CoinFloatTheme {
                Column(Modifier.width(360.dp).background(Cf.Bg)) {
                    Box(Modifier.fillMaxWidth().height(84.dp)) { UndoPill(one, {}, Modifier.align(Alignment.BottomCenter)) }
                    Box(Modifier.fillMaxWidth().height(84.dp)) { UndoPill(three, {}, Modifier.align(Alignment.BottomCenter)) }
                }
            }
        }
        rule.waitForIdle()
        // draw the content view into a software bitmap (PixelCopy behind captureToImage never answers here)
        val view = rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
        val bmp = Bitmap.createBitmap(view.width.coerceAtLeast(1), view.height.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bmp))
        val dir = File("build/screens").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
