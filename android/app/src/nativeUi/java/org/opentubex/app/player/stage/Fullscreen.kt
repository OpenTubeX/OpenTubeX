package org.opentubex.app.player.stage

import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.provider.Settings.System as SystemSettings
import android.view.OrientationEventListener
import android.view.WindowManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.opentubex.app.AndroidUiPlugin
import org.opentubex.app.MainActivity
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.overlays.ShellOverlays

/**
 * Whether the video fills the window, and what the viewer chose about the
 * display's orientation for it. [FullscreenEffects] applies both.
 */
@Stable
class Fullscreen {
    enum class Origin { Button, Swipe, Rotation, Start }

    var isActive: Boolean by mutableStateOf(false)
        private set
    internal var origin: Origin by mutableStateOf(Origin.Button)
        private set
    /** Picked with the Rotate Screen button, which then replaces every automatic turn. */
    var chosenLandscape: Boolean? by mutableStateOf(null)
        private set

    fun enter(origin: Origin) {
        if (isActive) return
        this.origin = origin
        chosenLandscape = null
        isActive = true
    }

    fun exit() {
        if (!isActive) return
        isActive = false
        chosenLandscape = null
    }

    fun toggle(origin: Origin) = if (isActive) exit() else enter(origin)

    fun rotate(isLandscape: Boolean) {
        chosenLandscape = !isLandscape
    }

    /** The button turns the display for a wide video that a swipe opened upright, instead of leaving. See useFullscreenButton.js. */
    internal fun buttonTurns(isWide: Boolean, isLandscape: Boolean, rule: String) = isActive && isWide && !isLandscape && rule == "button" && origin == Origin.Swipe && chosenLandscape == null

    /** Goes on as if the button had opened it, for which [orientation] turns the display. */
    internal fun turn() {
        origin = Origin.Button
    }

    /** Goes on as if turning the device had opened it, for a video that is still upright. */
    internal fun turnWithDevice() {
        origin = Origin.Rotation
    }

    /** What the display is asked for, null to leave it as it is. */
    internal fun orientation(isWide: Boolean, rule: String, isLocked: Boolean, locked: Int): Int? = when {
        isLocked -> locked
        !isActive -> null
        chosenLandscape != null -> if (chosenLandscape == true) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
        origin == Origin.Rotation -> if (Settings.get("fullscreenRotationIgnoresSystemLock", false)) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else null
        !isWide -> null
        rule == "always" || rule == "button" && origin != Origin.Swipe -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        else -> null
    }
}

/**
 * Turns the display and hides the system bars for a fullscreen video, and follows
 * how the device is held.
 *
 * @param isWide whether the picture is wider than high
 * @param canEnter whether turning the device may start fullscreen
 * @param showsBars the controls show, and the status bar with them
 */
@Composable
internal fun FullscreenEffects(activity: Activity, state: Fullscreen, isWide: Boolean, canEnter: Boolean, showsBars: Boolean, isLocked: Boolean, isTv: Boolean) {
    val rule by rememberSetting("fullscreenLandscapeRotation", "always")
    val keepsHidden by rememberSetting("keepStatusBarHiddenInFullscreen", false)
    val entersByRotation by rememberSetting("enterFullscreenOnDisplayRotate", true)
    val ignoresLock by rememberSetting("fullscreenRotationIgnoresSystemLock", false)
    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE

    val lockedTo = remember(isLocked) { if (isLandscape) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT }
    val orientation = if (isTv) null else state.orientation(isWide, rule, isLocked, lockedTo)
    DisposableEffect(activity, orientation) {
        activity.requestedOrientation = orientation ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        onDispose { }
    }
    DisposableEffect(activity) { onDispose { activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED } }

    // The device is turned. The display turns with it, unless the system keeps it from that.
    val mayEnter by rememberUpdatedState(canEnter && entersByRotation && !isTv)
    fun onTurned(landscape: Boolean) {
        if (isLocked) return
        if (landscape) {
            // Without the setting, the system alone decides whether the display turns.
            if (state.isActive) {
                if (ignoresLock) state.turnWithDevice()
                return
            }
            // Fullscreen would cover the settings and dialogs.
            if (mayEnter && !SettingsWindow.isOpen && !ShellOverlays.isModalOpen) state.enter(Fullscreen.Origin.Rotation)
        } else if (state.isActive && state.chosenLandscape == null) {
            if (state.origin == Fullscreen.Origin.Rotation || ignoresLock || rotatesFreely(activity)) state.exit()
        }
    }
    val wasLandscape = remember { mutableStateOf(isLandscape) }
    val isSmallWindow = PlayerSlot.isInPictureInPicture
    LaunchedEffect(isLandscape, ignoresLock, isSmallWindow) {
        if (isSmallWindow || wasLandscape.value == isLandscape) return@LaunchedEffect
        wasLandscape.value = isLandscape
        // On the way back from another app, the display can be upright until it turns for the video.
        val isTurning = !isLandscape && orientation == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        if (!ignoresLock && !isTurning) onTurned(isLandscape)
    }
    if (ignoresLock && entersByRotation) DeviceRotation(activity, ::onTurned)

    DisposableEffect(activity, state.isActive, showsBars, keepsHidden) {
        val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        if (state.isActive) {
            (activity as? MainActivity)?.setTransientSystemBars(keepsHidden)
            if (!keepsHidden) bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(WindowInsetsCompat.Type.navigationBars())
            if (showsBars && !keepsHidden) bars.show(WindowInsetsCompat.Type.statusBars()) else bars.hide(WindowInsetsCompat.Type.statusBars())
        }
        onDispose { }
    }
    LaunchedEffect(activity, state.isActive) {
        if (state.isActive) return@LaunchedEffect
        val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        bars.show(WindowInsetsCompat.Type.systemBars())
        (activity as? MainActivity)?.setTransientSystemBars(false)
    }

    val isBright by rememberSetting("mobileFullscreenBrightness", false)
    DisposableEffect(activity, state.isActive, isBright) {
        if (state.isActive && isBright) setBrightness(activity, 1f)
        // Leaving fullscreen also ends what a swipe changed.
        onDispose { setBrightness(activity, WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE) }
    }
}

/** Tells how the device is held, also while the system keeps the display from turning. */
@Composable
private fun DeviceRotation(context: Context, onTurned: (landscape: Boolean) -> Unit) {
    val callback by rememberUpdatedState(onTurned)
    val view = LocalView.current
    DisposableEffect(context, view) {
        var last: Boolean? = null
        val listener = object : OrientationEventListener(context) {
            override fun onOrientationChanged(degrees: Int) {
                // The size of a mode does not turn with the display. Some tablets are wide in their natural orientation.
                val mode = view.display?.mode ?: return
                val landscape = AndroidUiPlugin.landscapeForDeviceOrientation(degrees, mode.physicalWidth > mode.physicalHeight) ?: return
                if (landscape == last) return
                val isFirst = last == null
                last = landscape
                if (!isFirst) callback(landscape)
            }
        }
        if (listener.canDetectOrientation()) listener.enable()
        onDispose { listener.disable() }
    }
}

private fun rotatesFreely(context: Context) = SystemSettings.getInt(context.contentResolver, SystemSettings.ACCELEROMETER_ROTATION, 0) == 1

/** From 0 to 1, or a negative value for the brightness of the system. */
internal fun setBrightness(activity: Activity, value: Float) {
    activity.window.attributes = activity.window.attributes.apply { screenBrightness = value }
}
