package org.opentubex.app.player.engine.audio

import android.content.Context
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * A second audio track that speaks over the video, which is turned down
 * meanwhile. It follows the video like useVoiceOverTranslation.js does. The
 * core gets the address of the track.
 */
@MainThread
@OptIn(UnstableApi::class)
class VoiceOver internal constructor(
    private val context: Context,
    private val scope: CoroutineScope,
    private val video: Player,
    private val data: () -> DataSource.Factory,
    /** Turns the video down to a part of its volume. */
    private val setVideoGain: (Float) -> Unit,
) : Player.Listener {
    enum class State {
        /** There is no track. */
        NONE,
        /** The track is there, but the viewer hears only the video. */
        READY,
        SPEAKING,
        FAILED,
    }

    private val mutableState = MutableStateFlow(State.NONE)
    val state: StateFlow<State> = mutableState.asStateFlow()

    /** What is left of the video's volume, from 0 to 1. */
    var originalVolume = 0.1f
        set(value) {
            field = value.coerceIn(0f, 1f)
            apply()
        }

    /** The volume of the voice, from 0 to 1. */
    var voiceVolume = 1f
        set(value) {
            field = value.coerceIn(0f, 1f)
            apply()
        }

    /** The volume that the viewer has set for the video, which the voice shares. */
    internal var viewerVolume = 1f
        set(value) {
            field = value
            apply()
        }

    private var voice: ExoPlayer? = null
    private var url: String? = null
    private var sync: Job? = null

    /** Loads the track of the current video. A longer version of a track that is still being made can replace it. */
    fun setTrack(url: String, isSpeaking: Boolean) {
        if (url == this.url) return setSpeaking(isSpeaking)
        this.url = url
        val player = voice ?: ExoPlayer.Builder(context)
            // The focus belongs to the video, whose player also pauses this one.
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), /* handleAudioFocus = */ false)
            .build()
            .also {
                voice = it
                it.addListener(ErrorListener())
                video.addListener(this)
            }
        player.setMediaSource(ProgressiveMediaSource.Factory(data()).createMediaSource(MediaItem.fromUri(url)), video.currentPosition)
        player.prepare()
        mutableState.value = if (isSpeaking) State.SPEAKING else State.READY
        apply()
    }

    fun setSpeaking(isSpeaking: Boolean) {
        if (voice == null || state.value == State.FAILED) return
        mutableState.value = if (isSpeaking) State.SPEAKING else State.READY
        follow(isForced = true)
        apply()
    }

    /** Forgets the track, such as for another video or language. */
    fun clear() {
        if (voice == null && state.value == State.NONE) return
        release()
        mutableState.value = State.NONE
        setVideoGain(1f)
    }

    private fun release() {
        sync?.cancel()
        sync = null
        video.removeListener(this)
        voice?.release()
        voice = null
        url = null
    }

    private fun apply() {
        val player = voice ?: return
        val isSpeaking = state.value == State.SPEAKING
        setVideoGain(if (isSpeaking) originalVolume else 1f)
        player.volume = viewerVolume * voiceVolume
        // It waits together with a video that loads.
        player.playWhenReady = isSpeaking && video.isPlaying
        sync?.cancel()
        sync = if (!player.playWhenReady) null else scope.launch {
            while (true) {
                follow()
                delay(SYNC_INTERVAL_MS)
            }
        }
    }

    private fun follow(isForced: Boolean = false) {
        val player = voice ?: return
        val speed = video.playbackParameters.speed
        val drift = (video.currentPosition - player.currentPosition) / 1000f
        val followed = if (isForced) null else speedToFollow(speed, drift)
        if (followed == null) player.seekTo(video.currentPosition)
        val parameters = PlaybackParameters(followed ?: speed)
        if (player.playbackParameters != parameters) player.playbackParameters = parameters
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) = apply()
    override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) = follow()
    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) = follow(isForced = true)

    private inner class ErrorListener : Player.Listener {
        override fun onPlayerError(error: PlaybackException) {
            release()
            mutableState.value = State.FAILED
            setVideoGain(1f)
        }
    }

    internal companion object {
        private const val SYNC_INTERVAL_MS = 250L
        /** All of these are seconds of real time. */
        private const val MAX_DRIFT = 0.75f
        private const val UNHEARD_DRIFT = 0.05f
        private const val MAX_CORRECTION = 0.05f
        private const val CORRECTION_GAIN = 0.25f

        /**
         * The speed that catches up with the video without being heard. [drift] is
         * how many seconds the voice is behind. Null when only a jump helps.
         */
        fun speedToFollow(speed: Float, drift: Float): Float? {
            val realDrift = drift / speed
            if (abs(realDrift) > MAX_DRIFT) return null
            if (abs(realDrift) <= UNHEARD_DRIFT) return speed
            return speed * (1 + (realDrift * CORRECTION_GAIN).coerceIn(-MAX_CORRECTION, MAX_CORRECTION))
        }
    }
}
