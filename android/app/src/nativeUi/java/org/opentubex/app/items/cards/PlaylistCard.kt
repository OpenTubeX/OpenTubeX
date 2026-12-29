package org.opentubex.app.items.cards

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.badgeBackground
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemLayout
import org.opentubex.app.model.ItemPlaylist
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem

/** A playlist of the user, of YouTube or of another site. */
@Composable
internal fun PlaylistCard(item: ListItem, layout: ItemLayout, target: ItemTarget?, actions: ItemActions, onOpen: ((ListItem) -> Boolean)?) = ThumbnailCard(
    item, layout, target, actions, onOpen,
    thumbnail = { interactions ->
        CardThumbnail(item, interactions) { item.playlist?.let { VideoCount(it, Modifier.align(Alignment.CenterEnd)) } }
    },
) { style, card ->
    val (titleColor, infoColor) = cardColors(item)
    val playlist = item.playlist
    Row(verticalAlignment = Alignment.Top) {
        val icon = Modifier.padding(top = 1.dp, end = 5.4.dp).size(iconSizeFor(style.title.fontSize))
        if (playlist?.pinned == true) FtIcon("arrow-up-to-line", t("User Playlists.Pinned to Top"), icon, Otx.colors.primary)
        if (playlist?.synced == true) FtIcon("fab:youtube", t("User Playlists.Synced with YouTube"), icon, infoColor)
        CardTitle(item, card, style.title, titleColor, Modifier.weight(1f))
    }
    if (item.channel != null) ChannelLine(item, target, actions, style.info, infoColor, Modifier.padding(top = style.titleGap.dp), style.channelLines)
}

/** How many videos it has, over the end of its thumbnail. */
@Composable
private fun VideoCount(playlist: ItemPlaylist, modifier: Modifier) = Column(
    modifier
        .fillMaxHeight()
        .widthIn(min = 60.dp)
        .badgeBackground(RectangleShape)
        .padding(horizontal = 8.dp),
    Arrangement.Center,
    Alignment.CenterHorizontally,
) {
    val size = if (playlist.isTextCount) 14.sp else 20.sp
    playlist.count?.let { Text(it, color = Otx.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.body.copy(fontSize = size, lineHeight = size * 1.3f)) }
    playlist.icon?.let { FtIcon(it, null, Modifier.size(iconSizeFor(size)), Otx.colors.text) }
}
