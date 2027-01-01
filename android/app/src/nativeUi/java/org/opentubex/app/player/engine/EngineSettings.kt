package org.opentubex.app.player.engine

import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import org.opentubex.app.core.Settings
import org.opentubex.app.player.engine.session.MediaButtons

/** The settings that the engine follows by itself. The interface reads its own. */
internal data class EngineSettings(
    val buffer: PlayerLoadControl.Settings = PlayerLoadControl.Settings(),
    val preferredCodec: String = "auto",
    val fallbackCodec: String = "auto",
    val meteredLimit: String = "none",
    val roamingLimit: String = "none",
    val normalizesLoudness: Boolean = true,
    val pausesWhenMuted: Boolean = false,
    val pausesWithoutHeadphones: Boolean = true,
    val ignoresHeadphoneButtons: Boolean = false,
    /** Whether their previous and next rewind and fast forward. */
    val seeksWithHeadphoneButtons: Boolean = false,
    val playsInBackground: Boolean = true,
    val dropsVideoInBackground: Boolean = false,
    val rewindSeconds: Double = 0.0,
    val rewindMinimumPauseSeconds: Double = 0.0,
    val seekForwardSeconds: Double = 5.0,
    val seekBackSeconds: Double = 5.0,
    val keepsSeekHistory: Boolean = false,
    val takesNotes: Boolean = false,
    val mediaButtons: List<String> = MediaButtons.DEFAULT,
    val alwaysUsesBackupServer: Boolean = false,
    val entersPictureInPicture: Boolean = true,
    /** Whether rewind and fast forward show there instead of previous and next. */
    val seeksInPictureInPicture: Boolean = false,
    val remembersVolume: Boolean = true,
    val defaultVolume: Double = 1.0,
) {
    companion object {
        fun read() = EngineSettings(
            buffer = PlayerLoadControl.Settings(
                aheadSeconds = number("bufferAhead", 180.0).toInt(),
                behindSeconds = number("bufferBehind", 300.0).toInt(),
                beforePlayingSeconds = number("bufferBeforePlaying", 0.0).toInt(),
            ),
            preferredCodec = Settings.get("preferredVideoCodec", "auto"),
            fallbackCodec = Settings.get("fallbackVideoCodec", "auto"),
            meteredLimit = Settings.get("meteredNetworkQualityLimit", "none"),
            roamingLimit = Settings.get("roamingQualityLimit", "none"),
            normalizesLoudness = Settings.get("normalizeLoudness", true),
            pausesWhenMuted = Settings.get("pauseWhenMuted", false),
            pausesWithoutHeadphones = Settings.get("pauseWhenHeadphonesDisconnect", true),
            ignoresHeadphoneButtons = Settings.get("ignoreHeadphoneControls", false),
            seeksWithHeadphoneButtons = Settings.get("seekWithHeadphoneControls", false),
            playsInBackground = Settings.get("continuePlaybackWhenScreenIsLocked", true),
            dropsVideoInBackground = Settings.get("switchToAudioInBackground", false),
            rewindSeconds = number("rewindOnResume", 0.0),
            rewindMinimumPauseSeconds = number("rewindOnResumeMinimumPause", 0.0),
            seekForwardSeconds = number("defaultSkipInterval", 5.0),
            seekBackSeconds = number("defaultRewindInterval", 5.0),
            keepsSeekHistory = Settings.get("enableSeekHistory", false),
            takesNotes = Settings.get("enableTimestampNotes", false),
            mediaButtons = Settings.get("mediaNotificationControls", MediaButtons.DEFAULT),
            alwaysUsesBackupServer = Settings.get("alwaysUseBackupMediaServer", false),
            entersPictureInPicture = Settings.get("mobileAutoPictureInPicture", true),
            seeksInPictureInPicture = Settings.get("pictureInPictureButtons", "previousNext") == "seek",
            remembersVolume = Settings.get("rememberVolume", true),
            defaultVolume = number("defaultVolume", 1.0),
        )

        /** How many segments of a stream load at once, for the next media. */
        fun parallelSegments(): Int = number("segmentPrefetchLimit", 1.0).toInt().coerceIn(1, MAX_PARALLEL_SEGMENTS)

        fun flow(): Flow<EngineSettings> = snapshotFlow { read() }.distinctUntilChanged()

        /** See helpers/player/segmentPrefetch.js. */
        private const val MAX_PARALLEL_SEGMENTS = 10

        /** Settings can hold numbers as text, which older versions saved. */
        private fun number(id: String, default: Double): Double =
            Settings.get<kotlinx.serialization.json.JsonPrimitive?>(id, null)?.content?.toDoubleOrNull()?.takeIf(Double::isFinite) ?: default
    }
}
