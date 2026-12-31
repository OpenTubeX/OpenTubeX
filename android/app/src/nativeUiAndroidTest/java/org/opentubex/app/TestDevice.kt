package org.opentubex.app

import android.app.UiAutomation
import android.content.Intent
import android.os.PowerManager
import android.view.KeyEvent
import android.view.Surface
import android.view.WindowManager
import androidx.core.view.WindowInsetsCompat
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.rules.ExternalResource

/**
 * What the viewer does with the device around the app. Everything is as before after the test.
 *
 *     @get:Rule(order = 0) internal val device = TestDevice()
 */
internal class TestDevice : ExternalResource() {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val power = context.getSystemService(PowerManager::class.java)
    private val undo = ArrayDeque<() -> Unit>()

    override fun after() {
        while (undo.isNotEmpty()) undo.removeLast()()
    }

    private var isTurnUndone = false

    private fun shell(command: String) = FailureDiagnostics.shell(command).trim()

    /** Turns the display like the button that Android offers while automatic rotation is off. */
    fun turn(isLandscape: Boolean) {
        val automation = instrumentation.uiAutomation
        if (!isTurnUndone) {
            isTurnUndone = true
            val saved = listOf("accelerometer_rotation", "user_rotation").associateWith { shell("settings get system $it") }
            undo += { for ((name, value) in saved) shell(if (value == "null") "settings delete system $name" else "settings put system $name $value") }
        }
        // Tablets are wide at rotation 0.
        val windows = context.getSystemService(WindowManager::class.java)
        @Suppress("DEPRECATION") val isTurned = windows.defaultDisplay.rotation.let { it == Surface.ROTATION_90 || it == Surface.ROTATION_270 }
        val isWideAtRest = isDisplayWide != isTurned
        check(automation.setRotation(if (isLandscape == isWideAtRest) UiAutomation.ROTATION_FREEZE_0 else if (isWideAtRest) UiAutomation.ROTATION_FREEZE_270 else UiAutomation.ROTATION_FREEZE_90))
        awaitDisplay(isLandscape)
    }

    val isDisplayWide get() = onMain { activity.resources.configuration.let { it.screenWidthDp > it.screenHeightDp } }

    fun awaitDisplay(isLandscape: Boolean) = waitUntil("The display is ${if (isLandscape) "wide" else "upright"}") { isDisplayWide == isLandscape }

    /** Gives the display another size in pixels, like a window that is resized or a foldable that opens. */
    fun resize(width: Int, height: Int, density: Int) {
        val saved = listOf("size", "density").associateWith { shell("wm $it").substringAfter("Override $it: ", "reset") }
        undo += { for ((name, value) in saved) shell("wm $name $value") }
        shell("wm size ${width}x$height")
        shell("wm density $density")
        waitUntil("The app has $density dpi") { activity.resources.configuration.densityDpi == density }
    }

    /** The app on screen. A video that plays can keep ActivityScenario waiting. */
    val activity get() = CoreHostActivity.shown as MainActivity

    /** Leaves the app, whose video can go on in a window. */
    fun goHome() {
        instrumentation.uiAutomation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME)
    }

    /** Like [goHome] while nothing of the app stays on screen. */
    fun hideApp() {
        goHome()
        waitUntil("The app is gone") { !AppVisibility.isVisible() }
    }

    /** Like a tap on the app's icon. */
    fun openApp() {
        // An app in the background may not open itself.
        val icon = context.packageManager.getLaunchIntentForPackage(context.packageName)!!.component!!.flattenToString()
        shell("am start -n $icon -a ${Intent.ACTION_MAIN} -c ${Intent.CATEGORY_LAUNCHER}")
        waitUntil("The app shows") { AppVisibility.isVisible() && activity.hasWindowFocus() && !activity.isInPictureInPictureMode }
    }

    fun turnScreenOff() {
        undo += ::turnScreenOn
        shell("input keyevent ${KeyEvent.KEYCODE_SLEEP}")
        waitUntil("The screen goes off") { !power.isInteractive && !AppVisibility.isVisible() }
    }

    fun turnScreenOn() {
        shell("input keyevent ${KeyEvent.KEYCODE_WAKEUP}")
        shell("wm dismiss-keyguard")
        waitUntil("The screen goes on") { power.isInteractive }
    }

    val isScreenOff get() = !power.isInteractive

    fun openNotifications() {
        undo += { shell("cmd statusbar collapse") }
        shell("cmd statusbar expand-notifications")
        waitUntil("The notifications open") { !activity.hasWindowFocus() }
    }

    fun closeNotifications() {
        shell("cmd statusbar collapse")
        waitUntil("The notifications close") { activity.hasWindowFocus() }
    }

    val isStatusBarShown get() = onMain { WindowInsetsCompat.toWindowInsetsCompat(activity.window.decorView.rootWindowInsets).isVisible(WindowInsetsCompat.Type.statusBars()) }
}
