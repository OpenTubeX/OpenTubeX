package org.opentubex.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow

/** Android 17 asks the user before an app may reach devices on the local network. Older versions let every app, so the answers are made up. */
class LocalNetworkTest {
    @get:Rule internal val app = NativeApp()

    @Test fun syncOnlyReachesALocalServerOnceTheUserAllowsIt() {
        app.network.plugins["AndroidLocalNetwork.checkAccess"] = "({ url }) => ({ required: !url || url.includes('$HOST') })"
        app.network.plugins["AndroidLocalNetwork.requestPermissions"] = "() => ({ localNetwork: window.localNetwork ?? 'denied' })"
        app.network.answer(HOST, """{ "capabilities": { "encrypted_sync": 1, "live_sync": 1 } }""")
        app.launch()
        val denied = label("Native Permissions.Local Network Denied")
        val username = label("Settings.Sync Settings.Username")
        app.set("syncServerEnabled", true)
        onMain { SettingsWindow.open(SettingsTarget(section = "sync")) }
        app.screen.fill(label("Settings.Sync Settings.Server URL"), "http://$HOST")
        app.screen.waitFor(denied)
        assertFalse("Nothing may reach the server", asked())
        assertNull("Nobody can sign in there", app.screen.waitFor(username).field)

        app.script("window.localNetwork = 'granted'")
        app.screen.scrollTo(label("Settings.Sync Settings.Try Again"))
        app.screen.click(label("Settings.Sync Settings.Try Again"))
        app.screen.waitUntilGone(denied)
        app.screen.waitFor("The field for the username") { it.isNamed(username) && it.field != null }
        assertTrue(asked())
    }

    private fun asked() = app.network.requests.any { HOST in it.url }

    private companion object {
        const val HOST = "192.168.0.99"
    }
}
