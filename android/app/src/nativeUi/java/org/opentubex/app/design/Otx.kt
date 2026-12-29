package org.opentubex.app.design

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Corner sizes, already scaled by the interface roundness setting. */
@Immutable
class OtxShapes(val roundness: Float = 1f) {
    /** Any other corner size of the design, for the shapes below use their names. */
    fun corner(size: Dp): Shape = RoundedCornerShape(size * roundness)

    val extraSmall = corner(4.dp)
    val small = corner(8.dp)
    val medium = corner(12.dp)
    val large = corner(16.dp)
    val largeIncreased = corner(20.dp)
    val extraLarge = corner(28.dp)
    /** Pills. True circles, such as avatars, use CircleShape instead, as they stay round at any roundness. */
    val full = corner(999.dp)

    /** The corners of a sheet that is attached to the bottom of the window. */
    val sheet: Shape = RoundedCornerShape(topStart = 28.dp * roundness, topEnd = 28.dp * roundness)
}

internal val LocalOtxPalette = staticCompositionLocalOf { OtxPalette(OtxColors(isDark = true, tokens = emptyMap())) }
val LocalOtxColors = staticCompositionLocalOf { OtxColors(isDark = true, tokens = emptyMap()) }
val LocalOtxShapes = staticCompositionLocalOf { OtxShapes() }
val LocalOtxType = staticCompositionLocalOf { OtxType() }
/** The factor of the interface density setting for paddings and gaps. */
val LocalOtxDensity = staticCompositionLocalOf { 1f }
/** Whether nothing may move, by the app's setting or the system's. */
val LocalReducedMotion = staticCompositionLocalOf { false }
val LocalOtxWindow = staticCompositionLocalOf { OtxWindow(412.dp, 915.dp) }

object Otx {
    val colors: OtxColors @Composable @ReadOnlyComposable get() = LocalOtxColors.current
    val shapes: OtxShapes @Composable @ReadOnlyComposable get() = LocalOtxShapes.current
    val type: OtxType @Composable @ReadOnlyComposable get() = LocalOtxType.current
    val density: Float @Composable @ReadOnlyComposable get() = LocalOtxDensity.current
    val reducedMotion: Boolean @Composable @ReadOnlyComposable get() = LocalReducedMotion.current
    val window: OtxWindow @Composable @ReadOnlyComposable get() = LocalOtxWindow.current
    val motion = OtxMotion
}

/**
 * Controls that put text or icons on an accent fill take their colors here. Some
 * themes have an accent that is too light for that, and fill controls darker.
 */
@Composable
fun ControlFillScope(content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalOtxColors provides LocalOtxPalette.current.controlFill, content = content)

/** Panels over a fullscreen video, which stay dark in light themes, and the sheets they open. */
@Composable
fun FullscreenDockTheme(content: @Composable () -> Unit) {
    val palette = LocalOtxPalette.current
    PaletteTheme(remember(palette) { OtxPalette(palette.dock, palette.dockFill, palette.dock, palette.dockFill) }, content)
}
