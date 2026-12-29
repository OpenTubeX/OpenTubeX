package org.opentubex.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/**
 * Moves something to where a finger drags it, at once. A draggable's
 * onDragStopped does not wait for its turn either, so a move that still did
 * would come after it and stop the animation that begins there.
 */
internal fun CoroutineScope.follow(place: Animatable<Float, *>, to: Float) {
    launch(start = CoroutineStart.UNDISPATCHED) { place.snapTo(to) }
}

/**
 * Whether the touch ended without the finger, as the system took it or what it was on left the screen. Compose reports
 * that as a release that is used up already in the initial pass. Later, it can also be a control below the finger that
 * used up a real one, see [awaitEventOf].
 */
internal val PointerInputChange.wasTaken: Boolean get() = !pressed && isConsumed

/** The next event once everything below has seen it, or null if [finger] ended without leaving the screen. */
internal suspend fun AwaitPointerEventScope.awaitEventOf(finger: PointerId): PointerEvent? {
    val isTaken = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.id == finger && it.wasTaken }
    return awaitPointerEvent().takeUnless { isTaken }
}
