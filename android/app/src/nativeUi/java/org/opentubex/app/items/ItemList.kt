package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.LIST_PAGE_SIZE
import org.opentubex.app.model.ListInfo
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.VisibleItems
import org.opentubex.app.model.listItems
import org.opentubex.app.model.loadMore
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.pages.PageState

/** How many entries around those on screen are kept up to date. */
private const val MARGIN = 40
/** Pages of a filter that leaves nothing over load one after the other. This many in a row then wait for the button. */
private const val MAX_FRUITLESS_LOADS = 8
/** How long a new order shows without the core having it. */
private const val MOVE_LIMIT_MS = 4000L

/**
 * A list of the core, of which the parts around the screen are loaded and live.
 * [rememberItemList] creates it from what a page tells about its list. Read
 * entries by index: those that are not here yet are null, and show a
 * placeholder.
 */
@Stable
class ItemList internal constructor(val id: String) : ViewModel() {
    var info: ListInfo by mutableStateOf(ListInfo(id))
        internal set
    /** What shows, which differs from what the core sent last while the user moves an entry. */
    private var loaded: LoadedItems by mutableStateOf(LoadedItems.EMPTY)
    private var sent = LoadedItems.EMPTY
    private val accepting = Mutex()
    private var isMoving = false

    val count: Int get() = if (info.count == 0) 0 else loaded.count.takeIf { it > 0 } ?: info.count
    val isEmpty: Boolean get() = count == 0

    /** The entries on screen, which decide what else loads. */
    internal var firstVisible by mutableIntStateOf(0)
    internal var lastVisible by mutableIntStateOf(0)
    internal var endIsNear by mutableStateOf(false)
    /** Whether its page wants more as the end comes into view, instead of only when asked. */
    internal var loadsAtEnd by mutableStateOf(true)
    /** Loading more waits for the button, as the last pages brought nothing to show. */
    internal var isPaused by mutableStateOf(false)
    /** The core has this list, and not only what it was at the last start. */
    private var isLive by mutableStateOf(false)
    /** Whether its first entries came while the list was on screen, so that they fade in. */
    internal var appears by mutableStateOf(false)

    operator fun get(index: Int): ListItem? = loaded[index]

    /** The entries that are loaded, in order. For short lists, such as shelves, those are all. */
    val items: List<ListItem> get() = loaded.items

    /** Unique in the list, also while its parts change one after the other. */
    internal fun key(index: Int): Any = loaded.key(index) ?: index

    fun target(item: ListItem) = ItemTarget(id, item.key)

    internal val wantedPages: IntRange
        get() = maxOf(0, firstVisible - MARGIN) / LIST_PAGE_SIZE..maxOf(0, lastVisible + MARGIN).coerceAtMost(maxOf(0, count - 1)) / LIST_PAGE_SIZE

    internal val loadsMoreItself: Boolean
        get() = Settings.get("generalAutoLoadMorePaginatedItemsEnabled", true) && loadsAtEnd && !isPaused && info.error == null

    // One after the other, as each part is put into what the ones before it made.
    internal suspend fun accept(page: Int, items: List<ListItem>, count: Int) = accepting.withLock {
        // A list that is being created again says that it has nothing yet.
        if (count == 0 && info.count > 0) return@withLock
        if (Core.isLibraryLoaded) isLive = true
        val before = sent
        val next = withContext(Dispatchers.Default) { before.with(page, items, count, keep = wantedPages) }
        if (before.count == 0 && next.count > 0) appears = true
        sent = next
        if (!isMoving) loaded = next
    }

    internal fun indexOf(key: String): Int = loaded.indexOf(key)

    internal fun startMove() {
        isMoving = true
    }

    /** Shows the entry at another place, until the core has saved that. */
    internal fun move(from: Int, to: Int) {
        loaded = loaded.moved(from, to)
    }

    /** Shows the new order until the core sends it, or the old one again when it does not. */
    internal fun endMove() {
        isMoving = false
        val shown = loaded
        if (shown === sent) return
        viewModelScope.launch {
            delay(MOVE_LIMIT_MS)
            if (!isMoving && loaded === shown) loaded = sent
        }
    }

    /** Loads the next page, also again after it failed. */
    suspend fun loadNext() {
        isPaused = false
        try {
            loadMore(id)
        } catch (error: CoreException) {
            // The list's own state says what went wrong.
        }
    }

    /** Loads page after page while the end is on screen. */
    internal suspend fun loadWhileEndShows() {
        snapshotFlow { wantsMore }.collectLatest { wants ->
            var fruitless = 0
            var isWanted = wants
            while (isWanted) {
                val before = count
                loadNext()
                // What the page brought arrives a moment after the answer.
                withTimeoutOrNull(1000) { snapshotFlow { count != before || !info.hasMore || info.error != null }.first { it } }
                fruitless = if (count == before) fruitless + 1 else 0
                if (fruitless >= MAX_FRUITLESS_LOADS) isPaused = true
                // Lets the new entries be laid out, which can move the end away.
                withTimeoutOrNull(100) { snapshotFlow { endIsNear }.first { !it } }
                isWanted = wantsMore
            }
        }
    }

    private val wantsMore: Boolean get() = endIsNear && info.hasMore && loadsMoreItself

    /**
     * Has the core find out what other services know about the entries on screen.
     *
     * @param isIncognito whether they show in a tab that leaves no traces
     */
    @OptIn(FlowPreview::class)
    internal suspend fun reportVisible(isIncognito: () -> Boolean) {
        Core.awaitLibrary()
        // Again once the list is there, as the core forgets what is asked about lists that it does not have yet,
        // and after the settings were open, which decide what the entries show.
        snapshotFlow { Triple(isLive, SettingsWindow.isOpen, (firstVisible..lastVisible).mapNotNull { this[it]?.key }) }.debounce(120).collect { (_, _, keys) ->
            if (keys.isNotEmpty()) Core.launch("list.visible", VisibleItems(id, keys, isIncognito()))
        }
    }
}

/**
 * The parts of a list that are here. Its parts are sent one by one, so for a
 * moment an entry can be in two of them. Keys must not repeat even then.
 */
internal class LoadedItems private constructor(val count: Int, private val pages: Map<Int, Part>) {
    private class Part(val items: List<ListItem>, val keys: List<String>)

    operator fun get(index: Int): ListItem? = if (index >= count) null else pages[index / LIST_PAGE_SIZE]?.items?.getOrNull(index % LIST_PAGE_SIZE)

    fun key(index: Int): String? = pages[index / LIST_PAGE_SIZE]?.keys?.getOrNull(index % LIST_PAGE_SIZE)

    val items: List<ListItem> get() = pages.keys.sorted().flatMap { page -> pages.getValue(page).items.take(maxOf(0, count - page * LIST_PAGE_SIZE)) }

    /** With another state of a part, and without the parts far from those to [keep]. */
    fun with(page: Int, items: List<ListItem>, count: Int, keep: IntRange): LoadedItems {
        val known = HashMap<String, ListItem>()
        for (part in pages.values) part.items.associateByTo(known, ListItem::key)
        // Entries that did not change stay the same objects, so their cards need no new composition.
        val next = pages.mapValues { it.value.items } + (page to items.map { item -> known[item.key]?.takeIf { it == item } ?: item })
        return LoadedItems(count, partsOf(next.filterKeys { it == page || it in keep.first - 2..keep.last + 2 }))
    }

    /** With an entry at another place. Nothing moves past entries that are not here. */
    fun moved(from: Int, to: Int): LoadedItems {
        if (from == to || (minOf(from, to)..maxOf(from, to)).any { this[it] == null }) return this
        val next = pages.mapValues { it.value.items.toMutableList() }
        fun list(index: Int) = next.getValue(index / LIST_PAGE_SIZE)
        val entry = this[from]!!
        val step = if (to > from) 1 else -1
        var index = from
        while (index != to) {
            list(index)[index % LIST_PAGE_SIZE] = list(index + step)[(index + step) % LIST_PAGE_SIZE]
            index += step
        }
        list(to)[to % LIST_PAGE_SIZE] = entry
        return LoadedItems(count, partsOf(next))
    }

    fun indexOf(key: String): Int {
        for ((page, part) in pages) part.keys.indexOf(key).let { if (it >= 0) return page * LIST_PAGE_SIZE + it }
        return -1
    }

    companion object {
        val EMPTY = LoadedItems(0, emptyMap())

        private fun partsOf(pages: Map<Int, List<ListItem>>): Map<Int, Part> {
            val used = HashSet<String>()
            return pages.toSortedMap().mapValues { (number, entries) ->
                Part(entries, entries.mapIndexed { index, item -> generateSequence(item.key) { "$it#${number * LIST_PAGE_SIZE + index}" }.first(used::add) })
            }
        }
    }
}

/**
 * The list that [info] names, null while there is none. It stays with the page,
 * so coming back shows it as it was. Give it to [ItemGrid] or [ItemShelf].
 */
@Composable
fun rememberItemList(info: ListInfo?): ItemList? {
    if (info == null) return null
    return key(info.id) {
        val list = viewModel<ItemList>(key = "items:${info.id}", factory = viewModelFactory { initializer { ItemList(info.id) } })
        if (list.info != info) list.info = info
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        val tab = (LocalViewModelStoreOwner.current as? PageState)?.tabId
        val navigator = LocalNavigator.current
        // Derived, as every row that scrolls past moves the entries on screen, but only every hundredth asks for another page.
        val wanted by remember(list) { derivedStateOf { list.wantedPages } }
        for (page in wanted) key(page) {
            LaunchedEffect(list, page, lifecycle) {
                lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                    listItems(list.id, page * LIST_PAGE_SIZE, tab, navigator::isIncognito).collect { list.accept(page, it.items, it.count) }
                }
            }
        }
        LaunchedEffect(list, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { list.loadWhileEndShows() } }
        LaunchedEffect(list, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { list.reportVisible(navigator::isIncognito) } }
        list
    }
}
