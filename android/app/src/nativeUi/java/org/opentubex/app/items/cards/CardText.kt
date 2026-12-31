package org.opentubex.app.items.cards

import android.util.SparseIntArray
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtChannelName
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.hasKeyFocus
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.model.ItemTag
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem

/** Lines of a card's title, by the setting. The card that keys are on shows all of it, see _ft-list-item.scss. */
@Composable
internal fun titleLines(card: InteractionSource): Int {
    val limit by rememberSetting("titleLineLimit", 2)
    return if (limit <= 0 || card.hasKeyFocus()) Int.MAX_VALUE else limit
}

private const val DOT = "dot"

/** What a mouse shows of a title that [titleLines] can cut off, see `fullTitleTooltip` in FtListVideo.vue. */
@Composable
private fun wholeTitle(item: ListItem): String? {
    val limit by rememberSetting("titleLineLimit", 2)
    return item.title.takeIf { limit > 0 }
}

/** The title of an entry, after a dot while it is new, and with the switch between DeArrow's and the original one. */
@Composable
internal fun CardTitle(item: ListItem, interactions: InteractionSource, style: TextStyle, color: Color, modifier: Modifier = Modifier, onToggleDeArrow: (() -> Unit)? = null) {
    val maxLines = titleLines(interactions)
    Row(modifier) {
        TooltipArea(wholeTitle(item), Modifier.weight(1f)) {
            if (item.isNew) NewTitle(item.title, style, color, maxLines)
            else FtClampedText(item.title, color = color, maxLines = maxLines, style = style)
        }
        val deArrow = item.deArrow
        if (deArrow != null && onToggleDeArrow != null) DeArrowToggle(deArrow.showsOriginal, onToggleDeArrow)
    }
}

@Composable
private fun NewTitle(title: String, style: TextStyle, color: Color, maxLines: Int) {
    val label = t("Subscriptions.New Since Last Refresh")
    FtClampedText(
        buildAnnotatedString {
            appendInlineContent(DOT, label)
            append(title)
        },
        color = color, maxLines = maxLines, style = style,
        inlineContent = mapOf(DOT to InlineTextContent(Placeholder(0.75.em, 0.4.em, PlaceholderVerticalAlign.TextCenter)) { NewDot(style.fontSize, label) }),
    )
}

@Composable
private fun NewDot(fontSize: TextUnit, label: String) {
    val size = with(LocalDensity.current) { (fontSize * 0.4f).toDp() }
    Spacer(Modifier.size(size).background(Otx.colors.primary, CircleShape).semantics { contentDescription = label })
}

/** DeArrow's logo. Its touch target reaches past the title's line, which it must not make taller. */
@Composable
internal fun DeArrowToggle(showsOriginal: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val label = if (showsOriginal) t("Video.DeArrow.Show Modified Details") else t("Video.DeArrow.Show Original Details")
    Box(Modifier.size(32.dp, 20.dp), Alignment.Center) {
        Spacer(
            Modifier
                .requiredSize(48.dp)
                .focusRing(interactions, 24.dp)
                .combinedClickable(interactions, indication = null, onClickLabel = label, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .padding(16.dp)
                .drawBehind {
                    val radius = size.minDimension / 2
                    drawCircle(if (showsOriginal) Color(0xFF242424) else Color(0xFF1213BD), radius)
                    drawCircle(if (showsOriginal) Color(0xFFBEBEBE) else Color(0xFF88C9F9), radius * 8.3f / 12)
                    drawCircle(if (showsOriginal) Color(0xFF545454) else Color(0xFF0A62A5), radius * 3.8f / 12)
                },
        )
    }
}

/** Who made it: the pictures of the channels and their name, which lead to them. Without a page of their own, they have the card's menu. */
@Composable
internal fun ChannelLine(item: ListItem, target: ItemTarget?, actions: ItemActions, style: TextStyle, color: Color, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE, onClickOverride: (() -> Unit)? = null) {
    val channel = item.channel ?: return
    val isPlaylist = item.type == "playlist" || item.type == "platformPlaylist"
    val opens = onClickOverride != null || channel.route != null || channel.collaboration || item.streamTogether != null
    val interactions = remember { MutableInteractionSource() }
    ExactTouches {
        Row(
            modifier.then(
                if (!opens) Modifier
                else Modifier
                    .focusRing(interactions)
                    .clickableLink(interactions, if (channel.route == null) actions.menuOf(item, target) else ({ actions.openChannelMenu(item) }), onClick = onClickOverride ?: { actions.openChannel(item) }),
            ),
            Arrangement.spacedBy(6.dp),
            Alignment.CenterVertically,
        ) {
            if (channel.avatars.isNotEmpty()) AvatarStack(channel.avatars, modifier = if (isPlaylist || item.type == "media") Modifier else Modifier.padding(horizontal = 2.dp))
            FtChannelName(
                channel.name, Modifier.weight(1f, fill = false), channel.verified, channel.artist,
                subscribedLabel = if (!channel.subscribed) null else if (item.type == "media") t("Subscriptions.Platforms.Following") else t("Comments.Subscribed"),
                color = color, style = style.copy(fontWeight = if (isPlaylist) FontWeight.Normal else FontWeight.Medium).userText(), maxLines = maxLines,
            )
            channel.moreChannels?.let { Text(it, color = color, maxLines = 1, style = style.copy(fontWeight = FontWeight.SemiBold)) }
            channel.platform?.icon?.let { FtIcon(it, channel.platform.name, Modifier.size(iconSizeFor(style.fontSize * 0.85f)), Otx.colors.textTertiary) }
        }
    }
}

/** Links in a card react to no more than what shows of them, as Compose would also give them touches on the title above. */
@Composable
private fun ExactTouches(content: @Composable () -> Unit) {
    val base = LocalViewConfiguration.current
    val exact = remember(base) { object : ViewConfiguration by base { override val minimumTouchTargetSize = DpSize(24.dp, 24.dp) } }
    CompositionLocalProvider(LocalViewConfiguration provides exact, content = content)
}

/** The pictures of several channels overlap, with a ring in the page's color between them. */
@Composable
internal fun AvatarStack(avatars: List<String?>, size: Dp = 24.dp, modifier: Modifier = Modifier) {
    val ring = Otx.colors.card
    Row(modifier, Arrangement.spacedBy((-8).dp)) {
        for (avatar in avatars) {
            FtAvatar(avatar, size, if (avatars.size == 1) Modifier else Modifier.drawBehind { drawCircle(ring, this.size.minDimension / 2 + 2.dp.toPx()) })
        }
    }
}

/** An icon and a text, such as the number of views. */
@Composable
internal fun IconText(icon: String, text: String, style: TextStyle, color: Color, modifier: Modifier = Modifier, maxLines: Int = 1) = Row(modifier, verticalAlignment = if (maxLines == 1) Alignment.CenterVertically else Alignment.Top) {
    // Icons are a bit wider than what they show.
    val gap = with(LocalDensity.current) { (style.fontSize * 0.45f).toDp() }
    ItemIcon(icon, null, Modifier.alpha(0.8f).size(iconSizeFor(style.fontSize)), color)
    Text(text, Modifier.padding(start = gap), color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = style)
}

/** Views, date and what else the core tells about a video, in as many rows as they need. */
@Composable
internal fun MetadataLines(item: ListItem, target: ItemTarget?, actions: ItemActions, style: TextStyle, color: Color) {
    val hasFacts = item.views != null || item.date != null || item.hiddenVideos != null || item.category != null
    val gap = with(LocalDensity.current) { style.fontSize.toDp() }
    if (hasFacts) WrapRow(gap) {
        item.views?.let { IconText(if (item.isLive || item.badge?.kind == "station") "users" else "eye", it, style, color) }
        item.category?.let { category ->
            val route = category.route
            IconText(
                "icons", category.name, style, color,
                if (route == null) Modifier else Modifier.clickableLink(onMenu = actions.menuOf(item, target)) { actions.openRoute(route, category.name) },
            )
        }
        item.date?.let { IconText("clock", it, style, color, maxLines = 2) }
        item.hiddenVideos?.let { IconText("eye-slash", it, style, color) }
    }
    item.watchDate?.let { IconText("clock-rotate-left", it, style, color, maxLines = 3) }
}

/**
 * Places its children in rows, starting a new one where the next does not fit. Simpler and faster than a FlowRow, as cards have many.
 *
 * @param alignment of children that are lower than their row
 */
@Composable
internal fun WrapRow(
    gap: Dp,
    modifier: Modifier = Modifier,
    rowGap: Dp = 0.dp,
    alignment: Alignment.Vertical = Alignment.Top,
    content: @Composable () -> Unit,
) = Layout(content, modifier) { measurables, constraints ->
    val space = gap.roundToPx()
    val placeables = measurables.map { it.measure(constraints.copy(minWidth = 0, minHeight = 0)) }
    val places = ArrayList<Pair<Int, Int>>(placeables.size)
    /** The heights of the rows by where they start. */
    val heights = SparseIntArray()
    var x = 0
    var y = 0
    var rowHeight = 0
    var width = 0
    for (placeable in placeables) {
        if (x > 0 && x + placeable.width > constraints.maxWidth) {
            x = 0
            y += rowHeight + rowGap.roundToPx()
            rowHeight = 0
        }
        places += x to y
        width = maxOf(width, x + placeable.width)
        x += placeable.width + space
        rowHeight = maxOf(rowHeight, placeable.height)
        heights.put(y, rowHeight)
    }
    layout(width.coerceIn(constraints.minWidth, constraints.maxWidth), (y + rowHeight).coerceAtLeast(constraints.minHeight)) {
        placeables.forEachIndexed { index, placeable ->
            val (left, top) = places[index]
            placeable.placeRelative(left, top + alignment.align(placeable.height, heights[top]))
        }
    }
}

/** What is special about a video, such as 4K, or that it is for members only. */
@Composable
internal fun TagLine(tags: List<ItemTag>, modifier: Modifier = Modifier) = WrapRow(4.dp, modifier, rowGap = 4.dp) {
    for (tag in tags) {
        val color = when (tag.id) {
            "members" -> Otx.colors.token("members-only-color", Otx.colors.textSecondary)
            else -> Otx.colors.textSecondary
        }
        TagFrame(Modifier.padding(horizontal = 6.dp, vertical = 3.dp), 3.dp) {
            if (tag.icon != null) FtIcon(tag.icon, null, Modifier.size(iconSizeFor(11.sp)), color)
            Text(tag.label, color = color, maxLines = 1, style = Otx.type.caption.copy(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.SemiBold))
        }
    }
}

@Composable
private fun TagFrame(padding: Modifier, gap: Dp, content: @Composable RowScope.() -> Unit) = Row(
    Modifier
        .background(Otx.colors.cardInset, Otx.shapes.extraSmall)
        .border(lineWidth(1.dp), Otx.colors.textSecondary.copy(alpha = 0.4f), Otx.shapes.extraSmall)
        .then(padding),
    Arrangement.spacedBy(gap),
    Alignment.CenterVertically,
    content,
)

/** The chapters, expiry and muted parts of an item of another site. Narrow cards show only the values. */
@Composable
internal fun MediaTags(item: ListItem, onChapters: () -> Unit, modifier: Modifier = Modifier) {
    if (item.chapters.isEmpty() && item.expires == null && item.muted == null) return
    BoxWithConstraints(modifier) {
        val isNarrow = maxWidth < 440.dp
        val style = Otx.type.caption.copy(lineHeight = 14.sp)
        WrapRow(6.dp, rowGap = 6.dp) {
            if (item.chapters.isNotEmpty()) ChaptersChip(item.chapters.size, showsLabel = maxWidth >= 320.dp, style, onChapters)
            item.expires?.let { ValueTag("hourglass-end", if (isNarrow) it.short else it.label, it.label, style) }
            item.muted?.let { ValueTag("volume-xmark", if (isNarrow) it.short else it.label, it.label, style) }
        }
    }
}

@Composable
private fun ValueTag(icon: String, text: String, label: String, style: TextStyle) =
    TooltipArea(label, Modifier.semantics { contentDescription = label }) {
        TagFrame(Modifier.padding(horizontal = 7.dp, vertical = 4.dp), 5.dp) {
            FtIcon(icon, null, Modifier.size(iconSizeFor(12.sp)), Otx.colors.textSecondary)
            Text(text, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
        }
    }

@Composable
private fun ChaptersChip(count: Int, showsLabel: Boolean, style: TextStyle, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val label = t("Chapters.Chapters")
    Row(
        Modifier
            .border(lineWidth(1.dp), Otx.colors.textSecondary.copy(alpha = 0.5f), Otx.shapes.small)
            .focusRing(interactions, 8.dp * Otx.shapes.roundness)
            .combinedClickable(interactions, indication = null, role = Role.Button, onClickLabel = label, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 3.dp),
        Arrangement.spacedBy(6.dp),
        Alignment.CenterVertically,
    ) {
        FtIcon("list-ol", if (showsLabel) null else label, Modifier.size(iconSizeFor(12.sp)), Otx.colors.textSecondary)
        if (showsLabel) Text(label, color = Otx.colors.textSecondary, maxLines = 1, style = style)
        Text(
            count.toString(), Modifier.background(Otx.colors.cardInset, Otx.shapes.extraSmall).padding(horizontal = 5.dp, vertical = 2.dp),
            maxLines = 1, style = style.copy(fontWeight = FontWeight.SemiBold),
        )
    }
}
