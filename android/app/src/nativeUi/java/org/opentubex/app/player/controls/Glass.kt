package org.opentubex.app.player.controls

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.LocalBackdrop
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.elevation

/**
 * A translucent surface on the video, with the numbers of the WebView interface.
 *
 * @property light opacity of the shine at the upper start of the surface, and at its other end
 * @property edge opacity of the line of light along the top
 * @property ring opacity of the line all around
 * @property plainColor where nothing can blur the video
 * @property classicColor all there is of it without the setting for frosted glass
 */
@Immutable
internal data class Glass(
    val blur: Dp,
    val color: Color,
    val saturation: Float = 1.15f,
    val light: Pair<Float, Float>? = null,
    val edge: Float = 0f,
    val ring: Float = 0f,
    val elevation: Elevation? = null,
    val plainColor: Color = color,
    val classicColor: Color = plainColor,
) {
    fun blurredBy(factor: Float) = copy(blur = blur * factor)

    companion object {
        /** One control of the row below the seek bar. */
        val Pill = Glass(10.dp, black(0.28f), light = 0.08f to 0.02f, edge = 0.14f, ring = 0.06f)
        /** The buttons at the end of that row. */
        val Buttons = Glass(10.dp, black(0.28f), light = 0.12f to 0.03f, edge = 0.20f, ring = 0.08f)
        val Speeds = Glass(10.dp, black(0.28f), light = 0.12f to 0.03f, edge = 0.24f, ring = 0.16f, elevation = Elevation.GlassButton)
        val ShortsButton = Glass(10.dp, black(0.42f), light = 0.12f to 0.03f, edge = 0.24f, ring = 0.16f, elevation = Elevation.GlassButton)
        val FullscreenActions = Glass(6.dp, black(0.25f), saturation = 1f, ring = 0.08f, elevation = Elevation.GlassPanel)
        val TouchLock = Glass(6.dp, black(0.45f), saturation = 1f, ring = 0.12f, elevation = Elevation.GlassPanel)
        val Notice = Glass(12.dp, Color(20, 20, 20, 209), light = 0.08f to 0.02f, edge = 0.14f, ring = 0.06f, elevation = Elevation.Toast, plainColor = Color(20, 20, 20, 224))
        /** The menu that opens above its button. */
        val Menu = Glass(16.dp, black(0.52f), light = 0.12f to 0.03f, edge = 0.20f, ring = 0.08f, elevation = Elevation.PlayerMenu, plainColor = Color(0xF01C1C1E), classicColor = Color(28, 28, 28, 230))
        /** The menu that covers the video of a phone. */
        val CoveringMenu = Glass(16.dp, black(0.68f), light = 0.10f to 0.02f, edge = 0.16f, plainColor = black(0.76f), classicColor = black(0.80f))

        private fun black(alpha: Float) = Color.Black.copy(alpha = alpha)
    }
}

/** Fills the [shape] with glass that blurs what [LocalBackdrop] has behind it. */
@Composable
internal fun Modifier.glass(glass: Glass, shape: Shape): Modifier {
    val backdrop = LocalBackdrop.current
    val shadow = if (glass.elevation == null) this else elevation(glass.elevation, shape)
    return shadow.blursBackdrop(backdrop, glass.blur, shape, saturation = glass.saturation).drawWithCache {
        val outline = shape.createOutline(size, layoutDirection, this)
        val frame = when (outline) {
            is Outline.Rounded -> outline.roundRect
            is Outline.Rectangle -> RoundRect(outline.rect)
            is Outline.Generic -> RoundRect(outline.bounds)
        }
        val whole = Path().apply { addRoundRect(frame) }
        val line = 1.dp.toPx()
        val edge = Path.combine(PathOperation.Difference, whole, Path().apply { addRoundRect(frame.translate(Offset(0f, line))) })
        val ring = Path.combine(PathOperation.Difference, whole, Path().apply { addRoundRect(frame.shrunkBy(line)) })
        val light = glass.light?.let { (start, end) -> shine(Rect(frame.left, frame.top, frame.right, frame.bottom), start, end) }
        val color = if (backdrop == null) glass.plainColor else glass.color
        onDrawBehind {
            drawPath(whole, color)
            if (light != null) drawPath(whole, light)
            if (glass.ring > 0f) drawPath(ring, Color.White.copy(alpha = glass.ring))
            if (glass.edge > 0f) drawPath(edge, Color.White.copy(alpha = glass.edge))
        }
    }
}

/** `linear-gradient(145deg, …)` of CSS, whose ends are where the corners of the surface begin and end. */
private fun shine(area: Rect, start: Float, end: Float): Brush {
    val way = Offset(area.width * SINE * SINE / 2 + area.height * COSINE * SINE / 2, area.width * SINE * COSINE / 2 + area.height * COSINE * COSINE / 2)
    return Brush.linearGradient(listOf(Color.White.copy(alpha = start), Color.White.copy(alpha = end)), area.center - way, area.center + way)
}

private const val SINE = 0.5736f
private const val COSINE = 0.8192f

private fun RoundRect.translate(by: Offset) = RoundRect(
    left + by.x, top + by.y, right + by.x, bottom + by.y, topLeftCornerRadius, topRightCornerRadius, bottomRightCornerRadius, bottomLeftCornerRadius,
)

private fun RoundRect.shrunkBy(line: Float): RoundRect {
    fun CornerRadius.smaller() = CornerRadius((x - line).coerceAtLeast(0f), (y - line).coerceAtLeast(0f))
    return RoundRect(
        left + line, top + line, right - line, bottom - line,
        topLeftCornerRadius.smaller(), topRightCornerRadius.smaller(), bottomRightCornerRadius.smaller(), bottomLeftCornerRadius.smaller(),
    )
}

/** What a control shows of its target, which is larger so that fingers find it. */
@Immutable
internal data class VisiblePart(val height: Dp, val radius: Dp, val width: Dp = Dp.Unspecified) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline = with(density) {
        val part = Size(if (width.value.isNaN()) size.width else minOf(width.toPx(), size.width), minOf(height.toPx(), size.height))
        val start = Offset((size.width - part.width) / 2, (size.height - part.height) / 2)
        Outline.Rounded(RoundRect(Rect(start, part), CornerRadius(minOf(radius.toPx(), part.minDimension / 2))))
    }
}
