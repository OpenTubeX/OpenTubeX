package org.opentubex.app.player.engine.sabr

import android.os.Handler
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ColorInfo
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.source.BaseMediaSource
import androidx.media3.exoplayer.source.MediaPeriod
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.SinglePeriodTimeline
import androidx.media3.exoplayer.upstream.Allocator
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import org.opentubex.app.player.engine.source.SabrManifest
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.VideoFormats

/**
 * Plays a SABR manifest of the core. Videos have a fixed timeline. Live streams
 * first ask for the newest segment, and then follow it.
 */
@OptIn(UnstableApi::class)
internal class SabrManifestSource(
    private val item: MediaItem,
    private val manifest: SabrManifest,
    config: SabrConfig,
    http: SabrHttp,
    private val loadErrors: LoadErrorHandlingPolicy,
    private val viewport: () -> Pair<Int, Int>,
    listener: SabrSessionListener,
    mintPoToken: (suspend () -> String?)?,
) : BaseMediaSource() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    @Volatile private var window: SabrLiveWindow? = null

    /** The session lasts as long as the source, also through seeks, other formats and errors. */
    val session = SabrSession(
        config, http, Dispatchers.Default.limitedParallelism(1), SystemClock::elapsedRealtime,
        object : SabrSessionListener by listener {
            override fun onLiveHead(head: SabrLiveHead) {
                if (window?.onHead(head) == true) handler?.post(::publishLiveTimeline)
            }
        },
        mintPoToken,
    )

    private val formats = manifest.formats.filter { it.codecs != null }
    private val videoFormats = formats.filter { !it.isAudio && it.width != null }
    private val audioFormats = formats.filter { it.isAudio }
    private val worstVideo = (videoFormats.minByOrNull { it.bitrate } ?: throw IllegalArgumentException("The SABR manifest has no video")).id
    private val likelyAudio = (audioFormats.filter { it.isOriginal && !it.isDrc && !it.isVoiceBoost }.ifEmpty { audioFormats }
        .maxByOrNull { it.bitrate } ?: throw IllegalArgumentException("The SABR manifest has no audio")).id
    private val durationUs = if (manifest.live != null) C.TIME_UNSET else (manifest.duration * 1_000_000).toLong()
    private val targetDurationMs = (manifest.live?.targetDurationSec ?: 0.0) * 1000

    private val tracks: SabrTracks by lazy {
        val hasProcessedAudio = audioFormats.any { it.isDrc || it.isVoiceBoost }
        SabrTracks(videoFormats.map(::videoTrack), audioFormats.map { audioTrack(it, hasProcessedAudio) })
    }

    private var transferListener: TransferListener? = null
    @Volatile private var handler: Handler? = null
    private var headRequest: Job? = null
    @Volatile private var headError: IOException? = null
    private val periods = ArrayList<SabrMediaPeriod>()
    @Volatile private var playback: SabrPlayback? = null
    private val updateLive = object : Runnable {
        override fun run() {
            val current = window ?: return
            if (current.takeHeadRefresh(SystemClock.elapsedRealtime())) requestHead()
            publishLiveTimeline()
            handler?.postDelayed(this, LIVE_UPDATE_INTERVAL_MS)
        }
    }

    override fun getMediaItem(): MediaItem = item

    override fun prepareSourceInternal(mediaTransferListener: TransferListener?) {
        transferListener = mediaTransferListener
        // The player prepares a source again after an error.
        headError = null
        handler = Util.createHandlerForCurrentLooper()
        if (manifest.live != null) {
            if (window == null) requestHead() else handler?.post(updateLive)
            return
        }
        refreshSourceInfo(SinglePeriodTimeline(durationUs, /* isSeekable = */ true, /* isDynamic = */ false, /* useLiveConfiguration = */ false, null, item))
    }

    private fun requestHead() {
        if (headRequest?.isActive == true) return
        headRequest = scope.launch {
            try {
                val (width, height) = viewport()
                val head = session.loadLiveHead(
                    SabrRequestContext(likelyAudio, worstVideo, viewportWidth = width, viewportHeight = height), SabrChunkSource.REQUEST_TIMEOUT_MS,
                )
                // Later ones reach the window through the listener.
                if (window != null) return@launch
                window = SabrLiveWindow(head, targetDurationMs)
                handler?.post(updateLive)
            } catch (error: IOException) {
                if (window == null) headError = error
            }
        }
    }

    private fun publishLiveTimeline() {
        val window = window ?: return
        if (handler == null) return
        val now = SystemClock.elapsedRealtime()
        val startMs = window.startMs(now)
        val edgeMs = window.liveEdgeMs(now)
        val startUs = (startMs * 1000).toLong()
        val lengthUs = ((edgeMs - startMs) * 1000).toLong()
        // The newest segment ends about when the server reports it.
        val head = window.head
        val wallClock = System.currentTimeMillis()
        val startWallMs = wallClock - (now - head.receivedAtMs) - (head.timeMs + targetDurationMs - startMs).toLong()
        refreshSourceInfo(
            SinglePeriodTimeline(
                C.TIME_UNSET, startWallMs, wallClock - now, C.TIME_UNSET, lengthUs, startUs, lengthUs,
                /* isSeekable = */ true, /* isDynamic = */ true, /* suppressPositionProjection = */ false, null, item, item.liveConfiguration,
            )
        )
        for (period in periods) period.requestLoading()
    }

    override fun maybeThrowSourceInfoRefreshError() {
        headError?.let { throw it }
    }

    override fun createPeriod(id: MediaSource.MediaPeriodId, allocator: Allocator, startPositionUs: Long): MediaPeriod {
        val live = window?.let { SabrChunkSource.Live(it, targetDurationMs.toLong()) }
        val playback = SabrPlayback(bandwidthMeter::getBitrateEstimate, viewport, worstVideo, likelyAudio)
        this.playback = playback
        return SabrMediaPeriod(
            session, playback, tracks, durationUs, live, allocator, transferListener, loadErrors,
            createEventDispatcher(id), createDrmEventDispatcher(id), playerId, ::maybeThrowSourceInfoRefreshError,
        ).also(periods::add)
    }

    override fun releasePeriod(mediaPeriod: MediaPeriod) {
        (mediaPeriod as SabrMediaPeriod).release()
        periods -= mediaPeriod
    }

    override fun releaseSourceInternal() {
        handler?.removeCallbacksAndMessages(null)
        handler = null
        headRequest?.cancel()
        session.close()
    }

    /** Loads the captions around the position while they are collected. */
    fun captions(format: SabrFormatId, positionMs: () -> Long): Flow<List<CaptionCue>> {
        val feed = SabrCaptionFeed(session, format, targetDurationMs.toLong(), { window }, { playback })
        return feed.cues(positionMs)
    }

    private fun videoTrack(format: SabrManifest.Format) = SabrTrack(
        format.id,
        baseFormat(format)
            .setWidth(format.width ?: Format.NO_VALUE)
            .setHeight(format.height ?: Format.NO_VALUE)
            .setFrameRate(format.frameRate?.toFloat() ?: Format.NO_VALUE.toFloat())
            .setColorInfo(colorInfo(format))
            .build(),
    )

    private fun audioTrack(format: SabrManifest.Format, hasProcessedAudio: Boolean): SabrTrack {
        var roles = 0
        if (format.isOriginal) roles = roles or C.ROLE_FLAG_MAIN
        if (format.isDubbed || format.isAutoDubbed) roles = roles or C.ROLE_FLAG_DUB
        if (format.isDescriptive) roles = roles or C.ROLE_FLAG_DESCRIBES_VIDEO
        if (format.isSecondary) roles = roles or C.ROLE_FLAG_ALTERNATE
        val processing = if (format.isDrc) AudioStream.STABLE_VOLUME else if (format.isVoiceBoost) "Voice Boost" else null
        val label = when {
            format.label != null -> if (processing == null) format.label else "${format.label} ($processing)"
            hasProcessedAudio -> processing ?: "Original"
            else -> null
        }
        return SabrTrack(
            format.id,
            baseFormat(format)
                .setSampleRate(format.audioSampleRate ?: Format.NO_VALUE)
                .setChannelCount(format.audioChannels ?: Format.NO_VALUE)
                .setLanguage(format.language)
                .setLabel(label)
                .setRoleFlags(roles)
                .build(),
            isDrc = format.isDrc,
            isVoiceBoost = format.isVoiceBoost,
        )
    }

    private fun baseFormat(format: SabrManifest.Format): Format.Builder {
        val codecs = VideoFormats.completeCodecs(format.codecs)
        return Format.Builder()
            .setId(format.id.toString())
            .setContainerMimeType(format.containerMimeType)
            .setSampleMimeType(MimeTypes.getMediaMimeType(codecs))
            .setCodecs(codecs)
            .setPeakBitrate(format.bitrate)
    }

    private fun colorInfo(format: SabrManifest.Format): ColorInfo? {
        val transfer = when (format.colorTransferCharacteristics) {
            "SMPTEST2084" -> C.COLOR_TRANSFER_ST2084
            "ARIB_STD_B67" -> C.COLOR_TRANSFER_HLG
            "BT709", "BT2020_10" -> C.COLOR_TRANSFER_SDR
            else -> return null
        }
        return ColorInfo.Builder()
            .setColorTransfer(transfer)
            .setColorSpace(if (format.colorPrimaries == "BT2020") C.COLOR_SPACE_BT2020 else C.COLOR_SPACE_BT709)
            .setColorRange(C.COLOR_RANGE_LIMITED)
            .build()
    }

    private companion object {
        const val LIVE_UPDATE_INTERVAL_MS = 1000L
    }
}
