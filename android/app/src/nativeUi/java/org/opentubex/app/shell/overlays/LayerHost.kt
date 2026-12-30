package org.opentubex.app.shell.overlays

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.FullscreenDockTheme
import org.opentubex.app.design.LeavesFieldBehind
import org.opentubex.app.design.Otx
import org.opentubex.app.shell.ui.ShellMotion

/** Draws the open layers above the pages, in the order they opened. */
@Composable
internal fun LayerHost() {
    val layers = ShellOverlays.layers
    val scope = rememberCoroutineScope()
    for (layer in layers) {
        key(layer) {
            LeavesFieldBehind()
            val remove = {
                // Something that it opened can have the focus by now.
                val opener = layer.opener.takeIf { layer.hasFocus }
                ShellOverlays.layers.remove(layer)
                if (opener != null) scope.launch { opener.giveBack() }
                Unit
            }
            Box(Modifier.fillMaxSize().onFocusChanged { layer.hasFocus = it.hasFocus }) {
                when (layer) {
                    is SheetLayer -> WithVideoTheme(layer) {
                        if (layer.prompt != null) PromptSheet(layer, layer.prompt, remove)
                        else BottomSheet(layer.title, layer.isClosing, layer::close, remove, bottom = layer.bottom) { layer.content(this, layer::close) }
                    }
                    is MenuLayer -> WithVideoTheme(layer) { MenuSheet(layer, remove) }
                    is PanelLayer -> Panel(layer, remove)
                    is PromptLayer -> Prompt(layer, remove)
                }
            }
        }
    }
}

@Composable
private fun WithVideoTheme(layer: OverlayLayer, content: @Composable () -> Unit) = if (layer.isOverVideo) FullscreenDockTheme(content) else content()

/** How each kind of layer moves, and how what is behind it gets darker. */
internal enum class LayerMove(val enter: FiniteAnimationSpec<Float>, val exit: FiniteAnimationSpec<Float>, val dim: FiniteAnimationSpec<Float> = enter, val clear: FiniteAnimationSpec<Float> = exit) {
    Sheet(ShellMotion.sheetEnter(), ShellMotion.sheetExit()),
    Prompt(ShellMotion.defaultSpatial(), ShellMotion.defaultEffects(), ShellMotion.defaultEffects()),
    Palette(ShellMotion.defaultSpatial(), ShellMotion.fastEffects(), ShellMotion.fastEffects()),
    Page(ShellMotion.slowSpatial(), ShellMotion.defaultEffects()),
}

/** How far a layer has entered, and how far a Back gesture has it leave again. */
@Stable
internal class LayerMotion(private val move: LayerMove) {
    private val entered = Animatable(0f)
    private val dimmed = Animatable(0f)
    private val leaving = Animatable(0f)
    private val back get() = leaving.value

    /** From 0, out of view, to 1, which layers that spring into place pass for a moment. */
    val visible: Float get() = entered.value * (1f - back)
    val opacity: Float get() = visible.coerceIn(0f, 1f)
    val dim: Float get() = dimmed.value * (1f - back)

    suspend fun enter() = coroutineScope {
        launch { dimmed.animateTo(1f, move.dim) }
        launch { entered.animateTo(1f, move.enter) }
        Unit
    }

    suspend fun exit() = coroutineScope {
        launch { dimmed.animateTo(0f, move.clear) }
        launch { entered.animateTo(0f, move.exit) }
        Unit
    }

    suspend fun follow(progress: Float) {
        leaving.snapTo(progress)
    }

    suspend fun cancelBack() {
        leaving.animateTo(0f, ShellMotion.settle(180))
    }
}

/**
 * Enters, leaves when [isClosing], and follows Back gestures. Later layers
 * register later, so Back closes the topmost one.
 */
@Composable
internal fun rememberLayerMotion(isClosing: Boolean, onBack: () -> Unit, onGone: () -> Unit, move: LayerMove = LayerMove.Sheet): LayerMotion {
    val motion = remember { LayerMotion(move) }
    val scope = rememberCoroutineScope()
    val reduced = Otx.reducedMotion
    LaunchedEffect(isClosing) {
        if (isClosing) {
            motion.exit()
            onGone()
        } else motion.enter()
    }
    PredictiveBackHandler(enabled = !isClosing) { progress ->
        try {
            progress.collect { if (!reduced) motion.follow(it.progress) }
            onBack()
        } catch (cancelled: CancellationException) {
            scope.launch { motion.cancelBack() }
            throw cancelled
        }
    }
    return motion
}

/** Dims what is behind a layer and closes the layer on a tap. */
@Composable
internal fun Scrim(alpha: Float, motion: LayerMotion, enabled: Boolean, onDismiss: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val shade = Color.Black.copy(alpha = alpha)
    if (enabled) BehindSystemBars(shade, shade)
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer { this.alpha = motion.dim }
            .background(shade)
            .clickable(interaction, indication = null, enabled = enabled, onClickLabel = t("Close"), onClick = onDismiss)
            // Layers have a Close button of their own, or answer to Back.
            .clearAndSetSemantics {},
    )
}

/** Remembers a value of a layer as long as it is open. */
@Composable
internal fun <Value> rememberLayerState(initial: Value) = remember { mutableStateOf(initial) }
