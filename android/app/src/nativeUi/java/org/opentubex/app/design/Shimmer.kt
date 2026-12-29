package org.opentubex.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp

private const val SWEEP_MS = 1400
/** A normal load is over by then. Drawing every frame of a slow one would only cost power. */
private const val SWEEPS = 3
private val EASE = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)

/** The one animation that all placeholders below a [ShimmerHost] share, so that they shine together. */
@Stable
class Shimmer internal constructor() {
    internal val position = Animatable(1f)

    internal suspend fun run() {
        repeat(SWEEPS) {
            position.snapTo(0f)
            position.animateTo(1f, tween(SWEEP_MS, easing = EASE))
        }
    }
}

private val LocalShimmer = compositionLocalOf<Shimmer?> { null }

/** Shares one shimmer among the placeholders in [content], and starts it when they appear. */
@Composable
fun ShimmerHost(content: @Composable () -> Unit) {
    if (LocalShimmer.current != null) return content()
    CompositionLocalProvider(LocalShimmer provides rememberShimmer(), content = content)
}

@Composable
private fun rememberShimmer(): Shimmer {
    val shimmer = remember { Shimmer() }
    val reduced = Otx.reducedMotion
    LaunchedEffect(shimmer, reduced) { if (!reduced) shimmer.run() }
    return shimmer
}

/** Fills a placeholder with the color of cards, over which a light sweeps from left to right in every language. */
@Composable
fun Modifier.shimmer(shape: Shape = Otx.shapes.medium, base: Color = Otx.colors.card): Modifier {
    val shimmer = LocalShimmer.current ?: rememberShimmer()
    // Themes with a single card color would hide the light.
    val light = (if (base == Otx.colors.card) Otx.colors.cardInset else Otx.colors.card).takeIf { it != base } ?: Otx.colors.token("side-nav-active-color", Otx.colors.pressed)
    return clip(shape).drawBehind {
        drawRect(base)
        val position = shimmer.position.value
        if (position <= 0f || position >= 1f) return@drawBehind
        // A layer four times as wide as the placeholder that moves by three widths
        val left = -3 * size.width * (1 - position)
        val wide = 4 * size.width
        drawRect(
            Brush.horizontalGradient(0f to base, 0.25f to base, 0.37f to light, 0.63f to base, 1f to base, startX = left, endX = left + wide),
        )
    }
}

/** A placeholder for a line of text. */
@Composable
fun SkeletonLine(modifier: Modifier = Modifier, share: Float = 1f) =
    Box(modifier.fillMaxWidth(share).height(14.dp).shimmer(Otx.shapes.full))
