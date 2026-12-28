package org.opentubex.app.player.engine

import android.content.Context
import androidx.core.content.edit

/**
 * The volume of the player. Phones leave it to the volume of the device.
 * Tablets and TVs start with the last one, or with the one of the channel.
 */
internal class VolumeControl(context: Context, private val onChange: () -> Unit) {
    private val preferences = context.getSharedPreferences("player-volume", Context.MODE_PRIVATE)

    var volume = 1f
        private set
    var isMuted = false
        private set
    val isSilent get() = isMuted || volume == 0f
    /** The last volume above 0, which unmuting restores. */
    private var audibleVolume = 1f
    /** Whether the viewer changes the volume of the device instead of this one. */
    var usesDeviceVolume = true

    /** For parts of a video that SponsorBlock mutes. It does not change what the viewer sees. */
    var isSegmentMuted = false
        set(value) {
            if (field == value) return
            field = value
            onChange()
        }
    /** What normalization leaves of the volume. */
    var loudnessGain = 1f
        set(value) {
            if (field == value) return
            field = value
            onChange()
        }
    /** Turns the video down while a voice-over speaks. */
    var backgroundGain = 1f
        set(value) {
            if (field == value) return
            field = value
            onChange()
        }

    /** What the player has to play at. */
    val output: Float get() = if (isMuted || isSegmentMuted) 0f else (volume * loudnessGain * backgroundGain).coerceIn(0f, 1f)

    /** Sets the volume that a new video starts with. */
    fun start(settings: EngineSettings, channelVolume: Float?) {
        if (usesDeviceVolume) {
            volume = 1f
            isMuted = false
        } else {
            val saved = if (settings.remembersVolume) preferences.getFloat("volume", -1f).takeIf { it >= 0 } else null
            volume = saved ?: settings.defaultVolume.toFloat().coerceIn(0f, 1f)
            isMuted = if (saved != null) preferences.getBoolean("muted", false) else volume == 0f
            if (volume > 0) audibleVolume = volume
            // The volume of the channel is more specific than the last one.
            if (channelVolume != null) {
                volume = channelVolume.coerceIn(0f, 1f)
                isMuted = volume == 0f
                if (volume > 0) audibleVolume = volume
            }
        }
        onChange()
    }

    fun set(next: Float, settings: EngineSettings) {
        volume = next.coerceIn(0f, 1f)
        isMuted = volume == 0f
        if (volume > 0) audibleVolume = volume
        remember(settings)
        onChange()
    }

    fun setMuted(muted: Boolean, settings: EngineSettings) {
        isMuted = muted
        if (!muted && volume == 0f) volume = audibleVolume
        remember(settings)
        onChange()
    }

    private fun remember(settings: EngineSettings) {
        if (usesDeviceVolume || !settings.remembersVolume) return
        // Turning the volume down to 0 mutes, so remember the one that unmuting restores.
        preferences.edit {
            putFloat("volume", if (volume > 0) volume else audibleVolume)
            putBoolean("muted", isMuted)
        }
    }
}
