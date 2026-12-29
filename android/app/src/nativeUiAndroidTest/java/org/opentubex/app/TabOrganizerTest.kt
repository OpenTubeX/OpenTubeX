package org.opentubex.app

import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.core.tCount
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.shownTitle

class TabOrganizerTest {
    @get:Rule internal val app = NativeApp()

    private val history get() = label("History.History")
    private val routes get() = onMain { TabStore.session!!.tabs.map { it.entry.route } }

    private fun openOrganizer() {
        onMain { Organizer.open() }
        waitUntil("The organizer has opened") { Organizer.progress.value == 1f }
    }

    /** The last move and the release arrive together. */
    @Test fun aSwipedCardGoesOrComesBack() {
        app.launch()
        val before = routes
        onMain { TabStore.create("/history") }
        openOrganizer()
        val card = app.screen.waitForRest(history)

        DispatchedFinger(card.center).apply {
            moveBy(60.dp, 0)
            moveBy(-35.dp, 0, lifts = true)
        }
        app.screen.waitForRest(history, card.bounds)
        assertEquals("A short swipe closes nothing", before + "/history", routes)

        DispatchedFinger(card.center).moveBy(-card.bounds.width() * 3 / 5, 0, lifts = true)
        app.screen.waitUntilGone(history)
        waitUntil("The tab closes") { TabStore.session!!.tabs.size == 1 }
        assertEquals("The other tab", before, routes)

        app.screen.click(label("More"))
        app.screen.click(label("Context Menu.Reopen Closed Tab"))
        waitUntil("The closed tab comes back") { TabStore.active!!.entry.route == "/history" && !Organizer.isShown }
    }

    @Test fun manyTabsCloseAtOnceAndOneStays() {
        app.launch()
        val landingPage = routes.single()
        val landingTitle = onMain { TabStore.active!!.shownTitle() }
        onMain {
            repeat(6) { TabStore.create("/history") }
            repeat(6) { TabStore.create("/userplaylists") }
        }
        openOrganizer()
        app.screen.type(label("Tab Organizer.Search Label"), history)
        app.screen.waitUntilGone(label("Playlists"))
        app.screen.longClick(history) { it.isClickable && it.bounds.left < 20.dp && it.bounds.top < app.screen.height / 3 }
        app.screen.click(label("Context Menu.Select Tab"))
        app.screen.click(label("Tab Organizer.Select All"))
        // More of them than would close without a question.
        app.screen.click(onMain { tCount("Context Menu.Close Multiple Tabs", 6L) })
        app.screen.click(onMain { tCount("Close Multiple Tabs Confirmation.Close Tabs", 6L) })
        waitUntil("The tabs that the search found close") { TabStore.session!!.tabs.none { it.entry.route == "/history" } }
        assertEquals("The tabs that it did not find", 7, routes.size)

        app.screen.back()
        app.screen.waitFor(label("Playlists"))
        app.screen.click(label("More"))
        app.screen.click(label("Tab Organizer.Close All"))
        app.screen.click(onMain { tCount("Close Multiple Tabs Confirmation.Close Tabs", 7L) })
        waitUntil("All tabs close but a new one") { TabStore.session!!.tabs.size == 1 }
        app.screen.click(landingTitle)
        waitUntil("The organizer closes") { !Organizer.isShown }
        assertEquals("The page of the new tab", landingPage, app.route)
    }

    /** Whatever lies over the page closes one by one, and the page stays. */
    @Test fun backLeavesOneLayerAtATime() {
        app.launch()
        app.open("/history")
        app.open("/userplaylists")
        val search = label("Search Bar.Open Search Container")
        app.screen.click(search)
        app.screen.waitUntilGone(search)
        waitUntil("The keyboard comes") { app.screen.isKeyboardShown }
        app.screen.back()
        waitUntil("The keyboard goes") { !app.screen.isKeyboardShown }
        app.screen.back()
        app.screen.waitFor(search)

        openOrganizer()
        val card = label("Playlists")
        app.screen.longClick(card)
        app.screen.click(label("Tab Organizer.Tab History"))
        app.screen.waitFor(label("Tab Organizer.Current Page"))
        app.screen.back()
        app.screen.waitFor(label("Tab Organizer.Search Label"))
        onMain { TabStore.create("/history", makeActive = false) }
        app.screen.longClick(card)
        app.screen.click(label("Context Menu.Close Tabs"))
        app.screen.waitFor(label("Context Menu.Close Other Tabs"))
        app.screen.back()
        app.screen.waitFor(label("Context Menu.Pin Tab"))
        app.screen.back()
        app.screen.waitUntilGone(label("Context Menu.Pin Tab"))
        app.screen.waitFor(label("Tab Organizer.Search Label"))
        app.screen.back()
        waitUntil("The organizer closes") { !Organizer.isShown }
        assertEquals("The page below", "/userplaylists", app.route)

        openOrganizer()
        app.screen.longClick(card)
        app.screen.click(label("Tab Organizer.Tab History"))
        app.screen.click(history)
        waitUntil("The page from the history of the tab shows") { TabStore.active!!.entry.route == "/history" && !Organizer.isShown }
        app.screen.back()
        waitUntil("Back goes on from there") { TabStore.active!!.entry.route != "/history" }
    }
}
