package org.opentubex.app.design

import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextOverflow
import java.text.BreakIterator
import kotlin.math.ceil
import kotlin.math.floor

/** A place where a line may end, which takes no room. */
private const val BREAK = "\u200B"
/** Android keeps words with hyphens in one line, unlike the browsers of the other apps. */
private val HYPHENS = Regex("""(?<=[\p{L}\p{N}])-(?=\p{L})""")

/**
 * A title or description of at most [maxLines] lines, which ends with a whole
 * word before the ellipsis. The one of Compose fills its last line with the
 * start of the next word.
 *
 * @param onLayout hears whether something is left out
 */
@Composable
fun FtClampedText(text: String, modifier: Modifier = Modifier, color: Color = Color.Unspecified, maxLines: Int = 2, style: TextStyle = Otx.type.body, onLayout: (isCut: Boolean) -> Unit = {}) {
    val hasHyphens = maxLines > 1 && remember(text) { HYPHENS.containsMatchIn(text) }
    val shown = remember(text, hasHyphens) { AnnotatedString(if (hasHyphens) text.replace(HYPHENS, "-$BREAK") else text) }
    FtClampedText(shown, if (hasHyphens) modifier.semantics { this.text = AnnotatedString(text) } else modifier, color, maxLines, style, onLayout = onLayout)
}

@Composable
fun FtClampedText(text: AnnotatedString, modifier: Modifier = Modifier, color: Color = Color.Unspecified, maxLines: Int = 2, style: TextStyle = Otx.type.body, inlineContent: Map<String, InlineTextContent> = emptyMap(), onLayout: (isCut: Boolean) -> Unit = {}) {
    val content = color.takeOrElse { LocalContentColor.current }
    val measurer = rememberTextMeasurer(1)
    val shown = remember { arrayOfNulls<TextLayoutResult>(1) }
    Text(
        text,
        modifier.drawWithContent {
            val layout = shown[0]
            if (layout == null || !layout.multiParagraph.didExceedMaxLines) return@drawWithContent drawContent()
            val line = layout.lineCount - 1
            val dots = measurer.measure("…", style)
            val width = dots.size.width.toFloat()
            val start = layout.getLineStart(line)
            fun trimmed(offset: Int): Int {
                var last = offset
                while (last > start && text[last - 1].let { it.isWhitespace() || it == BREAK[0] }) last--
                return last
            }
            val visibleEnd = trimmed(layout.getLineEnd(line, visibleEnd = true))
            var end = visibleEnd
            val isRtl = end > start && layout.getParagraphDirection(start) == ResolvedTextDirection.Rtl
            // Where a line breaks without a space, such as after an emoji, its end is where the next one starts.
            val next = layout.getLineEnd(line)
            fun edge(offset: Int) = if (offset < next) layout.getHorizontalPosition(offset, usePrimaryDirection = true) else if (isRtl) layout.getLineLeft(line) else layout.getLineRight(line)
            fun fits(offset: Int) = if (isRtl) edge(offset) - width >= 0f else edge(offset) + width <= size.width
            if (end > start && !fits(end)) {
                val words = BreakIterator.getWordInstance()
                words.setText(text.text.substring(start, visibleEnd))
                while (end > start && !fits(end)) end = trimmed(start + words.preceding(end - start))
                // A word that fills the line alone loses only its end.
                if (end == start) {
                    end = visibleEnd
                    while (end > start && !fits(end)) end--
                }
            }
            val x = if (end <= start) 0f else edge(end)
            val top = layout.getLineTop(line)
            clipRect(if (isRtl) 0f else ceil(x), top, if (isRtl) floor(x) else size.width, size.height, ClipOp.Difference) { this@drawWithContent.drawContent() }
            drawText(dots, content, Offset(if (isRtl) x - width else x, layout.getLineBaseline(line) - dots.firstBaseline))
        },
        color, maxLines = maxLines, overflow = TextOverflow.Clip, style = style, inlineContent = inlineContent, onTextLayout = { shown[0] = it; onLayout(it.multiParagraph.didExceedMaxLines) },
    )
}
