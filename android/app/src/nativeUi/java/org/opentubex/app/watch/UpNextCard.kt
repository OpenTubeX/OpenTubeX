package org.opentubex.app.watch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.LoadMore
import org.opentubex.app.items.RecommendationSavedChoice
import org.opentubex.app.items.cards.CompactLook
import org.opentubex.app.items.cards.CompactRow
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.showSheet

private const val SKELETONS = 5
private val THUMBNAIL = 163.dp

/** A part of a [GlowingCard] whose rows are entries of a list of their own, which leaves long lists lazy. */
@Composable
internal fun CardPart(
    isFirst: Boolean, isLast: Boolean, inset: Dp, onlyExpanded: Boolean = false,
    margin: PaddingValues = PaddingValues(vertical = 8.dp), padding: PaddingValues = PaddingValues(10.dp, 6.dp, 10.dp, 10.dp), content: @Composable () -> Unit,
) = GlowingCard(onlyExpanded) {
    val radius = 12.dp * Otx.shapes.roundness
    val top = if (isFirst) radius else 0.dp
    val bottom = if (isLast) radius else 0.dp
    val shape = RoundedCornerShape(top, top, bottom, bottom)
    Box(
        Modifier.fillMaxWidth().padding(horizontal = inset).padding(top = if (isFirst) margin.calculateTopPadding() else 0.dp, bottom = if (isLast) margin.calculateBottomPadding() else 0.dp)
            .clip(shape).cardBackground(shape).padding(horizontal = padding.calculateStartPadding(LocalLayoutDirection.current))
            .padding(top = if (isFirst) padding.calculateTopPadding() else 0.dp, bottom = if (isLast) padding.calculateBottomPadding() else 0.dp),
    ) { content() }
}

@Composable
private fun UpNextPart(isFirst: Boolean, isLast: Boolean, inset: Dp, content: @Composable () -> Unit) =
    CardPart(isFirst, isLast, inset, margin = PaddingValues(bottom = 16.dp), padding = PaddingValues(16.dp, 3.dp, 16.dp, 16.dp), content = content)

/** Below the video, the videos share the width of the page. */
private val GRID_COLUMN = 400.dp

internal fun upNextColumns(width: Dp): Int = ((width - 32.dp) / GRID_COLUMN).toInt().coerceAtLeast(1)

/** Names the row that starts with a video. */
private fun upNextKey(list: ItemList, index: Int) = "upNext:${list.key(index)}"

/** Tells which row of Up Next has a key, or null for other entries of the page. */
internal fun upNextRow(list: ItemList, key: Any, columns: Int): Int? = (0 until list.count step columns).firstOrNull { upNextKey(list, it) == key }?.div(columns)

/**
 * Up Next as rows of the page: videos like this one, or downloads while there is no connection.
 *
 * @param columns how many videos each row has
 */
internal fun LazyListScope.upNext(ui: WatchUi, upNext: UpNext?, list: ItemList?, inset: Dp, columns: Int = 1) {
    if (upNext == null || (upNext.pending && upNext.shown)) {
        if (upNext?.shown != false) items(SKELETONS, key = { "upNext:skeleton:$it" }, contentType = { "skeleton" }) { row ->
            UpNextPart(row == 0, row == SKELETONS - 1, inset) { VideoRowSkeleton(THUMBNAIL, Modifier.padding(6.dp)) }
        }
        return
    }
    val count = list?.count ?: 0
    val hasMore = list != null && list.info.let { it.hasMore || it.loadingMore || it.error != null }
    if (!upNext.shown || (count == 0 && !upNext.filtersHideAll && !hasMore)) return
    item("upNext:header", "upNextHeader") { UpNextPart(isFirst = true, isLast = false, inset) { UpNextHeader(upNext) } }
    if (count == 0 && upNext.filtersHideAll) {
        item("upNext:filtered") {
            UpNextPart(isFirst = false, isLast = !hasMore, inset) { Text(t("Video.Up Next Filters Hide All"), Modifier.fillMaxWidth().padding(top = 16.dp, bottom = 16.dp), Otx.colors.textSecondary, style = Otx.type.supporting) }
        }
    }
    val rows = (count + columns - 1) / columns
    items(rows, key = { upNextKey(list!!, it * columns) }, contentType = { "video" }) { row ->
        UpNextPart(isFirst = false, isLast = row == rows - 1 && !hasMore, inset) {
            Row(Modifier.padding(top = 8.dp)) {
                for (index in row * columns until (row + 1) * columns) Box(Modifier.weight(1f)) { if (index < count) Recommendation(ui, list!!, index) }
            }
        }
    }
    if (hasMore) item("upNext:more", "more") { UpNextPart(isFirst = false, isLast = true, inset) { LoadMore(list, t("Subscriptions.Load More Videos")) } }
}

@Composable
private fun UpNextHeader(upNext: UpNext) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    Text(upNext.title, Modifier.weight(1f).padding(top = 17.dp, bottom = 6.dp).semantics { heading() }, style = Otx.type.rowTitle.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold))
    if (!upNext.offline) FtIconButton("ellipsis-vertical", t("Display Label", "label" to t("Up Next"), "value" to t("Video.More Options")), ::showUpNextOptions, size = Otx.window.touchTarget)
}

@Composable
private fun Recommendation(ui: WatchUi, list: ItemList, index: Int, modifier: Modifier = Modifier) {
    val item = list[index]
    if (item == null) VideoRowSkeleton(THUMBNAIL, modifier.padding(6.dp))
    else CompactRow(item, ui.items, modifier, list = list.id, thumbnailWidth = THUMBNAIL, look = CompactLook.Recommendation)
}

/** Which videos Up Next leaves out. Changing that shows at once in the list behind. */
private fun showUpNextOptions() {
    showSheet(t("Up Next")) { _ ->
        val hidesSaved by rememberSetting("hideSavedInUpNext", "off")
        val hidesSubscribed by rememberSetting("hideSubscribedInUpNext", false)
        Column(Modifier.padding(horizontal = 24.dp).padding(top = 4.dp)) {
            RecommendationSavedChoice(hidesSaved, { Settings.update("hideSavedInUpNext", it) })
            FtSwitch(
                t("Home Page.Hide subscribed channels"), hidesSubscribed, { Settings.update("hideSubscribedInUpNext", it) }, Modifier.fillMaxWidth().padding(top = 12.dp),
                description = t("Home Page.Hide subscribed channels description"), icon = "subscriptions", trailing = true,
            )
        }
    }
}

/** The videos like this one beside a video that fills the window. */
@Composable
internal fun RecommendationsPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    WatchSlice<UpNext?>(ui, "watch.upNext") { ui.upNext = it }
    val upNext = ui.upNext
    val list = rememberItemList(upNext?.list)
    DisposableEffect(ui) {
        ui.isUpNextDocked = true
        onDispose { ui.isUpNextDocked = false }
    }
    Column(modifier) {
        PanelHeader(upNext?.title?.ifEmpty { null } ?: t("Up Next"), "circle-play", place, onClose)
        val scroll = rememberLazyListState()
        if (list != null) FollowRows(list, scroll)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().ftScrollbar(scroll), scroll, contentPadding = PaddingValues(16.dp, 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (list == null || upNext?.pending == true) items(SKELETONS) { VideoRowSkeleton(THUMBNAIL, Modifier.padding(6.dp)) }
            else {
                items(list.count, key = { list.key(it) }) { index -> Recommendation(ui, list, index) }
                if (list.info.let { it.hasMore || it.loadingMore || it.error != null }) item("more", "more") { LoadMore(list, t("Subscriptions.Load More Videos")) }
            }
        }
    }
}
