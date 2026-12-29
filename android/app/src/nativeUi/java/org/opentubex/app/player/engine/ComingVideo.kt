package org.opentubex.app.player.engine

/**
 * A video that is meant to play, but whose page still loads it. The media
 * controls show it already, see [PlayerController.expect].
 */
interface ComingVideo {
    /** Opens the next or the previous video instead. */
    fun skip(toNext: Boolean)

    /** Keeps it from playing once it has loaded. */
    fun pause()
}

/** What the media controls show until a video plays. [video] is null once the player has it and opens its streams. */
internal class Expected(val video: ComingVideo?, val info: MediaInfo)
