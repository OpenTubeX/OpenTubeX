package org.opentubex.app.items.cards

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.FtChannelName
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.WithBackdrop
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.cardKeys
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.keys.tile
import org.opentubex.app.shell.keys.tileKeys

/**
 * A small card with the thumbnail beside the title, for the shelves of Home.
 *
 * @param list what its menu needs, null for tiles without one
 * @param overlay lies on the thumbnail, such as what kind of upload it is
 */
@Composable
fun MediaTile(
    item: ListItem,
    actions: ItemActions,
    modifier: Modifier = Modifier,
    list: String? = null,
    onOpen: ((ListItem) -> Boolean)? = null,
    overlay: @Composable BoxScope.() -> Unit = {},
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val target = list?.let { ItemTarget(it, item.key) }
    val isTv = LocalShellLayout.current.isTv
    val style = PressStyle(if (isTv) Color.Transparent else colors.cardInset, colors.pressed, colors.pressed, 12.dp * roundness, 8.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    val tile = modifier
        .fillMaxWidth()
        .pressSurface(interactions, style)
        .tile(isVideo = item.playlist == null).tileKeys()
        .cardKeys(actions.menuOf(item, target), onMark = null)
        .clickableLink(interactions, actions.menuOf(item, target)) { actions.open(item, target, onOpen) }
    val text = @Composable { place: Modifier ->
        Column(place, Arrangement.spacedBy(7.dp)) {
            TooltipArea(item.title) { FtClampedText(item.title, style = Otx.type.plain.copy(fontWeight = FontWeight.Bold).userText()) }
            val details = item.channel?.name?.takeIf(String::isNotEmpty) ?: item.playlist?.videoCount?.toLong()?.let { tCount("Global.Counts.Video Count", it) }
            details?.let { Text(it, color = colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.userText()) }
        }
    }
    if (isTv) {
        // Rows of a TV show the picture above the title.
        Column(tile.padding(6.dp), Arrangement.spacedBy(8.dp)) {
            TileThumbnail(item, interactions, Modifier.fillMaxWidth(), overlay)
            text(Modifier.padding(horizontal = 6.dp).padding(bottom = 6.dp))
        }
        return
    }
    val window = Otx.window.width
    // A large interface leaves too little room for the title otherwise.
    val thumbnailWidth = if (window < 360.dp) 88.dp else if (window <= 552.dp) 120.dp else 144.dp
    Row(tile.heightIn(min = 90.dp).padding(start = 6.dp, top = 6.dp, end = 12.dp, bottom = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        TileThumbnail(item, interactions, Modifier.width(thumbnailWidth), overlay)
        text(Modifier.weight(1f))
    }
}

@Composable
private fun TileThumbnail(item: ListItem, interactions: InteractionSource, modifier: Modifier, overlay: @Composable BoxScope.() -> Unit) {
    val line = Otx.colors.primary
    val share = (item.progress ?: 0f) / 100f
    Box(
        modifier.aspectRatio(VIDEO_RATIO).clip(Otx.shapes.small).drawWithContent {
            drawContent()
            if (share > 0f) {
                val size = Size(size.width * share.coerceAtMost(1f), 3.dp.toPx())
                drawRect(line, Offset(if (layoutDirection == LayoutDirection.Rtl) this.size.width - size.width else 0f, this.size.height - size.height), size)
            }
        },
    ) {
        WithBackdrop(
            Otx.colors.blurs.thumbnailBadge,
            picture = { ItemImage(item.thumbnail, Modifier.matchParentSize(), fallbackIcon = item.placeholderIcon, isDownloaded = item.badge?.downloaded == true) },
        ) {
            val playlist = item.playlist
            if (playlist != null) {
                Row(
                    Modifier.align(Alignment.CenterEnd).fillMaxHeight().fillMaxWidth(0.45f).background(Color.Black.copy(alpha = 0.65f)),
                    Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                    Alignment.CenterVertically,
                ) {
                    playlist.count?.let { Text(it, color = Color.White, maxLines = 1, style = Otx.type.body) }
                    playlist.icon?.let { FtIcon(it, null, Modifier.size(19.2.dp), Color.White) }
                }
            }
            overlay()
            // Not in the corner of the other cards, where long names of the content type reach.
            item.quickBookmark?.let { SavedBadge(it, Modifier.align(Alignment.BottomStart).padding(4.dp), ThumbnailSize.Compact) }
            // The mark of music videos would cover most of so small a picture.
            item.badge?.let { ThumbnailBadge(it.copy(music = false), interactions, Modifier.align(Alignment.BottomEnd).padding(4.dp), ThumbnailSize.Compact) }
        }
    }
}

/** What a [CompactRow] looks like: a row of a panel, or a video that is proposed, with more about it. */
enum class CompactLook(internal val thumbnail: ThumbnailSize, internal val alignment: Alignment.Vertical, internal val gap: Dp, internal val below: Dp) {
    Panel(ThumbnailSize.Compact, Alignment.CenterVertically, 4.dp, 0.dp),
    /** Leaves the same line free as [Recommendation]. */
    Playlist(ThumbnailSize.Compact, Alignment.CenterVertically, 4.dp, 19.5.dp),
    /** Leaves a line free below its text, as FtListVideo.vue does. */
    Recommendation(ThumbnailSize.Full, Alignment.Top, 4.dp, 19.5.dp),
}

/**
 * A narrow row for lists beside or below something else, such as the queue, the
 * videos after the current one, and the playlist of a watch page.
 *
 * @param corner see [CardFrame]
 * @param leading before the thumbnail, such as the number of the row or a handle to move it
 * @param trailing after the text, such as a button that removes it
 */
@Composable
fun CompactRow(
    item: ListItem,
    actions: ItemActions,
    modifier: Modifier = Modifier,
    list: String? = null,
    thumbnailWidth: Dp = 133.dp,
    corner: Dp = 16.dp,
    look: CompactLook = CompactLook.Panel,
    onOpen: ((ListItem) -> Boolean)? = null,
    leading: (@Composable RowScope.() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    val target = list?.let { ItemTarget(it, item.key) }
    val interactions = remember { MutableInteractionSource() }
    val (titleColor, infoColor) = cardColors(item)
    val info = Otx.type.caption
    val picture = remember { PlacedPicture() }
    // In the queue, what is not from YouTube is a single link, see WatchVideoQueue.vue.
    val isOneLink = item.type == "media" && item.queueItemId != null
    val card = @Composable {
        CardFrame(
            onOpen = { actions.open(item, target, onOpen, picture.coordinates, isBesidePlayer = true) }, onMenu = actions.menuOf(item, target), onPress = { actions.prefetch(item) },
            stops = if (trailing != null) FocusDirection.Right else null, interactions = interactions, corner = corner,
            modifier = modifier,
        ) {
            BoxWithConstraints {
                Row(Modifier.fillMaxWidth().padding(6.dp * Otx.density), Arrangement.spacedBy(10.dp), look.alignment) {
                    leading?.invoke(this)
                    // In narrow panels the thumbnail gives way before the text does.
                    CardThumbnail(item, interactions, Modifier.width(minOf(thumbnailWidth, (this@BoxWithConstraints.maxWidth - 12.dp * Otx.density - if (trailing == null) 0.dp else 48.dp) * 0.45f - 10.dp)).onPlaced { picture.coordinates = it }, size = look.thumbnail, durationHovers = interactions.takeIf { isOneLink })
                    Column(Modifier.weight(1f).padding(bottom = look.below), Arrangement.spacedBy(look.gap)) {
                        CardTitle(item, interactions, Otx.type.body.copy(fontSize = 15.sp, lineHeight = 19.5.sp).userText(), titleColor)
                        item.channel?.let {
                            FtChannelName(
                                it.name, Modifier, it.verified, it.artist, if (it.subscribed) t("Comments.Subscribed") else null,
                                infoColor, info.copy(fontWeight = FontWeight.Medium).userText(), Int.MAX_VALUE,
                            )
                        }
                        if (item.channel == null) Spacer(Modifier.height(2.dp))
                        MetadataLines(item, target, actions, info, infoColor)
                    }
                    trailing?.invoke(this)
                }
            }
        }
    }
    if (target != null) SwipeBox(target, actions, card) else card()
}
