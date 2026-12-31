package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import sh.calvin.reorderable.ReorderableCollectionItemScope
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

private val EDITOR_WIDTH = 720.dp

@Serializable
internal data class ListInput(val list: String)

@Serializable
internal class ListItemInput(val list: String, val id: String)

@Serializable
internal class MoveInput(val list: String? = null, val id: String, val order: List<String>)

@Immutable
@Serializable
internal class OrderedList(val items: List<OrderedItem>, val available: List<OrderedItem> = emptyList(), val isDefault: Boolean = true)

@Immutable
@Serializable
internal data class OrderedItem(
    val id: String,
    val label: String,
    val icon: String? = null,
    val required: Boolean = false,
    /** Another setting keeps it from showing. */
    val turnedOff: Boolean = false,
)

/** The texts of a list that differ from one to another. */
internal class OrderTexts(val add: String?, val empty: String? = null, val turnedOff: String? = null)

/**
 * Edits which items of a list show and in which order.
 *
 * @param above more settings after the hint
 * @param aboveTarget the key of the one among them that a search leads to
 * @param below more settings after the list
 */
@Composable
internal fun OrderEditor(list: String, texts: OrderTexts, modifier: Modifier = Modifier, hint: String? = null, above: LazyListScope.() -> Unit = {}, aboveTarget: String? = null, below: LazyListScope.() -> Unit = {}) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<ListInput, OrderedList>("settings.orderedList", ListInput(list)).value ?: return
    // What a drag shows until it ends, and until the core has saved it.
    var order by remember(state) { mutableStateOf(state.items) }
    val scroll = rememberLazyListState()
    val dragging = rememberReorderableLazyListState(scroll) { from, to ->
        val start = order.indexOfFirst { it.id == from.key }
        val end = order.indexOfFirst { it.id == to.key }
        if (start >= 0 && end >= 0) order = order.toMutableList().apply { add(end, removeAt(start)) }
    }
    val announce = rememberMoveAnnouncer()
    fun save(id: String) {
        val ids = order.map { it.id }
        if (ids == state.items.map { it.id }) return
        val label = order[ids.indexOf(id)].label
        actions.run({ order = state.items }) {
            tell("settings.moveItem", MoveInput(list, id, ids))
            announce(label, ids.indexOf(id), ids.size)
        }
    }
    // The handles keep the callbacks that they began with, from before the last move.
    val drop by rememberUpdatedState { id: String -> save(id) }
    fun move(id: String, by: Int) {
        val index = order.indexOfFirst { it.id == id }
        order = order.toMutableList().apply { add(index + by, removeAt(index)) }
        save(id)
    }
    val highlight = LocalHighlight.current
    // A search can lead to an item of the list by its name. Otherwise the buttons stand for the list.
    val target = if (highlight?.key == list) aboveTarget ?: order.find { it.label == highlight.label }?.id ?: EDITOR_ACTIONS else highlight?.key
    RevealHighlight(scroll, target)
    LazyColumn(modifier.ftScrollbar(scroll), scroll, pagePadding(12.dp, 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (hint != null) item("hint") { EditorHint(hint) }
        above()
        item(EDITOR_ACTIONS) {
            EditorActions(
                texts.add, state.available, { actions.run { tell("settings.addItem", ListItemInput(list, it)) } },
                state.isDefault, { actions.run { tell("settings.resetItems", ListInput(list)) } }, setting = list,
                highlight = highlight.takeIf { target == EDITOR_ACTIONS },
            )
        }
        if (order.isEmpty() && texts.empty != null) item("empty") { FtStatusMessage(texts.empty, Modifier.padding(vertical = 16.dp), "list", compact = true) }
        itemsIndexed(order, { _, item -> item.id }, { _, _ -> "item" }) { index, item ->
            ReorderableItem(dragging, item.id, Modifier.widthIn(max = EDITOR_WIDTH).highlight(target == item.id, gap = (-2).dp, radius = 16.dp)) { isDragging ->
                OrderRow(
                    item, index == 0, index == order.lastIndex, isDragging, note = texts.turnedOff.takeIf { item.turnedOff },
                    handle = { modifier -> modifier.draggableHandle(onDragStopped = { drop(item.id) }) },
                    onMove = { move(item.id, it) },
                    onRemove = if (texts.add == null || item.required) null else ({ actions.run { tell("settings.removeItem", ListItemInput(list, item.id)) } }),
                    canRemove = texts.add != null,
                )
            }
        }
        below()
    }
}

@Composable
internal fun EditorHint(text: String) = Text(text, Modifier.widthIn(max = EDITOR_WIDTH).fillMaxWidth().padding(bottom = 16.dp), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain)

/** Tells screen readers where an item went. */
@Composable
internal fun rememberMoveAnnouncer(): (label: String, index: Int, total: Int) -> Unit {
    val view = LocalView.current
    return remember(view) {
        { label, index, total ->
            @Suppress("DEPRECATION")
            view.announceForAccessibility(t("Home Page.Section moved", "section" to label, "position" to index + 1, "total" to total))
        }
    }
}

/** The key of [EditorActions] in the lists that they belong to. */
internal const val EDITOR_ACTIONS = "actions"

/**
 * Adds items from a list that stays open, and restores the defaults.
 *
 * @param highlight a search that leads to the button that adds items, or to the list as such
 */
@Composable
internal fun EditorActions(
    addLabel: String?, available: List<OrderedItem>, onAdd: (String) -> Unit, isDefault: Boolean, onReset: () -> Unit, searchable: Boolean = false, setting: String? = null,
    highlight: Highlight? = null,
) {
    var adds by remember { mutableStateOf(false) }
    val leadsToAdding = addLabel != null && highlight?.label == addLabel
    FtButtonGroup(Modifier.fillMaxWidth().padding(bottom = 18.dp).highlight(highlight != null && !leadsToAdding, radius = 20.dp), gap = 22.dp) {
        if (addLabel != null) FtButton(addLabel, { adds = true }, Modifier.highlight(leadsToAdding, gap = 1.dp, radius = 20.dp), icon = "plus", enabled = available.isNotEmpty())
        Row(verticalAlignment = Alignment.CenterVertically) {
            FtButton(t("KeyboardShortcutPrompt.Reset to Defaults"), onReset, icon = "arrow-rotate-left", enabled = !isDefault)
            // The button beside them resets, so only syncing and the profile remain to be marked.
            if (setting != null) MarkedLabel("", Otx.type.body, marks = RowMarks(listOf(setting), isChanged = false, onReset = onReset))
        }
    }
    if (adds && addLabel != null) AddItemsDialog(addLabel, available, onAdd, searchable) { adds = false }
}

@Composable
private fun AddItemsDialog(title: String, available: List<OrderedItem>, onAdd: (String) -> Unit, searchable: Boolean, onClosed: () -> Unit) = FtCompactSheet(title, onClosed, maxWidth = 520.dp) { close ->
    var query by remember { mutableStateOf("") }
    if (searchable) FtTextField(query, { query = it }, t("Settings.Search Settings"), Modifier.padding(horizontal = 12.dp), FieldVariant.Rounded, icon = "magnifying-glass", clearable = true)
    val found = if (query.isBlank()) available else available.filter { it.label.contains(query.trim(), ignoreCase = true) }
    val list = rememberLazyListState()
    LazyColumn(Modifier.weight(1f, fill = false).ftScrollbar(list), list, PaddingValues(12.dp, 8.dp, 12.dp, 16.dp)) {
        items(found, { it.id }) { item ->
            SheetRow(item.label, item.icon) {
                onAdd(item.id)
                // The last one leaves nothing to add.
                if (available.size == 1) close()
            }
        }
    }
}

/**
 * A handle, the item, and buttons that move it without dragging.
 *
 * @param detail a second line below the name
 * @param heads whether it is the heading of the items below it, which a tint sets apart
 * @param inset space around the name, and before the icon of what is below a heading
 */
@Composable
internal fun ReorderableCollectionItemScope.OrderRow(
    item: OrderedItem,
    isFirst: Boolean,
    isLast: Boolean,
    isDragging: Boolean,
    note: String? = null,
    detail: String? = null,
    handle: @Composable ReorderableCollectionItemScope.(Modifier) -> Modifier,
    onMove: ((Int) -> Unit)?,
    onRemove: (() -> Unit)?,
    canRemove: Boolean = true,
    canMoveUp: Boolean = !isFirst,
    canMoveDown: Boolean = !isLast,
    heads: Boolean = false,
    inset: Dp = 0.dp,
    trailing: @Composable () -> Unit = {},
) {
    val colors = Otx.colors
    val fill = if (heads) colors.primary.copy(alpha = 0.14f).compositeOver(colors.card) else colors.text.copy(alpha = 0.06f).compositeOver(colors.card)
    val shape = groupShape(isFirst || isDragging, isLast || isDragging)
    Row(
        Modifier.fillMaxWidth().padding(bottom = 2.dp).then(if (isDragging) Modifier.shadow(6.dp, shape) else Modifier)
            .background(fill, shape).heightIn(min = 56.dp).padding(start = if (onMove == null) 16.dp else 0.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Screen readers use the buttons instead.
        if (onMove != null) Box(handle(Modifier.size(44.dp)).clearAndSetSemantics { }, Alignment.Center) { FtIcon("grip", null, Modifier.size(19.2.dp), colors.textSecondary) }
        // In a group, the icons stand further in than that of its heading, and the names line up.
        if (item.icon != null) Box(Modifier.width(24.dp).offset(x = if (heads) 0.dp else inset)) { FtIcon(item.icon, null, Modifier.size(19.2.dp), colors.textSecondary) }
        Column(Modifier.weight(1f).padding(horizontal = inset, vertical = if (detail == null) 0.dp else 8.dp), Arrangement.spacedBy(2.dp)) {
            Text(
                buildAnnotatedString {
                    append(item.label)
                    if (note != null) withStyle(SpanStyle(colors.textSecondary)) { append(" $note") }
                },
                color = colors.text, style = if (heads) Otx.type.plain.copy(fontWeight = FontWeight.Bold) else Otx.type.plain,
            )
            if (detail != null) Text(detail, color = colors.textSecondary, style = Otx.type.plainSmall)
        }
        // The rows are tall enough to hit buttons that are side by side.
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 40.dp) {
            if (onMove != null) {
                FtIconButton("arrow-up", t("Home Page.Move section up", "section" to item.label), { onMove(-1) }, enabled = canMoveUp)
                FtIconButton("arrow-down", t("Home Page.Move section down", "section" to item.label), { onMove(1) }, enabled = canMoveDown)
            }
            trailing()
            if (canRemove) FtIconButton("xmark", "${t("Search Bar.Remove")}: ${item.label}", { onRemove?.invoke() }, enabled = onRemove != null)
        }
    }
}
