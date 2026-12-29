package org.opentubex.app

import android.app.NotificationManager
import android.content.Context
import androidx.core.content.getSystemService
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test

/** New uploads as Android finds them, in the app or in the system, whichever the user sees. */
class NotificationCenterTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()

    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val inSystem get() = context.getSystemService<NotificationManager>()!!.activeNotifications.count { it.tag == "new-upload" }
    private val bell get() = label("Notification Center.Notifications")
    private fun unread(count: Int) = label("Notification Center.Notifications With Unread", "count" to count)

    @After fun forget() {
        context.getSystemService<NotificationManager>()!!.cancelAll()
        UploadNotifications.configure(context, JSONObject())
    }

    private fun find(vararg ids: String) {
        val uploads = ids.map { JSONObject().put("id", it).put("title", "Upload $it").put("published", System.currentTimeMillis()) }
        UploadNotifications.observe(context, CHANNEL, "videos", JSONArray(uploads)) { false }
    }

    @Test fun newUploadsShowWhereTheUserSeesThem() {
        app.launch()
        // The app sends its own once its library has loaded.
        waitUntil("The app configures the notifications") { context.getSharedPreferences("upload-notifications", Context.MODE_PRIVATE).contains("configuration") }
        val channel = JSONObject().put("name", "Sample channel").put("feedTypes", JSONArray().put("videos"))
        UploadNotifications.configure(context, JSONObject().put("enabled", true).put("mode", "both").put("channels", JSONObject().put(CHANNEL, channel)))
        find(FIRST)

        find(SECOND, FIRST)
        app.screen.waitFor("A message about it") { it.text?.contains("Upload $SECOND") == true }
        app.screen.waitFor(unread(1))
        find(THIRD, SECOND, FIRST)
        app.screen.waitFor(unread(2))
        assertEquals("Notifications of the system", 0, inSystem)

        device.hideApp()
        find(FOURTH, THIRD, SECOND, FIRST)
        waitUntil("The system shows it") { inSystem == 1 }
        device.openNotifications()
        app.screen.click("Upload $FOURTH")
        waitUntil("The page of the video shows") { app.route.startsWith("/watch/$FOURTH") }
        app.screen.click(unread(2))
        app.screen.waitFor("Upload $FOURTH")

        // A swipe whose last move and release arrive together.
        val entry = app.screen.waitForRest("Upload $SECOND")
        DispatchedFinger(entry.center).apply {
            moveBy(100.dp, 0)
            moveBy(-70.dp, 0, lifts = true)
        }
        app.screen.waitForRest("Upload $SECOND", entry.bounds)
        DispatchedFinger(entry.center).moveBy(200.dp, 0, lifts = true)
        app.screen.waitUntilGone("Upload $SECOND")
        app.screen.click("Upload $THIRD")
        waitUntil("The page of its video shows") { app.route.startsWith("/watch/$THIRD") }
        app.screen.click(bell)
        app.screen.waitFor("Upload $THIRD")
        assertFalse("The removed entry is back", app.screen.isShown("Upload $SECOND"))
    }

    private companion object {
        const val CHANNEL = "UC0000000000000000000000"
        const val FIRST = "sample00001"
        const val SECOND = "sample00002"
        const val THIRD = "sample00003"
        const val FOURTH = "sample00004"
    }
}
