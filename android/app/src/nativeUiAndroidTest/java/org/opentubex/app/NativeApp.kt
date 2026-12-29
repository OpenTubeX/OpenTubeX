package org.opentubex.app

import android.app.UiAutomation
import android.content.Intent
import android.graphics.Bitmap
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.AssumptionViolatedException
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations
import org.opentubex.app.core.t
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.panels.Tutorial
import org.opentubex.app.shell.tabs.TabStore

/**
 * The app as a user has it, with the core and its databases, but without the internet. A failed test leaves a
 * screenshot, the tree of the screen and the core's log in build/outputs/connected_android_test_additional_output.
 *
 *     @get:Rule internal val app = NativeApp()
 */
internal class NativeApp(private val grantsNotifications: Boolean = true) : TestRule {
    val screen = Screen()
    val network = TestNetwork()
    val library = TestLibrary(this)
    val player = TestPlayer(this)
    private var scenario: ActivityScenario<MainActivity>? = null

    override fun apply(base: Statement, description: Description) = object : Statement() {
        override fun evaluate() {
            // Not a dialog over the app in the middle of the test.
            if (grantsNotifications) DeviceTestHelper.grantNotifications()
            FailureDiagnostics.shell("settings put secure immersive_mode_confirmations confirmed")
            // A window that slides in when the app comes back would move its controls away below a tap.
            FailureDiagnostics.shell("settings put global transition_animation_scale 0")
            // A busy device can take longer to tell what is on screen than most messages show.
            for (kind in MESSAGE_TIMEOUTS) FailureDiagnostics.shell("settings put secure $kind 10000")
            // As if automatic rotation was off. With it, a slow emulator can keep the landscape of an earlier test. Android undoes it when the test ends.
            check(turnUpright())
            network.start()
            try {
                base.evaluate()
            } catch (skipped: AssumptionViolatedException) {
                throw skipped
            } catch (failure: Throwable) {
                report(description)
                throw failure
            } finally {
                // Android keeps the rotation that the home screen opens with, and would turn the display back to it when the next test opens the app.
                turnUpright()
                leave()
                network.stop()
                FailureDiagnostics.shell("settings delete global transition_animation_scale")
                for (kind in MESSAGE_TIMEOUTS) FailureDiagnostics.shell("settings delete secure $kind")
            }
        }
    }

    private fun turnUpright() = InstrumentationRegistry.getInstrumentation().uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_0)

    /** Opens the app, also with what another app has for it, and waits until the library has loaded. A first start closes the introduction. */
    fun launch(intent: Intent = Intent(InstrumentationRegistry.getInstrumentation().targetContext, MainActivity::class.java)) {
        val before = CoreTransport.connections.value
        scenario = ActivityScenario.launch(intent)
        waitUntil("The library loads", LOAD_MS) {
            (Core.state.value as? Core.State.Failed)?.let { throw AssertionError("The core failed: ${it.message}") }
            Core.isLibraryLoaded
        }
        if (CoreTransport.connections.value != before && core { call<Boolean>("shell.showsTutorial") }) {
            waitUntil("The introduction opens") { Tutorial.isOpen }
            screen.waitUntilGone(SPLASH)
            screen.click(label("Tutorial.Skip"))
            screen.waitUntilGone(label("Tutorial.Skip"))
        }
        screen.waitUntilGone(SPLASH)
    }

    /** Runs [block] with the activity, on the main thread. */
    fun <T> onActivity(block: (MainActivity) -> T): T {
        var result: Result<T>? = null
        scenario!!.onActivity { activity -> result = runCatching { block(activity) } }
        return result!!.getOrThrow()
    }

    /** The user closes the app. The core goes on while it has something to do. */
    fun leave() {
        val open = scenario ?: return
        scenario = null
        // Closing waits for a moment without work, which may never come while something spins.
        FailureDiagnostics.shell("settings put global animator_duration_scale 0")
        try {
            open.close()
        } finally {
            FailureDiagnostics.shell("settings delete global animator_duration_scale")
        }
    }

    /** The user closes the app, which ends the core once it has nothing left to do. */
    fun close() {
        leave()
        waitUntil("The core ends") { !isCoreRunning }
    }

    /**
     * Closes and opens the app. The new core reads everything from the databases again, but the process stays, as the test
     * runs in it: what the Kotlin side only has in memory outlives this.
     */
    fun restart() {
        close()
        launch()
    }

    /** Calls the core like the interface does, such as `app.core { call<Input, Result>("history.set", input) }`. */
    fun <T> core(block: suspend Core.() -> T): T = runBlocking { withTimeout(CALL_MS) { Core.block() } }

    /** Runs JavaScript in the core's page. A promise is waited for. Returns null for undefined. */
    fun script(expression: String): JsonElement? {
        val view = onMain { AppBridge.of(CoreHostActivity.shown as MainActivity).webView }
        val name = "test${System.nanoTime()}"
        WebViewTestHelper.evaluate(view, "(async () => $expression)().then(value => { window.$name = { value } }, error => { window.$name = { error: String(error?.stack ?? error) } })")
        WebViewTestHelper.await(view, "!!window.$name")
        val result = Core.json.parseToJsonElement(WebViewTestHelper.evaluate(view, "(() => { const result = window.$name; delete window.$name; return result })()")).jsonObject
        result["error"]?.let { throw AssertionError((it as JsonPrimitive).content) }
        return result["value"]
    }

    /** Changes a setting by its ID in src/settingsDefaults.js, and waits until it applies. */
    inline fun <reified Value> set(setting: String, value: Value) {
        val encoded = Core.json.encodeToJsonElement(value)
        core { callRaw("settings.update", buildJsonObject { put("id", setting); put("value", encoded) }) }
        waitUntil("$setting changes") { Settings.values[setting] == encoded }
    }

    /** Opens a page in the tab on screen, like a link to it, such as `/history` or `/channel/ID/videos`. */
    fun open(route: String) = onMain { checkNotNull(TabStore.open(route)) }

    /** The route of the page on screen. */
    val route get() = onMain { TabStore.active!!.entry.route }

    /**
     * Waits for a message at the edge of the screen. It is gone after a moment, and without a graphics card, drawing it
     * leaves too little time to read the screen, so this asks the app for it.
     */
    fun awaitMessage(text: String, timeoutMs: Long = 30_000) = waitUntil("The message \"$text\"", timeoutMs) { ShellOverlays.toasts.any { text in it.message } }

    /** Ends the messages at the edge of the screen, which can cover controls for a while. Returns what they said. */
    fun dismissToasts(): List<String> {
        val messages = onMain { ShellOverlays.toasts.onEach { it.isClosing = true }.map { it.message } }
        waitUntil("The messages close") { ShellOverlays.toasts.isEmpty() }
        return messages
    }

    private fun report(description: Description) {
        val name = "${description.testClass.simpleName}-${description.methodName}"
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        // Only the shell may write there.
        val folder = InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")
        fun save(what: String, write: (File) -> Unit) {
            try {
                val file = File(context.externalCacheDir, "$name-$what")
                write(file)
                if (folder != null) FailureDiagnostics.shell("cp ${file.path} $folder/${file.name}")
            } catch (error: Exception) {
                Log.w(TAG, "No $what for $name", error)
            }
        }
        if (folder != null) FailureDiagnostics.shell("mkdir -p $folder")
        // First, as the rest takes a moment.
        save("screen.png") { file -> file.outputStream().use { InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG, 100, it) } }
        save("screen.txt") { file ->
            val tree = screen.describe()
            file.writeText(tree)
            tree.lineSequence().forEach { Log.e(TAG, it) }
        }
        save("core.txt") { file ->
            file.writeText((network.console + network.requests.map { "${it.method} ${it.url}" }).joinToString("\n"))
        }
        save("log.txt") { file -> file.writeText(FailureDiagnostics.shell("logcat -d --pid=${android.os.Process.myPid()}")) }
    }

    private companion object {
        const val TAG = "FailureDiagnostics"
        const val LOAD_MS = 90_000L
        const val CALL_MS = 60_000L
        /** How long messages stay for people who need more time, without and with buttons. */
        val MESSAGE_TIMEOUTS = listOf("accessibility_non_interactive_ui_timeout_ms", "accessibility_interactive_ui_timeout_ms")
        /** What the splash is called, which lies over the first page. */
        const val SPLASH = "OpenTubeX"
    }
}

/** The text that the interface shows for a key of static/locales. A key that does not exist fails the test. */
internal fun label(key: String, vararg values: Pair<String, Any?>): String {
    checkNotNull(Translations.catalog.raw(key)) { "No text has the key $key" }
    return t(key, *values)
}

/**
 * Waits for something that no control shows, looking at it on the main thread.
 *
 * @param isOnMain false for a condition that asks the core, which answers on the main thread
 */
internal fun waitUntil(what: String, timeoutMs: Long = 30_000, isOnMain: Boolean = true, condition: () -> Boolean) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    while (!if (isOnMain) onMain(condition) else condition()) {
        if (SystemClock.uptimeMillis() > deadline) throw AssertionError("Not after ${timeoutMs / 1000} seconds: $what")
        SystemClock.sleep(50)
    }
}

/** The state of the interface may only be read and changed there. */
internal fun <T> onMain(block: () -> T): T {
    if (Looper.getMainLooper().isCurrentThread) return block()
    var result: Result<T>? = null
    InstrumentationRegistry.getInstrumentation().runOnMainSync { result = runCatching(block) }
    return result!!.getOrThrow()
}

/** Whether the core's page exists, which only the tests ask. */
internal val isCoreRunning: Boolean
    get() = CoreHost::class.java.getDeclaredField("bridge").apply { isAccessible = true }.get(CoreHost) != null
