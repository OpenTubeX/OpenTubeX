package org.opentubex.app.items

import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.LazyGridLayoutInfo
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.node.Ref
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.items.cards.CardPlace
import org.opentubex.app.items.cards.ItemCard
import org.opentubex.app.items.cards.SkeletonCard
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.keys.loadingTile
import org.opentubex.app.shell.pages.LocalPagePadding
import org.opentubex.app.shell.pages.ShowsBarsAtTop

/** Above this many cards, moving all of them to their new places costs too much. */
private const val MAX_ANIMATED = 50
private const val APPEAR_MS = 300
private const val SKELETONS = 12
private const val LEAVE_MS = 200

/**
 * Whether cards that are gone fade while the others close up, in lists that the user empties. What shows instead of the
 * last ones then follows them. Elsewhere they leave at once.
 */
internal val LocalFadesOut = staticCompositionLocalOf { false }

object ItemGridDefaults {
    /** The space beside the cards of a [PageCard]. */
    val side: Dp @Composable get() = 16.dp * Otx.density

    /** The same, and at the end what the bars above it cover. */
    @Composable
    fun contentPadding(top: Dp = 0.dp, bottom: Dp = 16.dp): PaddingValues =
        PaddingValues(start = side, top = top, end = side, bottom = LocalPagePadding.current.calculateBottomPadding() + bottom)
}

/** What an [ItemGrid] shows, from top to bottom. */
class ItemGridScope internal constructor(val metrics: ItemMetrics) {
    internal sealed interface Entry
    internal class Single(val key: Any, val contentType: Any?, val isSticky: Boolean, val content: @Composable () -> Unit) : Entry
    internal class Skeletons(val key: String, val layout: ItemLayout, val kind: ItemKind, val count: Int) : Entry
    internal class Cards(
        val list: ItemList,
        val count: Int,
        val layout: ItemLayout,
        val kind: ItemKind,
        val onOpen: ((ListItem) -> Boolean)?,
        val wrap: (@Composable (item: ListItem, card: @Composable () -> Unit) -> Unit)?,
        val reorder: ItemReorder? = null,
        val row: (@Composable (item: ListItem, place: CardPlace) -> Unit)? = null,
        /** The width that its cards share evenly, instead of each having a column. */
        val spread: Dp? = null,
    ) : Entry

    internal val entries = ArrayList<Entry>()

    /** Anything of the page's own, as wide as the page, such as its header, a heading or a message. */
    fun item(key: Any, contentType: Any? = key, content: @Composable () -> Unit) {
        entries += Single(key, contentType, false, content)
    }

    /** Like [item], and stays at the top while what follows scrolls below it. It needs a background of its own. */
    fun stickyItem(key: Any, contentType: Any? = key, content: @Composable () -> Unit) {
        entries += Single(key, contentType, true, content)
    }

    /** Placeholders for cards that are loading. */
    fun skeletons(kind: ItemKind = ItemKind.Videos, count: Int = SKELETONS, key: String = "skeletons") {
        val layout = metrics.layout(kind)
        entries += Skeletons(key, layout, kind, count)
    }

    /**
     * The cards of a list. More than one list can follow each other, each with
     * columns of its own.
     *
     * @param view overrides the view type of the page
     * @param onOpen opens an entry in another way than its route, unless it returns false
     * @param wrap puts something of the page around a card, such as a choice
     * @param reorder gives the cards handles to move them, while the list has an order of its own
     */
    fun cards(
        list: ItemList,
        kind: ItemKind = ItemKind.of(list),
        view: ItemView = metrics.view,
        onOpen: ((ListItem) -> Boolean)? = null,
        reorder: ItemReorder? = null,
        wrap: (@Composable (item: ListItem, card: @Composable () -> Unit) -> Unit)? = null,
    ) {
        val count = list.count
        if (count > 0) entries += Cards(list, count, metrics.layout(kind, view), kind, onOpen, wrap, reorder)
    }

    /** Rows that the page draws itself, such as those of the downloads. They touch, so their gaps are up to [content]. */
    fun rows(list: ItemList, reorder: ItemReorder? = null, content: @Composable (item: ListItem, place: CardPlace) -> Unit) {
        val count = list.count
        if (count > 0) entries += Cards(list, count, metrics.layout(ItemKind.Rows), ItemKind.Rows, null, null, reorder, content)
    }

    /**
     * Tiles that the page draws itself, as many beside each other as have room for [minWidth].
     *
     * @param spreads keeps them that narrow and shares the free space of each row between them, also of the last one
     */
    fun tiles(list: ItemList, minWidth: Dp, gap: Dp, reorder: ItemReorder? = null, spreads: Boolean = false, content: @Composable (item: ListItem, place: CardPlace) -> Unit) {
        val count = list.count
        if (count == 0) return
        val columns = maxOf(1, ((metrics.width + gap) / (minWidth + gap)).toInt())
        entries += Cards(list, count, ItemLayout(ItemView.Grid, columns, if (spreads) minWidth else metrics.width, gap, 0.dp), ItemKind.Videos, null, null, reorder, content, if (spreads) metrics.width else null)
    }

    /**
     * What follows the cards of a list: a loader while more loads, a button
     * where that waits for the user, or why it failed.
     *
     * @param label of the button. Without one it is the bar that asks for more results.
     */
    fun more(list: ItemList, label: String? = null) {
        if (list.info.hasMore || list.info.loadingMore || list.info.error != null) item("more:${list.id}", "more") { LoadMore(list, label) }
    }

    /**
     * A list with all of its states, which is what most pages need.
     *
     * @param isLoading whether its first entries are on their way. Entries that are here already stay.
     * @param error why the first entries could not load
     * @param onRetry loads them again
     * @param empty what shows when it loaded and has nothing
     * @param moreLabel see [more]
     */
    fun list(
        list: ItemList?,
        isLoading: Boolean = list == null,
        error: String? = null,
        onRetry: (() -> Unit)? = null,
        kind: ItemKind = ItemKind.of(list),
        view: ItemView = metrics.view,
        moreLabel: String? = null,
        onOpen: ((ListItem) -> Boolean)? = null,
        reorder: ItemReorder? = null,
        wrap: (@Composable (item: ListItem, card: @Composable () -> Unit) -> Unit)? = null,
        empty: (@Composable () -> Unit)? = null,
    ) {
        val isEmpty = list == null || list.isEmpty
        val id = list?.id.orEmpty()
        when {
            !isEmpty -> {
                cards(list!!, kind, view, onOpen, reorder, wrap)
                more(list, moreLabel)
            }
            error != null -> item("error:$id", "status") { ErrorMessage(error, onRetry) }
            isLoading -> if (kind == ItemKind.Posts) item("loading:$id", "status") { LoadingList() } else skeletons(kind)
            // A page whose entries are all hidden loads on until something shows.
            list?.info?.hasMore == true -> more(list, moreLabel)
            empty != null -> item("empty:$id", "status") { empty() }
        }
    }
}

/**
 * The scroller of a page: its header, lists of the core in the shape that the
 * settings give them, and what follows. Everything scrolls together, and only
 * what is on screen exists.
 *
 * @param page whose view type setting applies
 * @param contentPadding also holds the bars at the bottom, see [ItemGridDefaults]
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemGrid(
    modifier: Modifier = Modifier,
    page: ItemPage = ItemPage.Other,
    scroll: ItemScroll = rememberItemScroll(),
    contentPadding: PaddingValues = ItemGridDefaults.contentPadding(),
    actions: ItemActions = rememberItemActions(),
    content: ItemGridScope.() -> Unit,
) = ShimmerHost {
    val cardEnd = LocalPageCardEnd.current
    if (cardEnd != null) DisposableEffect(cardEnd) { onDispose { cardEnd.leave() } }
    BoxWithConstraints(modifier.fillMaxSize()) {
        val direction = LocalLayoutDirection.current
        val width = maxWidth - contentPadding.calculateStartPadding(direction) - contentPadding.calculateEndPadding(direction)
        val metrics = rememberItemMetrics(width, page)
        val entries = ItemGridScope(metrics).apply(content).entries
        // Lists with different columns share one grid, as each card can take several of its cells.
        val cells = entries.fold(1) { cells, entry ->
            when (entry) {
                is ItemGridScope.Cards -> leastCommonMultiple(cells, entry.layout.columns)
                is ItemGridScope.Skeletons -> leastCommonMultiple(cells, entry.layout.columns)
                is ItemGridScope.Single -> cells
            }
        }
        val lastCards = entries.indexOfLast { it is ItemGridScope.Cards }
        val hadCards = remember(scroll) { Ref<Boolean>() }
        val isEmptied = LocalFadesOut.current && lastCards < 0 && hadCards.value == true && entries.none { it is ItemGridScope.Skeletons }
        SideEffect { hadCards.value = lastCards >= 0 || isEmptied }
        if (isEmptied && cardEnd != null && !Otx.reducedMotion) {
            // Before the emptied list is laid out, which moves the end.
            DisposableEffect(cardEnd) {
                cardEnd.hold()
                onDispose { cardEnd.release() }
            }
            LaunchedEffect(cardEnd) { cardEnd.glide(APPEAR_MS) }
        }
        scroll.restore(entries.sumOf { it.size })
        ShowsBarsAtTop(scroll.grid)
        val shown by rememberUpdatedState(entries)
        LaunchedEffect(scroll) { snapshotFlow { scroll.grid.layoutInfo to shown }.collect { (info, entries) -> reportVisible(info, entries) } }
        LaunchedEffect(scroll) { scroll.grid.interactionSource.interactions.collect { if (it is DragInteraction.Start) scroll.forgetRestored() } }
        val focusedCard = rememberSaveable { mutableStateOf<String?>(null) }
        val handover = remember { FocusHandover(focusedCard) }
        val inputMode = LocalInputModeManager.current
        LaunchedEffect(handover) { handover.follow() }
        LaunchedEffect(handover) {
            fun places() = buildMap {
                var start = 0
                for (entry in shown) {
                    if (entry is ItemGridScope.Cards) put(start, entry.list)
                    start += entry.size
                }
            }
            handover.giveBack(inputMode, ::places) { index ->
                withFrameNanos {}
                if (scroll.grid.layoutInfo.visibleItemsInfo.none { it.index == index }) scroll.grid.scrollToItem(index)
            }
        }
        for (entry in entries) if (entry is ItemGridScope.Cards) {
            LaunchedEffect(entry.list) { handover.watch(entry.list) }
            if (entry.list.appears) LaunchedEffect(entry.list) {
                delay(2L * APPEAR_MS)
                entry.list.appears = false
            }
        }

        val dragging = rememberDragging(scroll.grid, contentPadding) { shown }
        // What scrolls inside of an item does so in its own way.
        val inner = LocalBringIntoViewSpec.current
        val inside = @Composable { content: @Composable () -> Unit -> CompositionLocalProvider(LocalBringIntoViewSpec provides inner, content) }
        ScrollsClearOfBars(LocalPagePadding.current.calculateBottomPadding()) { LazyVerticalGrid(GridCells.Fixed(cells), Modifier.fillMaxSize().onPlaced { cardEnd?.follow(scroll.grid, it, (entries.lastOrNull() as? ItemGridScope.Cards)?.layout?.gap ?: 0.dp) }.onFocusChanged { handover.gridHasFocus = it.hasFocus }.pageScrollbar(scroll.grid), scroll.grid, contentPadding) {
            for ((position, entry) in entries.withIndex()) when (entry) {
                is ItemGridScope.Single ->
                    if (entry.isSticky) stickyHeader(entry.key, entry.contentType) { inside(entry.content) }
                    else item(entry.key, { GridItemSpan(maxLineSpan) }, entry.contentType) {
                        val entrance = when {
                            // What is above the cards moves along with them, as they would slide over it.
                            position < lastCards -> entranceModifier(fadesIn = false, moves = true)
                            isEmptied && !Otx.reducedMotion -> Modifier.animateItem(tween(LEAVE_MS, delayMillis = LEAVE_MS), null, null)
                            else -> Modifier
                        }
                        Box(entrance, propagateMinConstraints = true) { inside(entry.content) }
                    }
                is ItemGridScope.Skeletons -> items(
                    entry.count, { "${entry.key}:$it" }, { GridItemSpan(cells / entry.layout.columns) }, { "skeleton" },
                ) { index -> Cell(index, entry.layout) { SkeletonCard(entry.layout, entry.kind) } }
                is ItemGridScope.Cards -> {
                    val (list, layout) = entry.list to entry.layout
                    val animates = entry.count <= MAX_ANIMATED
                    items(
                        entry.count, { "${list.id}:${list.key(it)}" }, { GridItemSpan(cells / layout.columns) }, { list[it]?.contentType(layout.view) ?: "skeleton" },
                    ) { index ->
                        val item = list[index]
                        val entrance = entranceModifier(item != null && if (list.appears) page.fadesIn else animates, animates)
                            .then(if (item == null) Modifier.loadingTile() else handover.modifier(list, index, item.key))
                        val content = @Composable {
                            if (item == null) {
                                SkeletonCard(layout, entry.kind)
                            } else {
                                val place = CardPlace(isFirst = index == 0, isLast = index == entry.count - 1)
                                val card = @Composable { entry.row?.invoke(item, place) ?: ItemCard(item, layout, list.id, actions, place, entry.onOpen) }
                                if (entry.wrap == null) card() else entry.wrap.invoke(item, card)
                            }
                        }
                        if (entry.reorder == null || item == null) Cell(index, layout, entrance.wrapsRows(index, entry.count, layout.columns).then(entry.spread?.let { Modifier.offset(x = spreadOffset(index, entry.count, layout, it)) } ?: Modifier)) { inside(content) }
                        else Movable(scroll.grid, dragging, list, item, index, entry.count, entry.reorder, layout, entrance, content)
                    }
                }
            }
        } }
    }
}

private val ItemGridScope.Entry.size
    get() = when (this) {
        is ItemGridScope.Single -> 1
        is ItemGridScope.Skeletons -> count
        is ItemGridScope.Cards -> count
    }

private fun reportVisible(info: LazyGridLayoutInfo, entries: List<ItemGridScope.Entry>) {
    val visible = info.visibleItemsInfo
    val last = visible.lastOrNull()?.index ?: return
    var start = 0
    for (entry in entries) {
        val end = start + entry.size
        if (entry is ItemGridScope.Cards) {
            // A header that stays at the top is among the visible items, so the first one says nothing.
            val first = visible.firstOrNull { it.index in start until end }?.index
            if (first != null) {
                entry.list.firstVisible = first - start
                entry.list.lastVisible = minOf(last - start, entry.count - 1)
            }
            entry.list.endIsNear = last >= end - 1 - 2 * entry.layout.columns && (first != null || visible.any { it.index == end })
        }
        start = end
    }
}

/** Fades new cards in and moves the others to their new places. */
@Composable
private fun LazyGridItemScope.entranceModifier(fadesIn: Boolean, moves: Boolean): Modifier {
    val fadesOut = LocalFadesOut.current
    if (Otx.reducedMotion || !(fadesIn || moves || fadesOut)) return Modifier
    return Modifier.animateItem(
        fadeInSpec = if (fadesIn) tween(APPEAR_MS) else null,
        placementSpec = if (moves || fadesOut) tween(APPEAR_MS) else null,
        fadeOutSpec = if (fadesOut) tween(LEAVE_MS) else null,
    )
}

/**
 * The place of a card in its row. The grid's cells touch, so that lists with
 * other columns fit in as well, and each card leaves its part of the gaps free.
 */
@Composable
internal fun Cell(index: Int, layout: ItemLayout, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val column = index % layout.columns
    val start = layout.gap * column / layout.columns
    val end = layout.gap * (layout.columns - 1 - column) / layout.columns
    Box(
        modifier
            .fillMaxWidth()
            .padding(start = start, end = end, bottom = layout.gap)
            .wrapContentWidth(Alignment.CenterHorizontally)
            .widthIn(max = layout.cardWidth)
            .fillMaxWidth(),
    ) { content() }
}

/** How far a card of a [width] that is shared evenly is from the middle of its cell. */
private fun spreadOffset(index: Int, count: Int, layout: ItemLayout, width: Dp): Dp {
    val column = index % layout.columns
    val inRow = minOf(layout.columns, count - (index - column))
    val space = (width - layout.cardWidth * inRow) / (inRow + 1)
    return space * (column + 1) + layout.cardWidth * (column + 0.5f) - width / layout.columns * (column + 0.5f)
}

private fun leastCommonMultiple(a: Int, b: Int): Int {
    var (x, y) = a to b
    while (y != 0) x = y.also { y = x % y }
    return a / x * b
}
