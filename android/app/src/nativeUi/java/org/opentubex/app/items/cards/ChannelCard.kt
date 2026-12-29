package org.opentubex.app.items.cards

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtChannelName
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.userText
import org.opentubex.app.items.FollowButton
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemLayout
import org.opentubex.app.items.ItemView
import org.opentubex.app.items.PodcastButton
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.keys.tile

private val PICTURE = 130.dp

/** A channel of YouTube or another site, a podcast, or a hashtag, which all have a round picture and a button. */
@Composable
internal fun ChannelCard(item: ListItem, layout: ItemLayout, target: ItemTarget?, actions: ItemActions) {
    val density = Otx.density
    val interactions = remember { MutableInteractionSource() }
    val isList = layout.view == ItemView.List
    val title = Otx.type.body.copy(fontSize = if (isList) 20.sp else 18.sp, lineHeight = if (isList) 26.sp else 23.4.sp).userText()
    val info = Otx.type.supporting.copy(fontSize = if (isList) 14.sp else 13.sp, lineHeight = if (isList) 18.sp else 17.sp)
    CardFrame(
        onOpen = if (item.route == null) null else ({ actions.open(item) }),
        // A podcast leads nowhere.
        onMenu = if (item.route == null) null else actions.menuOf(item, target),
        modifier = Modifier.tile(isVideo = false),
        stops = FocusDirection.Down,
        interactions = interactions,
    ) {
        if (isList) {
            Row(Modifier.fillMaxWidth().padding(6.dp * density), Arrangement.spacedBy(20.dp)) {
                Box(Modifier.width(layout.thumbnailWidth), Alignment.Center) { Picture(item, minOf(PICTURE, Otx.window.width * if (Otx.window.isNarrow) 0.3f else 0.25f)) }
                // The button goes below the name where there is no room beside it.
                WrapRow(12.dp, Modifier.weight(1f), rowGap = 5.dp, alignment = Alignment.CenterVertically) {
                    Column(Modifier.widthIn(min = 160.dp)) { Details(item, title, info, TextAlign.Start) }
                    if (item.canSubscribe) ChannelButton(item, layout.buttonWidth)
                }
            }
        } else {
            Column(
                Modifier.fillMaxWidth().padding(start = 6.dp * density, top = 6.dp * density, end = 6.dp * density, bottom = 16.dp * density),
                Arrangement.spacedBy(12.dp * density),
                Alignment.CenterHorizontally,
            ) {
                Picture(item, PICTURE)
                Column(horizontalAlignment = Alignment.CenterHorizontally) { Details(item, title, info, TextAlign.Center) }
                if (item.canSubscribe) Box(Modifier.padding(vertical = 5.dp)) { ChannelButton(item, layout.buttonWidth) }
            }
        }
    }
}

@Composable
private fun Picture(item: ListItem, size: Dp) = when {
    item.type == "hashtag" -> Box(Modifier.size(size), Alignment.Center) { FtIcon("hashtag", null, Modifier.size(size), Otx.colors.text) }
    item.isGame -> ItemImage(item.thumbnail, Modifier.size(size * 5 / 7, size).clip(Otx.shapes.small), ContentScale.Fit, "gamepad", size / 2, isContent = false)
    else -> FtAvatar(item.thumbnail, size, fallbackIcon = if (item.type == "podcast") "podcast" else "circle-user")
}

@Composable
private fun Details(item: ListItem, title: TextStyle, info: TextStyle, align: TextAlign) {
    val channel = item.channel
    FtChannelName(item.title, Modifier, channel?.verified == true, channel?.artist == true, color = Otx.colors.text, style = title.copy(textAlign = align), maxLines = Int.MAX_VALUE)
    val color = Otx.colors.textSecondary
    val facts = listOfNotNull(
        channel?.platform?.let { platform -> @Composable { IconText(platform.icon ?: "globe", platform.name, info, color) } },
        (channel?.handle ?: channel?.name?.takeIf { item.type == "podcast" && it.isNotEmpty() })?.let { handle -> @Composable { Fact(handle, info, color) } },
        item.count?.let { count -> @Composable { Fact(count, info, color) } },
    )
    if (facts.isNotEmpty()) DottedFacts(facts, align, color, Modifier.padding(top = if (align == TextAlign.Center) 8.dp * Otx.density else 5.dp))
    if (item.tags.isNotEmpty()) TagLine(item.tags, Modifier.padding(top = 5.dp))
    if (align == TextAlign.Start && !Otx.window.isNarrow) item.description?.let { Description(it, color) }
}

@Composable
private fun Fact(text: String, style: TextStyle, color: Color) = Text(text, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)

/** Facts with dots between them on one line, or below each other without dots where they don't fit. */
@Composable
private fun DottedFacts(facts: List<@Composable () -> Unit>, align: TextAlign, color: Color, modifier: Modifier) {
    androidx.compose.ui.layout.Layout(
        contents = facts + @Composable { repeat(facts.size - 1) { Spacer(Modifier.size(3.dp).background(color, CircleShape)) } },
        modifier,
    ) { groups, constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val parts = groups.take(facts.size).mapNotNull { it.firstOrNull()?.measure(loose) }
        val gap = 10.dp.roundToPx()
        val total = parts.sumOf { it.width } + gap * (parts.size - 1)
        val height = parts.maxOf { it.height }
        if (total <= constraints.maxWidth) {
            val dots = groups.last().map { it.measure(loose) }
            layout(total, height) {
                var x = 0
                parts.forEachIndexed { index, part ->
                    part.placeRelative(x, (height - part.height) / 2)
                    x += part.width
                    dots.getOrNull(index)?.let { it.placeRelative(x + (gap - it.width) / 2, (height - it.height) / 2) }
                    x += gap
                }
            }
        } else {
            val width = parts.maxOf { it.width }
            layout(width, parts.sumOf { it.height }) {
                var y = 0
                for (part in parts) {
                    part.placeRelative(if (align == TextAlign.Center) (width - part.width) / 2 else 0, y)
                    y += part.height
                }
            }
        }
    }
}

/** What follows the channel, podcast or feed. */
@Composable
private fun ChannelButton(item: ListItem, minWidth: Dp) {
    val channel = item.channel ?: return
    when (item.type) {
        "channel" -> SubscribeButton(item.id, item.title, thumbnail = item.thumbnail, handle = channel.handle, minWidth = minWidth)
        "platformChannel" -> channel.platform?.let { FollowButton(it.id, item.id) }
        "podcast" -> PodcastButton(feedUrl = item.id, isFollowed = channel.subscribed)
    }
}

/** The box art of a category of another site. */
@Composable
internal fun CategoryCard(item: ListItem, actions: ItemActions, onOpen: ((ListItem) -> Boolean)?) {
    val density = Otx.density
    val interactions = remember { MutableInteractionSource() }
    CardFrame(onOpen = { actions.open(item, null, onOpen) }, onMenu = actions.menuOf(item, target = null), interactions = interactions) {
        Column(Modifier.fillMaxWidth().padding(start = 6.dp * density, top = 6.dp * density, end = 6.dp * density, bottom = 16.dp * density)) {
            CardThumbnail(item, interactions, ratio = BOX_ART_RATIO)
            val title = Otx.type.body.copy(fontSize = 18f.sp, lineHeight = 23.4f.sp)
            TooltipArea(item.title, Modifier.padding(top = 12.dp * density)) {
                FtClampedText(item.title, color = Otx.colors.text, maxLines = titleLines(interactions), style = title)
            }
            item.count?.let { Text(it, Modifier.padding(top = 8.dp * density), Otx.colors.textTertiary, style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 17.sp)) }
        }
    }
}
