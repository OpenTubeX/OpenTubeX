package org.opentubex.app.player.engine.tracks

/** How the player picks the video quality. */
sealed interface QualityChoice {
    /** Adapts to the connection. */
    data object Auto : QualityChoice
    /** The stream closest to a resolution, such as 1080. */
    data class Fixed(val quality: Int) : QualityChoice
    /** Exactly this format, which the viewer picked from the list. */
    data class Exact(val formatId: String, val quality: Int) : QualityChoice
    /** For a video that nobody sees. The audio stays as it is. */
    data object Lowest : QualityChoice
}

/**
 * What the video of one source may play. The player's threads read it, and the
 * next segments follow every change.
 */
class VideoPolicy(initial: State = State()) {
    data class State(
        val choice: QualityChoice = QualityChoice.Auto,
        /** `auto`, `av1`, `vp9` or `h264`. */
        val preferredCodec: String = "auto",
        val fallbackCodec: String = "auto",
        /** Whether the display shows high dynamic range. */
        val prefersHdr: Boolean = false,
        /** The highest resolution on metered or roaming networks, null once the viewer picked a quality there. */
        val networkLimit: Int? = null,
        /** The size of the player in pixels, which automatic quality does not exceed. */
        val viewportWidth: Int = 0,
        val viewportHeight: Int = 0,
        /** Formats that failed on this device or connection. */
        val disabledFormats: Set<String> = emptySet(),
        /** SABR streams cannot switch while they play, so auto picks one quality for them. */
        val supportsAuto: Boolean = true,
        val autoFallback: Int = 1080,
        /** Changing it loads the video again from the current position, so that a pick shows at once. */
        val pick: Int = 0,
        /**
         * Counts the changes that replace what is already buffered, after a few
         * seconds that keep playback going. Without one, the buffer plays first.
         */
        val replaceBuffer: Int = 0,
    )

    /** The streams that may play, by their index. [fixed] is null for automatic quality. */
    class Decision(val fixed: Int?, val auto: List<Int>)

    @Volatile var state = initial
        private set

    @Synchronized
    fun update(change: (State) -> State): Boolean {
        val next = change(state)
        if (next == state) return false
        state = next
        return true
    }

    companion object {
        fun decide(streams: List<VideoStream>, state: State): Decision {
            val known = streams.map { if (it.id in state.disabledFormats) it.copy(isDisabled = true) else it }
            val inRange = known.filter { (it.hdr != HdrType.SDR) == state.prefersHdr }.ifEmpty { known }
            // Streams beyond the limits of the device only play when the viewer picks them.
            val keepsUp = inRange.filter { it.smooth }.ifEmpty { inRange }
            fun autoOf(candidates: List<VideoStream>) = VideoSelectionRules.autoStreams(
                candidates,
                VideoSelectionRules.codecPrefixes(state.preferredCodec),
                VideoSelectionRules.fallbackCodecPrefixes(state.preferredCodec, state.fallbackCodec),
            )
            // Formats that failed only play again when nothing else is left, also not in another range.
            val auto = autoOf(keepsUp).ifEmpty { autoOf(known.filter { it.smooth }) }.ifEmpty { autoOf(known) }.ifEmpty { keepsUp }

            fun fixed(quality: Int) = Decision((VideoSelectionRules.streamForQuality(auto, quality) ?: auto.first()).index, emptyList())
            fun limited(quality: Int) = minOf(quality, state.networkLimit ?: Int.MAX_VALUE)
            return when (val choice = state.choice) {
                is QualityChoice.Exact -> known.firstOrNull { it.id == choice.formatId && !it.isDisabled && limited(choice.quality) == choice.quality }
                    ?.let { Decision(it.index, emptyList()) } ?: fixed(limited(choice.quality))
                is QualityChoice.Fixed -> fixed(limited(choice.quality))
                QualityChoice.Lowest -> fixed(0)
                QualityChoice.Auto -> {
                    if (!state.supportsAuto) return fixed(limited(state.autoFallback))
                    val maxPixels = VideoSelectionRules.maxPixels(state.networkLimit)
                    val allowed = auto.filter { it.width.toLong() * it.height <= maxPixels }
                        .ifEmpty { listOfNotNull(auto.minByOrNull { it.width.toLong() * it.height }) }
                    Decision(null, VideoSelectionRules.restrictToViewport(allowed, state.viewportWidth, state.viewportHeight).map(VideoStream::index))
                }
            }
        }
    }
}
