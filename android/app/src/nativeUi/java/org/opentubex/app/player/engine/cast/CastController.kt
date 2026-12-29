package org.opentubex.app.player.engine.cast

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import androidx.annotation.MainThread
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.source.LegacyFormat

/** The protocols of the setting `castProtocols`. */
@Serializable
enum class CastProtocol {
    @SerialName("googleCast") GOOGLE_CAST,
    @SerialName("fcast") FCAST,
    @SerialName("dlna") DLNA,
}

@Serializable
data class CastDevice(val id: String, val name: String, val protocol: CastProtocol)

@Serializable
data class CastCaption(val url: String, val label: String, val language: String, val mimeType: String)

/** What the device reports about the video. DLNA devices report nothing. */
@Serializable
data class CastStatus(
    val currentTime: Double = 0.0,
    val duration: Double = 0.0,
    val paused: Boolean = false,
    val buffering: Boolean = false,
    val ended: Boolean = false,
    val volume: Double = 1.0,
    val muted: Boolean = false,
    /** Counts from one, as captions that a device can show are numbered. Empty while they are off. */
    val activeTrackIds: List<Int> = emptyList(),
    val playbackRate: Double = 1.0,
)

data class CastState(
    val devices: List<CastDevice> = emptyList(),
    val isDiscovering: Boolean = false,
    /** What the start of a session waits for, null once it plays. */
    val stage: Stage? = null,
    /** The device that [stage] is about. */
    val starting: CastDevice? = null,
    val session: Session? = null,
    /** Whether a command is on its way, during which there can be no other. */
    val isBusy: Boolean = false,
) {
    enum class Stage { PREPARING, CONNECTING, LAUNCHING, LOADING }

    data class Session(
        val castId: String,
        val device: CastDevice,
        /** The name the device gives itself. */
        val deviceName: String,
        val isLive: Boolean,
        /** Null for DLNA, which is only started and stopped from here. */
        val status: CastStatus?,
        val captions: List<Caption> = emptyList(),
    )

    @Serializable
    data class Caption(val label: String, val language: String)

    val isCasting get() = session != null
}

/** What the core needs to find a stream that other devices can play. */
class CastRequest(
    /** Null for external media. */
    val videoId: String?,
    val title: String,
    val captions: List<CastCaption> = emptyList(),
    /** The address of the captions that show right now. */
    val activeCaptionUrl: String? = null,
    val isIncognito: Boolean = false,
)

/**
 * Plays the current video on another device. The core runs the session, as it
 * also rewrites the manifests that the device asks for. The video of the app
 * waits meanwhile, and goes on where the device stopped.
 */
@MainThread
class CastController private constructor(private val controller: PlayerController) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mutableState = MutableStateFlow(CastState())
    val state: StateFlow<CastState> = mutableState.asStateFlow()

    /** The last failure as a text for the viewer, until [dismissError]. */
    private val mutableError = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = mutableError.asStateFlow()

    /**
     * Gets a session that starts, every change of its status, and its end before the app plays the
     * video again: the page pauses what plays during a session.
     */
    var onSession: (session: CastState.Session, isActive: Boolean) -> Unit = { _, _ -> }

    private var polling: Job? = null
    /** When [CastStatus.currentTime] was read, as it only arrives every second. */
    private var statusAtMs = 0L
    private var videoKey: String? = null

    init {
        scope.launch {
            controller.state.map { it.key }.distinctUntilChanged().collect { key ->
                // The device does not go on with a video that the page left.
                if (state.value.session != null && key != videoKey) stop(resumes = false)
            }
        }
        scope.launch {
            CoreTransport.events.filter { it.name == "cast.progress" }.collect { event ->
                val stage = Core.json.decodeFromJsonElement<Progress>(event.data).stage
                if (mutableState.value.stage != null) mutableState.update { it.copy(stage = CastState.Stage.entries.firstOrNull { entry -> entry.name.equals(stage, true) } ?: it.stage) }
            }
        }
    }

    /** Where the video is on the device, in seconds. */
    val position: Double
        get() {
            val status = state.value.session?.status ?: return controller.position
            if (status.paused || status.buffering) return status.currentTime
            val now = status.currentTime + (SystemClock.elapsedRealtime() - statusAtMs) / 1000.0 * status.playbackRate
            return if (status.duration > 0) now.coerceAtMost(status.duration) else now
        }

    fun dismissError() {
        mutableError.value = null
    }

    /** Looks for devices, which takes a few seconds. One protocol that fails does not hide the devices of another. */
    fun discover(protocols: Collection<CastProtocol>) {
        if (state.value.isDiscovering || state.value.isCasting) return
        mutableState.update { state -> state.copy(isDiscovering = true, devices = state.devices.filter { it.protocol in protocols }) }
        scope.launch {
            supervisorScope {
                protocols.map { protocol ->
                    async {
                        try {
                            val found = Core.call<DiscoverInput, List<CastDevice>>("cast.discover", DiscoverInput(protocol))
                            mutableState.update { state -> state.copy(devices = state.devices.filter { it.protocol != protocol } + found) }
                        } catch (error: CoreException) {
                            report(error)
                        }
                    }
                }.awaitAll()
            }
            mutableState.update { it.copy(isDiscovering = false) }
        }
    }

    /** Moves the current video to a device. */
    fun start(device: CastDevice, request: CastRequest) {
        val video = controller.state.value
        val source = video.source ?: return
        if (state.value.isBusy || state.value.isCasting) return
        mutableState.update { it.copy(isBusy = true, stage = CastState.Stage.PREPARING, starting = device) }
        videoKey = video.key
        val wasPlaying = video.isPlaybackIntended
        val startSeconds = controller.position
        controller.pause()
        scope.launch {
            try {
                val started = Core.call<StartInput, Started>(
                    "cast.start",
                    StartInput(
                        device.protocol, device.id, StartInput.Source(request.videoId, source.manifestSrc, source.manifestMimeType, source.legacyFormats, request.isIncognito),
                        request.title, startSeconds, video.speed, !wasPlaying, video.isLive, request.captions, request.activeCaptionUrl,
                    ),
                )
                val session = CastState.Session(started.castId, device, started.deviceName, video.isLive, started.status, started.captions)
                if (controller.state.value.key != videoKey) {
                    // Another video took its place meanwhile.
                    stopSession(session)
                    return@launch
                }
                statusAtMs = SystemClock.elapsedRealtime()
                mutableState.update { it.copy(session = session) }
                onSession(session, true)
                resumesAfterwards = wasPlaying
                poll()
            } catch (error: CoreException) {
                report(error)
                if (wasPlaying && controller.state.value.key == videoKey) controller.play()
            } finally {
                mutableState.update { it.copy(isBusy = false, stage = null, starting = null) }
            }
        }
    }

    /** Whether the video of the app plays again after a DLNA device, which does not tell whether it was paused. */
    private var resumesAfterwards = false

    private fun poll() {
        polling?.cancel()
        polling = scope.launch {
            while (true) {
                delay(POLL_INTERVAL_MS)
                val session = state.value.session ?: return@launch
                val status = try {
                    Core.call<SessionInput, Polled>("cast.status", SessionInput(session.device.protocol, session.castId))
                } catch (error: CoreException) {
                    end(session, resumes = false)
                    report(error)
                    return@launch
                }
                if (state.value.session?.castId != session.castId) return@launch
                if (!status.connected) {
                    // The device ended it, such as with its own remote.
                    finish(session, if (session.status == null) null else status.currentTime.takeIf { it > 0 } ?: position, resumes = false)
                    status.error?.let { mutableError.value = it }
                    return@launch
                }
                update(status)
                if (status.ended) {
                    val key = videoKey
                    end(session, resumes = false)
                    // The viewer can have opened another video while the device stopped.
                    if (controller.state.value.key == key) controller.endByCast()
                    return@launch
                }
            }
        }
    }

    private fun update(polled: Polled) {
        val before = state.value.session?.status
        statusAtMs = SystemClock.elapsedRealtime()
        mutableState.update { state ->
            val session = state.session ?: return@update state
            state.copy(session = session.copy(castId = polled.castId ?: session.castId, status = if (session.status == null) null else polled.toStatus()))
        }
        state.value.session?.let { if (it.status != before) onSession(it, true) }
    }

    fun setPaused(isPaused: Boolean) = control(if (isPaused) "pause" else "play")
    fun seekTo(seconds: Double) = control("seek", JsonPrimitive(seconds.coerceAtLeast(0.0)))

    fun seekBy(seconds: Double) {
        val duration = state.value.session?.status?.duration ?: return
        seekTo((position + seconds).let { if (duration > 0) it.coerceAtMost(duration) else it })
    }

    /** From 0 to 1. */
    fun setVolume(volume: Double) = control("volume", JsonPrimitive(volume.coerceIn(0.0, 1.0)))
    fun setMuted(isMuted: Boolean) = control("mute", JsonPrimitive(isMuted))

    /** Shows one of [CastState.Session.captions] by its index, or none. Only Google Cast has captions. */
    fun showCaption(index: Int?) = control("caption", JsonPrimitive(if (index == null) 0 else index + 1))

    private fun control(action: String, value: JsonElement? = null) {
        val session = state.value.session?.takeIf { it.status != null } ?: return
        if (state.value.isBusy) return
        mutableState.update { it.copy(isBusy = true) }
        scope.launch {
            try {
                val status = Core.call<ControlInput, Polled>("cast.control", ControlInput(session.device.protocol, session.castId, action, value))
                if (state.value.session?.castId == session.castId) update(status)
            } catch (error: CoreException) {
                report(error)
            } finally {
                mutableState.update { it.copy(isBusy = false) }
            }
        }
    }

    /** Returns to the app, where the video goes on at the position of the device. */
    fun stop(resumes: Boolean = true) {
        val session = state.value.session ?: return
        scope.launch { end(session, resumes) }
    }

    private suspend fun end(session: CastState.Session, resumes: Boolean) {
        polling?.takeIf { it != currentCoroutineContext()[Job] }?.cancel()
        val last = position
        val wasPlaying = session.status?.let { !(state.value.session?.status ?: it).paused } ?: resumesAfterwards
        finish(session, if (session.status == null) null else last, resumes && wasPlaying)
        stopSession(session)
    }

    /** Gives the video back to the app. */
    private fun finish(session: CastState.Session, position: Double?, resumes: Boolean) {
        mutableState.update { if (it.session?.castId == session.castId || it.session?.device == session.device) it.copy(session = null) else it }
        onSession(session, false)
        if (controller.state.value.key != videoKey) return
        if (position != null && !session.isLive) controller.seekTo(position, byViewer = false)
        if (resumes) controller.play()
    }

    private suspend fun stopSession(session: CastState.Session) {
        try {
            Core.callRaw("cast.stop", Core.json.encodeToJsonElement(SessionInput.serializer(), SessionInput(session.device.protocol, session.castId)))
        } catch (error: CancellationException) {
            throw error
        } catch (error: CoreException) {
            // The device is gone already.
        }
    }

    private fun report(error: CoreException) {
        // The page of the core ended together with the session.
        if (!error.isRestart) mutableError.value = error.message
    }

    @Serializable private class Progress(val stage: String)
    @Serializable private class DiscoverInput(val protocol: CastProtocol)
    @Serializable private class SessionInput(val protocol: CastProtocol, val castId: String)
    @Serializable private class ControlInput(val protocol: CastProtocol, val castId: String, val action: String, val value: JsonElement? = null)

    @Serializable
    private class StartInput(
        val protocol: CastProtocol, val deviceId: String, val source: Source, val title: String, val startSeconds: Double, val playbackRate: Float,
        val paused: Boolean, val isLive: Boolean, val captions: List<CastCaption>, val activeCaptionUrl: String?,
    ) {
        @Serializable
        class Source(
            val videoId: String?, val manifestSrc: String?, val manifestMimeType: String?, val legacyFormats: List<LegacyFormat>, val isIncognito: Boolean,
        )
    }

    @Serializable
    private class Started(val castId: String, val deviceName: String = "", val status: CastStatus? = null, val captions: List<CastState.Caption> = emptyList())

    @Serializable
    private class Polled(
        val connected: Boolean = true, val castId: String? = null, val error: String? = null, val currentTime: Double = 0.0, val duration: Double = 0.0,
        val paused: Boolean = false, val buffering: Boolean = false, val ended: Boolean = false, val volume: Double = 1.0, val muted: Boolean = false,
        val activeTrackIds: List<Int> = emptyList(), val playbackRate: Double = 1.0,
    ) {
        fun toStatus() = CastStatus(currentTime, duration, paused, buffering, ended, volume, muted, activeTrackIds, playbackRate)
    }

    companion object {
        private const val POLL_INTERVAL_MS = 1000L
        @SuppressLint("StaticFieldLeak") // Holds the application only.
        private var instance: CastController? = null

        @MainThread
        fun get(context: Context): CastController = instance ?: CastController(PlayerController.get(context)).also { instance = it }
    }
}
