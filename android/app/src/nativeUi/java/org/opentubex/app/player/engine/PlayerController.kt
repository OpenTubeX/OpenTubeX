package org.opentubex.app.player.engine

import android.annotation.SuppressLint
import android.app.Application
import android.content.Context
import android.media.AudioManager
import android.os.SystemClock
import android.util.Log
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.source.MediaSource
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.opentubex.app.PlayerPlatform
import org.opentubex.app.player.engine.audio.AudioSpectrum
import org.opentubex.app.player.engine.audio.VoiceOver
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.engine.control.ChapterStep
import org.opentubex.app.player.engine.control.LiveEdge
import org.opentubex.app.player.engine.control.PauseWhenMuted
import org.opentubex.app.player.engine.control.RepeatControl
import org.opentubex.app.player.engine.control.SeekHistories
import org.opentubex.app.player.engine.control.SleepControl
import org.opentubex.app.player.engine.control.SleepMode
import org.opentubex.app.player.engine.control.SleepTimer
import org.opentubex.app.player.engine.control.SleepTimerState
import org.opentubex.app.player.engine.control.chapterTarget
import org.opentubex.app.player.engine.sabr.CaptionCue
import org.opentubex.app.player.engine.sabr.SabrFormatId
import org.opentubex.app.player.engine.session.MediaAction
import org.opentubex.app.player.engine.session.PlaybackService
import org.opentubex.app.player.engine.session.SessionPlayer
import org.opentubex.app.player.engine.source.GoogleVideoHosts
import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.LegacyFormats
import org.opentubex.app.player.engine.source.NoStreamException
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.source.TwitchRewind
import org.opentubex.app.player.engine.tracks.AudioChoice
import org.opentubex.app.player.engine.tracks.AudioSelectionRules
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.Loudness
import org.opentubex.app.player.engine.tracks.PickedAudio
import org.opentubex.app.player.engine.tracks.QualityChoice
import org.opentubex.app.player.engine.tracks.TrackPolicy
import org.opentubex.app.player.engine.tracks.VideoFormats
import org.opentubex.app.player.engine.tracks.VideoStream
import org.opentubex.app.shell.LOCAL_FILE_PREFIX

/**
 * The player of the app. There is one, as starting a video in one tab pauses
 * the others; a tab that comes back loads its video again at the position that
 * [save] returned. [PlaybackService] keeps it alive in the background and
 * connects it to the system's media controls.
 *
 * Main thread only. The interface reads [state], follows [events], and draws
 * [player] on its surface.
 */
@MainThread
@OptIn(UnstableApi::class)
class PlayerController private constructor(private val application: Application) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mutableState = MutableStateFlow(PlayerState())
    private val mutableEvents = MutableSharedFlow<PlayerEvent>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    val state: StateFlow<PlayerState> = mutableState.asStateFlow()
    val events: SharedFlow<PlayerEvent> = mutableEvents.asSharedFlow()

    private var settings = EngineSettings.read()
    private val engine = PlayerEngine(application, settings, ::redrawEnd)

    /** Draw it on a surface and read its size, but leave everything else to this class. */
    val player: ExoPlayer get() = engine.player

    /** The frequencies of the sound, for the music visualizer. */
    val spectrum: AudioSpectrum get() = engine.spectrum

    /** See [PlayerLoadControl.trim]. */
    internal fun trimBuffer(): Int = engine.loadControl.trim()

    private var video: LoadedVideo? = null
    private var loading: Job? = null
    private var hasLoaded = false
    private var hasFirstFrame = false
    /** Counts up with the first frame of a video and with the one that shows after a seek, also while it is paused. */
    var firstFrames by mutableIntStateOf(0)
        private set
    private var wait: PlayerState.Wait? = null
    private var error: PlayerError? = null
    /** The position to show while the video that starts there loads. */
    private var pendingStart: Double? = null
    /** Those of the source that [open] created last. */
    private var sourceEvents: SourceEvents? = null
    private var pausedAtMs: Long? = null

    private val volume = VolumeControl(application, ::applyVolume)
    private var volumeReport: Job? = null
    private val pauseWhenMuted = PauseWhenMuted({ settings.pausesWhenMuted }, { player.playWhenReady }, { player.pause() }, { player.play() }).apply {
        // The player only reports changes.
        setDeviceMuted(application.getSystemService(AudioManager::class.java).getStreamVolume(AudioManager.STREAM_MUSIC) == 0, isFirst = true)
    }

    private val repeat = RepeatControl(player, { seconds, action -> onPosition(seconds, repeats = true, action)::remove }) { emit { PlayerEvent.Repeated(it) } }
    private val sleep = SleepControl(scope, ::sleepPlayback, ::onSleepTimerExpired)
    private val seekHistories = SeekHistories()
    private val liveEdge = LiveEdge()

    /** Whether the interface hides the picture, such as behind the artwork of a music track. */
    private var isVideoHidden = false
    private var pickedQualityWhileHidden = false
    private val background = BackgroundControl(application, scope, player, engine.loadControl, { settings }, ::onUnseenChanged, ::onAppShown)
    private val quality = QualityControl(engine, { settings }, ::isUnseen, { background.dropsVideo })
    private val prefetcher = Prefetcher(application, scope, engine.http, quality::apply, engine::bandwidth)
    private val stateReader = PlayerStateReader(engine, volume, repeat, sleep, seekHistories)

    /** A translated voice that speaks over the video. */
    val voiceOver = VoiceOver(application, scope, player, engine::mediaData) { gain -> volume.backgroundGain = gain }

    /** One for every service that shows it, as nothing takes back what it adds to the player. */
    internal val sessionPlayer by lazy { SessionPlayer(this) }

    /** What the media controls can do right now. The service follows both. */
    internal val mediaActions = MutableStateFlow<Set<MediaAction>>(emptySet())
    internal val settingsChanges = MutableStateFlow(settings)

    /** The video that plays once it has loaded. */
    internal val expected = MutableStateFlow<Expected?>(null)
    private var expectation: Job? = null
    /** Playback waits for the app to show again, as Android did not allow the service without which it has no sound. */
    private var waitsForApp = false

    init {
        player.addListener(Listener())
        scope.launch { EngineSettings.flow().collect(::onSettingsChanged) }
        scope.launch {
            var previous = engine.network.state.value
            engine.network.state.collect {
                onNetworkChanged(previous, it)
                previous = it
            }
        }
    }

    // Loading

    /** The video that the media controls show instead of the one in the player, unless that one still plays. */
    internal val shownExpected: Expected?
        get() = expected.value?.takeUnless { player.playWhenReady && (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING) }

    /**
     * Keeps the playback service running for a video that plays with a later [load]. Android refuses to start the
     * service once the app is hidden, and an app without it plays no sound there. It ends by itself when the video
     * never loads.
     */
    fun expect(video: ComingVideo, info: MediaInfo) = expect(Expected(video, info))

    private fun expect(next: Expected) {
        // It would pause in the background anyway.
        if (!settings.playsInBackground) return
        expected.value = next
        background.expectsVideo = true
        expectation?.cancel()
        expectation = scope.launch {
            delay(MAX_LOADING_MS)
            stopExpecting()
        }
        PlaybackService.start(application)
        publish()
    }

    /** The player starts, stops or fails with the video whose streams it opened. */
    private fun stopOpening() {
        if (expected.value?.video == null) stopExpecting()
    }

    fun isExpecting(video: ComingVideo): Boolean = expected.value?.video === video

    /** What the media controls show about a video that still loads, null without one. */
    fun infoOf(video: ComingVideo): MediaInfo? = expected.value?.takeIf { it.video === video }?.info

    /** The page knows more about a video that still loads. */
    fun updateExpected(video: ComingVideo, info: MediaInfo) {
        if (!isExpecting(video)) return
        expected.value = Expected(video, info)
        publish()
    }

    /** The video does not play after all. */
    fun stopExpecting(video: ComingVideo) {
        if (isExpecting(video)) stopExpecting()
    }

    private fun stopExpecting() {
        if (expected.value == null) return
        expectation?.cancel()
        expected.value = null
        background.expectsVideo = false
        if (video == null) PlaybackService.stop(application)
        publish()
    }

    /** Plays a video. */
    fun load(request: PlaybackRequest) {
        reportVolume()
        val next = LoadedVideo(request, TrackPolicy())
        video = next
        seekHistories.open()
        pausedAtMs = null
        pauseWhenMuted.forget()
        voiceOver.clear()
        volume.start(settings, request.volume)
        pauseWhenMuted.setPlayerMuted(volume.isSilent, isFirst = true)
        player.playbackParameters = PlaybackParameters(request.speed)
        repeat.isEndless = request.source.loopsEndlessly
        repeat.reset()
        sleep.update()
        next.policy.audio = request.audio
        quality.apply(next)
        // It would have paused when the app was hidden.
        open(next, request.startSeconds, request.playWhenReady && (background.isVisible || settings.playsInBackground))
    }

    /**
     * Replaces the streams of the current video, such as after a recovery or for
     * an [audio] track that the ones before lack. The position and everything
     * else the viewer chose stay as they are.
     */
    fun replaceSource(source: PlaybackSource, format: PlaybackFormat, audio: AudioChoice, mintPoToken: PoTokenMinter?) {
        val video = video ?: return
        // A live stream goes on at its edge, unless the viewer went back in it. One that has not loaded has no position yet.
        val isAtEdge = liveEdge.isAtEdge || !hasLoaded && pendingStart == null
        val keepsPosition = source.isLive == video.source.isLive && !(source.isLive && isAtEdge)
        val start = if (keepsPosition) position else null
        video.use(source)
        video.format = format
        video.mintPoToken = mintPoToken
        video.policy.audio = audio
        video.legacyFormat = null
        video.decoderRetries = 0
        quality.apply(video)
        open(video, start, player.playWhenReady)
    }

    private fun open(video: LoadedVideo, start: Double?, playWhenReady: Boolean) {
        loading?.cancel()
        error = null
        wait = null
        hasLoaded = false
        hasFirstFrame = false
        pendingStart = start
        sourceEvents = null
        video.policy.sabrSource.value = null
        liveEdge.reset()
        waitsForApp = false
        player.stop()
        player.clearMediaItems()
        player.playWhenReady = playWhenReady
        // An empty player would end the service that Android only starts while the app shows.
        if (playWhenReady) expect(Expected(null, video.info)) else stopExpecting()
        PlaybackService.start(application)
        loading = scope.launch {
            waitForAd(video)
            val source = createSource(video) ?: return@launch
            // The viewer can have gone somewhere else meanwhile.
            val target = pendingStart
            if (target == null) player.setMediaSource(source) else player.setMediaSource(source, (target * 1000).toLong())
            applyLoudness()
            player.prepare()
            stopOpening()
            publish()
        }
        publish()
    }

    private suspend fun createSource(video: LoadedVideo): MediaSource? {
        val file = quality.legacyFormat(video)
        video.legacyFormat = file
        val waitMs = if (file == null) 0 else LegacyFormats.availabilityWaitMs(file, System.currentTimeMillis())
        if (waitMs == null) {
            fail(PlayerError(PlayerError.Code.NO_STREAM, message = "The server gives this format away too late", positionSeconds = position))
            return null
        }
        delay(waitMs)
        return try {
            val events = SourceEvents().also { sourceEvents = it }
            val source = engine.createSource(video.key, video.source, video.format, file, video.policy, video.mintPoToken, events)
            video.policy.sabrSource.value = source.sabr
            source.media
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w(TAG, "The source cannot be played", error)
            fail(
                if (error is NoStreamException) PlayerError(PlayerError.Code.NO_STREAM, message = error.message.orEmpty(), positionSeconds = position)
                else PlayerError(PlayerError.Code.MANIFEST_ERROR, message = PlayerError.UNREADABLE, positionSeconds = position),
            )
            null
        }
    }

    /** YouTube refuses streams until the ad it would have shown is over. SABR sessions pace themselves. */
    private suspend fun waitForAd(video: LoadedVideo) {
        if (video.source.isSabr || video.isLocal) return
        val remainingMs = (video.source.adEndTimeUnixMs ?: return) - System.currentTimeMillis()
        if (remainingMs <= 0) return
        wait = PlayerState.Wait(PlayerState.Wait.Reason.AD, remainingMs, SystemClock.elapsedRealtime() + remainingMs)
        publish()
        delay(remainingMs)
        wait = null
    }

    /** What loads before its page asks for it: the beginning of a video that opens now, or plays next. */
    fun prefetch(media: UpcomingMedia) = prefetcher.load(media)

    /** The viewer opens another video, so what they left stops loading ahead. */
    fun prefetchOnly(videoId: String) = prefetcher.open(videoId)

    /** Forgets what has loaded ahead, such as streams that the server refuses now. */
    fun forgetPrefetched() = prefetcher.clear()

    /** Everything a later [load] needs to go on with this video, null without one. */
    fun save(): SavedPlayback? = video?.let {
        SavedPlayback(
            it.key, position, !player.playWhenReady, player.playbackParameters.speed, it.quality, it.policy.audio, repeat.range,
            repeat.isLooping, it.textTrackId,
        )
    }

    /** Restores what a request does not hold, right after [load]. */
    fun restore(saved: SavedPlayback) {
        if (saved.key != video?.key) return
        repeat.setLooping(saved.isLooping)
        repeat.setRange(saved.abRange)
        showTextTrack(saved.textTrackId)
    }

    /** Ends playback and gives back what it held. The state keeps nothing of the video. */
    fun close() {
        loading?.cancel()
        reportVolume()
        video = null
        sourceEvents = null
        repeat.reset()
        error = null
        wait = null
        voiceOver.clear()
        player.pause()
        player.stop()
        player.clearMediaItems()
        stopOpening()
        // The page of the next video can be loading already.
        if (expected.value == null) {
            background.rest()
            PlaybackService.stop(application)
        }
        sleep.update()
        publish()
    }

    /** The page has new facts about the video, such as its chapters. */
    fun updateInfo(info: MediaInfo) {
        val video = video ?: return
        if (video.info == info) return
        video.info = info
        if (expected.value?.video == null) expected.update { it?.let { Expected(null, info) } }
        publish()
    }

    // Playback

    fun play() {
        if (video == null) return
        waitsForApp = false
        pauseWhenMuted.forget()
        rewindOnResume()
        if (player.playbackState == Player.STATE_ENDED) seekTo(0.0)
        retry()
        PlaybackService.start(application)
        player.play()
        publish()
    }

    /** Asks for the same streams again after an error, where playback stopped. */
    fun retry() {
        val video = video ?: return
        if (error == null) return
        // Without media, preparing would end at once and count as the end of the video.
        if (player.mediaItemCount == 0) return open(video, pendingStart, player.playWhenReady)
        error = null
        player.prepare()
        publish()
    }

    /** @param isBrief for something that covers the video for a moment, after which it goes on exactly where it was */
    fun pause(isBrief: Boolean = false) {
        waitsForApp = false
        pauseWhenMuted.forget()
        player.pause()
        if (isBrief) pausedAtMs = null
        // The page that has to give the player to another tab reports its state right away.
        publish()
    }

    /** Ends the sound of a video whose page goes on to something else. One that has ended stays that way. */
    internal fun halt() {
        if (player.playbackState != Player.STATE_ENDED) pause()
    }

    /** Keeps the rewind on resume from going back into what was skipped. Gets the position it wants and the one of now. */
    var rewindLimit: (target: Double, now: Double) -> Double = { target, _ -> target }

    fun togglePlay() = if (player.playWhenReady && player.playbackState != Player.STATE_ENDED) pause() else play()

    private fun rewindOnResume() {
        val pausedSeconds = (SystemClock.elapsedRealtime() - (pausedAtMs ?: return)) / 1000.0
        pausedAtMs = null
        if (settings.rewindSeconds <= 0 || pausedSeconds < settings.rewindMinimumPauseSeconds) return
        if (!player.isCurrentMediaItemSeekable || player.playbackState == Player.STATE_ENDED) return
        // Not the viewer's own seek, so it stays out of the seek history.
        val target = rewindLimit(max(0.0, position - settings.rewindSeconds), position)
        if (target < position) player.seekTo((target * 1000).toLong())
    }

    /** In seconds. Read it for every frame that shows it. */
    val position: Double get() = if (player.mediaItemCount == 0) pendingStart ?: 0.0 else player.currentPosition / 1000.0

    /** How far the video is loaded, in seconds. */
    val bufferedPosition: Double get() = player.bufferedPosition / 1000.0

    /** The position on the timeline of the media in seconds, which goes on while the window of a live stream moves. */
    val mediaPosition: Double
        get() {
            val timeline = player.currentTimeline
            if (timeline.isEmpty) return position
            return position + timeline.getWindow(player.currentMediaItemIndex, Timeline.Window()).positionInFirstPeriodUs / 1e6
        }

    /** How far a live stream is behind its latest moment, in seconds. 0 while it counts as live. */
    val secondsBehindLive: Double get() = liveEdge.update(player)

    /**
     * Goes to a position in seconds. [byViewer] is false for seeks that the
     * viewer did not ask for, such as over a segment, which leave no trace in
     * the seek history. All seeks of one drag along the seek bar have [isScrubbing].
     */
    fun seekTo(seconds: Double, byViewer: Boolean = true, isScrubbing: Boolean = false) {
        val video = video ?: return
        if (!seconds.isFinite()) return
        if (byViewer) {
            if (settings.keepsSeekHistory && !state.value.isLive && player.isCurrentMediaItemSeekable) {
                seekHistories.note(video.seekHistoryKey, position, seconds, isScrubbing, SystemClock.elapsedRealtime(), System.currentTimeMillis())
            }
            emit { PlayerEvent.ViewerSeek(it, seconds) }
        }
        pausedAtMs = null
        if (player.mediaItemCount == 0) pendingStart = max(0.0, seconds)
        val end = player.duration.takeIf { it != C.TIME_UNSET }?.div(1000.0) ?: Double.MAX_VALUE
        val switch = if (state.value.isLive && !isScrubbing) video.rewind.switchFor(seconds, end, windowStartUnixMs) else null
        when {
            switch != null -> switchLive(video, switch)
            state.value.isLive && seconds >= end -> goToLive()
            else -> player.seekTo((seconds.coerceIn(0.0, end) * 1000).toLong())
        }
        publish()
    }

    private val windowStartUnixMs: Long?
        get() = player.currentTimeline.takeIf { !it.isEmpty }?.getWindow(player.currentMediaItemIndex, Timeline.Window())
            ?.windowStartTimeMs?.takeIf { it != C.TIME_UNSET }

    /** Goes between a live stream and the recording of its broadcast. */
    private fun switchLive(video: LoadedVideo, switch: TwitchRewind.Switch) {
        video.use(switch.source, isSwitch = true)
        open(video, switch.startSeconds, player.playWhenReady)
    }

    /** Skips forward or, with a negative value, backward. A live stream goes live behind its edge. */
    fun seekBy(seconds: Double) {
        val target = position + seconds
        val duration = state.value.durationSeconds
        // The very end would finish the video, which a skip should not do.
        seekTo(if (duration == null || state.value.isLive) target else target.coerceIn(0.0, max(0.0, duration - END_MARGIN_SECONDS)))
    }

    fun goToLive() {
        val video = video ?: return
        val switch = video.rewind.switchToLive()
        if (switch != null) return switchLive(video, switch)
        pendingStart = null
        player.seekToDefaultPosition()
    }

    /** Seeks that move with the finger may stop at the closest frame that is quick to show. */
    fun setScrubbing(isScrubbing: Boolean) = player.setSeekParameters(if (isScrubbing) SeekParameters.CLOSEST_SYNC else SeekParameters.EXACT)

    /** Shows the next or the previous frame of a paused video. */
    fun stepFrame(forward: Boolean) {
        pause()
        // Unknown for some files, such as downloads.
        val frameRate = player.videoFormat?.frameRate?.takeIf { it > 0 }?.toDouble() ?: video?.legacyFormat?.fps?.takeIf { it > 0 } ?: DEFAULT_FRAME_RATE
        seekTo(position + (if (forward) 1 else -1) / frameRate, byViewer = false)
    }

    /** Shows the last frame again when a video paused there was hidden. */
    private fun redrawEnd() {
        // A seek would take one that has ended out of that state, so that it ends twice and no longer starts over.
        if (player.playWhenReady || player.playbackState == Player.STATE_ENDED) return
        // Media3 leaves out a seek to where it is.
        player.seekTo((player.currentPosition - 1).coerceAtLeast(0))
    }

    /** Goes to another chapter and returns its index, or null when there is none. */
    fun seekToChapter(step: ChapterStep): Int? {
        val chapters = video?.info?.chapters.orEmpty()
        val index = chapterTarget(chapters, position, step) ?: return null
        seekTo(chapters[index].startSeconds)
        return index
    }

    /** Returns to the position before the last jump, or with [forward] undoes that. Null when there is none. */
    fun stepSeekHistory(forward: Boolean): Double? {
        val video = video ?: return null
        val target = seekHistories.step(video.seekHistoryKey, position, forward, SystemClock.elapsedRealtime(), System.currentTimeMillis()) ?: return null
        seekTo(target, byViewer = false)
        emit { PlayerEvent.ViewerSeek(it, target) }
        return target
    }

    /** The viewer picks a place, which is a jump of its own however soon it follows the last seek. */
    fun startJump() = seekHistories.startJump()

    fun forgetSeekHistory() {
        video?.let { forgetSeekHistories(listOf(it.seekHistoryKey)) }
    }

    fun forgetSeekHistories(keys: Collection<String>) {
        seekHistories.forget(keys)
        publish()
    }

    fun forgetIncognitoSeekHistories(tabId: String) {
        seekHistories.forgetIncognito(tabId)
        publish()
    }

    fun clearSeekHistories() {
        seekHistories.clear()
        publish()
    }

    /** Something that [onPosition] waits for. It also ends with the video. */
    fun interface Marker {
        fun remove()
    }

    /** Runs [action] on the main thread when playback reaches a position by itself, once or each time. */
    fun onPosition(seconds: Double, repeats: Boolean = false, action: () -> Unit): Marker {
        val message = player.createMessage { _, _ -> action() }
            .setLooper(application.mainLooper)
            .setPosition((seconds * 1000).toLong())
            .setDeleteAfterDelivery(!repeats)
            .send()
        return Marker { message.cancel() }
    }

    // Quality and tracks

    /** Adapts the quality to the connection with `auto`, or stays at a resolution such as `1080`. */
    fun pickQuality(quality: String) {
        val video = video ?: return
        if (video.format == PlaybackFormat.LEGACY) {
            LegacyFormats.forQuality(video.source.legacyFormats, quality.toIntOrNull() ?: return)?.let(::pickLegacyFormat)
        } else {
            pick(video, quality, if (quality == "auto") QualityChoice.Auto else QualityChoice.Fixed(quality.toIntOrNull() ?: return))
        }
    }

    /** Plays exactly one of the listed streams, also one in another codec. */
    fun pickStream(stream: VideoStream) {
        val quality = stream.quality ?: return
        pick(video ?: return, "$quality", QualityChoice.Exact(stream.id, quality))
    }

    private fun pick(video: LoadedVideo, quality: String, choice: QualityChoice) {
        pickedQualityWhileHidden = isVideoHidden
        this.quality.pick(video, quality, choice)
        engine.selector.reselect()
        emit { PlayerEvent.QualityPicked(it, quality) }
        publish()
    }

    /** Plays another file with audio and video from the same position. */
    fun pickLegacyFormat(format: LegacyFormat) {
        val video = video ?: return
        video.legacyFormat = format
        video.format = PlaybackFormat.LEGACY
        video.ignoresNetworkLimit = true
        LegacyFormats.resolution(video.source.legacyFormats)(format)?.let { resolution ->
            video.quality = "$resolution"
            emit { PlayerEvent.QualityPicked(it, video.quality) }
        }
        open(video, position, player.playWhenReady)
    }

    fun pickAudio(track: AudioStream) {
        val video = video ?: return
        val picked = PickedAudio(track.label, AudioSelectionRules.languageToSave(video.policy.streams.audio, track.language), track.channels, track.isSpatial)
        video.policy.audio = video.policy.audio.copy(picked = picked)
        engine.selector.reselect()
        emit { PlayerEvent.AudioPicked(it, picked) }
        publish()
    }

    /** Shows captions that are part of the stream, or none. Their text arrives in [Player.getCurrentCues]. */
    fun showTextTrack(id: String?) {
        val video = video ?: return
        video.textTrackId = id
        video.policy.textId = id
        engine.selector.reselect()
        publish()
    }

    /**
     * The live captions of a SABR stream while they are collected, also after
     * [replaceSource]. Their times are those of [mediaPosition].
     */
    fun sabrCaptions(format: SabrFormatId): Flow<List<CaptionCue>>? {
        val policy = video?.policy ?: return null
        return channelFlow {
            policy.sabrSource.collectLatest { source -> source?.captions(format) { (mediaPosition * 1000).toLong() }?.collect { send(it) } }
        }
    }

    /** The size of the picture on the screen in pixels, which automatic quality does not exceed. */
    fun setViewport(width: Int, height: Int) {
        engine.viewport = width to height
        video?.let(quality::apply)
    }

    /**
     * Whether the interface shows something else instead of the picture. The
     * video then plays in its lowest quality, unless the viewer picks another one.
     */
    fun setVideoHidden(isHidden: Boolean) {
        if (isVideoHidden == isHidden) return
        isVideoHidden = isHidden
        pickedQualityWhileHidden = false
        onUnseenChanged()
    }

    private fun isUnseen() = background.isOffScreen || isVideoHidden && !pickedQualityWhileHidden

    private fun onUnseenChanged() {
        val video = video ?: return
        val hadVideo = !video.policy.isVideoDisabled
        // What is buffered in the better quality still plays. The lowest one is replaced, but some seconds of it keep playback going.
        quality.apply(video, replacesBuffer = video.policy.video.state.choice == QualityChoice.Lowest && !isUnseen())
        if (hadVideo == video.policy.isVideoDisabled) engine.selector.reselect()
        publish()
    }

    // Speed and sound

    /** [byViewer] is false for speeds that only last a moment, such as while a finger is held on the video. */
    fun setSpeed(speed: Float, byViewer: Boolean = true) {
        player.playbackParameters = PlaybackParameters(speed.coerceIn(0.1f, 16f))
        if (byViewer) emit { PlayerEvent.SpeedPicked(it, speed) }
    }

    fun setVolume(level: Float) {
        volume.set(level, settings)
        onViewerVolume()
    }

    fun setMuted(muted: Boolean) {
        volume.setMuted(muted, settings)
        onViewerVolume()
    }

    private fun onViewerVolume() {
        pauseWhenMuted.setPlayerMuted(volume.isSilent)
        // A slider reports every step, so wait until the viewer settles on a volume.
        volumeReport?.cancel()
        volumeReport = scope.launch {
            delay(VOLUME_REPORT_DELAY_MS)
            reportVolume()
        }
    }

    private fun reportVolume() {
        val pending = volumeReport ?: return
        volumeReport = null
        emit { PlayerEvent.VolumePicked(it, if (volume.isMuted) 0f else volume.volume) }
        pending.cancel()
    }

    /** Phones only have the volume of the device. Set it before the first video. */
    fun setUsesDeviceVolume(usesDeviceVolume: Boolean) {
        volume.usesDeviceVolume = usesDeviceVolume
    }

    /** Silences a part of the video without touching the viewer's volume. */
    fun setSegmentMuted(isMuted: Boolean) {
        volume.isSegmentMuted = isMuted
    }

    /** Raises the volume above that of the video, from 1 to 2. */
    fun setVolumeBoost(boost: Float) {
        engine.output.boost = boost.coerceIn(1f, 2f)
        publish()
    }

    fun setMono(isMono: Boolean) {
        engine.output.isMono = isMono
        publish()
    }

    fun setSkipSilence(skips: Boolean) {
        engine.skipsSilence = skips
        applySkipSilence()
        publish()
    }

    /** A live stream would run out of what it can skip to. */
    private fun applySkipSilence() {
        player.skipSilenceEnabled = engine.skipsSilence && !player.isCurrentMediaItemLive
    }

    private fun applyVolume() {
        player.volume = volume.output
        voiceOver.viewerVolume = if (volume.isMuted) 0f else volume.volume
        publish()
    }

    private fun applyLoudness() {
        val video = video ?: return
        val db = Loudness.ofFormat(video.source.audioFormatLoudnessDb, stateReader.playingAudio(video)?.id) ?: video.source.loudnessDb
        volume.loudnessGain = if (settings.normalizesLoudness) Loudness.gain(db) else 1f
    }

    // Repetition and sleep timer

    /** Repeats the video, or its A-B range when it has a complete one. Turning it off ends both. */
    fun toggleLoop() {
        repeat.toggle()
        publish()
    }

    fun setLooping(loops: Boolean) {
        repeat.setLooping(loops)
        publish()
    }

    /** Sets the part of the video to repeat. An incomplete or invalid range is kept, but does not repeat. */
    fun setAbRange(range: AbRange) {
        repeat.setRange(range)
        publish()
    }

    /** Returns false when the timer cannot start like this, such as for a chapter that is over. */
    fun startSleepTimer(mode: SleepMode): Boolean = sleep.start(mode).also { publish() }

    fun cancelSleepTimer() {
        sleep.cancel()
        publish()
    }

    /** The timer counts down, so read it again every second while a menu shows it. */
    val sleepTimer: SleepTimerState get() = sleep.state

    private fun sleepPlayback() = SleepTimer.Playback(
        video?.videoId.orEmpty(), position, player.playbackParameters.speed,
        isPlaying = player.playWhenReady && player.playbackState != Player.STATE_ENDED && player.playbackState != Player.STATE_IDLE,
    )

    private fun onSleepTimerExpired(seekTo: Double?) {
        player.pause()
        if (seekTo != null) player.seekTo((seekTo * 1000).toLong())
        emit { PlayerEvent.SleepTimerExpired(it) }
        publish()
    }

    /** The video ended on another device, after which the next one follows as usual. */
    internal fun endByCast() {
        val video = video ?: return
        emit { PlayerEvent.Ended(it, bySleepTimer = sleep.takeEndOfVideo(video.videoId)) }
    }

    // Media controls

    /**
     * The stop button, and swiping the paused notification away. The first ends
     * a playing video, the second only the controls: the page keeps its place.
     */
    internal fun stopByControls() {
        val wasPlaying = player.playWhenReady || shownExpected != null
        pauseByControls()
        if (!wasPlaying) PlaybackService.stop(application)
    }

    /** Pauses what the media controls show, which can be a video that still loads. */
    internal fun pauseByControls() {
        val next = shownExpected?.video ?: return pause()
        next.pause()
        stopExpecting(next)
    }

    /** The system ended the service, such as with the app's task. */
    internal fun onServiceEnded() {
        expected.value?.video?.pause()
        stopExpecting()
        if (player.playWhenReady) player.pause()
    }

    /** The service ended without the app asking for it. */
    internal fun onServiceDestroyed() {
        // While the app shows, only Media3 ends the service, never the system. It does so when a request that it sent for the
        // previous service arrives late and starts a new one, even if a video needs that one.
        if (!background.isVisible) onServiceEnded()
        else if (expected.value != null || player.playWhenReady) PlaybackService.start(application)
    }

    /** Android did not allow the playback service in the background. */
    internal fun onServiceRefused() {
        if (background.isVisible) return
        Log.w(TAG, "Android did not allow the playback service in the background")
        val isIntended = player.playWhenReady
        stopExpecting()
        if (!isIntended) return
        player.pause()
        waitsForApp = true
    }

    private fun onAppShown() {
        if (waitsForApp) play()
    }

    internal fun perform(action: MediaAction) {
        val next = shownExpected?.video
        if (next != null) return when (action) {
            MediaAction.PREVIOUS -> next.skip(toNext = false)
            MediaAction.NEXT -> next.skip(toNext = true)
            else -> {}
        }
        when (action) {
            MediaAction.REWIND -> seekBy(-settings.seekBackSeconds)
            MediaAction.FAST_FORWARD -> seekBy(settings.seekForwardSeconds)
            MediaAction.PREVIOUS_CHAPTER -> seekToChapter(ChapterStep.PREVIOUS)
            MediaAction.NEXT_CHAPTER -> seekToChapter(ChapterStep.NEXT)
            MediaAction.ENABLE_LOOP, MediaAction.DISABLE_LOOP -> toggleLoop()
            MediaAction.MARK -> emit { PlayerEvent.MarkerRequested(it) }
            MediaAction.PREVIOUS -> emit { PlayerEvent.SkipRequested(it, toNext = false) }
            MediaAction.NEXT -> emit { PlayerEvent.SkipRequested(it, toNext = true) }
        }
    }

    // Changes from outside

    private fun onSettingsChanged(next: EngineSettings) {
        settings = next
        settingsChanges.value = next
        engine.loadControl.settings = next.buffer
        GoogleVideoHosts.alwaysUseBackup = next.alwaysUsesBackupServer
        player.setHandleAudioBecomingNoisy(next.pausesWithoutHeadphones)
        if (!next.keepsSeekHistory) seekHistories.clear()
        video?.let(quality::apply)
        applyLoudness()
        publish()
    }

    private fun onNetworkChanged(previous: NetworkState, next: NetworkState) {
        // Another connection has another address, which other servers may answer.
        if (next.id != previous.id) GoogleVideoHosts.forgetUnreachable()
        val isNewlyLimited = next.isMetered && !previous.isMetered || next.isRoaming && !previous.isRoaming
        video?.let { if (quality.onNetworkChanged(it, isNewlyLimited)) open(it, position, player.playWhenReady) }
        // Requests that wait for the connection go on by themselves. A player that gave up starts again.
        if (next.isOnline && !previous.isOnline && error?.isConnectionProblem == true) retry()
        publish()
    }

    /** What happens to the streams of a source, which another one can replace before it arrives here. */
    private inner class SourceEvents : PlayerEngine.SourceEvents {
        private fun report(event: (key: String) -> PlayerEvent) {
            scope.launch(Dispatchers.Main) { if (sourceEvents === this@SourceEvents) emit(event) }
        }

        override fun onBackoff(durationMs: Long) {
            val endsAtMs = SystemClock.elapsedRealtime() + durationMs
            scope.launch(Dispatchers.Main) {
                if (sourceEvents !== this@SourceEvents) return@launch
                val backoff = PlayerState.Wait(PlayerState.Wait.Reason.SABR_BACKOFF, durationMs, endsAtMs)
                wait = backoff
                publish()
                delay(durationMs)
                if (wait !== backoff) return@launch
                wait = null
                publish()
            }
        }

        override fun onTwitchAd() = report { PlayerEvent.TwitchAdStarted(it) }
        override fun onReloadRequired(token: String?, mediaWithheld: Boolean) = report { PlayerEvent.SabrReloadRequired(it, token, mediaWithheld) }
        override fun onAttestationPending() = report { PlayerEvent.SabrAttestationPending(it) }
        override fun onAttestationFailed() = report { PlayerEvent.SabrAttestationFailed(it) }
    }

    private inner class Listener : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            if (events.containsAny(Player.EVENT_TRACKS_CHANGED, Player.EVENT_TIMELINE_CHANGED)) {
                applyLoudness()
                applySkipSilence()
            }
            publish()
            if (events.contains(Player.EVENT_TIMELINE_CHANGED)) repeat.update(state.value.durationSeconds.takeIf { !state.value.isLive })
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_READY) onReady()
            if (playbackState == Player.STATE_ENDED) onEnded()
            sleep.update()
            background.update()
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (playWhenReady) pauseWhenMuted.forget() else stopOpening()
            // Only a pause during playback rewinds on resume.
            pausedAtMs = if (playWhenReady || !hasLoaded || player.playbackState == Player.STATE_ENDED) null else pausedAtMs ?: SystemClock.elapsedRealtime()
            sleep.update()
            background.update()
        }

        /** The media controls change it too. */
        override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) = sleep.update()

        override fun onIsPlayingChanged(isPlaying: Boolean) = PlayerPlatform.setPlaybackActive(isPlaying)

        override fun onRenderedFirstFrame() {
            hasFirstFrame = true
            firstFrames++
        }

        override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
            if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION) emit { PlayerEvent.Repeated(it) }
            if (reason == Player.DISCONTINUITY_REASON_SEEK) sleep.onSeeked()
        }

        override fun onDeviceVolumeChanged(volume: Int, muted: Boolean) = pauseWhenMuted.setDeviceMuted(muted || volume == 0)

        override fun onPlayerError(error: PlaybackException) = handle(error)
    }

    private fun onReady() {
        wait = null
        pendingStart = null
        video?.decoderRetries = 0
        if (hasLoaded) return
        hasLoaded = true
        emit { key -> PlayerEvent.Loaded(key, player.duration.takeIf { it != C.TIME_UNSET }?.div(1000.0), undecodedTrack()) }
    }

    /** ExoPlayer plays the rest of the file without telling. */
    private fun undecodedTrack(): String? {
        val tracks = player.currentTracks
        fun isUndecoded(type: Int) = tracks.containsType(type) && !tracks.isTypeSupported(type, true)
        return if (isUndecoded(C.TRACK_TYPE_VIDEO)) "picture" else if (isUndecoded(C.TRACK_TYPE_AUDIO)) "sound" else null
    }

    private fun onEnded() {
        val video = video ?: return
        if (repeat.repeatsAtEnd()) return
        // The viewer went to the end of a paused video, which only offers to play it again.
        if (!player.playWhenReady) return
        emit { PlayerEvent.Ended(it, bySleepTimer = sleep.takeEndOfVideo(video.videoId)) }
    }

    private fun handle(error: PlaybackException) {
        val video = video ?: return
        if (PlayerError.isBehindLiveWindow(error)) {
            player.seekToDefaultPosition()
            player.prepare()
            return
        }
        // The core is getting a new session, so the end of this one is no failure.
        if (PlayerError.isReplaced(error)) return
        if (usesOtherCodec(video, error)) return
        val problem = PlayerError.of(error, position)
        Log.w(TAG, "Playback failed: ${problem.label} ${problem.message}", error)
        if (problem.isConnectionProblem && !engine.network.state.value.isOnline) {
            // It goes on by itself once there is a connection again.
            this.error = problem
            publish()
            return
        }
        fail(problem)
    }

    /** Leaves out a format whose decoder fails on this device, so that the next codec takes over at the same position. */
    private fun usesOtherCodec(video: LoadedVideo, error: PlaybackException): Boolean {
        if (video.decoderRetries >= MAX_DECODER_RETRIES) return false
        val streams = video.policy.streams
        when (PlayerError.failedDecoder(error)) {
            C.TRACK_TYPE_VIDEO -> {
                val id = VideoFormats.idOf(player.videoFormat ?: return false)
                val failed = streams.video.firstOrNull { it.id == id } ?: return false
                val disabled = video.policy.video.state.disabledFormats + streams.video.filter { it.codecFamily == failed.codecFamily }.map(VideoStream::id)
                if (streams.video.all { it.id in disabled }) return false
                video.policy.video.update { it.copy(disabledFormats = disabled, pick = it.pick + 1) }
            }
            C.TRACK_TYPE_AUDIO -> {
                val disabled = video.policy.disabledAudioFormats + (player.audioFormat?.id ?: return false)
                if (streams.audio.all { it.id in disabled }) return false
                video.policy.disabledAudioFormats = disabled
            }
            else -> return false
        }
        Log.w(TAG, "A decoder failed, trying another codec", error)
        video.decoderRetries++
        player.prepare()
        return true
    }

    private fun fail(problem: PlayerError) {
        error = problem
        wait = null
        stopOpening()
        publish()
        emit { PlayerEvent.Failed(it, problem) }
    }

    /** Reports something about the current video. */
    private fun emit(event: (key: String) -> PlayerEvent) {
        mutableEvents.tryEmit(event(video?.key ?: return))
    }

    private fun publish() {
        val next = stateReader.read(video, PlayerStateReader.Progress(hasLoaded, hasFirstFrame, wait, error, isUnseen()))
        mutableState.value = next
        mediaActions.value = shownExpected?.takeIf { it.video != null }?.let { stateReader.skips(it.info) } ?: stateReader.actions(next, settings.takesNotes && video?.videoId?.startsWith(LOCAL_FILE_PREFIX) != true)
    }

    companion object {
        private const val TAG = "OpenTubeXPlayer"
        private const val END_MARGIN_SECONDS = 0.1
        private const val VOLUME_REPORT_DELAY_MS = 500L
        private const val MAX_DECODER_RETRIES = 3
        private const val DEFAULT_FRAME_RATE = 30.0
        /** As long as the WebView interface holds its service, see SERVICE_HOLD_MS in tabs/TabMediaCoordinator.js. */
        private const val MAX_LOADING_MS = 120_000L

        @SuppressLint("StaticFieldLeak") // Holds the application only.
        private var instance: PlayerController? = null

        /** The player of the process, created with the first call. */
        @MainThread
        fun get(context: Context): PlayerController =
            instance ?: PlayerController(context.applicationContext as Application).also { instance = it }
    }
}
