package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.decode.BitmapFactoryDecoder
import coil3.request.ImageRequest
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.Navigator

/** Above and below a comment. */
private val EDGE = 15.dp
/** What the badge of a linked comment takes, which moves up into the space above the comment. */
private val BADGE = 28.dp
private val BUTTON_ROW = 56.dp
private const val PIN = "pin"

/** Text whose lines are as high as its fonts ask for, as those of the WebView interface. */
@Composable
private fun textStyle(size: TextUnit, weight: FontWeight = FontWeight.Normal): TextStyle =
    Otx.type.supporting.copy(fontSize = size, lineHeight = TextUnit.Unspecified, fontWeight = weight)

/**
 * A comment, or a reply with its place in the thread.
 *
 * @param endsThread whether nothing of its thread follows
 */
@Composable
internal fun CommentRow(
    comments: CommentsUi,
    comment: Comment,
    navigator: Navigator,
    onSeek: ((Double) -> Unit)?,
    layout: ThreadLayout,
    row: ReplyRow? = null,
    endsThread: Boolean = true,
) {
    val avatar = if (row == null) layout.avatar else layout.replyAvatar
    val start = if (row == null) layout.inset else layout.line(row.depth) + layout.gap
    val top = if (comment.highlighted) BADGE else EDGE
    val end = row?.let { LineEnd(layout.gap, top + avatar / 2) }
    val isCapped = row != null && layout.isCapped(row.depth)
    val lineTop = top + if (isCapped) avatar / 2 - EDGE else avatar
    val touchTop = top + if (isCapped) avatar / 2 else avatar
    // The badge of a reply takes no more space than the comment had without it.
    val bottom = (if (row == null) 0.dp else if (comment.highlighted) 2.dp else EDGE) + if (endsThread) EDGE else 0.dp
    Box(Modifier.fillMaxWidth().threadLines(comments, layout, row, end, comment.id, lineTop.takeIf { comment.line != null })) {
        if (row != null && end != null) ParentLine(comments, layout, row, end)
        Column(Modifier.padding(start = start, end = if (row == null) layout.inset else layout.inset + layout.gap, top = if (comment.highlighted) 0.dp else EDGE, bottom = bottom)) {
            if (comment.highlighted) HighlightBadge(t(if (row == null) "Comments.Highlighted comment" else "Comments.Highlighted reply"))
            Row {
                val author = comment.authorRoute?.let { pageLink(it, comment.author, comment.authorThumb) }
                val actions = rememberItemActions(navigator)
                // The name beside it is the same link.
                val link = if (author == null) Modifier else Modifier.clearAndSetSemantics {}.focusProperties { canFocus = false }.clickableLink(null, { actions.openLinkMenu(author) }, null) { actions.openLink(author) }
                if (comment.authorThumb != null) FtAvatar(comment.authorThumb, avatar, link)
                else Initial(comment.author, avatar, link, if (avatar == layout.avatar) 20.sp else 14.sp)
                CommentBody(comments, comment, navigator, onSeek, author, isReply = row != null, Modifier.weight(1f))
            }
        }
        comment.line?.let { OwnLine(comments, layout, row, comment, it, touchTop) }
    }
}

@Composable
private fun HighlightBadge(text: String) = Text(
    text,
    Modifier.padding(bottom = 8.dp).background(Otx.colors.pressed, Otx.shapes.extraSmall).padding(horizontal = 5.dp, vertical = 2.dp),
    style = textStyle(11.sp).copy(lineHeight = 16.sp),
)

/** All that is beside the picture. */
@Composable
private fun CommentBody(comments: CommentsUi, comment: Comment, navigator: Navigator, onSeek: ((Double) -> Unit)?, author: LinkTarget?, isReply: Boolean, modifier: Modifier) = Column(modifier) {
    val account = comments.state?.account
    comment.pinnedBy?.let { PinnedLine(it) }
    if (comment.pinned) PinnedLine(t("Comments.Pinned by you"), isPersonal = true)
    else if (comment.hasPinnedReply) PinnedLine(t("Comments.A reply is pinned"), isPersonal = true)
    AuthorLine(comments, comment, author)
    val isEditing = account != null && account.editing == comment.id
    if (isEditing) {
        Composer(comments, account, ComposerTarget.Edit(comment.id), Modifier.padding(top = 14.dp, bottom = 16.dp), onDone = { comments.close("setEditing") })
    } else {
        SelectionContainer(Modifier.padding(start = 10.dp, top = 14.dp)) { SpanText(comment.text, textStyle(14.sp), navigator::openLink, Modifier.fillMaxWidth(), onTime = onSeek) }
    }
    comment.translation?.let { TranslationButton(it, Modifier.padding(top = 14.dp)) { comments.run("toggleTranslation", comment.id) } }
    comment.image?.let { Attachment(it, Modifier.padding(top = if (comment.translation == null) 14.dp else 8.dp)) }
    val hasActions = comment.canRate || comment.likes != null || comment.isHearted
    if (hasActions) CommentActions(comments, comment, Modifier.padding(start = 10.dp, top = if (isEditing) 0.dp else if (comment.image != null) 8.dp else if (comment.translation != null) 2.dp else 14.dp, bottom = 11.dp))
    else Spacer(Modifier.height(if (comment.image == null && comment.translation == null) 14.dp else 11.dp))
    if (account != null && account.replyingTo == comment.id) {
        Composer(comments, account, ComposerTarget.Reply(comment, isNested = isReply), Modifier.padding(bottom = 16.dp), onDone = { comments.close("setReplyingTo") })
    }
}

@Composable
private fun PinnedLine(text: String, isPersonal: Boolean = false) {
    val icon = iconSizeFor(12.sp)
    val place = with(LocalDensity.current) { Placeholder((icon + 3.dp).toSp(), icon.toSp(), PlaceholderVerticalAlign.TextCenter) }
    Text(
        buildAnnotatedString {
            appendInlineContent(PIN, " ")
            append(text)
        },
        Modifier
            .padding(start = 8.dp, bottom = 5.dp)
            .then(if (isPersonal) Modifier.background(Otx.colors.pressed.copy(alpha = Otx.colors.pressed.alpha * 0.45f), Otx.shapes.extraSmall).padding(horizontal = 5.dp, vertical = 2.dp) else Modifier),
        inlineContent = mapOf(PIN to InlineTextContent(place) { FtIcon("thumbtack", null, Modifier.size(icon)) }),
        style = textStyle(12.sp).userText(),
    )
}

/** The name, what is known about the author, the time, and the tools of a comment, in as many lines as they need. */
@Composable
private fun AuthorLine(comments: CommentsUi, comment: Comment, author: LinkTarget?) = WrapRow(0.dp, Modifier.fillMaxWidth().padding(start = 8.dp), rowGap = 6.dp, Alignment.CenterVertically) {
    val colors = Otx.colors
    val interactions = remember { MutableInteractionSource() }
    val name = remember { MarkedLayout() }
    Text(
        comment.authorSpans?.let { markedText(it) } ?: AnnotatedString(comment.author),
        Modifier
            .then(if (comment.isOwner) Modifier.background(colors.cardInset, Otx.shapes.full).border(lineWidth(1.dp), colors.textTertiary, Otx.shapes.full) else Modifier)
            .then(if (author == null) Modifier else Modifier.focusRing(interactions).clickableLink(author, interactions))
            .then(if (comment.isOwner) Modifier.padding(horizontal = 11.dp, vertical = 2.6.dp) else Modifier)
            .then(if (comment.authorSpans == null) Modifier else Modifier.drawsMarks(name)),
        onTextLayout = name::set,
        style = textStyle(14.sp, FontWeight.Bold).userText(),
    )
    if (comment.verified || comment.verifiedArtist) {
        // As high as the capital letters of the name
        val badge = with(LocalDensity.current) { 12.4.sp.toDp() }
        FtIcon(if (comment.verifiedArtist) "verified-artist" else "verified", t(if (comment.verifiedArtist) "Channel.Official Artist Channel" else "Channel.Verified"), Modifier.padding(start = 4.dp).size(badge).alpha(0.75f))
    }
    if (comment.memberIcon != null) AsyncImage(comment.memberIcon, t("Comments.Member"), Modifier.padding(start = 5.dp).size(14.dp))
    if (comment.subscribed) FtIcon("user-check-filled", t("Comments.Subscribed"), Modifier.padding(horizontal = 3.5.dp).size(iconSizeFor(14.sp)), colors.accent)
    Text(if (comment.isEdited) "${comment.time} ${t("Comments.Edited")}" else comment.time, Modifier.padding(start = 5.dp), style = textStyle(12.sp))
    ToolButton(if (comment.pinned) "thumbtack-slash" else "thumbtack", comment.pinLabel, comment.pinned) { comments.run("togglePin", comment.id) }
    if (comment.watched != null) {
        ToolButton(if (comment.watched) "bell" else "bell-outline", t(if (comment.watched) "Comments.Stop Watching for Replies" else "Comments.Watch for Replies"), comment.watched) { comments.run("toggleWatch", comment.id) }
    }
    ToolButton("link", t("Video.Copy YouTube Link"), isOn = null) { comments.run("copyLink", comment.id) }
}

/** @param isOn for a tool that keeps a state */
@Composable
private fun ToolButton(icon: String, label: String, isOn: Boolean?, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val style = PressStyle(if (isOn == true) colors.pressed else Color.Transparent, colors.pressed, colors.pressed, radius = 11.dp, pressedRadius = 8.dp * Otx.shapes.roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Box(
        Modifier
            .padding(start = 6.dp)
            .size(22.dp)
            .pressSurface(interactions, style, state = isOn)
            .clickable(interactions, null, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                if (isOn != null) toggleableState = ToggleableState(isOn)
            },
        Alignment.Center,
    ) { FtIcon(icon, null, Modifier.size(16.dp), if (isOn == true) colors.onPressed else colors.title) }
}

/** A button in the text of a comment, without a surface until it is touched. */
@Composable
private fun TextButton(onClick: () -> Unit, height: Dp, padding: Dp, gap: Dp, modifier: Modifier, enabled: Boolean, label: String?, content: @Composable RowScope.() -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(Color.Transparent, colors.pressed, colors.pressed, radius = height / 2 * roundness, pressedRadius = 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        modifier
            .heightIn(min = height)
            .pressSurface(interactions, style)
            .clickable(interactions, null, enabled = enabled, role = Role.Button, onClick = onClick)
            .then(if (label == null) Modifier else Modifier.semantics { contentDescription = label })
            .padding(horizontal = padding, vertical = 4.dp),
        Arrangement.spacedBy(gap),
        Alignment.CenterVertically,
    ) { content() }
}

@Composable
private fun TranslationButton(translation: Translation, modifier: Modifier, onClick: () -> Unit) = TextButton(
    onClick, 32.dp, 10.dp, 6.dp, modifier.alpha(if (translation.loading) 0.65f else 1f), enabled = !translation.loading, label = t("Comments.Translating comment, please wait").takeIf { translation.loading },
) {
    if (translation.loading) return@TextButton FtLoader(LoaderSize.Inline, Modifier.size(14.dp))
    FtIcon("language", null, Modifier.size(iconSizeFor(12.sp)), Otx.colors.title)
    Text(translation.label, color = Otx.colors.title, style = textStyle(12.sp, FontWeight.SemiBold))
}

/** A sticker or picture. Animated ones stand still unless the settings let them play or a mouse is over them. */
@Composable
private fun Attachment(image: CommentImage, modifier: Modifier) {
    var hasFailed by remember(image.url) { mutableStateOf(image.url == null) }
    if (hasFailed) return Text(image.unavailableText, modifier.padding(vertical = 8.dp), style = Otx.type.plain)
    val animates by rememberSetting("autoplayCommentAnimations", false)
    val context = LocalContext.current
    val interactions = remember { MutableInteractionSource() }
    val isHovered by interactions.collectIsHoveredAsState()
    val moves = (animates || isHovered) && !Otx.reducedMotion
    val request = remember(image.url, moves) { ImageRequest.Builder(context).data(image.url).apply { if (!moves) decoderFactory(BitmapFactoryDecoder.Factory()).memoryCacheKeyExtra("still", "1") }.build() }
    val ratio = if ((image.width ?: 0) > 0 && (image.height ?: 0) > 0) image.width!!.toFloat() / image.height!! else 1f
    AsyncImage(
        request, image.label.ifEmpty { null },
        modifier.hoverable(interactions).sizeIn(maxWidth = 128.dp, maxHeight = 128.dp).aspectRatio(ratio, matchHeightConstraintsFirst = ratio < 1f).clip(Otx.shapes.medium),
        onError = { hasFailed = true },
    )
}

/** A button that shows or hides the replies on a line, and hangs on it like they do. */
@Composable
internal fun ReplyButtonRow(comments: CommentsUi, layout: ThreadLayout, row: ReplyRow, button: ReplyButton, endsThread: Boolean) {
    val end = LineEnd(15.dp, 26.dp)
    Box(Modifier.fillMaxWidth().threadLines(comments, layout, row, end, commentId = null, own = null)) {
        if (button.action == "toggleReplies") ParentLine(comments, layout, row, end)
        TextButton(
            { if (button.action == "toggleReplies") comments.fold(row.parentId) else comments.run(button.action, row.parentId) },
            height = 40.dp, padding = 16.dp, gap = 12.dp,
            Modifier.padding(start = layout.line(row.depth) + 30.dp, end = layout.inset, top = (BUTTON_ROW - 40.dp) / 2, bottom = (BUTTON_ROW - 40.dp) / 2 + if (endsThread) EDGE else 0.dp),
            enabled = !button.loading,
            label = if (button.loading) t("Comments.Getting comment replies, please wait") else button.accessibleLabel,
        ) {
            if (button.loading) return@TextButton FtLoader(LoaderSize.Inline, Modifier.size(18.dp))
            val color = Otx.colors.title
            val style = textStyle(14.sp, FontWeight.SemiBold)
            Row(Modifier.weight(1f, fill = false), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                if (button.avatar != null) {
                    FtAvatar(button.avatar, 24.dp)
                    Text("•", color = color, style = textStyle(14.sp))
                }
                Text(button.label, color = color, style = style)
            }
            FtIcon(button.icon, null, Modifier.size(iconSizeFor(14.sp)), color)
        }
    }
}
