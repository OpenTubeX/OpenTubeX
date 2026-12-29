package org.opentubex.app.player.captions

import androidx.compose.runtime.Immutable
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.opentubex.app.core.CoreTransport

/** A line of captions with its own style and place, see src/nativeCore/watch/captionCues.js. Times are in seconds. */
@Immutable
@Serializable
data class Cue(
    val start: Double,
    val end: Double,
    val spans: List<Span>,
    /** Where it belongs, in percent of the picture. */
    val region: Region = Region(),
    val align: Align = Align.Center,
    val vertical: Vertical = Vertical.Bottom,
    val writing: String = "horizontal",
    val rtl: Boolean = false,
    /** Its spans bring their backgrounds, so the settings paint none. */
    val ownBackground: Boolean = false,
) {
    @Serializable
    data class Region(val left: Float = 0f, val top: Float = 0f, val width: Float = 100f, val height: Float = 100f)

    @Serializable
    enum class Align { @SerialName("left") Left, @SerialName("center") Center, @SerialName("right") Right }

    @Serializable
    enum class Vertical { @SerialName("top") Top, @SerialName("center") Center, @SerialName("bottom") Bottom }

    val isVertical get() = writing != "horizontal"
    /** The time of a word that appears later than its line. */
    val steps get() = spans.mapNotNull(Span::start)
}

@Immutable
@Serializable
data class Span(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val underline: Boolean = false,
    /** `#AARRGGBB`. Without one, the color of the settings applies. */
    val color: String? = null,
    val background: String? = null,
    val edge: Edge? = null,
    /** A list of fonts as CSS writes it. */
    val family: String? = null,
    /** Relative to the size of the captions. */
    val size: Float? = null,
    /** When it appears, null for the start of the line. */
    val start: Double? = null,
) {
    @Serializable
    data class Edge(val type: String, val color: String)
}

/** The cues of a track, which can overlap, found by time without going through all of them. */
class CueList(cues: List<Cue>) {
    private val cues = cues.sortedBy(Cue::start)
    /** The latest end of each cue and those before it. */
    private val latestEnd = DoubleArray(cues.size).also { ends ->
        var latest = Double.NEGATIVE_INFINITY
        this.cues.forEachIndexed { index, cue ->
            latest = maxOf(latest, cue.end)
            ends[index] = latest
        }
    }
    val isEmpty get() = cues.isEmpty()

    fun at(time: Double): List<Cue> {
        var index = lastStartedAt(time)
        val found = ArrayDeque<Cue>()
        while (index >= 0 && latestEnd[index] > time) {
            if (cues[index].end > time) found.addFirst(cues[index])
            index--
        }
        return found
    }

    private fun lastStartedAt(time: Double): Int {
        var low = 0
        var high = cues.size
        while (low < high) {
            val middle = (low + high) ushr 1
            if (cues[middle].start <= time) low = middle + 1 else high = middle
        }
        return low - 1
    }

    companion object {
        val EMPTY = CueList(emptyList())
    }
}

/** How captions look, the setting `defaultCaptionSettings`. Its names are those of helpers/player/caption-settings.js. */
@Immutable
@Serializable
data class CaptionStyle(
    val fontFamily: String = DEFAULT,
    val fontColor: String = "",
    val fontOpacity: Float? = null,
    val fontScaleFactor: Float = 1f,
    val backgroundColor: String = "",
    val backgroundOpacity: Float? = null,
    val characterEdgeStyle: String = DEFAULT,
    val positionArea: String = DEFAULT,
) {
    /** The size of the text in dp for a player this high. */
    fun fontSize(playerHeight: Float): Float {
        val size = BASE_SIZE * maxOf(MIN_SCALE, playerHeight / REFERENCE_HEIGHT)
        return minOf(size * fontScaleFactor, playerHeight * MAX_HEIGHT_SHARE)
    }

    val shownBackgroundOpacity get() = backgroundOpacity ?: if (backgroundColor.isEmpty()) 0.8f else 1f

    companion object {
        const val DEFAULT = "DEFAULT"
        val FONT_FAMILIES = listOf(DEFAULT, "MONOSPACED_SERIF", "PROPORTIONAL_SERIF", "MONOSPACED_SANS_SERIF", "PROPORTIONAL_SANS_SERIF")
        /** With the names of static/locales. */
        val COLORS = linkedMapOf(
            "" to "Default", "#fff" to "White", "#ff0" to "Yellow", "#0f0" to "Green", "#0ff" to "Cyan", "#00f" to "Blue",
            "#f0f" to "Magenta", "#f00" to "Red", "#080808" to "Black",
        )
        val FONT_OPACITIES = listOf(null, 0.25f, 0.5f, 0.75f, 1f)
        val EDGES = listOf(DEFAULT, "NONE", "DROP_SHADOW", "RAISED", "DEPRESSED", "OUTLINE")
        val POSITIONS = listOf(
            DEFAULT, "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT",
        )
        val SCALE = 0.5f..4f
        const val STEP = 0.05f
        private const val REFERENCE_HEIGHT = 540f
        private const val MIN_SCALE = 0.5f
        private const val BASE_SIZE = 20f
        private const val MAX_HEIGHT_SHARE = 0.1f

        /** All names are written, as older versions of the setting are told apart by those that are missing. */
        fun encode(style: CaptionStyle): String = Json(CoreTransport.json) { encodeDefaults = true; explicitNulls = true }.encodeToString(style)

        fun parse(value: String): CaptionStyle =
            runCatching { CoreTransport.json.decodeFromString<CaptionStyle>(value) }.getOrDefault(CaptionStyle())
                .let { it.copy(fontScaleFactor = it.fontScaleFactor.coerceIn(SCALE)) }
    }
}
