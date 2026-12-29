package org.opentubex.app

import android.Manifest
import android.content.Context
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.TestSyncServer.Companion.text
import org.opentubex.app.core.Core

/** Joining an account with a code instead of its password. */
class PairingTest {
    @get:Rule internal val app = NativeApp()

    @Test
    fun eachCodeIsNewButNamesTheSameDeviceAndItsPictureCanBeRead() {
        val server = TestSyncServer(app)
        app.launch()
        server.openSettings()
        val codes = List(2) {
            openDialog()
            app.screen.click(label("$SYNC.Create Pairing Code"))
            app.screen.waitFor(label("$SYNC.Scan Pairing Code"))
            val qr = runBlocking { Core.sliceRaw("settings.pairing").first() }.jsonObject["qr"]!!.jsonObject
            app.screen.click(label("$SYNC.Use Text Pairing Code"))
            val code = app.screen.waitFor("The code") { it.text?.startsWith("opentubex-pairing:") == true }.text!!
            assertEquals(code, app.core { callRaw("settings.readQrCode", picture(qr)) }.jsonPrimitive.content)
            app.screen.click(label("Cancel"))
            app.screen.waitUntilGone(label("$SYNC.Pairing QR Warning"))
            code
        }
        assertNotEquals(codes[0], codes[1])
        val (first, second) = server.pairings
        assertEquals(first.text("recipient_device_id"), second.text("recipient_device_id"))
        for (name in listOf("id", "recipient_public_key")) assertNotEquals(first.text(name), second.text(name))
    }

    @Test
    fun scannerOpensTheCamera() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.uiAutomation.grantRuntimePermission(instrumentation.targetContext.packageName, Manifest.permission.CAMERA)
        val opened = CountDownLatch(1)
        val callback = object : CameraManager.AvailabilityCallback() {
            override fun onCameraUnavailable(cameraId: String) = opened.countDown()
        }
        val cameras = instrumentation.targetContext.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        cameras.registerAvailabilityCallback(callback, Handler(Looper.getMainLooper()))
        try {
            val server = TestSyncServer(app)
            app.launch()
            server.openSettings()
            openDialog()
            app.screen.click(label("$SYNC.Use Pairing Invite"))
            assertTrue("The camera opens", opened.await(30, TimeUnit.SECONDS))
            app.screen.waitFor(label("$SYNC.Waiting For Pairing Code"))
            // Those without a camera type the code.
            app.screen.click(label("$SYNC.Enter Pairing Code"))
            app.screen.type(label("$SYNC.Pairing Code"), "no code")
            closeKeyboard()
            app.screen.click(label("$SYNC.Check Pairing Code"))
            app.screen.waitFor("This is not a valid OpenTubeX pairing code")
        } finally {
            cameras.unregisterAvailabilityCallback(callback)
        }
    }

    private fun openDialog() {
        app.screen.scrollTo(label("$SYNC.Pair With Existing Device"))
        app.screen.click(label("$SYNC.Pair With Existing Device"))
        app.screen.type(label("$SYNC.Device Name"), "Sample phone")
        closeKeyboard()
    }

    /** It covers some of the buttons. */
    private fun closeKeyboard() {
        app.screen.waitFor("The keyboard") { it.isKey }
        app.screen.back()
    }

    /** The code as the camera would see it, in the format of its pictures. */
    private fun picture(qr: JsonObject): JsonObject {
        val size = qr.getValue("size").jsonPrimitive.int
        val modules = qr.text("modules")
        val width = (size + 2 * MARGIN) * SCALE
        val pixels = ByteArray(width * width) { pixel ->
            val x = pixel % width / SCALE - MARGIN
            val y = pixel / width / SCALE - MARGIN
            if (x in 0 until size && y in 0 until size && modules[y * size + x] == '1') 0 else -1
        }
        return buildJsonObject { put("width", width); put("height", width); put("luminance", Base64.encodeToString(pixels, Base64.NO_WRAP)) }
    }

    private companion object {
        const val SYNC = "Settings.Sync Settings"
        const val MARGIN = 4
        const val SCALE = 6
    }
}
