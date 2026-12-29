package org.opentubex.app.settings

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsPlaceTest {
    private val place = SettingsPlace()

    @Test
    fun `back leaves pages in the order they were opened`() {
        place.listsTabs = setOf("general")
        place.open("general", "language", listOf("page", "inner"), row = "region")
        place.query = "dark"
        assertTrue(place.back())
        assertEquals("the search closes first", "", place.query)
        for (expected in listOf(SettingsPath("general", "language", listOf(OpenSubpage("page"))), SettingsPath("general", "language"), SettingsPath("general"), SettingsPath())) {
            assertTrue(place.back())
            assertEquals(expected, place.path)
        }
        assertFalse("only the window is left to close", place.back())
    }

    @Test
    fun `a page that hands a search result on to one below it does not do so again after going back`() {
        place.open(SettingMatch(category = "playback", tab = "controls", subpages = listOf("customize"), subpageTab = "miniPlayer", row = "button"))
        val highlight = place.highlight
        place.forward("customize-miniPlayer")
        assertEquals(listOf(OpenSubpage("customize"), OpenSubpage("customize-miniPlayer")), place.path.subpages)
        assertSame("what it points out moves along", highlight, place.highlight)
        assertTrue(place.back())
        assertEquals(listOf(OpenSubpage("customize")), place.path.subpages)
        assertEquals(null, place.highlight)
    }

    @Test
    fun `two panes have no menu to go back to`() {
        place.isOnePane = false
        place.open("appearance", "layout")
        assertFalse(place.back())
    }

    @Test
    fun `a view leads back to the settings only when it was opened there`() {
        place.open("data", "storage")
        place.openView(SettingsView.Downloads)
        assertTrue(place.back())
        assertEquals(SettingsPath("data", "storage"), place.path)
        place.openView(SettingsView.About, returnsToSettings = false)
        assertFalse(place.back())
    }

    @Test
    fun `a page keeps its position under another one, and starts anew after leaving`() {
        place.open("subscriptions", "feeds")
        val scroll = place.scroll(place.path)
        place.openSubpage("rss-feeds")
        place.back()
        assertSame(scroll, place.scroll(place.path))
        place.openTab("channels")
        place.openTab("feeds")
        assertNotSame(scroll, place.scroll(place.path))
    }

    @Test
    fun `picked folders show as the paths that people know`() {
        val external = "content://com.android.externalstorage.documents/tree/"
        assertEquals("/sdcard/Movies/Clips", displayPath("${external}primary%3AMovies%2FClips"))
        assertEquals("/storage/1A2B-3C4D/A+B", displayPath("${external}1A2B-3C4D%3AA+B"))
        val downloads = "content://com.android.providers.downloads.documents/tree/"
        assertEquals("/sdcard/Download", displayPath("${downloads}downloads"))
        assertEquals("/sdcard/Download/x", displayPath("${downloads}raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2Fx"))
        for (other in listOf("/data/cookies.txt", "", "content://other.provider/tree/1", "${external}home%3Ax")) assertEquals(other, displayPath(other))
    }
}
