package org.opentubex.app.platforms.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtInlineButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.linkStyles
import org.opentubex.app.design.press
import org.opentubex.app.design.userText
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.LinkedText

/** Twitch's own sizes. */
private val EMOTE = 28.dp
private val GIANT_EMOTE = 112.dp
private val BADGE = 18.dp

/** `#rrggbb`, as the core writes colors. */
internal fun chatColor(value: String?): Color? = value?.takeIf { it.length == 7 && it[0] == '#' }?.substring(1)?.toLongOrNull(16)?.let { Color(0xFF000000 or it) }

/** What a row does when parts of it are tapped. */
internal class ChatRowActions(
    val openUser: (ChatUser) -> Unit,
    val openThread: (ChatMessage) -> Unit,
    val reply: ((ChatMessage) -> Unit)?,
    val reveal: (String) -> Unit,
    val select: (String) -> Unit,
    val translate: (String) -> Unit,
    val openLink: (String) -> Unit,
)

/**
 * A message, or something that happened in the chat.
 *
 * @param threadId of the thread that shows it, in which only answers to other answers say so
 * @param isRevealed whether the user asked what a removed message said
 */
@Composable
internal fun ChatRow(
    message: ChatMessage,
    actions: ChatRowActions,
    isRevealed: Boolean,
    translation: ChatTranslation?,
    active: ActiveMessage?,
    threadId: String? = null,
) {
    val colors = Otx.colors
    val accent = when (message.accent) {
        "primary" -> colors.accent
        "blue" -> Color(0xFF00A8E8)
        "green" -> Color(0xFF00B36B)
        "orange" -> Color(0xFFF08C00)
        "purple" -> Color(0xFF9146FF)
        else -> null
    }
    val mark = accent ?: colors.accent.takeIf { message.isMention }
    val isMuted = message.accent == "muted"
    val small = Otx.type.caption
    val canReply = actions.reply != null && message.canReply
    val offers = active?.id == message.id && active.offersTranslation
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = if (message.accent != null) 4.dp else 0.dp)
            .clip(Otx.shapes.extraSmall)
            .then(
                if (mark == null) Modifier else Modifier.background(mark.copy(alpha = 0.12f)).drawBehind {
                    val width = 3.dp.toPx()
                    drawRect(mark, Offset(if (layoutDirection == LayoutDirection.Rtl) size.width - width else 0f, 0f), Size(width, size.height))
                }.padding(start = 3.dp),
            )
            .padding(
                when {
                    isMuted -> PaddingValues(horizontal = 8.dp)
                    accent != null -> PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                    else -> (if (message.isMention) 6.dp else 0.dp).let { PaddingValues(it, 5.dp, it, 7.dp) }
                },
            )
            // Selecting shows the Translate button. Links and names take their own taps.
            .pointerInput(message.id, message.canTranslate) { if (message.canTranslate) detectTapGestures { actions.select(message.id) } },
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f)) {
            message.notice?.let { NoticeLine(it, message.time.takeIf { !message.showsContent }, isMuted, actions) }
            message.label?.let { label ->
                Row(Modifier.padding(top = 5.dp, bottom = 2.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    FtIcon(label.icon, null, Modifier.size(iconSizeFor(11.sp)), colors.textSecondary)
                    Text(label.text, color = colors.textSecondary, style = small.copy(fontSize = 11.sp))
                }
            }
            val reply = message.reply
            if (reply != null && reply.id != threadId) Row(
                (if (threadId == null) Modifier.press(t("Twitch Chat.Show Thread")) { actions.openThread(message) } else Modifier).padding(top = 2.dp),
                Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
            ) {
                val style = small.copy(fontSize = 11.sp)
                FtIcon("reply", null, Modifier.size(iconSizeFor(11.sp)), colors.textSecondary)
                Text(t("Twitch Chat.Replying To", "name" to "@${reply.name}"), color = colors.textSecondary, maxLines = 1, style = style.copy(fontWeight = FontWeight.SemiBold))
                Text(
                    if (reply.isDeleted) t("Twitch Chat.Message Deleted") else reply.text, Modifier.weight(1f, fill = false), colors.textSecondary,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.copy(fontStyle = if (reply.isDeleted) FontStyle.Italic else null).userText(),
                )
            }
            if (message.showsContent) MessageText(message, isRevealed, actions)
            if (translation != null && (!message.isDeleted || isRevealed)) Row(Modifier.padding(bottom = 4.dp), Arrangement.spacedBy(4.dp)) {
                if (!translation.loading) FtIcon("language", null, Modifier.padding(top = 2.dp).size(12.dp), colors.textSecondary)
                Text(if (translation.loading) t("Video.Translating Chat Message") else translation.text, color = colors.textSecondary, style = small.userText())
            }
        }
        if (offers) FtInlineButton("language", active.label, { actions.translate(message.id) }, size = 26.dp, iconSize = 16.dp, tint = if (translation == null) colors.text else colors.accent)
        if (canReply) FtInlineButton("reply", t("Twitch Chat.Reply To", "name" to message.name), { actions.reply?.invoke(message) }, Modifier.alpha(0.7f), size = 26.dp, iconSize = 15.dp)
    }
}

@Composable
private fun NoticeLine(notice: ChatNotice, time: String?, isMuted: Boolean, actions: ChatRowActions) = Row(Modifier.padding(top = 5.dp, bottom = 2.dp), Arrangement.spacedBy(6.dp)) {
    val colors = Otx.colors
    val color = if (isMuted) colors.textSecondary else colors.text
    if (time != null) Text(time, color = colors.textTertiary, style = Otx.type.caption)
    FtIcon(notice.icon, null, Modifier.padding(top = 2.dp).size(12.dp), color)
    val text = remember(notice, colors) {
        buildAnnotatedString {
            append(notice.before)
            notice.user?.let { user -> name(user.name, chatColor(user.color) ?: color) { actions.openUser(user) } }
            append(notice.after)
        }
    }
    Text(text, color = color, style = Otx.type.caption.copy(fontWeight = if (isMuted) FontWeight.Normal else FontWeight.SemiBold, fontStyle = if (isMuted) FontStyle.Italic else null))
}

/** A name that opens the card of its viewer. */
private fun AnnotatedString.Builder.name(name: String, color: Color, onOpen: () -> Unit) =
    withLink(LinkAnnotation.Clickable(name, TextLinkStyles(SpanStyle(color, fontWeight = FontWeight.Bold))) { onOpen() }) { append(name) }

/** Everything in one text, so that emotes and badges sit in its lines and long messages wrap around them. */
@Composable
private fun MessageText(message: ChatMessage, isRevealed: Boolean, actions: ChatRowActions) {
    val colors = Otx.colors
    val density = LocalDensity.current
    // Read here, so that an emote whose width becomes known gets its room.
    val widths = message.parts.map { if (it.images.isEmpty()) 0f else ratioOf(it.images) }
    val nameColor = chatColor(message.color) ?: colors.text
    val isHidden = message.isDeleted && !isRevealed
    val deleted = t("Twitch Chat.Message Deleted")
    val hint = t("Video.Click to Reveal")

    val images = remember(message, widths, density) {
        val content = HashMap<String, InlineTextContent>()
        fun add(id: String, width: Float, height: androidx.compose.ui.unit.Dp, image: @Composable () -> Unit) = with(density) {
            // In the size of the design, whatever the font size setting says.
            content[id] = InlineTextContent(Placeholder((height * width).toSp(), height.toSp(), PlaceholderVerticalAlign.TextCenter)) { image() }
        }
        message.source?.let { source -> add("source", 1.22f, BADGE) { ChatImage(source.avatar, null, Modifier.size(BADGE).clip(androidx.compose.foundation.shape.CircleShape)) } }
        message.badges.forEachIndexed { index, badge -> add("badge$index", 1.22f, BADGE) { ChatImage(badge.url, null, Modifier.size(BADGE)) } }
        message.parts.forEachIndexed { index, part ->
            if (part.images.isNotEmpty()) add("part$index", widths[index], if (part.giant) GIANT_EMOTE else EMOTE) { EmoteImage(part.images, part.text) }
        }
        content
    }
    val links = linkStyles()
    val text = remember(message, isHidden, colors, links) {
        buildAnnotatedString {
            message.time?.let { withStyle(SpanStyle(colors.textTertiary)) { append("$it ") } }
            message.source?.let { appendInlineContent("source", it.name) }
            message.badges.forEachIndexed { index, badge -> appendInlineContent("badge$index", badge.title.ifEmpty { " " }) }
            name(message.name, nameColor) { actions.openUser(ChatUser(message.login, message.name, message.color.orEmpty())) }
            withStyle(SpanStyle(letterSpacing = 1.7.sp)) { append(" ") }
            if (isHidden) {
                withLink(LinkAnnotation.Clickable("reveal", TextLinkStyles(SpanStyle(colors.textSecondary, fontStyle = FontStyle.Italic))) { actions.reveal(message.id) }) {
                    append(deleted)
                    withStyle(SpanStyle(fontSize = 11.sp, fontStyle = FontStyle.Normal)) { append("  $hint") }
                }
                return@buildAnnotatedString
            }
            val style = when {
                message.isDeleted -> SpanStyle(colors.textSecondary, fontStyle = FontStyle.Italic)
                message.isAction -> SpanStyle(nameColor, fontStyle = FontStyle.Italic)
                else -> SpanStyle()
            }
            withStyle(style) { message.parts.forEachIndexed { index, part -> part(index, part, links, actions) } }
        }
    }
    // Without a fixed height, a line grows with its emotes instead of letting them cover the one above.
    LinkedText(text, Otx.type.caption.copy(lineHeight = TextUnit.Unspecified).userText(), Modifier.padding(top = 5.dp, bottom = 2.dp), inlineContent = images) { tag, label ->
        // Names and hidden messages are no links.
        if (message.parts.any { it.type == "link" && (it.link ?: it.text) == tag }) LinkTarget(tag, label) else null
    }
}

private fun AnnotatedString.Builder.part(index: Int, part: ChatPart, links: TextLinkStyles, actions: ChatRowActions) {
    when (part.type) {
        "emote" -> appendInlineContent("part$index", part.text.ifEmpty { " " })
        "link" -> (part.link ?: part.text).let { url -> withLink(LinkAnnotation.Clickable(url, links) { actions.openLink(url) }) { append(part.text) } }
        "mention" -> withLink(LinkAnnotation.Clickable("mention", TextLinkStyles(SpanStyle(fontWeight = FontWeight.Bold))) { actions.openUser(ChatUser(part.login ?: return@Clickable, part.text.removePrefix("@"))) }) { append(part.text) }
        "cheer" -> {
            if (part.images.isNotEmpty()) appendInlineContent("part$index", " ")
            withStyle(SpanStyle(chatColor(part.color) ?: Color.Unspecified, fontWeight = FontWeight.Bold)) { append(part.text) }
        }
        else -> append(part.text)
    }
}
