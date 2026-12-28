package org.opentubex.app.player.engine

import android.content.Context
import android.hardware.display.DisplayManager
import android.view.Display
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLivePlaybackSpeedControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.opentubex.app.player.engine.audio.AudioSpectrum
import org.opentubex.app.player.engine.audio.OutputProcessor
import org.opentubex.app.player.engine.audio.PlaybackRenderers
import org.opentubex.app.player.engine.sabr.SabrConfig
import org.opentubex.app.player.engine.sabr.SabrManifestSource
import org.opentubex.app.player.engine.sabr.SabrSessionListener
import org.opentubex.app.player.engine.source.BackBufferSource
import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.LoadErrors
import org.opentubex.app.player.engine.source.MediaHttp
import org.opentubex.app.player.engine.source.MediaSources
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.source.Soundtrack
import org.opentubex.app.player.engine.source.TwitchAds
import org.opentubex.app.player.engine.tracks.PlaybackTrackSelector
import org.opentubex.app.player.engine.tracks.TrackPolicy

/** The parts of ExoPlayer as this app sets them up. */
@OptIn(UnstableApi::class)
internal class PlayerEngine(private val context: Context, settings: EngineSettings, onPictureLost: () -> Unit) {
    /** What happens to a source besides delivering media. Called on any thread. */
    interface SourceEvents {
        fun onTwitchAd()
        fun onBackoff(durationMs: Long)
        fun onReloadRequired(token: String?, mediaWithheld: Boolean)
        fun onAttestationPending()
        fun onAttestationFailed()
    }

    val network = NetworkMonitor(context)
    val output = OutputProcessor()
    val spectrum = AudioSpectrum()
    val loadControl = PlayerLoadControl(PlayerLoadControl.memoryBudget(context)).also { it.settings = settings.buffer }
    var skipsSilence = false
    @Volatile var viewport = 0 to 0

    val http = MediaHttp(context)
    private val loadErrors = LoadErrors { network.state.value.isOnline }
    private val sources = MediaSources(context, http, loadErrors, EngineSettings::parallelSegments)
    /** Loads any media with the rules of its server and the proxy of the app. */
    val mediaData get() = sources.data
    private val bandwidthMemory = BandwidthMemory(context)
    private val display: Display? = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)

    val player: ExoPlayer
    val selector = PlaybackTrackSelector()
    private val bandwidthMeter = DefaultBandwidthMeter.Builder(context)
        .apply { bandwidthMemory.load(network.state.value.type)?.let(::setInitialBitrateEstimate) }
        .build()
    /** In bits per second. */
    val bandwidth: Long get() = bandwidthMeter.bitrateEstimate

    init {
        player = ExoPlayer.Builder(context)
            .setBandwidthMeter(bandwidthMeter)
            .setLoadControl(loadControl)
            .setRenderersFactory(PlaybackRenderers(context, output, spectrum, onPictureLost))
            .setTrackSelector(selector)
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), /* handleAudioFocus = */ true,
            )
            .setHandleAudioBecomingNoisy(settings.pausesWithoutHeadphones)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setDeviceVolumeControlEnabled(true)
            // Live streams stay at their speed instead of catching up by small changes of it.
            .setLivePlaybackSpeedControl(DefaultLivePlaybackSpeedControl.Builder().setFallbackMinPlaybackSpeed(1f).setFallbackMaxPlaybackSpeed(1f).build())
            .build()
        player.addAnalyticsListener(BandwidthRecorder())
    }

    /** The short side of the display in pixels, which a landscape video in fullscreen fills. */
    val screenShortSide: Int get() = context.resources.displayMetrics.let { minOf(it.widthPixels, it.heightPixels) }

    val isHdrDisplay: Boolean get() = display?.isHdr == true

    class Source(val media: MediaSource, val sabr: SabrManifestSource?)

    suspend fun createSource(
        key: String, source: PlaybackSource, format: PlaybackFormat, legacyFormat: LegacyFormat?, policy: TrackPolicy, mintPoToken: PoTokenMinter?, events: SourceEvents,
    ): Source = withContext(Dispatchers.Default) {
        var sabrSource: SabrManifestSource? = null
        val files = MediaSources.Request(
            key, source, format, legacyFormat, policy,
            sabr = { item, manifest, data ->
                SabrManifestSource(
                    item, manifest, SabrConfig(data.url, data.poToken, data.ustreamerConfig, data.clientInfo), http.sabr, loadErrors, { viewport },
                    SabrListener(events), mintPoToken,
                ).also { sabrSource = it }
            },
            hidesAds = source.twitchLiveLogin?.let { TwitchAds(onAd = events::onTwitchAd)::hide },
        )
        val soundtrack = sources.separateFiles(files)?.let { (video, audio) -> Soundtrack.measure(context, video, audio) }
        val created = sources.create(files.with(soundtrack))
        val media = BackBufferSource(created, loadControl.getBackBufferDurationUs(androidx.media3.exoplayer.analytics.PlayerId.UNSET), loadControl::currentBackBufferUs)
        Source(media, sabrSource)
    }

    private class SabrListener(private val events: SourceEvents) : SabrSessionListener {
        override fun onBackoff(durationMs: Long) = events.onBackoff(durationMs)
        override fun onReloadRequired(token: String?, mediaWithheld: Boolean) = events.onReloadRequired(token, mediaWithheld)
        override fun onAttestationPending() = events.onAttestationPending()
        override fun onAttestationFailed() = events.onAttestationFailed()
    }

    /** Remembers the measured bandwidth for the next video, once a few segments have shown it. */
    private inner class BandwidthRecorder : AnalyticsListener {
        private var measurements = 0
        private var savedAtMs = 0L

        override fun onBandwidthEstimate(eventTime: AnalyticsListener.EventTime, totalLoadTimeMs: Int, totalBytesLoaded: Long, bitrateEstimate: Long) {
            if (++measurements < MIN_MEASUREMENTS || eventTime.realtimeMs - savedAtMs < SAVE_INTERVAL_MS) return
            savedAtMs = eventTime.realtimeMs
            bandwidthMemory.save(bitrateEstimate, network.state.value.type)
        }
    }

    private companion object {
        const val MIN_MEASUREMENTS = 4
        const val SAVE_INTERVAL_MS = 15_000L
    }
}
