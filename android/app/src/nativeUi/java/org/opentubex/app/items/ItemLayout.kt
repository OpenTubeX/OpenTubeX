package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.floor
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.Otx
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.LocalShellLayout

/**
 * The pages with a view type of their own. The others follow the global one. See src/pageListTypes.js.
 *
 * @param fadesIn whether the first cards fade in, which only delays those that the library already has
 */
enum class ItemPage(internal val viewSetting: String?, internal val fadesIn: Boolean = true) {
    Home("homeListType", fadesIn = false),
    Subscriptions("subscriptionsListType", fadesIn = false),
    Playlists("userPlaylistsListType", fadesIn = false),
    History("historyListType", fadesIn = false),
    Trending("trendingListType"),
    Popular("popularListType"),
    Twitch("twitchListType"),
    Search("searchListType"),
    /** The videos of a playlist, whose thumbnail size and columns are separate too. */
    Playlist(null),
    Other(null),
}

enum class ItemView(internal val value: String) {
    Grid("grid"),
    /** One card per row, with its thumbnail above the text. */
    FullWidth("fullWidth"),
    /** One row per item, with its thumbnail beside the text. */
    List("list");

    companion object {
        fun of(value: String) = entries.firstOrNull { it.value == value } ?: Grid
    }
}

/** What a list holds, which decides about the shape of its cards. */
enum class ItemKind {
    /** Videos, playlists, channels, or a mix of them. */
    Videos,
    Shorts,
    /** Always one column, whose cards join into a connected list. */
    Posts,
    /** Portrait box art. */
    Categories,
    /** One below the other without gaps, as the rows that a page draws itself. */
    Rows;

    companion object {
        /** By the first entry, as lists do not mix these. */
        fun of(list: ItemList?): ItemKind = when (list?.get(0)?.type) {
            "short" -> Shorts
            "post" -> Posts
            "category" -> Categories
            else -> Videos
        }
    }
}

/**
 * How the cards of one list lie on a page.
 *
 * @param cardWidth of each card, in the middle of its column
 * @param gap between rows, and between columns
 * @param thumbnailWidth beside the text, in lists
 * @param end below the text of a card, to its edge
 * @param buttonWidth the least of those that follow a channel
 */
@Immutable
data class ItemLayout(val view: ItemView, val columns: Int, val cardWidth: Dp, val gap: Dp, val thumbnailWidth: Dp, val end: Dp = 16.dp, val buttonWidth: Dp = 150.dp)

/**
 * Everything that the rules of src/renderer/constants/thumbnailSize.js depend on.
 *
 * @param width of the space for the cards
 * @param size the thumbnail size setting in percent
 * @param fixedColumns the setting for columns, 0 for as many as fit
 */
@Immutable
data class ItemMetrics(
    val width: Dp,
    val windowWidth: Dp,
    val view: ItemView = ItemView.Grid,
    val size: Int = 100,
    val fixedColumns: Int = 0,
    val density: Float = 1f,
    val isTv: Boolean = false,
    /** Of thumbnails in rows at the normal size. */
    val rowThumbnail: Dp = 336.dp,
    /** See [ItemLayout.end]. */
    val cardEnd: Dp = 16.dp * density,
    /** See [ItemLayout.buttonWidth]. */
    val buttonWidth: Dp = 150.dp,
) {
    val isNarrow get() = windowWidth <= 680.dp

    fun layout(kind: ItemKind, view: ItemView = this.view): ItemLayout = shape(kind, view).copy(end = cardEnd, buttonWidth = buttonWidth)

    private fun shape(kind: ItemKind, view: ItemView): ItemLayout {
        val gap = 8.dp * density
        // Larger cards don't fit twice on a phone.
        val scale = (if (isNarrow) minOf(size, 100) else size) / 100f
        // The size of the thumbnails in rows has no limit of its own.
        val thumbnail = minOf(rowThumbnail, windowWidth * if (isNarrow) 0.3f else 0.25f) * (size / 100f)
        return when {
            kind == ItemKind.Posts -> ItemLayout(ItemView.List, 1, if (windowWidth <= 768.dp) width else width * 0.4f, 4.dp * density, thumbnail)
            kind == ItemKind.Rows -> ItemLayout(ItemView.List, 1, width, 0.dp, thumbnail)
            kind == ItemKind.Shorts && !isNarrow -> {
                val columns = fitting(minOf(190.dp * scale, width), gap)
                ItemLayout(ItemView.Grid, columns, columnWidth(columns, gap), gap, thumbnail)
            }
            view == ItemView.List && kind == ItemKind.Videos -> ItemLayout(ItemView.List, 1, width, 4.dp * density, thumbnail)
            view == ItemView.FullWidth && kind == ItemKind.Videos ->
                ItemLayout(ItemView.FullWidth, 1, if (isNarrow) width else minOf(width, 720.dp * scale), gap, thumbnail)
            fixedColumns > 0 && view == ItemView.Grid -> ItemLayout(ItemView.Grid, fixedColumns, columnWidth(fixedColumns, gap), gap, thumbnail)
            else -> {
                // Every density shows as many columns as the default one.
                val item = if (isTv) 200f else 262f
                val automatic = maxOf(if (isNarrow) 2 else 1, floor((width.value + 8) / (item + 8)).toInt())
                val card = columnWidth(automatic, gap) * scale
                ItemLayout(ItemView.Grid, fitting(minOf(card, width), gap), minOf(card, width), gap, thumbnail)
            }
        }
    }

    private fun columnWidth(columns: Int, gap: Dp) = (width - gap * (columns - 1)) / columns

    // The width divides without a rest for some counts, whose rounding must not cost a column.
    private fun fitting(card: Dp, gap: Dp) = maxOf(1, floor((width + gap) / (card + gap) + 1e-4f).toInt())
}

/** The rules for the cards of [page] in a space of this [width]. */
@Composable
fun rememberItemMetrics(width: Dp, page: ItemPage = ItemPage.Other): ItemMetrics {
    val isPlaylist = page == ItemPage.Playlist
    val everywhere by rememberSetting("listType", "grid")
    val here by rememberSetting(page.viewSetting ?: "playlistViewType", if (isPlaylist) "grid" else "")
    val size by rememberSetting(if (isPlaylist) "playlistThumbnailSize" else "thumbnailSize", 100)
    val columns by rememberSetting(if (isPlaylist) "playlistGridColumns" else "gridColumns", 0)
    val isTv = LocalShellLayout.current.isTv
    val view = when {
        isTv -> ItemView.Grid
        isPlaylist || (page.viewSetting != null && here.isNotEmpty()) -> ItemView.of(here)
        else -> ItemView.of(everywhere)
    }
    val windowWidth = Otx.window.width
    val density = Otx.density
    // Names are all that the tiles of that page have below their pictures, see UserPlaylists.css.
    val cardEnd = if (page == ItemPage.Playlists) 6.dp else 16.dp * density
    return remember(width, windowWidth, view, size, columns, density, isTv, page, cardEnd) { ItemMetrics(width, windowWidth, view, size.coerceIn(60, 180), columns, density, isTv, if (isPlaylist) 202.dp else 336.dp, cardEnd, if (page == ItemPage.Search) 40.dp else 150.dp) }
}

/** What cards of the same shape have in common, so that rows can be reused among them. */
internal fun ListItem.contentType(view: ItemView): Any = CardShape(type, view, post?.let { it.images.size.coerceAtMost(2) })

private data class CardShape(val type: String, val view: ItemView, val images: Int?)
