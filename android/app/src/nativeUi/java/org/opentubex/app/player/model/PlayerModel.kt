package org.opentubex.app.player.model

import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.items.Effects
import org.opentubex.app.model.ShareInput
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.captions.CaptionController
import org.opentubex.app.player.controls.ControlsState
import org.opentubex.app.player.controls.Seeking
import org.opentubex.app.player.controls.ValuePopup
import org.opentubex.app.player.engine.MediaInfo
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.audio.VoiceOver
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.menu.abProblemName
import org.opentubex.app.player.sponsorblock.SegmentInfo
import org.opentubex.app.player.sponsorblock.SegmentPlayback
import org.opentubex.app.player.sponsorblock.SegmentSubmission
import org.opentubex.app.player.sponsorblock.SponsorBlockPlayer
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.stage.ShortsFeed
import org.opentubex.app.player.stage.VrCamera
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays

/**
 * Everything the player interface shows about the video of one page. It follows
 * the core for as long as the page is open, as the video also goes on while no
 * page shows it.
 */
@Stable
class PlayerModel internal constructor(val handle: WatchHandle, private val scope: CoroutineScope) {
    val controller: PlayerController get() = WatchSessions.player
    /** Whether the video of this page is the one in the player. */
    val isCurrent: Boolean get() = WatchSessions.current === handle
    /** The page is on to its next video, while the player still has the one before. */
    fun isBehind(state: PlayerState): Boolean = agreedVideo != null && agreedVideo == state.videoId && page.videoId.isNotEmpty() && state.videoId != page.videoId
    /** The video that both the page and the player last had. They can name media of other sites differently, and never agree. */
    private var agreedVideo: String? by mutableStateOf(null)
    private fun compareVideos() {
        if (isCurrent && page.videoId == controller.state.value.videoId) agreedVideo = page.videoId
    }

    var page: PlayerPage by mutableStateOf(PlayerPage())
        private set
    var media: MediaExtras by mutableStateOf(MediaExtras())
        private set
    var video: VideoDetails by mutableStateOf(VideoDetails())
        private set
    var offers: PageOffers by mutableStateOf(PageOffers())
        private set
    var voiceOver: VoiceOverState by mutableStateOf(VoiceOverState())
        private set
    var options: TabOptions by mutableStateOf(TabOptions())
        private set
    /** Raises the volume of the tab's videos or of the channel's, from 1 to 2. */
    var volumeBoost: Float by mutableFloatStateOf(1f)
        private set
    var notes: List<NoteMark> by mutableStateOf(emptyList())
        private set
    var sponsorBlockSubmission: SegmentSubmission by mutableStateOf(SegmentSubmission())
        private set
    var sponsorBlockInfo: SegmentInfo by mutableStateOf(SegmentInfo())
        private set
    /** The speed that is saved for the channel, null without one. */
    var channelSpeed: Double? by mutableStateOf(null)
        private set

    val captions = CaptionController(scope, { controller.takeIf { isCurrent } }) { isOn, byViewer ->
        WatchSessions.report(handle, "subtitles", buildJsonObject {
            put("enabled", isOn)
            put("userSet", byViewer)
        })
    }
    /** The time that the [captions] count in. */
    val captionPosition: Double get() = if (captions.usesMediaTime) controller.mediaPosition else controller.position
    val sponsorBlock = SponsorBlockPlayer(::controller, onViewerSeek = { endsHere = false })
    val controls = ControlsState()
    val seeking = Seeking(this)
    val popup = ValuePopup()
    val shortsFeed = ShortsFeed(this)

    /** The chapter that repeats, null without one. */
    var loopedChapter: Int? by mutableStateOf(null)
        private set
    /** How often the video, or a part of it, has started again. */
    var repeats: Int by mutableIntStateOf(0)
        internal set
    var secondsRepeated: Double by mutableStateOf(0.0)
        internal set
    /** The page wants the end of the video to show, such as after a canceled countdown. */
    var endsHere: Boolean by mutableStateOf(false)
        internal set
    /** The creator's cards on the picture, which the viewer can hide. */
    var showsAnnotations: Boolean by mutableStateOf(true)
    /** For how long the video has shown that it has a paid promotion. */
    internal var promotionMs: Long by mutableLongStateOf(0L)
    var showsStats: Boolean by mutableStateOf(false)
    /** Where a zoomed picture is, from -1 to 1 in both directions. */
    internal var zoomOffset: Offset by mutableStateOf(Offset.Zero)

    val vrCamera = VrCamera()
    /** Shows a panorama once for each eye. */
    var isVrStereoscopic: Boolean by mutableStateOf(false)

    val chapters: List<VideoDetails.Item> get() = video.chapters.items.takeIf { offers.panels.chapters || it.isNotEmpty() }.orEmpty()
    val isShorts: Boolean get() = page.shortsPlayer

    /** Only sound plays, so there is no picture to show, capture or pop out. */
    fun isAudioOnly(state: PlayerState): Boolean = state.format == PlaybackFormat.AUDIO || state.source?.isAudioFile == true || state.source?.audioOnly == true
    /** The artwork takes the place of the video. */
    fun showsArtwork(state: PlayerState): Boolean = isAudioOnly(state) || page.isMusicTrack
    fun isVr(state: PlayerState): Boolean = state.source?.vrProjection != null && !isAudioOnly(state)

    /** What the core last said, which it does not repeat when the page gets the player back. */
    private var segments = SegmentPlayback()
    private var following: Job? = null
    private var speedIsPicked = false
    private var hasForcedSpeed = false
    private var hasExplainedSpeed = false
    /** The Music Mode that the speed was last chosen for. */
    private var speedMusicMode = false

    internal fun start() {
        if (following?.isActive == true) return
        following = scope.launch {
            launch { follow<PlayerPage>("${handle.area}.player") { if (it.videoId != page.videoId) promotionMs = 0; page = it; compareVideos(); loopShort(); publish() } }
            launch { follow<MediaExtras>("${handle.area}.media") { media = it; if (isCurrent) captions.setMedia(it) } }
            launch { follow<VideoDetails>("${handle.area}.video") { video = it; publish() } }
            launch { follow<PageOffers>("${handle.area}.state") { offers = it } }
            launch { follow<Float>("${handle.area}.volumeBoost") { volumeBoost = it; if (isCurrent) controller.setVolumeBoost(it) } }
            // The loop button and the media controls turn it off too.
            launch { controller.state.map { it.abRange.isEnabled }.distinctUntilChanged().collect { if (!it && isCurrent) forgetLoopedChapter() } }
            launch { controller.state.map { it.isPlaying }.distinctUntilChanged().collect { if (it) useNormalSpeedForMusic() } }
            if (handle.area == "watch") {
                launch { follow<SegmentPlayback>("sponsorblock.playback") { segments = it; applySegments() } }
                launch { follow<SegmentSubmission>("sponsorblock.submission") { sponsorBlockSubmission = it } }
                launch { follow<SegmentInfo>("sponsorblock.info") { sponsorBlockInfo = it } }
                launch { follow<VoiceOverState>("watch.voiceOver") { voiceOver = it; if (isCurrent) applyVoiceOver() } }
                launch { controller.voiceOver.state.collect { if (isCurrent && it == VoiceOver.State.FAILED) handle.action("voiceOverFailed") } }
            }
            launch {
                snapshot { page.videoId }.collectLatest { videoId ->
                    if (videoId.isEmpty()) return@collectLatest
                    coroutineScope {
                        launch { Core.slice<OptionsInput, TabOptions>("player.options", OptionsInput(handle.tabId, videoId)).collect { options = it; if (isCurrent) applyOptions() } }
                        launch { Core.slice<NotesInput, List<NoteMark>>("notes.ofVideo", NotesInput(videoId, page.externalUrl)).collect { notes = it } }
                    }
                }
            }
            launch {
                snapshot { page.channelId }.collectLatest { channelId ->
                    channelSpeed = null
                    if (channelId.isNotEmpty()) Core.decode<JsonPrimitive>(Core.sliceRaw("player.channelSpeed", buildJsonObject { put("channelId", channelId) })).collect { channelSpeed = if (it is JsonNull) null else it.content.toDoubleOrNull() }
                }
            }
        }
    }

    internal fun stop() {
        following?.cancel()
        following = null
        // Live captions would go on with the player and keep the closed page.
        captions.reset()
    }

    private fun <Value> snapshot(read: () -> Value) = androidx.compose.runtime.snapshotFlow(read).distinctUntilChanged()

    /** A slice of the page. It is null while the page loads, which keeps what showed before. */
    private suspend inline fun <reified Value : Any> follow(name: String, crossinline onValue: (Value) -> Unit) {
        handle.session.collectLatest { id ->
            if (id == null) return@collectLatest
            Core.decode<Value?>(Core.sliceRaw(name, buildJsonObject { put("sessionId", id) })).collect { value -> if (value != null) onValue(value) }
        }
    }

    // The player

    /** Another video of this page is about to play. [keepsSpeed] is true when it goes on at the speed that the viewer left. */
    internal fun onLoading(keepsSpeed: Boolean) {
        captions.reset()
        captions.setMedia(media.takeIf { it.videoId == page.videoId && it.videoId == controller.state.value.videoId } ?: MediaExtras())
        sponsorBlock.reset()
        seeking.reset()
        loopedChapter = null
        repeats = 0
        secondsRepeated = 0.0
        endsHere = false
        zoomOffset = Offset.Zero
        vrCamera.reset()
        speedIsPicked = keepsSpeed
        hasForcedSpeed = false
        hasExplainedSpeed = false
        speedMusicMode = options.musicMode
        controls.onVideoChanged()
        agreedVideo = null
        compareVideos()
        loopsFor = null
        loopShort()
        applyOptions()
        applyVoiceOver()
        applySegments()
        publish()
    }

    /** This page has the player again, with what the core still says about its video. */
    internal fun resume() = captions.setMedia(media)

    /** Another player goes on with the repeated part, which was this chapter. */
    internal fun keepLoopedChapter(index: Int?) {
        if (index == null) return
        loopedChapter = index
        reportLoopedChapter()
    }

    /** The Short that [loopShort] has set up. The viewer may turn its loop off after that. */
    private var loopsFor: Pair<String, Boolean>? = null

    private fun loopShort() {
        val wanted = page.videoId to page.loops
        if (!isCurrent || !page.shortsPlayer || wanted == loopsFor || controller.state.value.videoId != page.videoId) return
        loopsFor = wanted
        controller.setLooping(page.loops)
    }

    /** What the media controls show about the video of the page. */
    internal val info: MediaInfo
        get() = MediaInfo(
            title = page.title,
            artist = page.artist ?: page.channelName,
            artworkUrl = page.thumbnail,
            chapters = video.takeIf { it.videoId == page.videoId }?.chapterMarks.orEmpty(),
            hasPrevious = page.canSkipPrevious,
            hasNext = page.canSkipNext,
        )

    private fun publish() {
        // Until the page knows its title, the one of the link that opened it shows.
        if (page.title.isNotEmpty()) {
            controller.updateExpected(handle.coming, info)
            if (isCurrent) controller.updateInfo(info)
        }
        if (isCurrent) useNormalSpeedForMusic()
    }

    private fun applyOptions() {
        controller.setVolumeBoost(volumeBoost)
        controller.setMono(options.mono)
        controller.setSkipSilence(options.skipSilence)
        if (options.musicMode != speedMusicMode) {
            // Turning it on or off starts over with the speed that then applies.
            speedMusicMode = options.musicMode
            speedIsPicked = false
            hasForcedSpeed = false
            if (!options.musicMode) controller.setSpeed(usualSpeed, byViewer = false)
        }
        useNormalSpeedForMusic()
    }

    fun changeVolumeBoost(boost: Float) {
        // Shown at once. The core sends the same value back.
        volumeBoost = boost
        controller.setVolumeBoost(boost)
        handle.action("setVolumeBoost", buildJsonObject { put("value", boost) })
    }

    private fun applySegments() {
        // The player can still have the video before, or the core not know the next one yet.
        if (!isCurrent || segments.videoId != controller.state.value.videoId) return
        sponsorBlock.setPlayback(segments, controller.position)
        useNormalSpeedForMusic()
    }

    private fun applyVoiceOver() {
        val player = controller.voiceOver
        val url = voiceOver.url
        if (url == null) player.clear()
        else {
            player.voiceVolume = voiceOver.volume
            player.originalVolume = voiceOver.originalVolume
            player.setTrack(url, voiceOver.enabled)
        }
    }

    /** What videos of the channel start with. */
    private val usualSpeed: Float get() = channelSpeed?.toFloat() ?: Settings.get("defaultPlayback", 1f)

    /** The page can still be about the video before. */
    private val isMusic: Boolean get() = page.isMusic && page.videoId == controller.state.value.videoId || sponsorBlock.playback.hasNonMusic

    /** What a reset of the speed returns to, see getResetPlaybackRate in usePlayerPlaybackRate.js. */
    internal val resetSpeed: Float get() {
        if (isMusic || options.musicMode || controller.state.value.isLive) return 1f
        val savesByChannel = Settings.get("enableChannelSettings", true) && Settings.get("autoUpdateChannelPlaybackSpeeds", false)
        return if (Settings.get("rememberPlaybackSpeed", false) && !savesByChannel) 1f else Settings.get("defaultPlayback", 1f)
    }

    /**
     * Music, live streams and Music Mode play at normal speed, unless the viewer picks another one, see
     * usePlaybackRate.js. The core starts them that way when it knows them, but a page can learn that later.
     */
    internal fun useNormalSpeedForMusic() {
        if (!isCurrent || speedIsPicked || seeking.isHoldingSpeed) return
        val state = controller.state.value
        if (!isMusic && !options.musicMode && !state.isLive) return
        if (!hasForcedSpeed) {
            hasForcedSpeed = true
            if (state.speed != 1f) controller.setSpeed(1f, byViewer = false)
        }
        if (!isMusic || hasExplainedSpeed || !state.isPlaying || abs(usualSpeed - 1f) < 0.01f) return
        hasExplainedSpeed = true
        ShellOverlays.toast(Toast(t("Video.Player.MusicPlaybackRateOverride"), "gauge"))
    }

    fun pickSpeed(speed: Float) {
        speedIsPicked = true
        controller.setSpeed(speed)
    }

    /** Changes how the videos of this tab play, until it closes. */
    fun setOption(name: String, value: JsonPrimitive) {
        val input = buildJsonObject {
            put("tabId", handle.tabId)
            put("videoId", page.videoId)
            put("option", name)
            put("value", value)
        }
        Core.launch("player.setOption", input) { Effects.report(it) }
        // Shown at once. The core sends the same value back.
        options = Core.json.decodeFromJsonElement(JsonObject((Core.json.encodeToJsonElement(TabOptions.serializer(), options) as JsonObject) + (name to value)))
        if (isCurrent) applyOptions()
    }

    fun setOption(name: String, value: Boolean) = setOption(name, JsonPrimitive(value))
    fun setOption(name: String, value: Number) = setOption(name, JsonPrimitive(value))

    // Chapters

    val currentChapter: Int by derivedStateOf { chapters.indexOfLast { it.startSeconds <= seeking.position + 0.001 } }

    /** Shows the list of chapters, beside a fullscreen video or on the page. */
    fun openChapters() {
        controls.closeMenu()
        if (PlayerStage.fullscreen.isActive) PlayerStage.docks.toggle("chapters", PlayerStage.isPortrait)
        else if (PlayerStage.isPhone) handle.action("openPanel", buildJsonObject { put("panel", if (offers.panels.open == "chapters") null else "chapters") })
        else handle.action("togglePanel", buildJsonObject { put("panel", "chapters") })
    }

    /** Repeats a chapter, or ends that. */
    fun toggleChapterLoop(index: Int) {
        val chapter = chapters.getOrNull(index) ?: return
        val starts = loopedChapter != index
        if (starts) {
            val duration = controller.state.value.takeIf { !it.isLive }?.durationSeconds ?: return
            val listedEnd = chapter.endSeconds?.takeIf { it > chapter.startSeconds } ?: chapters.getOrNull(index + 1)?.startSeconds ?: duration
            // The page can list a length that is a little longer than the media.
            val end = minOf(listedEnd, duration)
            if (end <= chapter.startSeconds) return
            controller.setAbRange(AbRange(chapter.startSeconds, end, isEnabled = true))
            if (controller.position < chapter.startSeconds || controller.position >= end) controller.seekTo(chapter.startSeconds)
        } else controller.setAbRange(AbRange())
        loopedChapter = index.takeIf { starts }
        reportLoopedChapter()
        ShellOverlays.toast(Toast(if (starts) t("Chapters.Looping Chapter", "chapter" to chapter.title) else t("Chapters.Chapter Loop Stopped"), "retweet"))
    }

    /** The viewer changed the repeated part, which then no longer is the chapter. */
    fun setAbRange(range: AbRange) {
        controller.setAbRange(range)
        forgetLoopedChapter()
    }

    private fun forgetLoopedChapter() {
        if (loopedChapter == null) return
        loopedChapter = null
        reportLoopedChapter()
    }

    /** Sets an end of the repeated part to where the video is, and says so, or why it cannot be there. */
    fun setAbPoint(isStart: Boolean) {
        val state = controller.state.value
        val position = controller.position
        val duration = state.durationSeconds ?: 0.0
        val next = if (isStart) state.abRange.copy(start = position) else state.abRange.copy(end = position)
        val problem = next.problem(duration)
        if (problem != null) return popup.show(abProblemName(problem), "player:abRepeat")
        setAbRange(next.copy(isEnabled = next.isComplete(duration) && (state.abRange.isEnabled || !state.abRange.isComplete(duration))))
        popup.showAbPoint(isStart, position)
    }

    private fun reportLoopedChapter() = WatchSessions.report(handle, "loopedChapter", buildJsonObject { put("index", loopedChapter) })

    // Notes

    /** Notes link to moments, also from other devices, while live streams move on and local files have no link. */
    fun takesNotes(state: PlayerState) = Settings.get("enableTimestampNotes", false) && !state.isLive && !page.isLocalFile

    /** Names the video for the notes of the core. */
    internal fun noteVideo() = buildJsonObject {
        put("videoId", if (page.isExternal) "" else page.videoId)
        put("externalUrl", page.externalUrl)
        put("title", page.title)
        put("channelName", page.channelName)
        page.thumbnail?.let { put("thumbnail", it) }
    }

    internal fun shareInput() = if (page.isExternal) ShareInput(externalUrl = page.externalUrl) else ShareInput(id = page.videoId)

    /** Media of other sites is only saved from its page. */
    internal val canAddToPlaylist: Boolean get() = !page.isExternal && offers.action("addToPlaylist") != null

    @Serializable private class OptionsInput(val tabId: String, val videoId: String)
    @Serializable private class NotesInput(val videoId: String, val externalUrl: String)
}
