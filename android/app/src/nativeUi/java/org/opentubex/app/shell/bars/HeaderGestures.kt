package org.opentubex.app.shell.bars

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.wasTaken
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.pages.TabSwipe
import org.opentubex.app.shell.tabs.TabSession
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellMotion

private enum class Drag { Undecided, Sideways, Down, Ignored }

private const val DOMINANCE = 1.2f

/**
 * Swipes on the header go to the neighboring tab, and pulls open the organizer.
 * Touches that turn into either never reach the buttons.
 */
@Composable
internal fun Modifier.headerGestures(session: TabSession, swipe: TabSwipe, enabled: Boolean, opensOrganizer: Boolean): Modifier {
    val current by rememberUpdatedState(session)
    val scope = rememberCoroutineScope()
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val reduced = Otx.reducedMotion
    if (!enabled) return this
    return pointerInput(isRtl, reduced, opensOrganizer) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            if (down.type != PointerType.Touch || swipe.neighbor != null) return@awaitEachGesture
            val velocity = VelocityTracker()
            var drag = Drag.Undecided
            var moved = Offset.Zero
            fun end(speed: Velocity?) {
                when (drag) {
                    Drag.Sideways -> scope.launch { settle(swipe, speed?.x, minDistance = 32.dp.toPx(), minSpeed = 500.dp.toPx(), reduced) }
                    Drag.Down -> {
                        val fraction = moved.y / minOf(320.dp.toPx(), PULL_SHARE * pullHeight())
                        val opens = speed != null && (fraction >= 0.35f || (moved.y >= 48.dp.toPx() && speed.y > 500.dp.toPx()))
                        // After the pulls above, which would hold it again otherwise.
                        scope.launch { Organizer.release(opens) }
                    }
                    else -> {}
                }
            }
            var speed: Velocity? = null
            try {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val change = event.changes.find { it.id == down.id } ?: break
                    if (change.wasTaken) return@awaitEachGesture
                    velocity.addPointerInputChange(change)
                    moved = change.position - down.position
                    if (drag == Drag.Undecided) drag = decide(moved, 10.dp.toPx(), opensOrganizer, canSwipe = current.tabs.size > 1)
                    if (drag == Drag.Ignored) break
                    if (drag != Drag.Undecided) {
                        // The buttons below see a canceled touch.
                        change.consume()
                        if (drag == Drag.Sideways) follow(scope, swipe, current, moved.x, isRtl)
                        else scope.launch { Organizer.pull(moved.y / minOf(320.dp.toPx(), PULL_SHARE * pullHeight())) }
                    }
                    if (!change.pressed) break
                }
                speed = velocity.calculateVelocity()
            } finally {
                // Also when the touch was taken or this handler removed, such as by a prompt that comes up over the page.
                end(speed)
            }
        }
    }
}

private const val PULL_SHARE = 0.45f
private fun pullHeight() = android.content.res.Resources.getSystem().displayMetrics.heightPixels.toFloat()

private fun decide(moved: Offset, slop: Float, opensOrganizer: Boolean, canSwipe: Boolean): Drag = when {
    moved.getDistance() < slop -> Drag.Undecided
    abs(moved.x) >= DOMINANCE * abs(moved.y) -> if (canSwipe) Drag.Sideways else Drag.Ignored
    moved.y > DOMINANCE * abs(moved.x) && opensOrganizer -> Drag.Down
    abs(moved.y) > DOMINANCE * abs(moved.x) -> Drag.Ignored
    else -> Drag.Undecided
}

private fun follow(scope: CoroutineScope, swipe: TabSwipe, session: TabSession, distance: Float, isRtl: Boolean) {
    val side = if (distance < 0) 1 else -1
    val index = session.tabs.indexOfFirst { it.id == session.activeTabId }
    // Tabs run the other way in right-to-left languages.
    val neighbor = session.tabs.getOrNull(index + if (isRtl) -side else side)
    swipe.neighbor = neighbor
    swipe.side = side
    val offset = if (neighbor == null) 0f else distance.coerceIn(-swipe.width, swipe.width)
    scope.launch { swipe.offset.snapTo(offset) }
}

/** @param speed of the finger, or null when it did not end the swipe itself, which then changes nothing */
private suspend fun settle(swipe: TabSwipe, speed: Float?, minDistance: Float, minSpeed: Float, reduced: Boolean) {
    val neighbor = swipe.neighbor
    val offset = swipe.offset.value
    val isFlick = speed != null && abs(offset) >= minDistance && abs(speed) >= minSpeed && speed > 0 == offset > 0
    val commits = neighbor != null && speed != null && (abs(offset) >= swipe.width * 0.25f || isFlick)
    val target = if (commits) -swipe.side * swipe.width else 0f
    if (reduced) swipe.offset.snapTo(target) else swipe.offset.animateTo(target, ShellMotion.settle(200))
    // Together, so the neighbor takes the place of the page without a jump.
    if (commits) TabStore.activate(neighbor!!.id)
    swipe.neighbor = null
    swipe.offset.snapTo(0f)
}
