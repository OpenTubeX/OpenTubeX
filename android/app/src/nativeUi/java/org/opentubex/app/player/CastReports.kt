package org.opentubex.app.player

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.opentubex.app.player.engine.cast.CastController
import org.opentubex.app.player.engine.cast.CastProtocol
import org.opentubex.app.player.engine.cast.CastState

/**
 * Tells the page what a device plays, as it counts that as watched. The player
 * shows none of this while the app is hidden, which is when most viewers cast.
 */
internal class CastReports(cast: CastController, private val currentPage: () -> WatchHandle?) {
    /** The page whose video the device plays, null without a session. */
    private var page: WatchHandle? = null

    init {
        cast.onSession = ::report
    }

    private fun report(session: CastState.Session, isActive: Boolean) {
        val page = page ?: currentPage() ?: return
        this.page = page.takeIf { isActive }
        val status = session.status?.takeIf { isActive }
        page.action(if (session.device.protocol == CastProtocol.DLNA) "castDlna" else "cast", buildJsonObject {
            put("active", isActive)
            if (status != null) putJsonObject("state") {
                put("currentTime", status.currentTime)
                put("duration", status.duration)
                put("paused", status.paused)
                put("buffering", status.buffering)
            }
        })
    }
}
