package org.opentubex.app

import android.graphics.Point
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.test.platform.app.InstrumentationRegistry

internal val Int.dp: Int get() = (this * InstrumentationRegistry.getInstrumentation().targetContext.resources.displayMetrics.density).toInt()

/** A finger on the touchscreen of the device, for anything that is on screen. [Screen.hold] puts it down and takes it away. */
internal class InjectedFinger(private var at: Point) {
    private val down = SystemClock.uptimeMillis()
    private var other: Point? = null

    init { send(MotionEvent.ACTION_DOWN) }

    private fun send(action: Int) {
        val fingers = listOfNotNull(at, other)
        val event = MotionEvent.obtain(
            down, SystemClock.uptimeMillis(), action, fingers.size,
            Array(fingers.size) { index -> MotionEvent.PointerProperties().apply { id = index; toolType = MotionEvent.TOOL_TYPE_FINGER } },
            Array(fingers.size) { index -> MotionEvent.PointerCoords().apply { x = fingers[index].x.toFloat(); y = fingers[index].y.toFloat(); pressure = 1f; size = 1f } },
            0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0,
        )
        InstrumentationRegistry.getInstrumentation().uiAutomation.injectInputEvent(event, true)
        event.recycle()
    }

    fun moveTo(to: Point) {
        val from = at
        for (step in 1..STEPS) {
            at = Point(from.x + (to.x - from.x) * step / STEPS, from.y + (to.y - from.y) * step / STEPS)
            send(MotionEvent.ACTION_MOVE)
        }
    }

    /** A second finger touches the screen as well. */
    fun join(at: Point) {
        other = at
        send(MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT))
    }

    fun leave() {
        if (other != null) {
            send(MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT))
            other = null
        }
        send(MotionEvent.ACTION_UP)
    }

    private companion object {
        const val STEPS = 10
    }
}

/**
 * A finger whose touches go straight to the activity, past Android, so not to dialogs. The times of its events are its
 * own, so a slow device turns no slow drag into a flick, and several can arrive at once. It goes down with its first
 * move, as a long wait in between would hold instead.
 */
internal class DispatchedFinger(private var at: Point) {
    private val down = SystemClock.uptimeMillis()
    private var time = down
    private var isDown = false

    /** Moves on slowly. With [lifts], the last move and the release arrive together, as a busy device delivers them. */
    fun moveBy(x: Int, y: Int, lifts: Boolean = false) = onMain {
        if (!isDown) send(MotionEvent.ACTION_DOWN)
        isDown = true
        val from = at
        for (step in 1..STEPS) {
            time += STEP_MS
            at = Point(from.x + x * step / STEPS, from.y + y * step / STEPS)
            send(MotionEvent.ACTION_MOVE)
        }
        if (lifts) send(MotionEvent.ACTION_UP)
    }

    fun lift() = onMain {
        time += STEP_MS
        send(MotionEvent.ACTION_UP)
    }

    /** The system takes the touch away, such as for a gesture of its own. */
    fun cancel() = onMain { send(MotionEvent.ACTION_CANCEL) }

    private fun send(action: Int) {
        val event = DeviceTestHelper.touchEvent(down, time, action, at.x.toFloat(), at.y.toFloat())
        (CoreHostActivity.shown as MainActivity).dispatchTouchEvent(event)
        event.recycle()
    }

    private companion object {
        const val STEPS = 4
        /** Long enough for the app to take the finger for one that rests after it. */
        const val STEP_MS = 100L
    }
}
