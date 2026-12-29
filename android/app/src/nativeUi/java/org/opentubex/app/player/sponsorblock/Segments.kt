package org.opentubex.app.player.sponsorblock

import androidx.compose.runtime.Immutable
import kotlin.math.abs
import kotlinx.serialization.Serializable

/** A segment of the video, as the slice `sponsorblock.playback` lists it. */
@Immutable
@Serializable
data class Segment(
    val uuid: String,
    val category: String,
    val label: String = category,
    val color: String = "#39be70",
    val actionType: String = "skip",
    val startTime: Double,
    val endTime: Double,
    /** What the settings do with its category. */
    val behavior: Behavior = Behavior.ShowInSeekBar,
) {
    @Serializable
    enum class Behavior {
        @kotlinx.serialization.SerialName("autoSkip") AutoSkip,
        @kotlinx.serialization.SerialName("promptToSkip") PromptToSkip,
        @kotlinx.serialization.SerialName("showInSeekBar") ShowInSeekBar,
        @kotlinx.serialization.SerialName("doNothing") DoNothing,
    }

    /** Marks a moment instead of a part of the video. */
    val isPoint get() = actionType == "poi" || category == "poi_highlight"
    val isMute get() = actionType == "mute"
}

/** The slice `sponsorblock.playback`. */
@Immutable
@Serializable
data class SegmentPlayback(
    val videoId: String = "",
    val enabled: Boolean = false,
    /** False after the viewer turned automatic skips off for this video, or for its channel. */
    val automatic: Boolean = true,
    val prompts: Boolean = true,
    val notices: Boolean = true,
    val noticeSeconds: Double = 6.0,
    /** Someone marked parts without music, so this is a music video, also when the settings ignore such segments. */
    val hasNonMusic: Boolean = false,
    val segments: List<Segment> = emptyList(),
)

/** When segments are skipped, see src/renderer/components/FtShakaVideoPlayer/opentubex/useSponsorBlockSegments.js. */
internal object SegmentRules {
    private const val TERMINAL_OUTRO_TOLERANCE_SECONDS = 1.0
    private const val UP_NEXT_SECONDS = 10.0

    /**
     * Where the content of a video ends, from which on the next one is offered: at the cards of the creator, at an
     * outro up to the end, or a while before the end. See src/renderer/components/FtShakaVideoPlayer/opentubex/useUpNextPrompt.js.
     */
    fun upNextStart(duration: Double, cardStarts: List<Double>, segments: List<Segment>): Double? {
        val outros = segments.filter { it.category == "outro" && abs(it.endTime - duration) <= TERMINAL_OUTRO_TOLERANCE_SECONDS }.map(Segment::startTime)
        return ((cardStarts + outros).minOrNull() ?: (duration - UP_NEXT_SECONDS)).takeIf { it > 0 && it < duration }
    }

    /** Seeks land a little before or behind the time that was asked for. */
    const val START_TOLERANCE_SECONDS = 0.1
    private const val END_TOLERANCE_SECONDS = 0.01
    /** Segments that follow each other this closely are skipped with one jump. */
    private const val MAX_GAP_SECONDS = 0.15
    /** A video that is almost over is left to end by itself. */
    private const val VIDEO_END_SECONDS = 1.0
    /** How far ahead of the highlight its button is still useful. */
    private const val MIN_HIGHLIGHT_DISTANCE_SECONDS = 0.5

    class Skip(val target: Double, val segments: List<Segment>)

    fun isBeforeEnd(position: Double, end: Double) = end - position > END_TOLERANCE_SECONDS

    private fun automatic(segments: List<Segment>, kept: Set<String>) = segments.filter {
        it.actionType == "skip" && !it.isPoint && it.behavior == Segment.Behavior.AutoSkip && it.uuid !in kept
    }

    /** Where to go from [position], null when no segment is in the way. [kept] are segments the viewer wants to see. */
    fun skipFrom(segments: List<Segment>, position: Double, videoEnd: Double, kept: Set<String>): Skip? {
        val automatic = automatic(segments, kept)
        var target = 0.0
        val skipped = ArrayList<Segment>()
        for (segment in automatic) {
            val follows = target > 0 && (segment.startTime < target || segment.startTime - target <= MAX_GAP_SECONDS) && segment.endTime > target
            if (isBeforeEnd(position, segment.endTime) && (segment.startTime <= position || follows)) {
                target = segment.endTime
                skipped += segment
            }
        }
        if (target == 0.0) return null
        automatic.filterTo(skipped) { it !in skipped && it.startTime < target && isBeforeEnd(position, it.endTime) }
        if (abs(videoEnd - position) < VIDEO_END_SECONDS) return null
        if (target > videoEnd || abs(videoEnd - target) < VIDEO_END_SECONDS) target = videoEnd
        return Skip(target, skipped)
    }

    /** The next segment that playback runs into and that is skipped by itself. */
    fun nextAutomatic(segments: List<Segment>, position: Double, kept: Set<String>): Segment? =
        automatic(segments, kept).firstOrNull { it.startTime > position && it.endTime > it.startTime }

    fun highlight(segments: List<Segment>, position: Double): Segment? = segments.firstOrNull {
        it.category == "poi_highlight" && it.behavior == Segment.Behavior.PromptToSkip && it.startTime - position > MIN_HIGHLIGHT_DISTANCE_SECONDS
    }

    /** The segment that the seek bar names at a time. The last one is drawn on top. */
    fun at(segments: List<Segment>, time: Double, secondsPerPixel: Double): Segment? {
        val tolerance = maxOf(secondsPerPixel, 0.5)
        return segments.lastOrNull { if (it.isPoint) abs(time - it.startTime) <= tolerance else time in it.startTime..it.endTime }
    }
}

/** The slice `sponsorblock.submission`: the viewer's drafts of new segments. */
@Immutable
@Serializable
data class SegmentSubmission(
    /** What the controls offer: `start`, `end`, `cancel`, `clear` and `menu`. */
    val buttons: List<String> = emptyList(),
    val menuOpen: Boolean = false,
    val pending: Boolean = false,
    val error: String = "",
    val categories: List<Choice> = emptyList(),
    val drafts: List<Draft> = emptyList(),
) {
    @Serializable
    data class Choice(val id: String, val label: String = id)

    @Serializable
    data class Draft(
        val id: String,
        val startTime: Double,
        val endTime: Double? = null,
        val category: String = "sponsor",
        val actionType: String = "skip",
        val previewed: Boolean = false,
        val edit: Edit = Edit(),
        val isPoint: Boolean = false,
        val isFullVideo: Boolean = false,
        val actionTypes: List<Choice> = emptyList(),
    )

    /** The texts in the time fields of a draft, typed ones too before they are saved. */
    @Serializable
    data class Edit(val startTime: String = "", val endTime: String = "")
}

/** The slice `sponsorblock.info`: what others and the viewer say about the segments. */
@Immutable
@Serializable
data class SegmentInfo(val pending: String? = null, val canVote: Boolean = false, val segments: List<Item> = emptyList()) {
    @Serializable
    data class Item(val uuid: String, val category: String = "", val actionType: String = "skip", /** 1 agrees, 0 does not. */ val userVote: Int? = null)
}
