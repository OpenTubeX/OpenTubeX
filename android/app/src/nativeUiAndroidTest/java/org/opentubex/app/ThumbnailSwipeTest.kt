package org.opentubex.app

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** The action that the settings give to a swipe over a video in a list. */
class ThumbnailSwipeTest {
    @get:Rule internal val app = NativeApp()

    private val watched get() = app.library.saved("history").filter { it["isWatched"] != JsonPrimitive(false) }.map { it["videoId"]!!.jsonPrimitive.content }.toSet()

    @Test fun onlyAFullSwipeRunsTheAction() {
        app.launch()
        app.set("thumbnailLeftSwipeAction", "history")
        app.library.addHistory(app.library.videos(2)) { it.seconds }
        val both = setOf("sample00001", "sample00002")
        assertEquals(both, watched)
        app.open("/history")
        val title = app.screen.waitForRest("Sample video 1")
        val card = title.center

        DispatchedFinger(card).moveBy(-30.dp, 0, lifts = true)
        app.screen.waitForRest("Sample video 1", title.bounds)
        DispatchedFinger(card).apply {
            moveBy(-150.dp, 0)
            app.screen.waitFor("The card aside") { it.isNamed("Sample video 1") && it.bounds.left < title.bounds.left }
            cancel()
        }
        app.screen.waitForRest("Sample video 1", title.bounds)
        // To the side that has no action.
        DispatchedFinger(card).moveBy(150.dp, 0, lifts = true)
        assertEquals("The watched videos after swipes that do nothing", both, watched)
        assertEquals("The page", "/history", app.route)

        DispatchedFinger(card).moveBy(-150.dp, 0, lifts = true)
        // Another swipe would reverse it, so this also tells that none before ran it.
        app.screen.waitFor(label("Video.Video has been unmarked as watched"))
        assertEquals("The watched videos after a full swipe", setOf("sample00002"), watched)
    }
}
