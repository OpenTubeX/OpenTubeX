package org.opentubex.app.player.engine

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import org.opentubex.app.player.engine.control.RepeatControl
import org.opentubex.app.player.engine.control.SeekHistories
import org.opentubex.app.player.engine.control.SleepControl
import org.opentubex.app.player.engine.session.MediaAction
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.tracks.AudioSelectionRules
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.VideoFormats

/** Puts together what the interface and the media controls see of the player. */
@OptIn(UnstableApi::class)
internal class PlayerStateReader(
    private val engine: PlayerEngine,
    private val volume: VolumeControl,
    private val repeat: RepeatControl,
    private val sleep: SleepControl,
    private val seekHistories: SeekHistories,
) {
    private val player get() = engine.player

    /** What only the controller knows about the video. */
    class Progress(
        val hasLoaded: Boolean, val hasFirstFrame: Boolean, val wait: PlayerState.Wait?, val error: PlayerError?, val isUnseen: Boolean,
    )

    fun read(video: LoadedVideo?, progress: Progress): PlayerState {
        val sound = PlayerState.Sound(volume.volume, volume.isMuted, engine.output.boost, engine.output.isMono, engine.skipsSilence)
        val speed = player.playbackParameters.speed
        if (video == null) return PlayerState(speed = speed, sound = sound, isLooping = repeat.isLooping, sleepTimer = sleep.state)

        val window = Timeline.Window()
        val timeline = player.currentTimeline
        if (!timeline.isEmpty) timeline.getWindow(player.currentMediaItemIndex, window)
        val isKnown = !timeline.isEmpty && !window.isPlaceholder
        val isOnline = engine.network.state.value.isOnline
        return PlayerState(
            key = video.key,
            videoId = video.videoId,
            info = video.info,
            source = video.source,
            format = video.format,
            phase = phase(progress),
            isPlaybackIntended = player.playWhenReady,
            isPlaying = player.isPlaying,
            durationSeconds = player.duration.takeIf { it != C.TIME_UNSET }?.div(1000.0),
            isLive = if (isKnown) window.isLive else video.source.isLive,
            isSeekable = isKnown && window.isSeekable,
            earlierSeconds = if (isKnown) video.rewind.earlierSeconds(window.windowStartTimeMs.takeIf { it != C.TIME_UNSET }) else 0.0,
            video = player.videoSize.takeIf { it.width > 0 && it.height > 0 }
                ?.let { PlayerState.VideoSize((it.width * it.pixelWidthHeightRatio).toInt(), it.height) },
            hasFirstFrame = progress.hasFirstFrame,
            quality = quality(video),
            audioTracks = AudioSelectionRules.distinctTracks(video.policy.streams.audio),
            audioTrack = playingAudio(video),
            textTracks = video.policy.streams.text,
            textTrackId = video.textTrackId,
            speed = speed,
            sound = sound,
            isLooping = repeat.isLooping,
            abRange = repeat.range,
            sleepTimer = sleep.state,
            seekHistory = seekHistories[video.seekHistoryKey],
            wait = progress.wait,
            error = progress.error,
            isWaitingForConnection = !isOnline && !video.isLocal && (progress.error != null || player.playbackState == Player.STATE_BUFFERING),
            isVideoUnseen = progress.isUnseen || video.policy.isVideoDisabled,
        )
    }

    private fun phase(progress: Progress) = when {
        progress.error != null -> PlayerState.Phase.FAILED
        !progress.hasLoaded -> PlayerState.Phase.LOADING
        player.playbackState == Player.STATE_ENDED -> PlayerState.Phase.ENDED
        player.playbackState == Player.STATE_BUFFERING -> PlayerState.Phase.BUFFERING
        player.playbackState == Player.STATE_READY -> PlayerState.Phase.READY
        else -> PlayerState.Phase.LOADING
    }

    fun playingAudio(video: LoadedVideo): AudioStream? = AudioSelectionRules.choose(video.policy.streams.audio, video.policy.audio)

    private fun quality(video: LoadedVideo): PlayerState.Quality {
        val streams = video.policy.streams.video
        val policy = video.policy.video.state
        val isAdaptive = video.format != PlaybackFormat.LEGACY && video.source.manifestSrc != null
        return PlayerState.Quality(
            isAuto = isAdaptive && video.quality == "auto" && policy.supportsAuto,
            supportsAuto = isAdaptive && policy.supportsAuto,
            current = player.videoFormat?.let(VideoFormats::idOf)?.let { id -> streams.firstOrNull { it.id == id } },
            options = if (isAdaptive) streams else emptyList(),
            legacyFormat = video.legacyFormat.takeIf { !isAdaptive },
            legacyOptions = video.source.legacyFormats,
            networkLimit = policy.networkLimit,
        )
    }

    /** What the media controls can offer for a video that has not loaded yet. */
    fun skips(info: MediaInfo): Set<MediaAction> = buildSet {
        if (info.hasPrevious) add(MediaAction.PREVIOUS)
        if (info.hasNext) add(MediaAction.NEXT)
    }

    /** What the media controls can offer for the video. */
    fun actions(state: PlayerState, takesNotes: Boolean): Set<MediaAction> = buildSet {
        if (state.key == null) return@buildSet
        addAll(skips(state.info))
        if (state.isSeekable) {
            add(MediaAction.REWIND)
            add(MediaAction.FAST_FORWARD)
            if (state.info.chapters.isNotEmpty()) {
                add(MediaAction.PREVIOUS_CHAPTER)
                add(MediaAction.NEXT_CHAPTER)
            }
        }
        if (state.isLive) return@buildSet
        add(if (state.isLooping || state.abRange.isEnabled) MediaAction.DISABLE_LOOP else MediaAction.ENABLE_LOOP)
        if (takesNotes) add(MediaAction.MARK)
    }
}
