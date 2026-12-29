package org.opentubex.app.watch

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.LocalOtxPalette
import org.opentubex.app.design.OtxPalette

/** @param isExpanded the glow fills the window, and more cards let it through */
private class AmbientCardLook(val palette: OtxPalette, val isExpanded: Boolean)

private val LocalAmbientCardLook = staticCompositionLocalOf<AmbientCardLook?> { null }

/** Lets the glow of ambient mode shine through each [GlowingCard] of the page. */
@Composable
internal fun AmbientCards(isAmbient: Boolean, content: @Composable () -> Unit) {
    val palette = LocalOtxPalette.current
    val expands by rememberSetting("expandedAmbientMode", false)
    val look = remember(palette, isAmbient, expands) {
        if (!isAmbient) return@remember null
        val card = palette.colors.card.copy(alpha = if (expands) 0.1f else 0.78f)
        AmbientCardLook(OtxPalette(palette.colors.with(mapOf("card-bg-color" to card)), palette.controlFill, palette.dock, palette.dockFill), expands)
    }
    CompositionLocalProvider(LocalAmbientCardLook provides look, content = content)
}

/**
 * A card that lets the glow of ambient mode through. The others cover it, such as those that open a sheet on phones,
 * see `ambientModeActive` in Watch.scss and `appExpandedAmbientMode` in App.css.
 *
 * @param onlyExpanded only does so while the glow fills the window
 */
@Composable
internal fun GlowingCard(onlyExpanded: Boolean = false, content: @Composable () -> Unit) {
    val look = LocalAmbientCardLook.current?.takeIf { it.isExpanded || !onlyExpanded }
    CompositionLocalProvider(LocalOtxPalette provides (look?.palette ?: LocalOtxPalette.current), content = content)
}
