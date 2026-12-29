package org.opentubex.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.graphics.shapes.Morph
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.sqrt

enum class LoaderSize(internal val size: Dp, internal val contained: Boolean) {
    /** In a page or panel. */
    Default(48.dp, true),
    /** At the end of a list. */
    Compact(40.dp, true),
    /** In a control, without the circle around it. */
    Inline(24.dp, false),
    /** In a card with other content, without the circle too. */
    Plain(40.dp, false),
}

private const val STEP_MS = 650
private const val TURN_MS = 4666
/** The shape in its circle, as in Material */
private const val SHAPE_SHARE = 38f / 48f

/** Something is loading: a shape that keeps turning into other shapes. */
@Composable
fun FtLoader(size: LoaderSize = LoaderSize.Default, modifier: Modifier = Modifier, label: String? = null) {
    val colors = Otx.colors
    val container = colors.token("loader-container", colors.cardInset)
    val primary = colors.primary
    val path = remember { Path() }
    val reduced = Otx.reducedMotion
    val shape = if (reduced) null else rememberLoaderShape()
    Box(
        modifier
            .size(size.size)
            .semantics {
                progressBarRangeInfo = ProgressBarRangeInfo.Indeterminate
                if (label != null) {
                    contentDescription = label
                    liveRegion = LiveRegionMode.Polite
                }
            }
            .drawBehind {
                if (size.contained) drawCircle(container)
                val side = this.size.minDimension * if (size.contained) SHAPE_SHARE else 1f
                val start = Offset((this.size.width - side) / 2, (this.size.height - side) / 2)
                path.rewind()
                if (shape == null) {
                    path.addPolygon(OtxPolygons.cookie9, start, Size(side, side))
                    drawPath(path, primary)
                } else {
                    path.addCubics(shape.morph.asCubics(shape.progress.value), start, Size(side, side))
                    rotate(shape.angle) { drawPath(path, primary) }
                }
            },
    )
}

private class LoaderShape(private val turn: State<Float>) {
    private var step by mutableIntStateOf(0)
    val progress = Animatable(0f)
    val morph: Morph get() = MORPHS[step % MORPHS.size]
    /** A steady turn, and a quarter more with each new shape */
    val angle: Float get() = turn.value + 90f * (step + progress.value)

    suspend fun run() {
        while (true) {
            // The spring is still settling when the next shape starts.
            progress.animateTo(1f, tween(STEP_MS, easing = SpringEasing))
            progress.snapTo(0f)
            step++
        }
    }

    private companion object {
        val MORPHS: List<Morph> by lazy {
            val shapes = OtxPolygons.loader
            shapes.mapIndexed { index, shape -> Morph(shape, shapes[(index + 1) % shapes.size]) }
        }
        /** A spring with a damping of 0.6 and a stiffness of 200, cut off at the length of a step */
        val SpringEasing = Easing { fraction ->
            val time = fraction * STEP_MS / 1000f
            val frequency = sqrt(200f)
            val damped = frequency * sqrt(1 - 0.6f * 0.6f)
            if (fraction >= 1f) 1f else 1f - exp(-0.6f * frequency * time) * (cos(damped * time) + 0.6f * frequency / damped * sin(damped * time))
        }
    }
}

@Composable
private fun rememberLoaderShape(): LoaderShape {
    val turn = rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(TURN_MS, easing = LinearEasing)))
    val shape = remember(turn) { LoaderShape(turn) }
    LaunchedEffect(shape) { shape.run() }
    return shape
}

/** A loader in the middle of the space it gets, such as that of a page. */
@Composable
fun FtLoadingPage(modifier: Modifier = Modifier) = Box(modifier.fillMaxSize(), Alignment.Center) { FtLoader() }

/** A loader below a list that is loading more. */
@Composable
fun FtLoadingMore(modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().padding(vertical = 12.dp), Alignment.Center) { FtLoader(LoaderSize.Compact) }
