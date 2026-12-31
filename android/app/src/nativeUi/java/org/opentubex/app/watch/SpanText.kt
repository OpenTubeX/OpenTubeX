package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.LocalOtxPalette
import org.opentubex.app.design.Otx
import org.opentubex.app.design.linkStyles
import org.opentubex.app.design.userText
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.linkMenu
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.Route

/** The brands that YouTube shows with their icon, by the names of src/renderer/helpers/descriptionLinkIcons.js. */
private val BRANDS = mapOf(
    "discord" to 0xFF5865F2, "facebook" to 0xFF0866FF, "goodreads" to 0xFF1E1914, "instagram" to 0xFFFF0069, "linkedin" to 0xFF0A66C2,
    "medium" to 0xFF000000, "patreon" to 0xFF000000, "pinterest" to 0xFFBD081C, "reddit" to 0xFFFF4500, "snapchat" to 0xFFFFFC00,
    "soundcloud" to 0xFFFF5500, "spotify" to 0xFF1ED760, "tiktok" to 0xFF000000, "tumblr" to 0xFF36465D, "twitch" to 0xFF9146FF, "twitter" to 0xFF000000,
)
private val DARK_GLYPHS = setOf("snapchat", "spotify")
private const val ICON_SIZE = 18

/**
 * Draws text that the core took apart, with its links, timestamps, emoji and
 * icons.
 *
 * @param onTime seeks the video. Without it, timestamps are plain text.
 */
@Composable
fun SpanText(
    spans: List<Span>,
    style: TextStyle,
    onLink: (String) -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    onTime: ((Double) -> Unit)? = null,
    maxLines: Int = Int.MAX_VALUE,
    /** Emoji are drawn this large instead of as the text says, in sp. */
    imageSize: Float? = null,
    onTextLayout: (TextLayoutResult) -> Unit = {},
) {
    val links = linkStyles()
    val mark = markStyle()
    val openLink by rememberUpdatedState(onLink)
    val seek by rememberUpdatedState(onTime)
    val seeks = onTime != null
    val text = remember(spans, links, mark, seeks) { spans.annotated(links, mark, { openLink(it) }, if (seeks) ({ seek?.invoke(it) }) else null) }
    val inline = remember(spans, imageSize) { spans.inlineContent(imageSize) }
    val layout = remember { MarkedLayout() }
    val marks = if (spans.any(Span::marked)) Modifier.drawsMarks(layout) else Modifier
    val navigator = LocalNavigator.current
    val menu = Modifier.linkMenu({ layout.result }) { tag, label -> spans.linkTarget(tag, label) ?: navigator.current.at(tag, label) }
    Text(
        text, modifier.then(marks).then(menu), color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, inlineContent = inline, style = style.userText(),
        onTextLayout = {
            layout.set(it)
            onTextLayout(it)
        },
    )
}

/** What the link in a text leads to that has this tag and shows this [label], null for a timestamp. */
internal fun List<Span>.linkTarget(tag: String, label: String): LinkTarget? =
    // Links with an icon show the name of what they lead to instead of their address.
    find { it.link == tag }?.let { LinkTarget(tag, label.trim(), isTitle = it.icon != null) }

/** This page from the time on that a timestamp shows. */
private fun Route.at(tag: String, label: String): LinkTarget? {
    val seconds = tag.removePrefix(TIME).toDoubleOrNull()?.toInt() ?: return null
    // The video alone, without the playlist that it plays in.
    val video = if (path.startsWith("/watch/")) Route(path) else this
    return LinkTarget(video.with("timestamp", "$seconds").fullPath, label, isTime = true)
}

private const val TIME = "time:"
private const val MARK = "mark"

/** The text of what a search found, over what [drawsMarks] draws. */
@Composable
private fun markStyle(): SpanStyle = SpanStyle(LocalOtxPalette.current.controlFill.onAccent)

/** Where the lines of a text are. */
@Stable
internal class MarkedLayout {
    var result: TextLayoutResult? by mutableStateOf(null)
        private set

    fun set(next: TextLayoutResult) {
        result = next
    }
}

/** Fills what a search found in a text, a little wider than the text and with round corners. */
@Composable
internal fun Modifier.drawsMarks(layout: MarkedLayout): Modifier {
    val color = LocalOtxPalette.current.controlFill.accent
    val radius = 4.dp * Otx.shapes.roundness
    return drawBehind {
        val text = layout.result ?: return@drawBehind
        val corner = CornerRadius(radius.toPx())
        val edge = 1.dp.toPx()
        for (mark in text.layoutInput.text.getStringAnnotations(MARK, 0, text.layoutInput.text.length)) {
            for (line in text.getLineForOffset(mark.start)..text.getLineForOffset(mark.end - 1)) {
                val part = maxOf(mark.start, text.getLineStart(line)) until minOf(mark.end, text.getLineEnd(line, visibleEnd = true))
                if (part.isEmpty()) continue
                val letters = part.map(text::getBoundingBox)
                val left = letters.minOf(Rect::left) - edge
                val top = text.getLineTop(line)
                drawRoundRect(color, Offset(left, top), Size(letters.maxOf(Rect::right) + edge - left, text.getLineBottom(line) - top), corner)
            }
        }
    }
}

/** A name or other plain text with what a search found in it. */
@Composable
internal fun markedText(spans: List<Span>): AnnotatedString {
    val links = linkStyles()
    val mark = markStyle()
    return remember(spans, links, mark) { spans.annotated(links, mark, onLink = {}, onTime = null) }
}

internal fun List<Span>.annotated(links: TextLinkStyles, mark: SpanStyle, onLink: (String) -> Unit, onTime: ((Double) -> Unit)?): AnnotatedString = buildAnnotatedString {
    forEachIndexed { index, span ->
        if (span.marked) pushStringAnnotation(MARK, "")
        val write = {
            withStyle(span.style(mark)) {
                if (span.icon != null) {
                    appendInlineContent("icon:${span.icon}", " ")
                    append(" ")
                }
                if (span.image != null) appendInlineContent("image:$index", span.image.alt.ifEmpty { " " }) else append(span.text)
            }
        }
        val time = span.timeSeconds
        when {
            time != null && onTime != null -> withLink(LinkAnnotation.Clickable("$TIME$time", links) { onTime(time) }) { write() }
            span.link != null -> withLink(LinkAnnotation.Clickable(span.link, links) { onLink(span.link) }) { write() }
            else -> write()
        }
        if (span.marked) pop()
    }
}

private fun Span.style(mark: SpanStyle) = SpanStyle(
    fontWeight = if (bold) FontWeight.Bold else null,
    fontStyle = if (italic) FontStyle.Italic else null,
    textDecoration = if (strike) TextDecoration.LineThrough else null,
).let { if (marked) it.merge(mark) else it }

internal fun List<Span>.inlineContent(imageSize: Float?): Map<String, InlineTextContent> = buildMap {
    this@inlineContent.forEachIndexed { index, span ->
        if (span.icon != null) {
            put("icon:${span.icon}", InlineTextContent(Placeholder(ICON_SIZE.sp, ICON_SIZE.sp, PlaceholderVerticalAlign.TextCenter)) { LinkIcon(span.icon) })
        }
        val image = span.image ?: return@forEachIndexed
        val size = (imageSize ?: image.size).sp
        put("image:$index", InlineTextContent(Placeholder(size, size, PlaceholderVerticalAlign.TextCenter)) { AsyncImage(image.url, null, Modifier.fillMaxSize()) })
    }
}

/** YouTube's logo is a badge already. The others sit on their brand's color, which keeps their contrast on every theme. */
@Composable
private fun LinkIcon(name: String) {
    if (name == "youtube") return FtIcon("fab:youtube", null, Modifier.fillMaxSize(), Color.Red)
    val brand = BRANDS[name]
    Box(Modifier.fillMaxSize().background(Color(brand ?: 0xFF606060), RoundedCornerShape(4.dp)).padding(3.dp), Alignment.Center) {
        FtIcon(
            if (brand == null) "link" else "fab:${if (name == "twitter") "x" else name}",
            null, Modifier.fillMaxSize(), if (name in DARK_GLYPHS) Color.Black else Color.White,
        )
    }
}
