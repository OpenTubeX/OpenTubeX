package org.opentubex.app.player.controls

import android.app.Activity
import android.media.AudioManager
import android.provider.Settings.System as SystemSettings
import kotlin.math.abs
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sign
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.setBrightness

/**
 * What a finger changes that moves up and down along the side of a fullscreen
 * video: `brightness`, `volume` or `speed`. The height of the player is the whole
 * range. See src/renderer/helpers/mobilePlayerAdjustments.js.
 */
internal class SideSwipe(private val activity: Activity, private val model: PlayerModel, private val action: String) {
    private val audio = activity.getSystemService(AudioManager::class.java)
    private val start = when (action) {
        "volume" -> audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        "brightness" -> activity.window.attributes.screenBrightness
        else -> model.controller.state.value.speed
    }
    // The window has no brightness of its own while it follows the system.
    private var value = if (start < 0) SystemSettings.getInt(activity.contentResolver, SystemSettings.SCREEN_BRIGHTNESS, 128) / 255f else start
    private var moved = 0f
    private var isSystem = false

    /** @param distance how far the finger is above where it started, as a part of the player's height */
    fun moveTo(distance: Float) {
        val change = distance - moved
        moved = distance
        when (action) {
            "volume" -> changeVolume(change)
            "brightness" -> changeBrightness(change)
            else -> changeSpeed(change)
        }
    }

    private fun changeVolume(change: Float) {
        value = (value + change).coerceIn(0f, 1f)
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (value * audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)).roundToInt(), 0)
        model.popup.show("${(value * 100).roundToInt()}%", if (value == 0f) "volume-xmark" else "volume-high", value)
    }

    /** Swiping on below the darkest value gives the brightness back to the system. */
    private fun changeBrightness(change: Float) {
        value = (value + change).coerceIn(MIN_BRIGHTNESS - SYSTEM_SWIPE, 1f)
        isSystem = value < MIN_BRIGHTNESS && (value <= MIN_BRIGHTNESS - SYSTEM_SWIPE || isSystem)
        if (isSystem) {
            setBrightness(activity, -1f)
            model.popup.show(t("Global.Auto"), "sun")
            return
        }
        val shown = maxOf(MIN_BRIGHTNESS, value)
        setBrightness(activity, shown)
        model.popup.show("${(shown * 100).roundToInt()}%", "sun", shown)
    }

    private fun changeSpeed(change: Float) {
        val step = Settings.get("videoPlaybackRateInterval", 0.25f)
        value = (value + change * 2).coerceIn(MIN_SPEED, Settings.get("maxVideoPlaybackRate", 3f))
        // It leaves the first speed only for the next step in the direction of the finger.
        val snapped = round(value / step) * step
        val next = if (abs(value - start) >= 0.001f && (snapped - start).sign == (value - start).sign) snapped else start
        val speed = next.coerceIn(MIN_SPEED, Settings.get("maxVideoPlaybackRate", 3f))
        if (abs(speed - model.controller.state.value.speed) < 0.001f) return
        model.pickSpeed(speed)
        model.popup.show(formatSpeed(speed), "gauge")
    }

    private companion object {
        const val MIN_BRIGHTNESS = 0.01f
        const val SYSTEM_SWIPE = 0.05f
        const val MIN_SPEED = 0.1f
    }
}
