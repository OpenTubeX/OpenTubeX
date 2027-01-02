package org.opentubex.app.player.controls

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlin.math.abs
import kotlin.math.floor
import kotlinx.coroutines.delay
import org.opentubex.app.core.Settings
import org.opentubex.app.design.BehindWindow
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.PlayerModel

/**
 * Where the video is, as the interface shows it, and every way of the viewer to
 * go elsewhere. Seeks that come in quick succession add up before they are sent.
 */
@Stable
class Seeking internal constructor(private val model: PlayerModel) {
    private val controller get() = model.controller

    /** The position for what follows the video closely. [FollowPosition] keeps it up to date while it shows. */
    var position: Double by mutableDoubleStateOf(0.0)
        private set
    /** [position] in steps that are hardly visible on a bar as wide as the window. */
    var barPosition: Double by mutableDoubleStateOf(0.0)
        private set
    /** The whole second of [position], for texts that change with it. */
    var shownSecond: Double by mutableDoubleStateOf(0.0)
        private set
    var buffered: Double by mutableDoubleStateOf(0.0)
        private set
    var secondsBehindLive: Double by mutableDoubleStateOf(0.0)
        private set

    /** Where a finger would go to, null while none is seeking. */
    var target: Double? by mutableStateOf(null)
        private set
    var isDraggingBar: Boolean by mutableStateOf(false)
        private set
    /** Whether [target] follows a swipe over the video. */
    var isSwiping: Boolean by mutableStateOf(false)
        private set
    /** Whether the seek bar shows where the swipe would go. */
    val showsSwipeTarget: Boolean get() = isSwiping && target != null
    /** Taps that skip, until the last of them, in seconds. */
    var tapped: Double? by mutableStateOf(null)
        private set
    private var tapOrigin = 0.0
    private var resumesAfterDrag = false
    private var draggedVideo: String? = null
    /** Another video can have loaded under the finger, which the drag must not move. */
    private val isOnDraggedVideo get() = model.isCurrent && controller.state.value.videoId == draggedVideo

    /** The speed before a finger held the video to speed it up. */
    private var heldSpeed: Float? by mutableStateOf(null)
    val isHoldingSpeed get() = heldSpeed != null

    internal fun reset() {
        target = null
        isDraggingBar = false
        isSwiping = false
        tapped = null
        heldSpeed = null
        pausesAfterHold = false
        position = controller.position
        barPosition = position
        shownSecond = floor(position)
        buffered = 0.0
    }

    /** Bars only draw again once they look different, which takes seconds in a long video. */
    private fun showOnBar(next: Double) {
        val range = range(controller.state.value)
        if (abs(next - barPosition) >= (range.endInclusive - range.start) / BAR_STEPS) barPosition = next
    }

    fun range(state: PlayerState): ClosedFloatingPointRange<Double> {
        val end = state.durationSeconds ?: return 0.0..0.0
        return -state.earlierSeconds..maxOf(end, -state.earlierSeconds)
    }

    fun canSeek(state: PlayerState = controller.state.value) = state.isSeekable && range(state).let { it.endInclusive > it.start }

    internal fun update() {
        val isBehind = model.isBehind(controller.state.value)
        position = target ?: if (isBehind) 0.0 else controller.position
        showOnBar(position)
        floor(position).let { if (it != shownSecond) shownSecond = it }
        buffered = if (isBehind) 0.0 else controller.bufferedPosition
        if (controller.state.value.isLive) secondsBehindLive = controller.secondsBehindLive
    }

    // Dragging along the seek bar

    fun startDrag() {
        isDraggingBar = true
        draggedVideo = controller.state.value.videoId
        resumesAfterDrag = controller.state.value.isPlaybackIntended && controller.state.value.phase != PlayerState.Phase.ENDED
        // The picture follows the finger instead of playing on.
        controller.pause()
        controller.setScrubbing(true)
        controller.startJump()
        model.endsHere = false
    }

    fun dragTo(seconds: Double) {
        if (!isOnDraggedVideo) return
        target = seconds.coerceIn(range(controller.state.value))
        update()
    }

    /** The finger rests, so the picture catches up with it. */
    fun showTarget() {
        target?.let { controller.seekTo(it, isScrubbing = true) }
    }

    fun endDrag(commits: Boolean, origin: Double) {
        controller.setScrubbing(false)
        // The drag itself stays within a live stream. Only its end may go to the recording of the broadcast.
        if (isOnDraggedVideo) controller.seekTo(if (commits) target ?: origin else origin, isScrubbing = !controller.state.value.isLive)
        target = null
        isDraggingBar = false
        if (isOnDraggedVideo && resumesAfterDrag) controller.play()
        update()
    }

    /** Shows where a swipe over the video or held keys would go. */
    fun preview(seconds: Double?, bySwipe: Boolean = false) {
        isSwiping = bySwipe
        target = seconds?.coerceIn(range(controller.state.value))
        update()
    }

    fun seekTo(seconds: Double) {
        model.endsHere = false
        target = null
        controller.seekTo(seconds)
        update()
    }

    /** Goes to a place that the viewer picked, unlike [seekTo], which adds up with seeks right before it. */
    fun jumpTo(seconds: Double) {
        controller.startJump()
        seekTo(seconds)
    }

    fun commitPreview() {
        val seconds = target ?: return
        val end = range(controller.state.value).endInclusive
        seekTo(if (!controller.state.value.isLive && seconds >= end) maxOf(0.0, end - END_MARGIN_SECONDS) else seconds)
    }

    // Skipping

    /** How far one skip goes, negative when rewinding. */
    fun skipSeconds(forward: Boolean): Double {
        val seconds = if (forward) Settings.get("defaultSkipInterval", 5.0) else -Settings.get("defaultRewindInterval", 5.0)
        return seconds * if (Settings.get("seekIntervalMultiplyByPlaybackRate", false)) controller.state.value.speed.toDouble() else 1.0
    }

    /** Adds a tap to those that skip. They are sent once the last one is over, see [commitTaps]. */
    fun tap(forward: Boolean): Boolean {
        if (!canSeek()) return false
        val state = controller.state.value
        if (tapped == null) tapOrigin = controller.position
        isSwiping = false
        val range = range(state)
        val next = (tapOrigin + (tapped ?: 0.0) + skipSeconds(forward)).coerceIn(range)
        val before = tapped
        tapped = next - tapOrigin
        target = next
        update()
        return tapped != before
    }

    fun commitTaps() {
        val distance = tapped ?: return
        tapped = null
        target = null
        val range = range(controller.state.value)
        val goal = tapOrigin + distance
        if (distance != 0.0) controller.seekTo(if (!controller.state.value.isLive && goal >= range.endInclusive) maxOf(0.0, goal - END_MARGIN_SECONDS) else goal)
        model.endsHere = false
        update()
    }

    fun skip(seconds: Double) {
        if (!canSeek()) return
        model.endsHere = false
        controller.seekBy(seconds)
        update()
    }

    private var keyOrigin = 0.0
    private var keySkippedAtMs = 0L

    /**
     * A skip with a key. Those in quick succession count from where the first one started, whose distance this
     * returns. A held key only shows where it goes, until [releaseKey].
     */
    fun skipByKey(seconds: Double, isHeld: Boolean): Double? {
        if (!canSeek()) return null
        val state = controller.state.value
        val range = range(state)
        val now = SystemClock.elapsedRealtime()
        val from = target ?: controller.position
        if (now - keySkippedAtMs > KEYS_ADD_UP_MS) keyOrigin = from
        keySkippedAtMs = now
        val next = (from + seconds).coerceIn(range)
        if (isHeld) preview(next)
        else seekTo(if (!state.isLive && next >= range.endInclusive) maxOf(range.start, next - END_MARGIN_SECONDS) else next)
        return next - keyOrigin
    }

    fun releaseKey() = commitPreview()

    // Speeding up while held

    /** The speed until [releaseSpeed], or null if the video cannot play faster. */
    fun holdSpeed(multiplier: Float): Float? {
        val state = controller.state.value
        if (heldSpeed != null || state.isLive || state.phase == PlayerState.Phase.ENDED) return null
        heldSpeed = state.speed
        val speed = state.speed * multiplier
        controller.setSpeed(speed, byViewer = false)
        if (!state.isPlaybackIntended) {
            pausesAfterHold = true
            controller.play()
        }
        return speed
    }

    private var pausesAfterHold = false

    fun releaseSpeed() {
        val speed = heldSpeed ?: return
        controller.setSpeed(speed, byViewer = false)
        heldSpeed = null
        if (pausesAfterHold) controller.pause(isBrief = true)
        pausesAfterHold = false
    }

    private companion object {
        const val END_MARGIN_SECONDS = 0.1
        const val BAR_STEPS = 1500
        /** As long as the popup shows how far the last ones went. */
        const val KEYS_ADD_UP_MS = 2_000L
    }
}

/**
 * Keeps the position up to date while something shows it: a few times a second for texts, and more often for the seek
 * bar, whose steps are too small for every frame of a fast display.
 */
@Composable
internal fun FollowPosition(model: PlayerModel, isSmooth: Boolean, isPlaying: Boolean) {
    ShownEffect(model, isSmooth, isPlaying) {
        while (true) {
            model.seeking.update()
            // Together with the glass that blurs the video, so that both take one drawn frame.
            if (!isPlaying || !isSmooth || !BehindWindow.awaitNextFrame()) delay(if (!isPlaying) 250 else if (isSmooth) 33 else 100)
        }
    }
}
