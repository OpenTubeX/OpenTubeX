package org.opentubex.app.player.controls

import android.app.Activity
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isCtrlPressed
import androidx.compose.ui.input.pointer.isMetaPressed
import androidx.compose.ui.input.pointer.isPrimaryPressed
import androidx.compose.ui.input.pointer.isShiftPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.opentubex.app.core.Settings
import org.opentubex.app.design.Haptics
import org.opentubex.app.design.InterfaceMotion
import org.opentubex.app.design.awaitEventOf
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.ChapterStep
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.Fullscreen
import org.opentubex.app.player.stage.PictureGeometry
import org.opentubex.app.player.stage.PlayerStage

/**
 * Every touch on the video. One finger taps, double-taps to skip, holds to speed
 * up, and swipes in one direction that is decided once. A second finger ends all
 * that and pinches or taps. The distances and times are those of
 * src/renderer/components/FtShakaVideoPlayer/opentubex/useMobileFullscreenGestures.js.
 */
@Stable
class PlayerGestures internal constructor(
    private val activity: Activity,
    private val model: PlayerModel,
    private val scope: CoroutineScope,
    private val haptics: Haptics,
    val isFullscreen: Boolean,
) {
    private val actions = PlayerActions(model)
    private val controls get() = model.controls
    private val state: PlayerState get() = model.controller.state.value
    private val hasEnded get() = state.phase == PlayerState.Phase.ENDED || model.endsHere

    /** How far the picture follows a swipe into or out of fullscreen, in dp. */
    internal val swipe = Animatable(0f)
    /** The zoom while two fingers change it, null otherwise. */
    var pinchedZoom: Float? by mutableStateOf(null)
        private set
    /** Where a zoomed picture is, from -1 to 1 in both directions. */
    var offset: Offset by model::zoomOffset
    /** Whether a mouse moves the zoomed picture or a panorama right now. */
    var isPanning: Boolean by mutableStateOf(false)
        private set
    /** From 0 to 1, how close the picture is to filling the display. */
    var fillProximity: Float by mutableFloatStateOf(0f)
        private set
    /** The picture without its zoom, in the box of the gestures. */
    internal var picture: androidx.compose.ui.geometry.Rect = androidx.compose.ui.geometry.Rect.Zero

    private var pendingTap: Job? = null
    private var pendingTapShows = false
    private var tapCommit: Job? = null
    private var lastTap: Tap? = null
    private var lastPairTap: Tap? = null

    private class Tap(val side: Int, val timeMs: Long)

    private fun side(x: Float, width: Float): Int = if (x <= width * SIDE) -1 else if (x >= width * (1 - SIDE)) 1 else 0

    val modifier: Modifier = Modifier.pointerInput(this) {
        // Before the controls see and consume it, as it counts for them as well.
        awaitPointerEventScope {
            try {
                while (true) controls.isTouched = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed && it.type != PointerType.Mouse }
            } finally {
                controls.isTouched = false
            }
        }
    }.pointerInput(this) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            if (controls.isLocked || down.type == PointerType.Mouse && !currentEvent.buttons.isPrimaryPressed) return@awaitEachGesture
            if (down.type == PointerType.Mouse && currentEvent.keyboardModifiers.isShiftPressed && !down.isConsumed && canPan) return@awaitEachGesture pan(down)
            // The end screen covers a panorama, and moves like that of any other video.
            if (model.isVr(state) && !model.isShorts && !hasEnded) {
                // The controls keep the touches on them, which move nothing else.
                if (!down.isConsumed) look(down)
                return@awaitEachGesture
            }
            follow(down, isOnSurface = !down.isConsumed)
        }
    }

    private enum class Drag { Undecided, Minimize, Fullscreen, Side, Seek, None }

    private suspend fun AwaitPointerEventScope.follow(down: PointerInputChange, isOnSurface: Boolean) {
        val box = size.toSize()
        val start = down.position
        val showedControls = controls.isShown
        val resetsSpeed = down.type == PointerType.Mouse && currentEvent.keyboardModifiers.let { it.isCtrlPressed || it.isMetaPressed } &&
            Settings.get("videoPlaybackRateMouseScroll", false)
        val slop = SLOP.toPx()
        val side = side(start.x, box.width)
        val velocity = VelocityTracker()
        velocity.addPointerInputChange(down)
        var drag = Drag.Undecided
        var hasMoved = false
        var position = start
        var hold = if (isOnSurface) startHold() else null
        var held = false
        var sideSwipe: SideSwipe? = null
        var seekOrigin = 0.0
        var isPastCommit = false

        fun stopHold() {
            hold?.cancel()
            hold = null
            if (model.seeking.isHoldingSpeed) {
                model.seeking.releaseSpeed()
                model.popup.hide()
                held = true
            }
        }

        try {
            while (true) {
                val event = awaitEventOf(down.id) ?: break
                if (event.changes.count { it.pressed } >= 2 && down.type != PointerType.Mouse && isOnSurface && drag == Drag.Undecided) {
                    stopHold()
                    cancelTap()
                    pair(event, down.uptimeMillis, box, showedControls)
                    return
                }
                if (event.changes.count { it.pressed } >= 2 && drag != Drag.Undecided && drag != Drag.None) {
                    // The other finger did not mean what the first one started.
                    cancelDrag(drag)
                    return consumeRest(event)
                }
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                if (!change.pressed) {
                    stopHold()
                    val distance = change.position - start
                    velocity.addPointerInputChange(change)
                    val speed = velocity.calculateVelocity()
                    val elapsed = max(1L, change.uptimeMillis - down.uptimeMillis)
                    // A phone under load reports a flick without anything between its ends.
                    if (drag == Drag.Undecided && !held && down.type != PointerType.Mouse) {
                        val flick = decide(distance, side, isOnSurface)
                        if (flick == Drag.Fullscreen || flick == Drag.Minimize && PlayerStage.mini.begin(fromPage = true)) drag = flick
                        else if (flick != null) hasMoved = true
                    }
                    when (drag) {
                        Drag.Undecided -> if (isOnSurface && !held && !hasMoved && elapsed <= MAX_TAP_MS) {
                            change.consume()
                            if (resetsSpeed) Shortcuts.resetSpeed(model) else onTap(!showedControls, side, change.uptimeMillis)
                        } else if (held) change.consume()
                        Drag.Minimize -> {
                            change.consume()
                            val way = min(COMMIT.toPx(), PlayerStage.mini.distance / 2)
                            PlayerStage.mini.end(commits(distance.y, elapsed, way), speed.y, model.handle, haptics::tap)
                        }
                        Drag.Fullscreen -> {
                            change.consume()
                            endFullscreenSwipe(commits(abs(distance.y).takeIf { (distance.y > 0) == isFullscreen } ?: 0f, elapsed, COMMIT.toPx()), !isPastCommit)
                        }
                        Drag.Seek -> {
                            change.consume()
                            model.seeking.commitPreview()
                        }
                        Drag.Side -> change.consume()
                        Drag.None -> {}
                    }
                    return
                }
                if (change.isConsumed && drag == Drag.Undecided) {
                    // Something above the video follows the finger, such as the seek bar.
                    stopHold()
                    drag = Drag.None
                }
                if (drag == Drag.None) continue
                position = change.position
                if (change.positionChanged()) velocity.addPointerInputChange(change)
                val distance = position - start
                if (max(abs(distance.x), abs(distance.y)) > slop) {
                    hasMoved = true
                    stopHold()
                    lastTap = null
                }
                if (held) continue
                if (down.type == PointerType.Mouse && isOnSurface && drag == Drag.Undecided && canPan && !model.seeking.isHoldingSpeed && distance.getDistance() > MOUSE_PAN_SLOP.toPx()) {
                    stopHold()
                    return pan(down, change)
                }
                if (drag == Drag.Undecided) {
                    drag = (if (down.type == PointerType.Mouse) Drag.None.takeIf { hasMoved } else decide(distance, side, isOnSurface)) ?: continue
                    cancelTap()
                    stopHold()
                    when (drag) {
                        Drag.Minimize -> if (!PlayerStage.mini.begin(fromPage = true)) drag = Drag.None
                        Drag.Side -> sideSwipe = SideSwipe(activity, model, sideAction(side))
                        Drag.Seek -> {
                            commitTaps()
                            seekOrigin = model.controller.position
                        }
                        else -> {}
                    }
                }
                if (drag == Drag.None) continue
                change.consume()
                when (drag) {
                    Drag.Minimize -> PlayerStage.mini.drag(max(0f, distance.y))
                    Drag.Side -> sideSwipe?.moveTo(-distance.y / max(1f, box.height))
                    Drag.Fullscreen -> {
                        val way = max(0f, if (isFullscreen) distance.y else -distance.y) / density
                        // Behind the distance that is enough, it follows with resistance.
                        val overshoot = max(0f, way - COMMIT.value)
                        val shown = min(way, COMMIT.value) + OVERSHOOT * overshoot / (OVERSHOOT + overshoot)
                        val isPast = way >= COMMIT.value
                        if (isPast != isPastCommit) haptics.tap()
                        isPastCommit = isPast
                        scope.launch { swipe.snapTo(if (isFullscreen) shown else -shown) }
                    }
                    Drag.Seek -> {
                        val range = model.seeking.range(state)
                        val seconds = round(distance.x / box.width * min(MAX_SWIPE_SECONDS, range.endInclusive - range.start))
                        model.seeking.preview(seekOrigin + seconds, bySwipe = true)
                        controls.showSeekBar(alone = state.isPlaybackIntended)
                    }
                    else -> {}
                }
            }
        } catch (gone: CancellationException) {
            // The player has left under the finger, such as when the display turned out of fullscreen.
            stopHold()
            cancelDrag(drag)
            throw gone
        }
        stopHold()
        cancelDrag(drag)
    }

    private suspend fun AwaitPointerEventScope.consumeRest(first: PointerEvent) {
        var event = first
        while (event.changes.any { it.pressed }) {
            event.changes.forEach { it.consume() }
            event = awaitPointerEvent(PointerEventPass.Main)
        }
    }

    /** The direction is decided once, as soon as it is clear. Null while it is not. */
    private fun AwaitPointerEventScope.decide(distance: Offset, side: Int, isOnSurface: Boolean): Drag? {
        val x = abs(distance.x)
        val y = abs(distance.y)
        val slop = SLOP.toPx()
        val small = SMALL_SLOP.toPx()
        if (controls.isMenuOpen) return if (max(x, y) > slop) Drag.None else null
        // The feed around the player follows the finger.
        if (model.isShorts) return if (max(x, y) > small) Drag.None else null
        if (isFullscreen && isOnSurface && Settings.get("enableMobileFullscreenSeek", false) && x > slop && x > y * 1.5f && model.seeking.canSeek(state)) return Drag.Seek
        if (isFullscreen && isOnSurface && side != 0 && sideAction(side) != "disabled") {
            return if (x > slop && x > y * 1.5f) Drag.None else if (y > slop) Drag.Side else null
        }
        if (!isFullscreen && distance.y > small && y > x) return Drag.Minimize
        val towards = if (isFullscreen) distance.y else -distance.y
        if (Settings.get("enableMobileFullscreenSwipe", true) && towards > small && y > x) return Drag.Fullscreen
        return if (max(x, y) > slop) Drag.None else null
    }

    private fun commits(distance: Float, elapsedMs: Long, way: Float) =
        distance >= way || distance >= FLICK_DISTANCE * activity.resources.displayMetrics.density && distance / activity.resources.displayMetrics.density / elapsedMs >= FLICK_SPEED

    private fun sideAction(side: Int) = Settings.get(if (side < 0) "mobileLeftSwipeAction" else "mobileRightSwipeAction", "disabled")

    private fun cancelDrag(drag: Drag) {
        when (drag) {
            Drag.Minimize -> PlayerStage.mini.end(false, 0f, model.handle, haptics::tap)
            Drag.Fullscreen -> endFullscreenSwipe(false, false)
            Drag.Seek -> model.seeking.preview(null)
            else -> {}
        }
    }

    private fun endFullscreenSwipe(commits: Boolean, taps: Boolean) {
        if (commits) {
            if (taps) haptics.tap()
            PlayerStage.fullscreen.toggle(Fullscreen.Origin.Swipe)
            controls.show()
        }
        scope.launch(InterfaceMotion) { if (commits) swipe.snapTo(0f) else swipe.animateTo(0f, androidx.compose.animation.core.tween(SETTLE_MS)) }
    }

    /**
     * A mouse moves a zoomed picture, at once with the shift key.
     *
     * @param first where it has moved to already
     */
    private suspend fun AwaitPointerEventScope.pan(down: PointerInputChange, first: PointerInputChange = down) {
        val from = offset
        val room = Offset(picture.width, picture.height) * (model.options.zoom - 1) / 2f
        fun moveTo(change: PointerInputChange) {
            change.consume()
            val way = change.position - down.position
            offset = Offset((from.x + way.x / room.x).coerceIn(-1f, 1f), (from.y + way.y / room.y).coerceIn(-1f, 1f))
        }
        isPanning = true
        try {
            moveTo(first)
            drag(down.id, ::moveTo)
        } finally {
            isPanning = false
        }
    }

    // A panorama

    /** One finger or a mouse looks around, and two fingers zoom, at once, so that the page around the video never scrolls. */
    private suspend fun AwaitPointerEventScope.look(down: PointerInputChange) {
        val camera = model.vrCamera
        val showedControls = controls.isShown
        // The finger that stops a view on its way does not tap.
        var isTap = !camera.stop()
        val starts = hashMapOf(down.id to down.position)
        val velocity = VelocityTracker()
        velocity.addPointerInputChange(down)
        down.consume()
        isPanning = true
        try {
            while (true) {
                val event = awaitEventOf(down.id) ?: return
                for (change in event.changes) {
                    if ((change.position - starts.getOrPut(change.id) { change.position }).getDistance() > SLOP.toPx()) isTap = false
                }
                val moved = event.changes.filter { it.pressed && it.previousPressed }
                when (moved.size) {
                    1 -> {
                        camera.drag(moved[0].positionChange() / density)
                        velocity.addPointerInputChange(moved[0])
                    }
                    2 -> {
                        camera.pinch(((moved[0].position - moved[1].position).getDistance() - (moved[0].previousPosition - moved[1].previousPosition).getDistance()) / density)
                        velocity.resetTracking()
                    }
                }
                event.changes.forEach { it.consume() }
                if (event.changes.any { it.pressed }) continue
                val last = event.changes.first()
                velocity.addPointerInputChange(last)
                val x = starts.values.sumOf { it.x.toDouble() }.toFloat() / starts.size
                val isQuick = last.uptimeMillis - down.uptimeMillis <= MAX_TAP_MS
                when {
                    !isTap -> {
                        cancelTap()
                        val speed = velocity.calculateVelocity()
                        camera.glide(scope, Offset(speed.x, speed.y) / density)
                    }
                    !isQuick -> cancelTap()
                    starts.size == 1 -> onTap(!showedControls, side(x, size.width.toFloat()), last.uptimeMillis)
                    starts.size == 2 -> onPairTap(side(x, size.width.toFloat()), down.uptimeMillis, last.uptimeMillis, !showedControls)
                }
                return
            }
        } finally {
            isPanning = false
        }
    }

    // One finger

    private fun startHold(): Job? {
        val multiplier = Settings.get("holdPlaybackRateMultiplier", 2f)
        if (multiplier == 0f || controls.isMenuOpen || model.isVr(state)) return null
        return scope.launch {
            delay(HOLD_MS)
            val speed = model.seeking.holdSpeed(multiplier) ?: return@launch
            haptics.tap()
            model.popup.show(formatSpeed(speed), "forward-fast", stays = true)
        }
    }

    private fun onTap(shows: Boolean, side: Int, timeMs: Long) {
        val waiting = pendingTap?.isActive == true
        pendingTap?.cancel()
        // A tap elsewhere is one of its own, so the one before it counts now.
        if (waiting && (side == 0 || lastTap?.side != side)) {
            lastTap = null
            apply(pendingTapShows)
        }
        val goesOn = side != 0 && tapCommit?.isActive == true && (model.seeking.tapped ?: 0.0).let { if (side > 0) it >= 0 else it <= 0 }
        if (!goesOn) commitTaps()
        if (controls.isMenuOpen) {
            lastTap = null
            controls.closeMenu()
            return
        }
        if (side == 0 && !model.isShorts && !hasEnded) {
            val previous = lastTap
            if (previous?.side == 0 && timeMs - previous.timeMs <= DOUBLE_TAP_MS) {
                lastTap = null
                controls.show()
                actions.togglePlay()
                return
            }
            lastTap = Tap(0, timeMs)
            apply(shows)
            return
        }
        if (side == 0 || !Settings.get("enableDoubleTapSeek", true)) {
            lastTap = null
            apply(shows)
            return
        }
        val previous = lastTap
        val isDouble = goesOn || previous?.side == side && timeMs - previous.timeMs <= DOUBLE_TAP_MS
        lastTap = Tap(side, timeMs)
        if (isDouble) {
            if (model.seeking.tap(forward = side > 0)) haptics.tap()
            controls.showSeekBar(alone = state.isPlaybackIntended)
            tapCommit?.cancel()
            tapCommit = scope.launch {
                delay(TAP_COMMIT_MS)
                model.seeking.commitTaps()
            }
            return
        }
        pendingTapShows = shows
        pendingTap = scope.launch {
            delay(DOUBLE_TAP_MS)
            lastTap = null
            apply(shows)
        }
    }

    private fun apply(shows: Boolean) {
        when {
            model.isShorts -> actions.togglePlay()
            shows || state.phase == PlayerState.Phase.ENDED -> controls.show()
            else -> controls.hide()
        }
    }

    private fun cancelTap() {
        pendingTap?.cancel()
        lastTap = null
    }

    private fun commitTaps() {
        if (tapCommit?.isActive != true) return
        tapCommit?.cancel()
        model.seeking.commitTaps()
    }

    /** Whether a mouse can move the picture. */
    val canPan get() = model.options.zoom > 1f && !model.options.hideVideo && !controls.isMenuOpen && state.phase != PlayerState.Phase.ENDED && canZoom

    // Two fingers

    private val canZoom get() = Settings.get("enableVideoZoom", true) && !model.showsArtwork(state) && !model.isShorts && !model.isVr(state)

    private suspend fun AwaitPointerEventScope.pair(first: PointerEvent, startMs: Long, box: Size, showedControls: Boolean) {
        val starts = HashMap<PointerId, Offset>()
        var isTap = true
        var pinch: PinchStart? = null
        var event = first
        try {
            while (true) {
                for (change in event.changes) {
                    if (change.pressed) {
                        val from = starts.getOrPut(change.id) { change.position }
                        if ((change.position - from).getDistance() > SLOP.toPx()) isTap = false
                    }
                    change.consume()
                }
                if (starts.size > 2) isTap = false
                val fingers = event.changes.filter { it.pressed }
                if (fingers.isEmpty()) break
                if (fingers.size == 2 && !isTap && canZoom && !controls.isMenuOpen) {
                    val start = pinch ?: PinchStart(fingers, box).also { pinch = it }
                    start.move(fingers)
                }
                event = awaitPointerEvent(PointerEventPass.Main)
            }
        } catch (gone: CancellationException) {
            pinch?.cancel()
            throw gone
        }
        pinch?.end()
        val now = event.changes.maxOf { it.uptimeMillis }
        if (!isTap || starts.size != 2 || now - startMs > MAX_TAP_MS || model.isShorts) return
        onPairTap(side(starts.values.sumOf { it.x.toDouble() }.toFloat() / 2, box.width), startMs, now, !showedControls)
    }

    private fun onPairTap(side: Int, startMs: Long, endMs: Long, shows: Boolean) {
        if (controls.isMenuOpen) return controls.closeMenu()
        val previous = lastPairTap
        pendingTap?.cancel()
        if (Settings.get("enableMobileChapterTaps", true) && side != 0) {
            if (previous?.side == side && startMs - previous.timeMs <= DOUBLE_TAP_MS) {
                lastPairTap = null
                if (actions.stepChapter(if (side > 0) ChapterStep.NEXT else ChapterStep.RESTART)) haptics.tap()
                return
            }
            lastPairTap = Tap(side, endMs)
            pendingTap = scope.launch {
                delay(DOUBLE_TAP_MS)
                apply(shows)
            }
            return
        }
        lastPairTap = null
        apply(shows)
    }

    private inner class PinchStart(fingers: List<PointerInputChange>, private val box: Size) {
        private val zoom = model.options.zoom
        private val startOffset = offset
        private val distance = max(1f, (fingers[0].position - fingers[1].position).getDistance())
        private val focal = middle(fingers)
        private val fill = if (isFullscreen) PictureGeometry.fillZoom(box, picture) else null
        private var hasSnapped = false

        private fun middle(fingers: List<PointerInputChange>) = (fingers[0].position + fingers[1].position) / 2f - picture.center

        fun move(fingers: List<PointerInputChange>) {
            val scale = (fingers[0].position - fingers[1].position).getDistance() / distance
            val pinch = PictureGeometry.pinch(zoom, startOffset, focal, middle(fingers), scale, picture.size, max(PictureGeometry.MAX_ZOOM, fill ?: 0f))
            pinchedZoom = pinch.zoom
            offset = pinch.offset
            fillProximity = PictureGeometry.fillProximity(pinch.zoom, fill)
            val snaps = PictureGeometry.snapsToFill(pinch.zoom, fill)
            if (snaps && !hasSnapped) haptics.tap()
            hasSnapped = snaps
            model.popup.show(formatZoom(pinch.zoom), "magnifying-glass", stays = true)
        }

        fun end() {
            val zoom = pinchedZoom ?: return
            val target = if (PictureGeometry.snapsToFill(zoom, fill)) fill!! else if (zoom < 1.02f) 1f else zoom
            if (target == 1f) offset = Offset.Zero
            model.setOption("zoom", target)
            pinchedZoom = null
            fillProximity = 0f
            model.popup.show(formatZoom(target), "magnifying-glass")
        }

        /** The player has left under the fingers, so its zoom stays as it was. */
        fun cancel() {
            offset = startOffset
            pinchedZoom = null
            fillProximity = 0f
            model.popup.hide()
        }
    }

    private companion object {
        /** The part of the width at each side for taps that skip. */
        const val SIDE = 0.35f
        val SLOP = 12.dp
        val SMALL_SLOP = 8.dp
        /** How far a pressed mouse moves before it is no click anymore. */
        val MOUSE_PAN_SLOP = 5.dp
        val COMMIT = 64.dp
        const val OVERSHOOT = 60f
        const val FLICK_DISTANCE = 28f
        /** In dp per millisecond. */
        const val FLICK_SPEED = 0.55f
        const val MAX_TAP_MS = 450L
        const val DOUBLE_TAP_MS = 350L
        const val TAP_COMMIT_MS = 600L
        const val HOLD_MS = 625L
        const val SETTLE_MS = 400
        const val MAX_SWIPE_SECONDS = 120.0
    }
}
