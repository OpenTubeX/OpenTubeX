package org.opentubex.app

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PrivateInstanceTest {
    @get:Rule internal val app = NativeApp()
    private val server by lazy { TestServer(app.network) }

    @After fun closeServer() = server.close()

    @Test fun picturesOfAPrivateInstanceArriveWithItsPasswordWhichNobodyElseGets() {
        val instance = TestInstance(app, server)
        instance.addChannel(CHANNEL, "Private channel")
        // An instance can also send the app on to the host that really has the picture.
        server.redirect("${TestInstance.URL}/ggpht/banner", "$OTHER_HOST/banner.png", TestInstance.AUTHORIZATION)
        for (name in listOf("avatar", "banner")) server.add("$OTHER_HOST/$name.png", TestServer.media("avatar.png"), "image/png")
        app.launch()
        instance.use()
        app.open("/channel/$CHANNEL")
        app.screen.waitFor("Private channel")
        for (name in listOf("avatar", "banner")) assertEquals("The password goes with the $name", TestInstance.AUTHORIZATION, awaitRequest("${TestInstance.URL}/ggpht/$name").header("authorization"))
        assertNull("No password goes along with a redirect", awaitRequest("$OTHER_HOST/banner.png").header("authorization"))

        app.library.addSubscriptions(mapOf(CHANNEL to "Private channel"), avatar = "$OTHER_HOST/avatar.png")
        app.open("/subscribedchannels")
        assertNull("No password goes to another host", awaitRequest("$OTHER_HOST/avatar.png").header("authorization"))
        assertTrue("Only the instance gets the password", server.requests.none { !it.url.startsWith("${TestInstance.URL}/") && it.header("authorization") != null })
    }

    private fun awaitRequest(url: String): TestServer.Request {
        waitUntil("The app asks for $url") { server.requests.any { it.url.startsWith(url) } }
        return server.requests.first { it.url.startsWith(url) }
    }

    private companion object {
        const val OTHER_HOST = "http://pictures.test"
        const val CHANNEL = "UCaaaaaaaaaaaaaaaaaaaaaa"
    }
}
