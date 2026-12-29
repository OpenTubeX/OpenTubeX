package org.opentubex.app

import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.filters.SdkSuppress
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PermissionRequestsTest {
    @get:Rule internal val app = NativeApp(grantsNotifications = false)

    /** Several features ask for it when an imported backup turns them on. */
    @SdkSuppress(minSdkVersion = Build.VERSION_CODES.TIRAMISU)
    @Test
    fun requestsAtTheSameTimeAllGetTheAnswer() {
        app.launch()
        app.script("{ const { LocalNotifications } = window.Capacitor.Plugins; window.asked = Promise.all([1, 2, 3].map(() => LocalNotifications.requestPermissions())) }")
        // Android's dialog ignores a touch right after it opens.
        assertTrue(app.screen.waitForRest("Allow").control!!.perform(AccessibilityNodeInfo.ACTION_CLICK))
        assertEquals(List(3) { "granted" }, app.script("(await window.asked).map(answer => answer.display)")!!.jsonArray.map { it.jsonPrimitive.content })
    }
}
