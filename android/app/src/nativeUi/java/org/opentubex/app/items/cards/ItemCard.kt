package org.opentubex.app.items.cards

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.shimmer
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.ItemLayout
import org.opentubex.app.items.ItemView
import org.opentubex.app.items.VideoMorph
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem

private val SWIPED = setOf("video", "short", "media")

/**
 * The card of any entry of a list, in the shape that [layout] gives it.
 *
 * @param list the list it is in, which its menu and swipes need. Without one it only opens.
 * @param onOpen see [org.opentubex.app.items.ItemGridScope.cards]
 */
@Composable
fun ItemCard(
    item: ListItem,
    layout: ItemLayout,
    list: String?,
    actions: ItemActions,
    place: CardPlace = CardPlace.Alone,
    onOpen: ((ListItem) -> Boolean)? = null,
) {
    val target = if (list == null) null else ItemTarget(list, item.key)
    val card = @Composable {
        when (item.type) {
            "video", "short", "media" -> VideoCard(item, layout, target, actions, onOpen)
            "playlist", "platformPlaylist" -> PlaylistCard(item, layout, target, actions, onOpen)
            "channel", "platformChannel", "podcast", "hashtag" -> ChannelCard(item, layout, target, actions)
            "category" -> CategoryCard(item, actions, onOpen)
            "post" -> PostCard(item, target, actions, place = place)
            // Rows of single pages, such as downloads, belong to those.
            else -> Log.e("Items", "No card for ${item.type}").let {}
        }
    }
    val swiped = if (target != null && !item.blocked && item.type in SWIPED) ({ SwipeBox(target, actions, card) }) else card
    if (item.blocked && target != null) BlockedCover({ actions.reveal(target) }) { card() } else swiped()
}

/**
 * Opens an entry the way its list wants, by default its page.
 *
 * @param thumbnail grows into the player of a video's page
 */
internal fun ItemActions.open(item: ListItem, target: ItemTarget?, override: ((ListItem) -> Boolean)?, thumbnail: LayoutCoordinates? = null, isBesidePlayer: Boolean = false) {
    VideoMorph.start(item, thumbnail, isBesidePlayer)
    if (override?.invoke(item) != true) open(item, target?.list)
}

/** What a card shows of an entry that is still on its way. */
@Composable
internal fun SkeletonCard(layout: ItemLayout, kind: ItemKind) {
    val density = Otx.density
    val modifier = Modifier.semantics { hideFromAccessibility() }.padding(6.dp * density)
    val lines = remember {
        @Composable { place: Modifier ->
            Column(place, Arrangement.spacedBy(8.dp)) {
                SkeletonLine(share = 0.9f)
                SkeletonLine(share = 0.6f)
            }
        }
    }
    if (layout.view == ItemView.List && (kind == ItemKind.Videos || kind == ItemKind.Rows)) {
        Row(modifier, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Box(Modifier.width(layout.thumbnailWidth).aspectRatio(VIDEO_RATIO).shimmer())
            lines(Modifier.weight(1f))
        }
        return
    }
    val ratio = when (kind) {
        ItemKind.Shorts -> SHORT_RATIO
        ItemKind.Categories -> BOX_ART_RATIO
        else -> VIDEO_RATIO
    }
    Column(modifier.padding(bottom = 10.dp * density), Arrangement.spacedBy(12.dp * density)) {
        Box(Modifier.fillMaxWidth().aspectRatio(ratio).shimmer())
        lines(Modifier)
    }
}
