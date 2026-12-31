package org.opentubex.app

import android.graphics.Point
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.organizer.description
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.TabStore

/** Swipes and pulls on the header, which start on its buttons, as it hardly has room beside them. */
class HeaderGesturesTest {
    @get:Rule internal val app = NativeApp()

    private val tab get() = onMain { TabStore.active!!.id }
    private val search get() = app.screen.waitFor(label("Search Bar.Open Search Container")).center
    private val tabs get() = app.screen.waitFor("The button of the tabs") { it.label?.startsWith(label("Tab Organizer.Title") + ":") == true }.center

    @Test fun aSwipeShowsTheTabBesideWhereItWasLeft() {
        app.launch()
        app.library.addHistory(app.library.videos(40))
        app.open("/history")
        val place = app.screen.scrollTo("Sample video 25").bounds
        val first = tab
        val second = onMain { TabStore.create("/userplaylists")!! }
        app.screen.waitUntilGone("Sample video 25")
        val button = search

        app.screen.swipe(button, Point(button.x + app.screen.width / 2, button.y))
        waitUntil("The tab before shows") { TabStore.active!!.id == first }
        app.screen.waitForRest("Sample video 25", place)
        val other = tabs
        app.screen.swipe(other, Point(other.x - app.screen.width / 2, other.y))
        waitUntil("The tab after it shows") { TabStore.active!!.id == second }
        app.screen.waitUntilGone("Sample video 25")
        assertTrue("The swipes press no button", onMain { ShellOverlays.layers.isEmpty() && !Organizer.isShown })
    }

    @Test fun whatEndsAGestureEarlyLeavesNothingHalfWay() {
        app.launch()
        app.library.addHistory(app.library.videos(3))
        val first = tab
        val second = onMain { TabStore.create("/history")!! }
        val place = app.screen.waitForRest("Sample video 1").bounds
        val button = search
        val movesAside = { app.screen.waitFor("The page aside") { it.isNamed("Sample video 1") && it.bounds.left > place.left } }

        DispatchedFinger(button).apply {
            moveBy(app.screen.width / 2, 0)
            movesAside()
            cancel()
        }
        app.screen.waitForRest("Sample video 1", place)
        assertEquals("The tab after a gesture that the system ended", second, tab)

        DispatchedFinger(button).apply {
            moveBy(app.screen.width / 2, 0)
            movesAside()
            onMain { ShellActions.requestExit() }
            app.screen.waitFor(label("Cancel"))
            lift()
        }
        app.screen.click(label("Cancel"))
        app.screen.waitForRest("Sample video 1", place)
        assertEquals("The tab after a prompt came up", second, tab)

        DispatchedFinger(button).apply {
            moveBy(0, 100.dp)
            waitUntil("The page shrinks") { Organizer.isMorphing }
            onMain { ShellActions.requestExit() }
            app.screen.waitFor(label("Cancel"))
            lift()
        }
        app.screen.click(label("Cancel"))
        waitUntil("The page fills the window again") { !Organizer.isShown }
        app.screen.waitForRest("Sample video 1", place)

        app.screen.swipe(button, Point(button.x + app.screen.width / 2, button.y))
        waitUntil("The next swipe shows the tab before") { TabStore.active!!.id == first }
    }

    @Test fun aPullOpensTheOrganizerWhoseCardsTakeATapAtOnce() {
        app.launch()
        val first = tab
        val name = onMain { TabStore.active!!.description() }
        onMain { TabStore.create("/history") }
        val button = tabs
        app.screen.tap(button)
        waitUntil("The organizer has opened") { Organizer.progress.value == 1f }
        val place = app.screen.waitForRest(name).center
        app.screen.back()
        waitUntil("The organizer has gone") { !Organizer.isShown }

        DispatchedFinger(button).moveBy(0, 40.dp, lifts = true)
        waitUntil("A short pull opens nothing") { !Organizer.isShown }
        // So that the page still moves into its card when the tap comes.
        app.set("animationSpeed", 25)
        DispatchedFinger(button).moveBy(0, 200.dp, lifts = true)
        waitUntil("The organizer opens") { Organizer.isOpen }
        app.screen.tap(place)
        waitUntil("The tapped tab shows, and nothing over it") { TabStore.active!!.id == first && !Organizer.isShown }
    }
}
