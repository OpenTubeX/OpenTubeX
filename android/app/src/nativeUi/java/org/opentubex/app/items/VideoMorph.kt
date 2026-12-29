package org.opentubex.app.items

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.design.Otx
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.PlayerSlot

/** The page of a video that takes longer shows without the transition. */
private const val WAIT_MS = 500L
private const val MORPH_MS = 300
/** From here on, the picture gives way to the player below it. */
private const val FADE_START = 0.7f
private val EASING = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)

/** The thumbnail of a video that opens, which grows into the player of its page, see src/renderer/helpers/viewTransitions.js. */
internal object VideoMorph {
    class Source(val image: String?, val bounds: Rect)

    var source: Source? by mutableStateOf(null)
    /** Where the player is on the page on screen, in pixels of the window, which is known before its video. */
    internal var target: Rect? by mutableStateOf(null)

    /**
     * @param isBesidePlayer whether it opens from the page of another video, whose player it replaces. Elsewhere,
     *   a player that shows already is in the way.
     */
    fun start(item: ListItem, thumbnail: LayoutCoordinates?, isBesidePlayer: Boolean) {
        source = null
        if (thumbnail?.isAttached != true || item.route?.startsWith("/watch/") != true) return
        if (!isBesidePlayer && PlayerSlot.dockedHeight > 0.dp) return
        val bounds = thumbnail.boundsInWindow()
        if (!bounds.isEmpty) source = Source(item.thumbnail, bounds)
    }
}

/** Marks the place of the player on the page of a video. */
@Composable
internal fun Modifier.videoMorphTarget(): Modifier {
    DisposableEffect(Unit) { onDispose { VideoMorph.target = null } }
    return onGloballyPositioned { VideoMorph.target = it.boundsInWindow() }
}

@Composable
internal fun VideoMorphLayer() {
    val source = VideoMorph.source ?: return
    if (Otx.reducedMotion) return SideEffect { if (VideoMorph.source === source) VideoMorph.source = null }
    var destination by remember(source) { mutableStateOf(source.bounds) }
    val progress = remember(source) { Animatable(0f) }
    LaunchedEffect(source) {
        withTimeoutOrNull(WAIT_MS) { snapshotFlow { VideoMorph.target?.takeUnless(Rect::isEmpty) }.filterNotNull().first() }?.let {
            destination = it
            progress.animateTo(1f, tween(MORPH_MS, easing = EASING))
        }
        if (VideoMorph.source === source) VideoMorph.source = null
    }
    val radius = 12.dp * Otx.shapes.roundness
    Box(
        Modifier
            .layout { measurable, _ ->
                val bounds = lerp(source.bounds, destination, progress.value)
                val placeable = measurable.measure(Constraints.fixed(bounds.width.roundToInt(), bounds.height.roundToInt()))
                layout(0, 0) { placeable.place(bounds.left.roundToInt(), bounds.top.roundToInt()) }
            }
            .graphicsLayer {
                shape = RoundedCornerShape(radius * (1f - progress.value))
                clip = true
                alpha = 1f - ((progress.value - FADE_START) / (1f - FADE_START)).coerceAtLeast(0f)
            }
            .clearAndSetSemantics {},
    ) { ItemImage(source.image, Modifier.fillMaxSize()) }
}
