package org.opentubex.app.player.engine.control

/**
 * Pauses playback while the player or the device is muted, and resumes it once
 * neither is anymore, unless playback started again in between.
 */
internal class PauseWhenMuted(
    private val isEnabled: () -> Boolean,
    private val isPlaybackIntended: () -> Boolean,
    private val pause: () -> Unit,
    private val play: () -> Unit,
) {
    private var isPlayerMuted = false
    private var isDeviceMuted = false
    /** Whether the player is paused because of this. */
    private var didPause = false

    /** What a video starts with is only recorded. */
    fun setPlayerMuted(muted: Boolean, isFirst: Boolean = false) {
        if (isFirst) isPlayerMuted = muted else apply { isPlayerMuted = muted }
    }

    /** The first reading of the device's volume only records it. */
    fun setDeviceMuted(muted: Boolean, isFirst: Boolean = false) {
        if (isFirst) isDeviceMuted = muted else apply { isDeviceMuted = muted }
    }

    private inline fun apply(change: () -> Unit) {
        val wasMuted = isPlayerMuted || isDeviceMuted
        change()
        val isMuted = isPlayerMuted || isDeviceMuted
        if (isMuted == wasMuted) return
        if (isMuted) {
            if (isEnabled() && isPlaybackIntended()) {
                pause()
                didPause = true
            }
        } else if (didPause) {
            didPause = false
            if (isEnabled() && !isPlaybackIntended()) play()
        }
    }

    /** For when playback starts or the viewer pauses, so that a later unmute leaves it as it is. */
    fun forget() {
        didPause = false
    }
}
