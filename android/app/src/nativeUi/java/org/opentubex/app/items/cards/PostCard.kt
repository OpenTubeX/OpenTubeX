package org.opentubex.app.items.cards

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.inert
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.ItemView
import org.opentubex.app.items.act
import org.opentubex.app.items.cardKeys
import org.opentubex.app.items.rememberItemMetrics
import org.opentubex.app.items.sheets.showShareMenu
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.Post
import org.opentubex.app.model.PostImage
import org.opentubex.app.model.ShareInput
import org.opentubex.app.model.TextTranslation
import org.opentubex.app.shell.keys.tile

/** Between an icon and a number that follows it like a word. */
private val WORD_SPACE = 4.5.dp

/** A post in a list, or with [shared] the one inside it that it shares. */
@Serializable
internal data class PostTarget(val list: String, val key: String, val shared: Boolean = false)

@Serializable
private data class RatePost(val list: String, val key: String, val shared: Boolean, val rating: String)

/**
 * A community post with its pictures, video, playlist, poll or shared post.
 *
 * @param isOnItsPage shows it on the post's own page, which its text and comments then don't open
 */
@Composable
fun PostCard(
    item: ListItem,
    target: ItemTarget?,
    actions: ItemActions,
    modifier: Modifier = Modifier,
    place: CardPlace = CardPlace.Alone,
    isOnItsPage: Boolean = false,
    isShared: Boolean = false,
) {
    val post = item.post ?: return
    val roundness = Otx.shapes.roundness
    val outer = 20.dp * roundness
    val inner = 4.dp * roundness
    val shape = if (isShared) Otx.shapes.large else RoundedCornerShape(
        topStart = if (place.isFirst) outer else inner, topEnd = if (place.isFirst) outer else inner,
        bottomStart = if (place.isLast) outer else inner, bottomEnd = if (place.isLast) outer else inner,
    )
    val interactions = remember { MutableInteractionSource() }
    val text = Otx.type.plain
    Column(
        modifier
            .fillMaxWidth()
            .then(if (isShared || target == null) Modifier else Modifier.tile(isVideo = false).cardKeys({ actions.openMenu(target) }, { actions.mark(target) }))
            .clip(shape)
            .background(if (isShared) Otx.colors.card else Otx.colors.cardInset)
            .focusRing(interactions, if (isShared) 16.dp * roundness else outer)
            .then(
                if (isOnItsPage) Modifier
                else Modifier.clickableLink(interactions, actions.menuOf(item, target.takeUnless { isShared })) { actions.open(item, target?.list) },
            )
            .blocksInnerFocus()
            .padding(if (isShared) 12.dp else 16.dp),
    ) {
        Author(item, actions, isShared)
        // An empty paragraph keeps one of its margins.
        if (post.text.text.isEmpty()) Spacer(Modifier.height(16.dp)) else Box(Modifier.padding(vertical = 16.dp)) { RichTextView(post.text, text, actions.navigator::openLink) }
        post.translation?.let { TranslateButton(it, Modifier.offset(y = (-8).dp)) { if (target != null) act("post.translate", PostTarget(target.list, target.key, isShared)) } }
        Attachment(post, target, actions, isShared)
        Footer(item, post, target, actions, isShared, Modifier.padding(top = if (isShared) 8.dp else 12.dp))
    }
}

@Composable
private fun Author(item: ListItem, actions: ItemActions, isShared: Boolean) {
    val channel = item.channel ?: return
    val interactions = remember { MutableInteractionSource() }
    val link = if (channel.route == null) Modifier else Modifier.focusRing(interactions, outset = 4.dp).clickableLink(interactions, { actions.openChannelMenu(item) }) { actions.openChannel(item) }
    val style = Otx.type.plain.copy(fontSize = 15.sp, lineHeight = 19.4.sp)
    Row(verticalAlignment = Alignment.CenterVertically) {
        FtAvatar(channel.avatars.firstOrNull(), if (isShared) 40.dp else 55.dp, Modifier.inert().then(link))
        SharedLine(Modifier.weight(1f, fill = false).padding(start = 10.dp, end = 6.dp), gap = 11.dp) {
            Row(link, verticalAlignment = Alignment.CenterVertically) {
                if (item.isNew) {
                    val label = t("Subscriptions.New Since Last Refresh")
                    Spacer(Modifier.padding(end = 5.dp).size(6.dp).background(Otx.colors.primary, CircleShape).semantics { contentDescription = label })
                }
                Text(channel.name, style = style.copy(fontWeight = FontWeight.Bold).userText())
            }
            item.date?.let { Text(it, style = style) }
        }
    }
}

/** A line in which all texts give up room in proportion to their width when they do not fit, like the items of a flex box. */
@Composable
private fun SharedLine(modifier: Modifier, gap: Dp, content: @Composable () -> Unit) = Layout(content, modifier) { measurables, constraints ->
    val gaps = gap.roundToPx() * (measurables.size - 1).coerceAtLeast(0)
    val room = (constraints.maxWidth - gaps).coerceAtLeast(0)
    val wide = measurables.map { it.maxIntrinsicWidth(Constraints.Infinity) }
    val all = wide.sum()
    val widths = if (all <= room) wide.toMutableList() else wide.mapIndexed { index, width ->
        maxOf((width.toLong() * room / all).toInt(), minOf(measurables[index].minIntrinsicWidth(Constraints.Infinity), room))
    }.toMutableList()
    // What a long word keeps for itself comes out of the widest text.
    val excess = widths.sum() - room
    if (excess > 0) widths.indices.maxBy { widths[it] }.let { widths[it] = (widths[it] - excess).coerceAtLeast(0) }
    val placeables = measurables.mapIndexed { index, measurable -> measurable.measure(Constraints(maxWidth = widths[index])) }
    val height = placeables.maxOfOrNull { it.height } ?: 0
    layout((placeables.sumOf { it.width } + gaps).coerceAtMost(constraints.maxWidth), height) {
        var x = 0
        for (placeable in placeables) {
            placeable.placeRelative(x, (height - placeable.height) / 2)
            x += placeable.width + gap.roundToPx()
        }
    }
}

/** Shows the translation of a text, or its original again. */
@Composable
fun TranslateButton(translation: TextTranslation, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(Color.Transparent, colors.pressed, colors.pressed, radius = 20.dp * roundness, pressedRadius = 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        modifier
            .offset(x = (-10).dp)
            .defaultMinSize(minHeight = 40.dp)
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, enabled = !translation.loading, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp),
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        FtIcon("language", null, Modifier.size(20.dp), colors.textSecondary)
        Text(translation.label, color = colors.textSecondary, style = Otx.type.label)
    }
}

@Composable
private fun Attachment(post: Post, target: ItemTarget?, actions: ItemActions, isShared: Boolean) {
    when {
        post.notice != null -> Text(
            "[${post.notice}]", Modifier.fillMaxWidth(), Otx.colors.text.copy(alpha = 0.85f), textAlign = TextAlign.Center, style = Otx.type.body.copy(fontStyle = FontStyle.Italic),
        )
        post.images.size == 1 -> Picture(post.images[0], Modifier.clip(Otx.shapes.medium))
        post.images.isNotEmpty() -> Pictures(post.images)
        post.poll != null -> PollView(post.poll, isEnabled = target != null) { choice -> if (target != null) act("post.vote", VotePost(target.list, target.key, isShared, choice)) }
        post.shared != null -> PostCard(post.shared, target, actions, isShared = true)
        post.item != null -> AttachedItem(post.item, actions)
    }
}

@Serializable
private data class VotePost(val list: String, val key: String, val shared: Boolean, val choice: Int)

/** A video or playlist as a card of the grid. It is in no list, so it has the menu of its page. */
@Composable
private fun AttachedItem(item: ListItem, actions: ItemActions) = BoxWithConstraints {
    val layout = rememberItemMetrics(maxWidth).layout(ItemKind.Videos, ItemView.FullWidth)
    var isRevealed by remember { mutableStateOf(false) }
    val card = @Composable { ItemCard(item.copy(blocked = false), layout, null, actions) }
    if (item.blocked && !isRevealed) BlockedCover({ isRevealed = true }) { card() } else card()
}

@Composable
private fun Picture(image: PostImage, modifier: Modifier = Modifier) =
    ItemImage(image.url, modifier.fillMaxWidth().aspectRatio((image.ratio ?: 1f).coerceIn(0.4f, 4f)), ContentScale.Crop)

/** Several pictures beside each other, as squares, with their number and place below. */
@Composable
private fun Pictures(images: List<PostImage>) {
    val pager = rememberPagerState { images.size }
    val primary = Otx.colors.primary
    val rest = Otx.colors.text.copy(alpha = 0.35f)
    Box(contentAlignment = Alignment.BottomCenter) {
        HorizontalPager(pager, Modifier.clip(Otx.shapes.medium), pageSpacing = 8.dp) { page ->
            // The row is as high as its first picture.
            ItemImage(images[page].url, Modifier.fillMaxWidth().aspectRatio((images[0].ratio ?: 1f).coerceIn(0.4f, 4f)).clip(Otx.shapes.medium))
        }
        Row(
            Modifier
                .padding(bottom = 12.dp)
                .background(primary.copy(alpha = 0.12f).compositeOver(Otx.colors.card), CircleShape)
                .padding(horizontal = 8.dp, vertical = 6.dp)
                .clearAndSetSemantics {},
            Arrangement.spacedBy(6.dp),
        ) {
            repeat(images.size) { page ->
                val isShown = pager.currentPage == page
                val width by animateDpAsState(if (isShown) 24.dp else 8.dp, Otx.motion.fastSpatial(), label = "dot")
                Spacer(Modifier.size(width.coerceAtLeast(8.dp), 8.dp).background(if (isShown) primary else rest, CircleShape))
            }
        }
    }
}

@Composable
private fun Footer(item: ListItem, post: Post, target: ItemTarget?, actions: ItemActions, isShared: Boolean, modifier: Modifier) {
    val style = Otx.type.body.copy(fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold).tabular()
    fun rate(rating: String) {
        if (target != null) act("post.rate", RatePost(target.list, target.key, isShared, rating))
    }
    val icon = Modifier.size(iconSizeFor(style.fontSize))
    Row(modifier.height(48.dp), verticalAlignment = Alignment.CenterVertically) {
        if (post.canRate) {
            FooterButton(t("YouTube Account.Like"), { rate("LIKE") }, isOn = post.rating == "LIKE") {
                FtIcon(if (post.rating == "LIKE") "thumbs-up-filled" else "thumbs-up", null, icon)
                post.likes?.let { Text(it, style = style) }
            }
            FooterButton(t("YouTube Account.Dislike"), { rate("DISLIKE") }, isOn = post.rating == "DISLIKE") {
                FtIcon(if (post.rating == "DISLIKE") "thumbs-down-filled" else "thumbs-down", null, icon)
            }
        } else if (post.likes != null) {
            val label = t("YouTube Account.Like")
            Row(Modifier.padding(horizontal = 14.dp).semantics(mergeDescendants = true) { contentDescription = "$label ${post.likes}" }, Arrangement.spacedBy(WORD_SPACE), Alignment.CenterVertically) {
                FtIcon("thumbs-up", null, icon)
                Text(post.likes, style = style)
            }
        }
        post.comments?.let { comments ->
            FooterButton(post.commentsLabel ?: comments, { actions.open(item, target?.list) }, gap = WORD_SPACE, onMenu = actions.menuOf(item, target = null)) {
                FtIcon("comment", null, icon)
                Text(comments, style = style)
            }
        }
        if (post.canShare) FtIconButton("share-nodes", t("Share.Share Post"), { showShareMenu(ShareInput(type = "post", id = item.id)) }, iconSize = 24.dp)
        if (!isShared && target != null) FtIconButton("ellipsis-vertical", t("Video.More Options"), { actions.openMenu(target) }, Modifier.padding(start = if (post.canShare) 4.dp else 0.dp), iconSize = 24.dp)
    }
}

@Composable
private fun FooterButton(label: String, onClick: () -> Unit, isOn: Boolean = false, gap: Dp = 6.dp, onMenu: (() -> Unit)? = null, content: @Composable RowScope.() -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(Color.Transparent, colors.pressed, colors.pressed, radius = 24.dp * roundness, pressedRadius = 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides if (isOn) colors.primary else colors.text) {
        Row(
            Modifier
                .height(48.dp)
                .pressSurface(interactions, style)
                .clickableLink(interactions, onMenu, onClick = onClick)
                .semantics { contentDescription = label; selected = isOn }
                .padding(horizontal = 14.dp),
            Arrangement.spacedBy(gap),
            Alignment.CenterVertically,
            content,
        )
    }
}
