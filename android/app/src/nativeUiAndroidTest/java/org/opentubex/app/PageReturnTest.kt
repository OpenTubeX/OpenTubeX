package org.opentubex.app

import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class PageReturnTest {
    @get:Rule internal val app = NativeApp()

    @Test fun backLeadsToThePlaceInTheListThatAVideoOpenedFrom() {
        app.launch()
        app.library.addHistory(app.library.videos(40))
        app.open("/history")
        val before = app.screen.scrollTo("Sample video 25").bounds

        app.screen.click("Sample video 25")
        waitUntil("The page of the video opens") { app.route.startsWith("/watch/sample00025") }
        app.screen.waitUntilGone("Sample video 26")
        app.screen.back()

        waitUntil("The history shows again") { app.route == "/history" }
        app.screen.waitFor("Sample video 26")
        assertEquals("The place of the entry", before, app.screen.waitFor("Sample video 25").bounds)
    }

    @Test fun theSubscriptionsKeepTheirTab() {
        fun awaitTab(tab: String) = waitUntil("$tab shows", isOnMain = false) { app.screen.elements().any { it.isNamed(label(tab)) && it.control?.isSelected == true } }
        fun visitAgain() {
            app.open("/userplaylists")
            app.screen.waitUntilGone(label("Global.Shorts"))
            app.open("/subscriptions")
        }
        app.launch()
        app.open("/subscriptions")
        awaitTab("Global.Videos")
        // The page then gets the same header again that it drew from its cache.
        visitAgain()
        awaitTab("Global.Videos")
        app.screen.click(label("Global.New"))
        awaitTab("Global.New")

        visitAgain()
        awaitTab("Global.New")
        app.restart()
        app.open("/subscriptions")
        awaitTab("Global.New")
    }
}
