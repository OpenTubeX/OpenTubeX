package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

// Where the panels of the watch page go on tablets.

@Immutable
@Serializable
private class WatchPageLayout(val items: List<PlacedPanel>, val preview: PanelColumns, val isDefault: Boolean)

/** A panel, or the heading of the [place] that the panels after it are in. */
@Immutable
@Serializable
private data class PlacedPanel(
    val id: String,
    val label: String = "",
    val icon: String? = null,
    val place: String? = null,
    /** A setting hides it everywhere. */
    val isHidden: Boolean = false,
    /** Nothing can go below it in its place. */
    val staysLast: Boolean = false,
    val canMoveUp: Boolean = false,
    val canMoveDown: Boolean = false,
)

@Immutable
@Serializable
private class PanelColumns(val start: List<OrderedItem>, val below: List<OrderedItem>, val end: List<OrderedItem>)

@Serializable
private class StepInput(val id: String, val step: Int)

@Serializable
private class MovedPanel(val place: String, val position: Int, val total: Int)

@Composable
internal fun WatchPageCustomizer() {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<WatchPageLayout>("settings.watchPageLayout").value ?: return
    // What a drag shows until it ends, and until the core has saved it.
    var order by remember(state) { mutableStateOf(state.items) }
    val scroll = rememberLazyListState()
    // One list holds the headings too, so that a panel can be dragged into another place. Nothing goes above the first one.
    val dragging = rememberReorderableLazyListState(scroll) { from, to ->
        val start = order.indexOfFirst { it.id == from.key }
        val end = order.indexOfFirst { it.id == to.key }
        if (start > 0 && end > 0) order = order.toMutableList().apply { add(end, removeAt(start)) }
    }
    val announce = rememberMoveAnnouncer()
    val places = placeLabels()
    fun save(panel: PlacedPanel, move: suspend () -> MovedPanel?) = actions.run({ order = state.items }) {
        val moved = move() ?: return@run
        announce(t("Display Label", "label" to places.getValue(moved.place), "value" to panel.label), moved.position - 1, moved.total)
    }
    val highlight = LocalHighlight.current?.takeIf { it.key == "watchPageLayout" }
    if (highlight != null) RevealHighlight(scroll, EDITOR_ACTIONS)
    Customizer({ WatchPagePreview(state.preview, it) }) { modifier ->
        LazyColumn(modifier.ftScrollbar(scroll), scroll, pagePadding(12.dp, 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            item("hint") { EditorHint(t("Settings.Watch Page Layout.Tablet Hint")) }
            item(EDITOR_ACTIONS) {
                EditorActions(null, emptyList(), {}, state.isDefault, { actions.run { tell("settings.resetWatchPageLayout") } }, setting = "watchPageLayout", highlight = highlight)
            }
            itemsIndexed(order, { _, item -> item.id }, { _, item -> if (item.place == null) "panel" else "place" }) { index, item ->
                val isFirst = order.getOrNull(index - 1)?.place != null
                val isLast = order.getOrNull(index + 1).let { it == null || it.place != null }
                ReorderableItem(dragging, item.id, Modifier.widthIn(max = 720.dp), enabled = index > 0) { isDragging ->
                    if (item.place != null) PlaceHeading(places.getValue(item.place), isEmpty = isLast, Modifier.padding(top = if (index == 0) 0.dp else 16.dp))
                    else OrderRow(
                        OrderedItem(item.id, item.label, item.icon), isFirst, isLast, isDragging,
                        note = if (item.isHidden) t("Settings.Subscription Tabs.Hidden") else null,
                        detail = if (item.staysLast) t("Settings.Watch Page Layout.Comments Last") else null,
                        handle = { handle ->
                            handle.draggableHandle(onDragStopped = {
                                val ids = order.map { it.id }
                                if (ids != state.items.map { it.id }) save(item) {
                                    // The comments return to the end of theirs, which can leave the layout as it was.
                                    Core.call<MoveInput, MovedPanel?>("settings.moveWatchPagePanel", MoveInput(id = item.id, order = ids)) ?: null.also { order = state.items }
                                }
                            })
                        },
                        onMove = { by -> save(item) { Core.call<StepInput, MovedPanel?>("settings.stepWatchPagePanel", StepInput(item.id, by)) } },
                        onRemove = null, canRemove = false, canMoveUp = item.canMoveUp, canMoveDown = item.canMoveDown,
                    )
                }
            }
        }
    }
}

/** The page mirrors its columns in right-to-left languages. */
@Composable
private fun placeLabels(): Map<String, String> {
    val left = t("Settings.Watch Page Layout.Left of the Video")
    val right = t("Settings.Watch Page Layout.Right of the Video")
    val isMirrored = LocalLayoutDirection.current == LayoutDirection.Rtl
    return mapOf("start" to if (isMirrored) right else left, "below" to t("Settings.Watch Page Layout.Below the Video"), "end" to if (isMirrored) left else right)
}

@Composable
private fun PlaceHeading(label: String, isEmpty: Boolean, modifier: Modifier) = Column(modifier.fillMaxWidth().padding(bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
    Text(label.uppercase(), Modifier.semantics { heading() }, Otx.colors.textSecondary, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
    if (isEmpty) Text(
        t("Settings.Watch Page Layout.Empty"), Modifier.fillMaxWidth().border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.largeIncreased).padding(16.dp),
        Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain,
    )
}

/** The panels with the most content, which fill the space that the others leave. */
private val TALL_PANELS = setOf("comments", "recommendations")
private val PREVIEW_GAP = 6.dp

/** The page with its panels, of which a side without any takes no space. */
@Composable
private fun WatchPagePreview(columns: PanelColumns, modifier: Modifier) = Row(
    modifier.clip(Otx.shapes.medium).background(Otx.colors.background).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.medium).padding(8.dp).clearAndSetSemantics { },
    Arrangement.spacedBy(8.dp),
) {
    if (columns.start.isNotEmpty()) PreviewColumn(columns.start, Modifier.weight(1f))
    PreviewColumn(columns.below, Modifier.weight(2f), hasVideo = true)
    if (columns.end.isNotEmpty()) PreviewColumn(columns.end, Modifier.weight(1f))
}

/** Its parts shrink where they would not all fit. */
@Composable
private fun PreviewColumn(panels: List<OrderedItem>, modifier: Modifier, hasVideo: Boolean = false) = BoxWithConstraints(modifier.fillMaxHeight()) {
    val tall = panels.count { it.id in TALL_PANELS }
    val low = panels.size - tall
    val room = maxHeight - PREVIEW_GAP * (panels.size - 1).coerceAtLeast(0) - 40.dp * tall
    val video = if (hasVideo) (room - 34.dp - 28.dp * low).coerceAtLeast(40.dp).coerceAtMost(maxWidth * 9 / 16) else 0.dp
    val rowHeight = if (low == 0) 0.dp else ((room - if (hasVideo) video + 34.dp else 0.dp) / low).coerceIn(22.dp, 34.dp)
    Column(verticalArrangement = Arrangement.spacedBy(PREVIEW_GAP)) {
        if (hasVideo) {
            Box(Modifier.fillMaxWidth().height(video).clip(Otx.shapes.small).exampleVideo())
            Column(Modifier.padding(vertical = 2.dp), Arrangement.spacedBy(4.dp)) {
                for (share in listOf(1f, 0.6f)) Box(Modifier.fillMaxWidth(share).height(8.dp).background(Otx.colors.cardInset, Otx.shapes.corner(4.dp)))
            }
        }
        for (panel in panels) PreviewPanel(panel, if (panel.id in TALL_PANELS) Modifier.weight(1f) else Modifier.height(rowHeight), isTall = panel.id in TALL_PANELS)
    }
}

@Composable
private fun PreviewPanel(panel: OrderedItem, modifier: Modifier, isTall: Boolean) = Row(
    modifier.fillMaxWidth().background(Otx.colors.card, Otx.shapes.small).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.small).padding(horizontal = 10.dp, vertical = if (isTall) 8.dp else 0.dp),
    Arrangement.spacedBy(8.dp), if (isTall) Alignment.Top else Alignment.CenterVertically,
) {
    if (panel.icon != null) FtIcon(panel.icon, null, Modifier.size(14.dp), Otx.colors.textSecondary)
    Text(panel.label, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plainSmall.copy(fontSize = 13.sp, lineHeight = 16.sp))
}
