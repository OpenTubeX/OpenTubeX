package org.opentubex.app.player.engine

import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.LegacyFormats
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.tracks.QualityChoice
import org.opentubex.app.player.engine.tracks.VideoSelectionRules

/** Turns the settings, the network and the choices of the viewer into what a video may load. */
internal class QualityControl(
    private val engine: PlayerEngine,
    private val settings: () -> EngineSettings,
    /** Whether the video plays without anyone seeing it. */
    private val isUnseen: () -> Boolean,
    /** Whether the video does not load at all because of that. */
    private val dropsVideo: () -> Boolean,
) {
    fun networkLimit(): Int? = engine.network.state.value.let {
        VideoSelectionRules.networkLimit(it.isMetered, it.isRoaming, settings().meteredLimit, settings().roamingLimit)
    }

    private fun limitFor(video: LoadedVideo) = networkLimit().takeIf { !video.ignoresNetworkLimit }

    private fun autoFallback() = VideoSelectionRules.autoFallbackQuality(engine.screenShortSide)

    private fun preferredQuality(video: LoadedVideo): Int = video.quality.toIntOrNull() ?: autoFallback()

    /**
     * Applies everything to the policy of the video, which the next segments
     * follow. [replacesBuffer] also replaces what is buffered, except for a few
     * seconds, which only pays off for a better quality.
     */
    fun apply(video: LoadedVideo, replacesBuffer: Boolean = false) {
        val policy = video.policy
        policy.isVideoDisabled = video.format == PlaybackFormat.AUDIO || video.source.audioOnly || dropsVideo()
        policy.video.update { current ->
            current.copy(
                choice = when {
                    // The audio of HLS streams can get worse together with the video.
                    isUnseen() && video.source.manifestMimeType != PlaybackSource.MANIFEST_HLS -> QualityChoice.Lowest
                    video.quality == "auto" -> QualityChoice.Auto
                    else -> (current.choice as? QualityChoice.Exact)?.takeIf { "${it.quality}" == video.quality } ?: QualityChoice.Fixed(preferredQuality(video))
                },
                preferredCodec = settings().preferredCodec,
                fallbackCodec = settings().fallbackCodec,
                prefersHdr = engine.isHdrDisplay,
                networkLimit = limitFor(video),
                viewportWidth = engine.viewport.first,
                viewportHeight = engine.viewport.second,
                supportsAuto = !video.source.isSabr,
                autoFallback = autoFallback(),
                replaceBuffer = if (replacesBuffer) current.replaceBuffer + 1 else current.replaceBuffer,
            )
        }
    }

    /** Applies a pick of the viewer, which shows at once. */
    fun pick(video: LoadedVideo, quality: String, choice: QualityChoice) {
        video.quality = quality
        video.ignoresNetworkLimit = true
        apply(video)
        video.policy.video.update { it.copy(choice = choice, pick = it.pick + 1) }
    }

    /** The file to play, null for a source whose manifest plays. */
    fun legacyFormat(video: LoadedVideo): LegacyFormat? {
        val source = video.source
        if (source.isAudioFile || video.format != PlaybackFormat.LEGACY && source.manifestSrc != null) return null
        video.legacyFormat?.takeIf(source.legacyFormats::contains)?.let { return it }
        return LegacyFormats.forQuality(source.legacyFormats, minOf(preferredQuality(video), limitFor(video) ?: Int.MAX_VALUE))
    }

    /**
     * Follows a change of the network. Returns whether a file has to be replaced
     * by another one, as files do not adapt like the streams of a manifest.
     */
    fun onNetworkChanged(video: LoadedVideo, isNewlyLimited: Boolean): Boolean {
        // A quality the viewer picked no longer bypasses the limit of a new network.
        val limitReturns = isNewlyLimited && video.ignoresNetworkLimit
        if (isNewlyLimited) video.ignoresNetworkLimit = false
        val before = video.policy.video.state.networkLimit
        val after = limitFor(video)
        if (before == after && !limitReturns) return false
        // A lower quality plays what is buffered first, as it no longer costs data.
        val isRaised = !limitReturns && (after ?: Int.MAX_VALUE) > (before ?: Int.MAX_VALUE)
        apply(video, replacesBuffer = isRaised)
        return video.format == PlaybackFormat.LEGACY && replaceLegacy(video, onlyLower = !isRaised)
    }

    private fun replaceLegacy(video: LoadedVideo, onlyLower: Boolean): Boolean {
        val active = video.legacyFormat ?: return false
        video.legacyFormat = null
        val target = legacyFormat(video)
        val resolution = LegacyFormats.resolution(video.source.legacyFormats)
        val before = resolution(active)
        val after = target?.let(resolution)
        // Another file of the same quality, which the viewer may have picked, meets the limit too.
        if (target == null || before == after || onlyLower && before != null && after != null && before < after) {
            video.legacyFormat = active
            return false
        }
        video.legacyFormat = target
        return true
    }
}
