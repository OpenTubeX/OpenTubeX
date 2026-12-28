package org.opentubex.app.items.cards

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import org.opentubex.app.design.linkStyles
import org.opentubex.app.design.userText
import org.opentubex.app.model.RichText

/** The core's text with emphasis and links, for [Text]. */
fun RichText.annotated(styles: TextLinkStyles, onLink: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    append(text)
    for (span in spans) {
        val start = span.start.coerceIn(0, text.length)
        val end = span.end.coerceIn(start, text.length)
        if (start == end) continue
        if (span.bold || span.italic || span.strike) {
            addStyle(
                SpanStyle(
                    fontWeight = if (span.bold) FontWeight.Bold else null,
                    fontStyle = if (span.italic) FontStyle.Italic else null,
                    textDecoration = if (span.strike) TextDecoration.LineThrough else null,
                ),
                start, end,
            )
        }
        val link = span.link ?: continue
        addLink(LinkAnnotation.Clickable(link, styles) { onLink(link) }, start, end)
    }
}

/** Text that people wrote, such as a post or description. Its links open in the app where it can show them. */
@Composable
fun RichTextView(text: RichText, style: TextStyle, onLink: (String) -> Unit, modifier: Modifier = Modifier, color: Color = Color.Unspecified, maxLines: Int = Int.MAX_VALUE) {
    val styles = linkStyles()
    val open by rememberUpdatedState(onLink)
    val shown = remember(text, styles) { text.annotated(styles) { open(it) } }
    LinkedText(shown, style.userText(), modifier, color, maxLines)
}
