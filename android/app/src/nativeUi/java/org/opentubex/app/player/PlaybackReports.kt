package org.opentubex.app.player

import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.PlayerEvent
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.PlayerState.Phase
import org.opentubex.app.player.engine.tracks.AudioSelectionRules
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.tabs.TabStore

/** Tells a page of the core what the player does, in the words of src/nativeCore/watch/player.js. Main thread only. */
internal class PlaybackReports(private val scope: CoroutineScope, private val controller: PlayerController, private val isAppVisible: StateFlow<Boolean>) {
    private var positions: Job? = null
    private var lastPhase = Phase.IDLE
    private var wasPlaying = false
    private var wasIntended = false
    private var wasAdjustable: Boolean? = null
    private var lastQuality: String? = null
    private var lastSpeed: Float? = null
    /** Null for a video in one language only, unlike before its first report. */
    private var lastAudioLanguage: String? = ""
    private var lastPlace: PlayerStage.Place? = null

    /** Reports the position of a player while it plays. */
    fun start(handle: WatchHandle, playerId: Int) {
        positions?.cancel()
        lastPhase = Phase.IDLE
        wasPlaying = false
        wasIntended = false
        wasAdjustable = null
        lastQuality = null
        lastSpeed = null
        lastAudioLanguage = ""
        this.playerId = playerId
        positions = scope.launch {
            var sinceReportMs = 0f
            var last: Job? = null
            while (isActive) {
                delay(INTERVAL_MS)
                if (!isAppVisible.value && !controller.state.value.isPlaying) awaitPlayingOrVisible()
                val state = controller.state.value
                handle.model.sponsorBlock.update(controller.position, state.isPlaying)
                if (!state.isPlaying) continue
                if (state.isLooping || state.abRange.isEnabled) handle.model.secondsRepeated += INTERVAL_MS / 1000.0
                sinceReportMs += INTERVAL_MS * maxOf(1f, state.speed)
                if (!isAppVisible.value && sinceReportMs < HIDDEN_INTERVAL_MS && !isRepeatingSoon(state)) continue
                // A core that falls behind needs the latest position, not each one before it.
                if (last?.isActive == true) continue
                last = report(handle, playerId, "timeupdate")
                sinceReportMs = 0f
            }
        }
    }

    /** A Short that repeats counts as watched once the core hears of a position right before its end. */
    private fun isRepeatingSoon(state: PlayerState) = state.isLooping && state.durationSeconds?.let { controller.position > it - 1 } == true

    private suspend fun awaitPlayingOrVisible() {
        combine(controller.state, isAppVisible) { state, isVisible -> state.isPlaying || isVisible }.first { it }
    }

    private var playerId = 0

    fun stop() {
        positions?.cancel()
        positions = null
        showPlaying(null)
    }

    /** The tab that is marked as playing, null without one. */
    private var playingTab: String? = null

    private fun showPlaying(tabId: String?) {
        if (tabId == playingTab) return
        playingTab?.let { TabStore.setPlaying(it, false) }
        tabId?.let { TabStore.setPlaying(it, true) }
        playingTab = tabId
    }

    fun onState(handle: WatchHandle, state: PlayerState) {
        if (state.key == null || !state.key.endsWith("/$playerId")) return
        val isIntended = state.isPlaybackIntended && state.phase != Phase.ENDED
        when {
            isIntended && !wasIntended -> report(handle, playerId, "play")
            !isIntended && wasIntended && state.phase != Phase.ENDED -> report(handle, playerId, "pause")
        }
        if (state.isPlaying && !wasPlaying) report(handle, playerId, "playing")
        else if (state.phase != lastPhase || PlayerStage.place != lastPlace) report(handle, playerId, "state")
        showPlaying(handle.tabId.takeIf { state.isPlaying })
        if (state.phase != Phase.LOADING) reportChoices(handle, state)
        handle.model.captions.setStream(controller.state.value)
        lastPhase = state.phase
        wasPlaying = state.isPlaying
        wasIntended = isIntended
        lastPlace = PlayerStage.place
    }

    /** What plays, also when the viewer did not choose it. */
    private fun reportChoices(handle: WatchHandle, state: PlayerState) {
        val isAdjustable = !state.isLive || state.isSeekable
        if (isAdjustable != wasAdjustable) {
            wasAdjustable = isAdjustable
            report(handle, playerId, "rateAdjustable", buildJsonObject { put("value", isAdjustable) })
        }
        if (state.speed != lastSpeed && !handle.model.seeking.isHoldingSpeed) {
            lastSpeed = state.speed
            report(handle, playerId, "rate", buildJsonObject { put("value", state.speed) })
        }
        val quality = if (state.quality.isAuto) "auto" else state.quality.current?.quality?.toString()
        if (quality != null && quality != lastQuality && !state.isVideoUnseen) {
            lastQuality = quality
            report(handle, playerId, "quality", buildJsonObject { put("value", quality) })
        }
        val audioLanguage = AudioSelectionRules.languageToSave(state.audioTracks, state.audioTrack?.language)
        if (audioLanguage != lastAudioLanguage) {
            lastAudioLanguage = audioLanguage
            report(handle, playerId, "audioTrack", buildJsonObject { put("language", audioLanguage) })
        }
    }

    fun onEvent(handle: WatchHandle, playerId: Int, event: PlayerEvent) = when (event) {
        is PlayerEvent.Loaded -> report(handle, playerId, "loaded", buildJsonObject {
            put("duration", event.durationSeconds)
            put("width", controller.state.value.video?.width)
            put("height", controller.state.value.video?.height)
            put("undecodedTrack", event.undecodedTrack)
        })
        is PlayerEvent.Ended -> report(handle, playerId, "ended", buildJsonObject { put("sleepTimer", event.bySleepTimer) })
        is PlayerEvent.Repeated -> report(handle, playerId, "seeking")
        is PlayerEvent.ViewerSeek -> {
            val position = buildJsonObject { put("position", event.seconds) }
            report(handle, playerId, "seeking", position)
            report(handle, playerId, "viewerSeek", position)
        }
        is PlayerEvent.SpeedPicked -> {
            lastSpeed = event.speed
            report(handle, playerId, "rate", picked { put("value", event.speed) })
        }
        is PlayerEvent.QualityPicked -> {
            lastQuality = event.quality
            report(handle, playerId, "quality", picked { put("value", event.quality) })
        }
        is PlayerEvent.AudioPicked -> report(handle, playerId, "audioTrack", picked { put("language", event.audio.language); put("label", event.audio.label) })
        is PlayerEvent.VolumePicked -> report(handle, playerId, "volume", picked { put("value", event.volume) })
        is PlayerEvent.Failed -> report(handle, playerId, "error", buildJsonObject {
            put("code", event.error.code.shakaCode)
            put("httpStatus", event.error.httpStatus)
            put("url", event.error.url)
            put("message", event.error.message)
        })
        is PlayerEvent.SabrReloadRequired -> report(handle, playerId, "sabrReload", buildJsonObject {
            put("reloadPlaybackContext", event.token)
            put("mediaWithheld", event.mediaWithheld)
            handoff(handle).forEach { (name, value) -> put(name, value) }
        })
        is PlayerEvent.SabrAttestationFailed -> report(handle, playerId, "sabrAttestationFailed", handoff(handle))
        is PlayerEvent.TwitchAdStarted -> report(handle, playerId, "twitchAd")
        else -> {}
    }

    private inline fun picked(value: JsonObjectBuilder.() -> Unit) = buildJsonObject {
        value()
        put("userSet", true)
    }

    /** What a player that replaces this one should start with. */
    private fun handoff(handle: WatchHandle) = buildJsonObject {
        val state = controller.state.value
        put("playbackRate", state.speed)
        put("captionIndex", handle.model.captions.handoffIndex)
        val quality = controller.save()?.quality
        if (quality != null) put("videoQuality", quality)
    }

    /** Tells the page of a new core that its video has played before, also when another one has the player. */
    fun reportRestored(handle: WatchHandle, playerId: Int) = send(handle, playerId, "restored", null, null)

    /** Sent at once, as a pause must not overtake the position before it. */
    fun report(handle: WatchHandle, playerId: Int, name: String, data: JsonObject? = null): Job? {
        if (name == "play" || name == "playing") handle.hasPlayed = true
        val state = controller.state.value
        val range = handle.model.seeking.range(state)
        val snapshot = buildJsonObject {
            put("position", controller.position)
            put("duration", state.durationSeconds)
            put("seekStart", range.start)
            put("seekEnd", range.endInclusive.takeIf { it > range.start })
            put("paused", !state.isPlaying && !state.isPlaybackIntended || state.phase == Phase.ENDED)
            put("intended", state.isPlaybackIntended && state.phase != Phase.ENDED)
            put("buffering", state.isBuffering)
            put("ended", state.phase == Phase.ENDED)
            put("repeating", state.isLooping || state.abRange.isEnabled)
            put("rate", state.speed)
            put("muted", state.sound.isMuted)
            put("pictureInPicture", PlayerStage.place == PlayerStage.Place.PictureInPicture)
            put("outsideTab", PlayerStage.place == PlayerStage.Place.PictureInPicture || PlayerStage.place == PlayerStage.Place.Mini)
            put("sabrUrl", state.source?.sabrData?.url)
            put("handoff", handoff(handle))
        }
        return send(handle, playerId, name, data, snapshot)
    }

    private fun send(handle: WatchHandle, playerId: Int, name: String, data: JsonObject?, state: JsonObject?): Job? {
        val sessionId = handle.session.value ?: return null
        val input = buildJsonObject {
            put("sessionId", sessionId)
            put("playerId", playerId)
            put("name", name)
            put("data", data ?: JsonNull)
            put("state", state ?: JsonNull)
        }
        return Core.scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                Core.callRaw("${handle.area}.playerEvent", input)
            } catch (error: CoreException) {
                Log.w("WatchSessions", "$name was not reported: ${error.message}")
            }
        }
    }

    private companion object {
        const val INTERVAL_MS = 250L
        /**
         * Nothing shows the position of a hidden app. The core counts steps of
         * up to two seconds of video as played, see MAX_PLAYBACK_TICK_SECONDS.
         */
        const val HIDDEN_INTERVAL_MS = 1000L
    }
}
