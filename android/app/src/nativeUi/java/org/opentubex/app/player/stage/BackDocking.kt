package org.opentubex.app.player.stage

import kotlinx.coroutines.Job
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.shell.VideoDocking

/** Back moves the video down into the bar, as a finger that drags it does. */
internal object BackDocking : VideoDocking {
    private lateinit var handle: WatchHandle

    override fun begin(): Boolean {
        val shown = PlayerStage.slot?.handle ?: return false
        if (PlayerStage.place != PlayerStage.Place.Inline || !WatchSessions.docksWithBack(shown) || !PlayerStage.mini.begin(fromPage = true)) return false
        handle = shown
        return true
    }

    override fun moveTo(part: Float) = PlayerStage.mini.run { drag(part * distance) }

    override fun end(commits: Boolean): Job = PlayerStage.mini.end(commits, velocity = 0f, handle) {}
}
