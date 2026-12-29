package org.opentubex.app.items.cards

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemLayout
import org.opentubex.app.items.ItemView
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.keys.tile

/** The text sizes of a card, which rows and columns have different ones of. */
internal class CardStyle(val title: TextStyle, val info: TextStyle, val infoGap: Float, val titleGap: Float, val channelLines: Int)

@Composable
internal fun cardStyle(layout: ItemLayout): CardStyle {
    val type = Otx.type
    val isNarrow = Otx.window.isNarrow
    val density = Otx.density
    return remember(type, layout.view, isNarrow, density) {
        fun style(size: Float, line: Float, weight: Int = 400) = type.body.copy(fontSize = size.sp, lineHeight = (size * line).sp, fontWeight = FontWeight(weight))
        when {
            layout.view != ItemView.List -> CardStyle(style(18f, 1.3f).userText(), style(13f, 1.3f), 5f * density, 8f * density, Int.MAX_VALUE)
            isNarrow -> CardStyle(style(16f, 1.35f, 500).userText(), style(13f, 1.35f), 4f, 4f, 1)
            else -> CardStyle(style(20f, 1.3f).userText(), style(14f, 1.3f), 5f * density, 5f, Int.MAX_VALUE)
        }
    }
}

/** Where the thumbnail of a card is, for what opens from it. */
internal class PlacedPicture(var coordinates: LayoutCoordinates? = null)

/** The frame that videos and playlists share: a thumbnail, and the text below or beside it. */
@Composable
internal fun ThumbnailCard(
    item: ListItem,
    layout: ItemLayout,
    target: ItemTarget?,
    actions: ItemActions,
    onOpen: ((ListItem) -> Boolean)?,
    thumbnail: @Composable (MutableInteractionSource) -> Unit,
    text: @Composable (CardStyle, InteractionSource) -> Unit,
) {
    val density = Otx.density
    val interactions = remember { MutableInteractionSource() }
    val showsMenuButton by rememberSetting("showVideoMenuButton", false)
    val openMenu = actions.menuOf(item, target)
    val style = cardStyle(layout)
    val picture = remember { PlacedPicture() }
    CardFrame(
        onOpen = { actions.open(item, target, onOpen, picture.coordinates) }, onMenu = openMenu, onPress = { actions.prefetch(item) }, interactions = interactions, onMark = target?.let { { actions.mark(it) } },
        // What is attached to a post belongs to the post's card.
        modifier = (if (target == null) Modifier else Modifier.tile(isVideo = item.type != "playlist" && item.type != "platformPlaylist"))
            .then(if (item.watched) Modifier.background(Otx.colors.background, Otx.shapes.large) else Modifier),
    ) {
        val info = @Composable { modifier: Modifier ->
            Row(modifier) {
                Column(Modifier.weight(1f)) { text(style, interactions) }
                if (showsMenuButton && openMenu != null) MenuButton(openMenu)
            }
        }
        if (layout.view == ItemView.List) {
            Row(
                Modifier.fillMaxWidth().padding(6.dp * density),
                Arrangement.spacedBy(if (Otx.window.isNarrow) 12.dp else 20.dp),
                if (Otx.window.isNarrow) Alignment.CenterVertically else Alignment.Top,
            ) {
                Box(Modifier.width(layout.thumbnailWidth).onPlaced { picture.coordinates = it }) { thumbnail(interactions) }
                info(Modifier.weight(1f))
            }
        } else {
            Column(Modifier.fillMaxWidth().padding(start = 6.dp * density, top = 6.dp * density, end = 6.dp * density, bottom = layout.end)) {
                Box(Modifier.onPlaced { picture.coordinates = it }) { thumbnail(interactions) }
                info(Modifier.fillMaxWidth().padding(top = 12.dp * density))
            }
        }
    }
}

/** Its touch target reaches past the text, so that it takes no more room than its icon needs. */
@Composable
private fun MenuButton(onClick: () -> Unit) =
    FtIconButton("ellipsis-vertical", t("Video.More Options"), onClick, Modifier.width(28.dp).offset(y = (-14).dp), size = 32.dp, iconSize = 19.2.dp)

/** The colors of a card's title and details, which step back once the video was watched. */
@Composable
internal fun cardColors(item: ListItem): Pair<Color, Color> =
    if (item.watched) Otx.colors.textTertiary to Otx.colors.textTertiary else Otx.colors.text to Otx.colors.textSecondary

/** A video, a Short, or an item of another site. */
@Composable
internal fun VideoCard(item: ListItem, layout: ItemLayout, target: ItemTarget?, actions: ItemActions, onOpen: ((ListItem) -> Boolean)?) = ThumbnailCard(
    item, layout, target, actions, onOpen,
    // Only the rows of a playlist are numbered.
    thumbnail = { CardThumbnail(if (layout.view == ItemView.List || item.position == null) item else remember(item) { item.copy(position = null) }, it, ratio = if (item.type == "short") SHORT_RATIO else VIDEO_RATIO) },
) { style, interactions ->
    val (titleColor, infoColor) = cardColors(item)
    CardTitle(item, interactions, style.title, titleColor, onToggleDeArrow = item.deArrow?.let { { actions.toggleDeArrow(item.id) } })
    Column(Modifier.padding(top = style.titleGap.dp), Arrangement.spacedBy(style.infoGap.dp)) {
        ChannelLine(item, target, actions, style.info, infoColor, maxLines = style.channelLines)
        MetadataLines(item, target, actions, style.info, infoColor)
    }
    if (item.tags.isNotEmpty()) TagLine(item.tags, Modifier.padding(top = 5.dp))
    if (item.type == "media") MediaTags(item, { actions.openChapters(item) }, Modifier.padding(top = 8.dp * Otx.density))
    item.reason?.let { FtClampedText(it, Modifier.padding(top = 4.dp), infoColor, style = Otx.type.supporting.copy(fontSize = 13.6.sp)) }
    if (layout.view == ItemView.List && !Otx.window.isNarrow) item.description?.let { Description(it, infoColor) }
}

/** Rows in wide windows have room for the start of the description. */
@Composable
internal fun Description(text: String, color: Color) =
    FtClampedText(text, Modifier.padding(top = 5.dp, end = 10.dp), color, style = Otx.type.supporting.userText())
