package org.opentubex.app.shell.keys

import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.ViewConfiguration
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Frames after a stall would jump. */
private const val MAX_FRAME_MS = 50f
/** A list that loads more as it scrolls has no end to reach. */
private const val MAX_FRAMES_TO_END = 240
/** Frames without movement after which a scroll has come to its end. */
private const val SETTLED_FRAMES = 3
private const val MAX_FRAMES_TO_SETTLE = 90

/**
 * Scrolls the page for keys, sticks and the find bar. It turns the wheel of a
 * mouse over the page, which every list understands, eases the same way, and
 * never pulls the page to refresh. Main thread only.
 */
internal object KeyScroller {
    private val scope = CoroutineScope(SupervisorJob() + AndroidUiDispatcher.Main)
    private var job: Job? = null
    /** Pixels per second while a key or stick is held. */
    private var speed = 0f

    /** @param distance of one step, from the height of what scrolls. Quick presses add up. */
    fun step(target: SemanticsNode? = ShownControls.mainScroller(), distance: (height: Float) -> Float) {
        if (target == null) return
        stop()
        turnWheel(target, distance(target.boundsInRoot.height))
    }

    /** Goes on until [stop], or with another speed. */
    fun hold(pixelsPerSecond: Float) {
        val isRunning = speed != 0f && job?.isActive == true
        speed = pixelsPerSecond
        if (isRunning) return
        val target = ShownControls.mainScroller() ?: return
        run { elapsed ->
            turnWheel(target, speed * elapsed / 1000f)
            true
        }
    }

    fun toEdge(isEnd: Boolean, target: SemanticsNode? = ShownControls.mainScroller()) {
        if (target == null) return
        stop()
        val page = target.boundsInRoot.height
        var frames = 0
        run {
            turnWheel(target, if (isEnd) page else -page)
            frames++ < MAX_FRAMES_TO_END && canScroll(target, if (isEnd) 1 else -1)
        }
    }

    /** Returns once the page rests at one of its ends. Canceling this ends the jump too. */
    suspend fun reachEdge(isEnd: Boolean) {
        toEdge(isEnd)
        val jump = job
        try {
            finish()
        } finally {
            jump?.cancel()
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        speed = 0f
    }

    private fun run(onFrame: (elapsedMs: Float) -> Boolean) {
        job?.cancel()
        job = scope.launch {
            var last = withFrameNanos { it }
            do {
                val now = withFrameNanos { it }
                val goesOn = onFrame(((now - last) / 1_000_000f).coerceAtMost(MAX_FRAME_MS))
                last = now
            } while (goesOn)
        }
    }

    /** Scrolls by a distance, and returns once the page rests. */
    suspend fun by(target: SemanticsNode, distance: Float) {
        turnWheel(target, distance)
        settle(target)
    }

    /** Returns once the page rests, after a jump to one of its ends has arrived there. */
    suspend fun finish() {
        if (speed != 0f) stop()
        job?.join()
        settle(ShownControls.mainScroller() ?: return)
    }

    private suspend fun settle(target: SemanticsNode) {
        var place = placeOf(target)
        var still = 0
        repeat(MAX_FRAMES_TO_SETTLE) {
            withFrameNanos {}
            val next = placeOf(target)
            still = if (next == place) still + 1 else 0
            place = next
            if (still >= SETTLED_FRAMES) return
        }
    }

    private fun placeOf(node: SemanticsNode) = node.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)?.value?.invoke() ?: 0f

    fun canScroll(target: SemanticsNode, direction: Int): Boolean {
        val range = target.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) ?: return false
        return if (direction > 0) range.value() < range.maxValue() else range.value() > 0f
    }

    /** What can be seen of the page above the keyboard. */
    fun frameOf(target: SemanticsNode): Rect {
        val bounds = target.boundsInRoot
        val view = ShownControls.view ?: return bounds
        val keyboard = ViewCompat.getRootWindowInsets(view)?.getInsets(WindowInsetsCompat.Type.ime())?.bottom ?: 0
        return bounds.copy(bottom = minOf(bounds.bottom, (view.height - keyboard).toFloat()).coerceAtLeast(bounds.top))
    }

    private fun turnWheel(target: SemanticsNode, distance: Float) {
        val view = ShownControls.view ?: return
        if (distance == 0f) return
        val center = frameOf(target).center
        val now = SystemClock.uptimeMillis()
        val pointer = MotionEvent.PointerProperties().apply { toolType = MotionEvent.TOOL_TYPE_MOUSE }
        val coordinates = MotionEvent.PointerCoords().apply {
            x = center.x
            y = center.y
            setAxisValue(MotionEvent.AXIS_VSCROLL, -distance / ViewConfiguration.get(view.context).scaledVerticalScrollFactor)
        }
        val event = MotionEvent.obtain(now, now, MotionEvent.ACTION_SCROLL, 1, arrayOf(pointer), arrayOf(coordinates), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0)
        view.dispatchGenericMotionEvent(event)
        event.recycle()
        // There is no mouse whose pointer would stay over what is in the middle.
        val leave = MotionEvent.obtain(now, now, MotionEvent.ACTION_HOVER_EXIT, 1, arrayOf(pointer), arrayOf(coordinates), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0)
        view.dispatchGenericMotionEvent(leave)
        leave.recycle()
    }
}
