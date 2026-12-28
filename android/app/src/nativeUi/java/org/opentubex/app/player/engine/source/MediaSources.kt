package org.opentubex.app.player.engine.source

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.hls.DefaultHlsExtractorFactory
import androidx.media3.exoplayer.hls.HlsDataSourceFactory
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.ClippingMediaSource
import androidx.media3.exoplayer.source.ConcatenatingMediaSource2
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import org.opentubex.app.player.engine.sabr.SabrManifestSource
import org.opentubex.app.player.engine.tracks.TrackPolicy

/** Which streams of a source to play, see `activeFormat` of the Watch page. */
enum class PlaybackFormat {
    /** The adaptive streams of the manifest. */
    DASH,
    /** Only the audio of them. */
    AUDIO,
    /** A single file with audio and video. */
    LEGACY,
}

/** The source has nothing to play in the requested format. */
class NoStreamException : IllegalArgumentException("The source has no stream for this format")

/** Creates the media sources of ExoPlayer from what the core resolved. */
@OptIn(UnstableApi::class)
internal class MediaSources(
    context: Context,
    http: MediaHttp,
    private val loadErrors: LoadErrors,
    /** How many segments of a stream may load at once, read for each media. */
    private val segmentLimit: () -> Int = { 1 },
) {
    val data: DataSource.Factory = MediaDataSource.Factory(context, http)

    /** What a source needs besides its addresses. */
    class Request(
        val key: String,
        val source: PlaybackSource,
        val format: PlaybackFormat,
        /** The file to play for [PlaybackFormat.LEGACY]. */
        val legacyFormat: LegacyFormat?,
        val policy: TrackPolicy,
        /** Creates the source of a SABR stream, which needs the state of the player. */
        val sabr: (MediaItem, SabrManifest, SabrData) -> SabrManifestSource,
        /** Leaves the ads out of a media playlist of Twitch. */
        val hidesAds: ((playlist: String) -> String)? = null,
        /** The lengths of a video and its separate sound, once they are known. */
        val soundtrack: Soundtrack? = null,
    ) {
        fun with(soundtrack: Soundtrack?) = if (soundtrack == null) this else Request(key, source, format, legacyFormat, policy, sabr, hidesAds, soundtrack)
    }

    /** Null while the setting leaves it to ExoPlayer, which loads one segment after another. */
    private fun prefetch(): SegmentPrefetch? = segmentLimit().takeIf { it > 1 }?.let { SegmentPrefetch(data, it) }

    /** The two files of a video whose sound is separate, null for every other one. */
    fun separateFiles(request: Request): Pair<MediaSource, MediaSource>? {
        val format = request.legacyFormat?.takeIf(LegacyFormat::requiresSeparateAudio) ?: return null
        val audio = request.source.separateAudioUrl ?: return null
        return progressive(request, format.url, format.mimeType, format) to progressive(request, audio, null)
    }

    fun create(request: Request): MediaSource = when {
        request.source.isAudioFile -> progressive(request, request.source.manifestSrc ?: throw NoStreamException(), request.source.manifestMimeType)
        request.format == PlaybackFormat.LEGACY || request.source.manifestSrc == null -> legacy(request)
        else -> adaptive(request, request.source.manifestSrc)
    }

    private fun adaptive(request: Request, manifest: String): MediaSource = when (request.source.manifestMimeType) {
        PlaybackSource.MANIFEST_SABR -> {
            val sabrData = request.source.sabrData ?: throw NoStreamException()
            request.sabr(item(request, SABR_URI), SabrManifest.parse(manifest), sabrData)
        }
        PlaybackSource.MANIFEST_HLS, MimeTypes.APPLICATION_M3U8 -> prefetch().let { prefetch ->
            HlsMediaSource.Factory(HlsDataSourceFactory { type -> (if (type == C.DATA_TYPE_MEDIA && prefetch != null) prefetch else data).createDataSource() })
                .setPlaylistParserFactory(HlsPlaylistFixes(request.source.twitchSubOnlyVod, request.hidesAds, prefetch?.let { it::follow }))
        }
            .setLoadErrorHandlingPolicy(loadErrors)
            // YouTube names every segment like an MPEG transport stream, so its content decides.
            .setExtractorFactory(DefaultHlsExtractorFactory())
            .setAllowChunklessPreparation(true)
            .createMediaSource(item(request, manifest, PlaybackSource.MANIFEST_HLS))
        else -> dash(request, manifest)
    }

    private fun dash(request: Request, manifest: String): MediaSource {
        val parser = PlaybackDashParser(request.source.durationSeconds)
        val factory = DashMediaSource.Factory(PlaybackDashChunkSource.Factory(data, prefetch()), data)
            .setLoadErrorHandlingPolicy(loadErrors)
            .setManifestParser(parser)
        if (!DataUri.isDataUri(manifest)) return factory.createMediaSource(item(request, manifest, PlaybackSource.MANIFEST_DASH))
        val parsed = parser.parse(DataUri.text(manifest))
        // A live manifest needs the source to keep its window moving, which only works for one that it loads itself.
        if (parsed.dynamic) return factory.createMediaSource(item(request, manifest, PlaybackSource.MANIFEST_DASH))
        return factory.createMediaSource(parsed, item(request, DASH_URI, PlaybackSource.MANIFEST_DASH))
    }

    private fun legacy(request: Request): MediaSource {
        val format = request.legacyFormat ?: throw NoStreamException()
        val (video, audio) = separateFiles(request) ?: return progressive(request, format.url, format.mimeType, format)
        val parts = request.soundtrack?.parts() ?: return MergingMediaSource(true, video, audio)
        // One timeline as long as the sound, in which the video starts over.
        return ConcatenatingMediaSource2.Builder().setMediaItem(item(request, format.url)).apply {
            for (part in parts) {
                val (picture, sound) = separateFiles(request)!!
                val length = part.last - part.first
                add(
                    MergingMediaSource(
                        true, true,
                        ClippingMediaSource.Builder(picture).setEndPositionUs(length).build(),
                        ClippingMediaSource.Builder(sound).setStartPositionUs(part.first).setEndPositionUs(part.last).build(),
                    ),
                    length / 1000,
                )
            }
        }.build()
    }

    private fun progressive(request: Request, url: String, mimeType: String?, format: LegacyFormat? = null): MediaSource {
        // Recordings of internet radio and some downloads have no index, so their seeks go by the bitrate.
        val extractors = DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true)
        return ProgressiveMediaSource.Factory(data, extractors)
            .setLoadErrorHandlingPolicy(loadErrors)
            .setContinueLoadingCheckIntervalBytes(CONTINUE_LOADING_CHECK_BYTES)
            .createMediaSource(item(request, url, mimeType?.substringBefore(';')?.takeIf { format == null }))
    }

    private fun item(request: Request, uri: String, mimeType: String? = null): MediaItem = MediaItem.Builder()
        .setMediaId(request.key)
        .setUri(Uri.parse(uri))
        .setMimeType(mimeType)
        .setTag(request.policy)
        // Live streams play at normal speed instead of catching up or falling back by small changes of it.
        .setLiveConfiguration(MediaItem.LiveConfiguration.Builder().setMinPlaybackSpeed(1f).setMaxPlaybackSpeed(1f).build())
        .build()

    private companion object {
        const val SABR_URI = "sabr:manifest"
        const val DASH_URI = "dash:manifest"
        const val CONTINUE_LOADING_CHECK_BYTES = 256 * 1024
    }
}
