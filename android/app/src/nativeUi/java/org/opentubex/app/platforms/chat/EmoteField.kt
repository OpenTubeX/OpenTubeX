package org.opentubex.app.platforms.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextGeometricTransform
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

private val WORD = Regex("\\S+")
/** Stands in for the name of an emote. It breaks no line, unlike a wider space would. */
private const val PLACE = "\u00A0"
private val EMOTE_SIZE = 24.dp

/** An emote that the text names, at [start] until [end] of it. */
internal data class EmoteWord(val start: Int, val end: Int, val image: String)

/**
 * The emotes in a text.
 *
 * @param images of the emotes, by name
 * @param typingEnd where a word is being typed, which stays text until it is complete, as it can name an emote on the way
 */
internal fun emoteWords(text: String, images: Map<String, String>, typingEnd: Int): List<EmoteWord> =
    if (images.isEmpty()) emptyList()
    else WORD.findAll(text).mapNotNull { word ->
        val end = word.range.last + 1
        images[word.value]?.takeIf { end != typingEnd }?.let { EmoteWord(word.range.first, end, it) }
    }.toList()

/** What an edit leaves when it reaches into an emote, which goes as a whole. [typed] is the text after the edit. */
internal fun withoutHalfEmotes(before: String, typed: TextFieldValue, emotes: List<EmoteWord>): TextFieldValue {
    val caret = typed.selection.end
    if (typed.text.length != before.length - 1 || !typed.selection.collapsed) return typed
    val cut = emotes.find { caret in it.start until it.end } ?: return typed
    // Only when nothing but the character at the caret left
    if (before.removeRange(caret, caret + 1) != typed.text) return typed
    return TextFieldValue(before.removeRange(cut.start, cut.end), TextRange(cut.start))
}

/**
 * Shows emotes as gaps that their images fill, while the text keeps their names.
 *
 * @param stretch how much wider than itself [PLACE] has to be. Letter spacing would do it as well, but Android
 *   versions disagree about which side of a letter it is on.
 */
internal class EmoteGaps(private val emotes: List<EmoteWord>, private val stretch: Float) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        // The text can be newer than the emotes for a moment.
        val shown = emotes.filter { it.end <= text.length }
        if (shown.isEmpty()) return TransformedText(text, OffsetMapping.Identity)
        val transformed = buildAnnotatedString {
            var from = 0
            for (emote in shown) {
                append(text.subSequence(from, emote.start))
                withStyle(SpanStyle(Color.Transparent, textGeometricTransform = TextGeometricTransform(scaleX = stretch))) { append(PLACE) }
                from = emote.end
            }
            append(text.subSequence(from, text.length))
        }
        return TransformedText(transformed, EmoteOffsets(shown))
    }

    override fun equals(other: Any?) = other is EmoteGaps && other.emotes == emotes && other.stretch == stretch
    override fun hashCode() = emotes.hashCode()
}

/** Each emote takes one character on screen. The caret stays before or after it. */
internal class EmoteOffsets(private val emotes: List<EmoteWord>) : OffsetMapping {
    override fun originalToTransformed(offset: Int): Int {
        var saved = 0
        for (emote in emotes) {
            if (offset <= emote.start) break
            if (offset < emote.end) return emote.start - saved + 1
            saved += emote.end - emote.start - 1
        }
        return offset - saved
    }

    override fun transformedToOriginal(offset: Int): Int {
        var saved = 0
        for (emote in emotes) {
            if (offset <= emote.start - saved) break
            saved += emote.end - emote.start - 1
        }
        return offset + saved
    }
}

/** The state of a message box that shows emotes as their images. */
internal class EmoteFieldState {
    var layout by mutableStateOf<TextLayoutResult?>(null)
    /** See [emoteWords]. */
    var typingEnd by mutableStateOf(-1)
}

/** @param style of the text in the field */
@Composable
internal fun rememberEmoteGaps(emotes: List<EmoteWord>, style: TextStyle): EmoteGaps {
    val size = with(LocalDensity.current) { EMOTE_SIZE.toPx() }
    val measurer = rememberTextMeasurer(1)
    // Widths are whole pixels, which would be far off for a single narrow character.
    val stretch = remember(style, size, measurer) { size * 10 / measurer.measure(PLACE.repeat(10), style).size.width.coerceAtLeast(1) }
    return remember(emotes, stretch) { EmoteGaps(emotes, stretch) }
}

/** The images, over the gaps that the text field left for them. */
@Composable
internal fun EmoteImages(emotes: List<EmoteWord>, state: EmoteFieldState) {
    val layout = state.layout ?: return
    val size = with(LocalDensity.current) { EMOTE_SIZE.toPx() }
    val offsets = remember(emotes) { EmoteOffsets(emotes) }
    Box {
        for (emote in emotes) {
            val place = offsets.originalToTransformed(emote.start)
            if (place >= layout.layoutInput.text.length || layout.layoutInput.text[place] != PLACE[0]) continue
            val box = layout.getBoundingBox(place)
            ChatImage(emote.image, null, Modifier.offset { IntOffset((box.center.x - size / 2).roundToInt(), (box.center.y - size / 2).roundToInt()) }.size(EMOTE_SIZE))
        }
    }
}
