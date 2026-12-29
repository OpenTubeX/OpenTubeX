package org.opentubex.app.shell.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.opentubex.app.design.Otx

/**
 * Handles Back, and tells how far its gesture has come, from 0 to 1. It stays
 * there once the gesture is done, for a layer that leaves from where it is.
 */
@Composable
internal fun rememberBackPreview(enabled: Boolean = true, onBack: () -> Unit): () -> Float {
    val reduced = Otx.reducedMotion
    val scope = rememberCoroutineScope()
    val preview = remember { Animatable(0f) }
    LaunchedEffect(enabled) { if (enabled) preview.snapTo(0f) }
    PredictiveBackHandler(enabled) { events ->
        try {
            events.collect { if (!reduced) preview.snapTo(it.progress) }
            onBack()
        } catch (cancelled: CancellationException) {
            scope.launch { preview.animateTo(0f, ShellMotion.settle(180)) }
            throw cancelled
        }
    }
    return remember(preview) { { preview.value } }
}

/**
 * Moves to [view] when it changes, and towards [parent] with the gesture of Back.
 *
 * @param parent the view that Back leads to, null for the outermost one
 * @param spec how it moves to another view, null for the way that the transition of the views says
 */
@Composable
internal fun <View> rememberBackTransition(
    view: View,
    parent: View?,
    onBack: () -> Unit,
    canGoBack: Boolean = parent != null,
    spec: FiniteAnimationSpec<Float>? = null,
): SeekableTransitionState<View> {
    val state = remember { SeekableTransitionState(view) }
    val scope = rememberCoroutineScope()
    val reduced = Otx.reducedMotion
    val current by rememberUpdatedState(view)
    // Another view or gesture ends the way back from a canceled one, which would undo it otherwise.
    var returning by remember { mutableStateOf<Job?>(null) }
    LaunchedEffect(view, reduced) {
        returning?.cancel()
        if (reduced) state.snapTo(view) else if (state.targetState != view || state.currentState != view) state.animateTo(view, spec)
    }
    PredictiveBackHandler(canGoBack) { events ->
        try {
            events.collect {
                returning?.cancel()
                if (!reduced && parent != null) state.seekTo(it.progress, parent)
            }
            onBack()
        } catch (cancelled: CancellationException) {
            returning = scope.launch { if (state.currentState == current) state.returnTo(current) else state.animateTo(current, spec) }
            throw cancelled
        }
    }
    return state
}

/** Slides back to the view that Back would have left. */
private suspend fun <View> SeekableTransitionState<View>.returnTo(view: View) = coroutineScope {
    animate(fraction, 0f, animationSpec = ShellMotion.settle(180)) { fraction, _ -> launch { seekTo(fraction) } }
    snapTo(view)
}

/**
 * Views inside of a menu or window that slide over the one they open from,
 * and back with Back and its gesture.
 *
 * @param parent the view below [view], null for the outermost one
 */
@Composable
internal fun <View> NestedViews(
    view: View,
    parent: View?,
    depth: (View) -> Int,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    canGoBack: Boolean = parent != null,
    content: @Composable (View) -> Unit,
) {
    val transition = rememberTransition(rememberBackTransition(view, parent, onBack, canGoBack, ShellMotion.settle(220)), "views")
    val outwards = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    transition.AnimatedContent(
        modifier,
        transitionSpec = {
            val direction = if (depth(targetState) > depth(initialState)) outwards else -outwards
            // Even, as a gesture moves them, and the settling above eases.
            slideInHorizontally(tween(220, easing = LinearEasing)) { it * direction } togetherWith
                slideOutHorizontally(tween(220, easing = LinearEasing)) { -it * direction }
        },
    ) { content(it) }
}
