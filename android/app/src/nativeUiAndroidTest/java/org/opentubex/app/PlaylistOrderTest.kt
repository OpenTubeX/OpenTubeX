package org.opentubex.app

import android.os.SystemClock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PlaylistOrderTest {
    @get:Rule internal val app = NativeApp()

    @Test fun videoDraggedByItsHandleKeepsItsNewPlace() {
        app.launch()
        app.library.addPlaylist("Sample list", app.library.videos(5))
        app.set("userPlaylistSortOrder", "custom")
        // Fractions of a pixel, which the places of the rows then have.
        app.set("uiScale", 95)
        val id = app.library.saved("playlists").first { it["playlistName"].toString() == "\"Sample list\"" }["_id"].toString().trim('"')
        app.open("/playlist/$id?playlistType=user")

        app.screen.scrollTo("Sample video 5")
        app.screen.drag(handle(3).center, handle(5).center)
        val deadline = SystemClock.uptimeMillis() + 30_000
        while (titles() != listOf(1, 2, 4, 5, 3)) {
            assertTrue("The third video gets to the last place: ${titles()}", SystemClock.uptimeMillis() < deadline)
            SystemClock.sleep(100)
        }

        app.restart()
        app.open("/playlist/$id?playlistType=user")
        app.screen.scrollTo("Sample video 3")
        // On narrow screens in two columns
        val shown = listOf(3, 4, 5).map { it to handle(it).bounds }.sortedWith(compareBy({ it.second.top }, { it.second.left }))
        assertEquals("The order on screen", listOf(4, 5, 3), shown.map { it.first })
        assertEquals(listOf(1, 2, 4, 5, 3), titles())
    }

    private fun handle(video: Int) = app.screen.waitFor("${label("User Playlists.Reorder Hint")}: Sample video $video")

    /** The numbers of the videos as the database has them. */
    private fun titles(): List<Int> = app.library.videosOf("Sample list").map { it["title"].toString().filter(Char::isDigit).toInt() }
}
