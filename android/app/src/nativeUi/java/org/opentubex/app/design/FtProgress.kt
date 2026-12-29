package org.opentubex.app.design

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

private val THICKNESS = 4.dp
private val GAP = 4.dp
private val WAVELENGTH = 40.dp
private val CROSSING = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)

/**
 * How far something is that is in progress, as a wave that travels along, or an
 * even bar if [flat]. [progress] (0 to 1) reads a state itself, so that only the
 * bar follows it. Without it, how far it is is not known.
 */
@Composable
fun FtLinearProgress(progress: (() -> Float)?, modifier: Modifier = Modifier, flat: Boolean = false) {
    val color = Otx.colors.primary
    val track = color.copy(alpha = color.alpha * 0.24f)
    val shown = progress?.let { animateFloatAsState(it().coerceIn(0f, 1f), OtxMotion.slowEffects()) }
    val moves = !Otx.reducedMotion
    val still = remember { mutableFloatStateOf(0f) }
    val phase: State<Float> = if (flat || !moves) still else repeating(1000, LinearEasing)
    val crossing: State<Float>? = if (progress != null || !moves) null else repeating(2000, CROSSING)
    val wave = remember { Wave() }
    val clip = remember { Path() }
    Canvas(
        modifier
            .fillMaxWidth()
            .height(if (flat) THICKNESS else 10.dp)
            .semantics {
                progressBarRangeInfo = if (progress == null) ProgressBarRangeInfo.Indeterminate else ProgressBarRangeInfo(progress().coerceIn(0f, 1f), 0f..1f)
            },
    ) {
        inReadingDirection {
            val thickness = THICKNESS.toPx()
            val gap = GAP.toPx()
            if (shown != null) {
                val end = size.width * shown.value
                drawActive(wave, clip, color, 0f, end, phase.value, flat)
                drawBar(track, end + gap, size.width, thickness)
                // Where it is going, as long as there is room for it
                if (size.width - end - gap >= thickness) drawCircle(color, thickness / 2, Offset(size.width - thickness / 2, center.y))
            } else {
                // From just before the start to just past the end, and in the middle while nothing may move
                val length = size.width * 0.45f
                val start = if (crossing == null) (size.width - length) / 2 else -length + (size.width + length) * crossing.value
                clipRect {
                    drawBar(track, -size.width, start - gap, thickness)
                    drawActive(wave, clip, color, start, start + length, phase.value, flat)
                    drawBar(track, start + length + gap, 2 * size.width, thickness)
                }
            }
        }
    }
}

@Composable
private fun repeating(durationMs: Int, easing: Easing): State<Float> =
    rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(durationMs, easing = easing)))

private inline fun DrawScope.inReadingDirection(crossinline block: DrawScope.() -> Unit) =
    scale(if (layoutDirection == LayoutDirection.Rtl) -1f else 1f, 1f) { block() }

private fun DrawScope.drawBar(color: Color, start: Float, end: Float, thickness: Float) {
    if (end <= start) return
    drawRoundRect(color, Offset(start, center.y - thickness / 2), Size(end - start, thickness), CornerRadius(thickness / 2))
}

/** Its curves only depend on the size of the bar, so they are built once and moved from then on. */
private class Wave {
    private val path = Path()
    private var length = 0f

    fun DrawScope.pathFor(width: Float): Path {
        if (width <= length) return path
        val quarter = WAVELENGTH.toPx() / 4
        val height = 6.dp.toPx()
        path.rewind()
        path.moveTo(-quarter, center.y)
        length = -quarter
        var up = true
        while (length < width) {
            path.quadraticTo(length + quarter, center.y + if (up) -height else height, length + 2 * quarter, center.y)
            length += 2 * quarter
            up = !up
        }
        return path
    }
}

private fun DrawScope.drawActive(wave: Wave, clip: Path, color: Color, start: Float, end: Float, phase: Float, flat: Boolean) {
    if (end <= start) return
    if (flat) return drawBar(color, start, end, size.height)
    val length = WAVELENGTH.toPx()
    val path = with(wave) { pathFor(end - start + length) }
    clip.rewind()
    clip.addRoundRect(RoundRect(Rect(start, 0f, end, size.height), CornerRadius(THICKNESS.toPx() / 2)))
    clipPath(clip) {
        translate(start - length * (1 - phase), 0f) { drawPath(path, color, style = Stroke(THICKNESS.toPx())) }
    }
}
