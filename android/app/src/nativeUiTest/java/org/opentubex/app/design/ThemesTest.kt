package org.opentubex.app.design

import androidx.compose.ui.graphics.Color
import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.core.CoreTransport

class ThemesTest {
    private val defaults: ThemeSelection = CoreTransport.json.decodeFromString(File("src/nativeUi/res/raw/default_theme.json").readText())

    @Test
    fun `the saved theme gives the same colors on the next start`() {
        val saved = CoreTransport.json.encodeToString(defaults)
        assertEquals(defaults, CoreTransport.json.decodeFromString<ThemeSelection>(saved))
    }

    @Test
    fun `filled controls and docks only replace some colors`() {
        val palette = ResolvedTheme(
            dark = false,
            glow = true,
            colors = mapOf("card-bg-color" to "#102030", "text-with-main-color" to "#405060", "border-color" to "#ffffff1f"),
            controlFill = mapOf("text-with-main-color" to "#708090"),
            dock = mapOf("card-bg-color" to "#a0b0c0"),
        ).toPalette()
        assertTrue(palette.glow)
        assertEquals(Color(0x1FFFFFFF), palette.colors.border)
        assertEquals(Color(0xFF708090), palette.controlFill.onPrimary)
        assertEquals(palette.colors.card, palette.controlFill.card)
        // Panels over a video stay dark in a light theme.
        assertTrue(palette.dock.isDark && !palette.colors.isDark)
        assertEquals(Color(0xFFA0B0C0), palette.dock.card)
        assertEquals(palette.colors.onPrimary, palette.dock.onPrimary)
        assertEquals(palette.dock.card, palette.dockFill.card)
        assertEquals(palette.controlFill.onPrimary, palette.dockFill.onPrimary)
    }

    @Test
    fun `hex colors keep their meaning in both directions`() {
        assertEquals(Color(0x80336699), parseHexColor("#33669980"))
        assertEquals(Color(0xFF336699), parseHexColor("369"))
        for (text in listOf("", "#12", "#12345", "#ggg", "336699ff0", "#33 699")) assertNull(text, parseHexColor(text))
        for (text in listOf("#000000", "#f34132", "#33669980")) assertEquals(text, parseHexColor(text)!!.toHex())
    }

    @Test
    fun `picking a color returns the color it started from`() {
        for (text in listOf("#f34132", "#22c55e", "#3b82f6", "#ffffff", "#000000", "#808080", "#ff00ff")) {
            assertEquals(text, Hsv.of(parseHexColor(text)!!).toColor().toHex())
        }
        // Gray has no hue, and going through it must not lose the one that was picked.
        assertEquals(210f, Hsv.of(Color.Gray, hueOfGray = 210f).hue, 0f)
    }

    @Test
    fun `tints match those that the theme's styles make`() {
        // The resolved theme has the browser's result for the same formula.
        val colors = defaults.dark!!.toPalette().colors
        val expected = colors.token("button-tonal-primary")
        val tint = colors.primary.asTint(0.16f, colors.card)
        for (difference in listOf(tint.red - expected.red, tint.green - expected.green, tint.blue - expected.blue)) {
            assertTrue("${tint.toHex()} instead of ${expected.toHex()}", abs(difference) <= 1.5f / 255)
        }
    }

    @Test
    fun `sliders keep to their steps`() {
        val slider = SliderState(0.25f..3f, 0.25f) {}
        assertEquals(11, slider.steps)
        assertEquals(1f, slider.snap(1.1f), 0f)
        assertEquals(3f, slider.stepBy(3f, 1), 0f)
        assertEquals(0.25f, slider.at(0f), 0f)
        assertEquals("1.00", formatStep(1f, 0.25f))
        assertEquals("80", formatStep(80f, 5f))
    }
}
