package org.opentubex.app.shell.keys

import android.app.Activity
import android.content.Context
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import kotlin.math.abs
import org.opentubex.app.PlayerPlatform
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.overlays.ShellOverlays

private const val DEAD_ZONE = 0.2f
/** Of the interface, per second at full tilt. */
private const val SCROLL_SPEED = 1800f

private fun isGamepad(source: Int) = source and InputDevice.SOURCE_GAMEPAD == InputDevice.SOURCE_GAMEPAD || source and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK

/** The arrow keys of a stick, or of a D-pad that is an axis, only tell that they come from a joystick. */
internal val KeyEvent.isFromGamepad get() = isGamepad(source) || isGamepad(device?.sources ?: 0)

/**
 * Whether a gamepad or a remote sent an arrow key. These have no other keys to leave a row or a list with, so the arrows
 * must neither choose what they pass nor lead around its ends.
 */
internal fun KeyEvent.comesFromRemote(context: Context) = isFromGamepad || PlayerPlatform.isRemoteKey(context, this)

/**
 * Gamepads. Android itself turns the D-pad and the left stick into arrow keys,
 * which move the focus. This adds the buttons and the right stick, like
 * src/renderer/helpers/gamepadNavigation.js.
 */
internal object Gamepad {
    /** @param dispatch handles a key as if it was pressed instead */
    fun handle(event: KeyEvent, activity: ComponentActivity, dispatch: (KeyEvent) -> Boolean): Boolean {
        if (!event.isFromGamepad) return false
        val isPress = event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0
        when (event.keyCode) {
            KeyEvent.KEYCODE_BUTTON_A -> return dispatch(
                KeyEvent(event.downTime, event.eventTime, event.action, KeyEvent.KEYCODE_DPAD_CENTER, event.repeatCount, 0, event.deviceId, 0, event.flags, InputDevice.SOURCE_DPAD),
            )
            KeyEvent.KEYCODE_BUTTON_B -> if (event.action == KeyEvent.ACTION_UP) activity.onBackPressedDispatcher.onBackPressed()
            KeyEvent.KEYCODE_BUTTON_Y -> if (isPress) with(MouseMenu) { ShownControls.focused()?.menu()?.invoke() }
            KeyEvent.KEYCODE_BUTTON_START -> if (isPress && !ShellOverlays.isModalOpen) PlayerSlot.runShortcut("space")
            else -> return false
        }
        return true
    }

    /** The right stick scrolls while it is tilted. */
    fun handle(event: MotionEvent, activity: Activity): Boolean {
        if (event.action != MotionEvent.ACTION_MOVE || event.source and InputDevice.SOURCE_JOYSTICK != InputDevice.SOURCE_JOYSTICK) return false
        val tilt = event.getAxisValue(MotionEvent.AXIS_RZ)
        if (abs(tilt) > DEAD_ZONE) {
            isScrolling = true
            KeyScroller.hold(tilt * SCROLL_SPEED * activity.resources.displayMetrics.density)
        } else if (isScrolling) {
            isScrolling = false
            KeyScroller.stop()
        }
        // The left stick is still Android's to turn into arrow keys.
        return false
    }

    private var isScrolling = false
}
