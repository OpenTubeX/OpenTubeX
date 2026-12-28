package org.opentubex.app.settings

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.design.*

/** The colors of themes that are not the active one, for as long as the process lives. Main thread only. */
private val resolvedThemes = object : LinkedHashMap<ThemeRequest, OtxPalette>(96, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<ThemeRequest, OtxPalette>) = size > 96
}

/** The colors of a theme with the accent colors of the settings. Null until the core has resolved them. */
@Composable
internal fun rememberPalette(theme: String, dark: Boolean): State<OtxPalette?> {
    fun setting(id: String) = Settings.values[id]?.text
    val request = ThemeRequest(theme, dark, setting("mainColor"), setting("secColor"), setting("materialSeedColor"), setting("signalAccentColor"))
    // A custom theme keeps its name when its colors change.
    val version = Settings.values["customThemes"].hashCode()
    return produceState(resolvedThemes[request], request, version) {
        try {
            value = Themes.resolve(request).also { resolvedThemes[request] = it }
        } catch (error: CoreException) {
            // The preview stays empty.
        }
    }
}

/**
 * A small window of the app in the colors of a theme. With a [darkTheme], a
 * slanted line divides it between both.
 */
@Composable
internal fun ThemePreview(theme: String, dark: Boolean, modifier: Modifier = Modifier, darkTheme: String? = null) {
    val first by rememberPalette(theme, if (darkTheme == null) dark else false)
    val second = darkTheme?.let { rememberPalette(it, true).value }
    val mirrored = LocalLayoutDirection.current == LayoutDirection.Rtl
    val empty = Otx.colors.cardInset
    Canvas(modifier.fillMaxWidth().aspectRatio(1.6f)) {
        drawWindow(first?.colors, empty, mirrored)
        if (darkTheme == null) return@Canvas
        val half = Path().apply {
            moveTo(size.width * 0.62f, 0f)
            lineTo(size.width, 0f)
            lineTo(size.width, size.height)
            lineTo(size.width * 0.38f, size.height)
            close()
        }
        clipPath(half) { drawWindow(second?.colors, empty, mirrored) }
    }
}

/** All sizes are shares of the width, as the same drawing serves a thumbnail and a card. */
private fun DrawScope.drawWindow(colors: OtxColors?, empty: Color, mirrored: Boolean) {
    if (colors == null) return drawRect(empty)
    val unit = size.width / 100
    fun bar(x: Float, y: Float, width: Float, height: Float, color: Color, radius: Float = height / 2) = drawRoundRect(
        color, Offset(if (mirrored) size.width - (x + width) * unit else x * unit, y * unit), Size(width * unit, height * unit), CornerRadius(radius * unit),
    )
    drawRect(colors.background)
    bar(0f, 0f, 100f, 14f, colors.card, 0f)
    bar(4f, 4.5f, 5f, 5f, colors.text)
    bar(21f, 4f, 58f, 6f, colors.searchBar)
    bar(91f, 4.5f, 5f, 5f, colors.accent)
    bar(0f, 14f, 13f, 48.5f, colors.navigation, 0f)
    bar(2f, 18f, 9f, 5f, colors.active)
    for (item in 1..2) bar(4f, 18f + item * 9f, 5f, 5f, colors.textTertiary.copy(alpha = colors.textTertiary.alpha * 0.6f), 1.5f)
    for ((index, color) in listOf(colors.primary, colors.accent, colors.cardInset).withIndex()) bar(17f + index * 14f, 18f, 12f, 5f, color)
    for (video in 0..2) {
        val width = 73f / 3
        val height = width * 9 / 16
        val x = 17f + video * (width + 3f)
        bar(x, 27f, width, height, colors.card, 2f)
        if (video == 0) bar(x, 27f + height - 1.2f, width * 0.6f, 1.2f, colors.primary, 0f)
        bar(x, 28.5f + height, width, 2.2f, colors.text)
        bar(x, 32.2f + height, width * 0.6f, 2.2f, colors.textSecondary)
    }
}
