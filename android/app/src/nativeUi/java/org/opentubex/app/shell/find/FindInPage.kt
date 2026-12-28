package org.opentubex.app.shell.find

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.keys.KeyScroller
import org.opentubex.app.shell.keys.ShownControls
import org.opentubex.app.shell.pages.PageStates
import org.opentubex.app.shell.tabs.TabStore

private val FindableKey = SemanticsPropertyKey<Boolean>("FindInPage")

/** Marks what the find bar looks through: the page on screen, or the window over it. */
internal var SemanticsPropertyReceiver.isFindable: Boolean by FindableKey

/** How much of a list one step loads while it looks for the next match. */
private const val STEP_SHARE = 0.8f
private const val MAX_STEPS = 60

/**
 * Finds text in the page that shows. A list only has the entries around the ones
 * in view, so its next match can be further down: then the page scrolls on until
 * one shows up. Main thread only.
 */
internal object FindInPage {
    class Match(val node: SemanticsNode, val layout: TextLayoutResult, val range: IntRange) {
        val origin: Offset = node.positionInRoot
        val place = layout.getBoundingBox(range.first).translate(origin)

        fun isSame(other: Match) = node.id == other.node.id && range == other.range
        fun isUnmoved(other: Match) = isSame(other) && layout === other.layout && origin == other.origin
    }

    private val scope = CoroutineScope(SupervisorJob() + AndroidUiDispatcher.Main)
    private var moving: Job? = null

    var isOpen: Boolean by mutableStateOf(false)
        private set
    var query: String by mutableStateOf("")
        private set
    /** Those that the page has loaded, from top to bottom. */
    var matches: List<Match> by mutableStateOf(emptyList())
        private set
    var current: Int by mutableIntStateOf(0)
        private set
    /** The page goes on below what it has loaded. */
    var hasMore: Boolean by mutableStateOf(false)
        private set
    /** Counts requests to focus the field, which can come while it is open. */
    var focusRequests: Int by mutableIntStateOf(0)
        private set

    /** Focuses the search of the sheet that covers the pages, while it has one. */
    var sheetSearch: (() -> Unit)? = null

    /** Ctrl+F: the page's own search, as in the history, or else the find bar. */
    fun start() {
        val page = TabStore.active?.let { PageStates.get(it.id, it.entry) }
        val ownSearch = page?.onFind
        if (!isOpen && !SettingsWindow.isOpen && ownSearch != null) return ownSearch()
        PlayerSlot.exitFullscreen()
        isOpen = true
        focusRequests++
        search()
    }

    fun close() {
        moving?.cancel()
        isOpen = false
        matches = emptyList()
    }

    fun type(text: String) {
        query = text
        current = 0
        matches = emptyList()
        search()
        // Starts at what is in view, and not at what was scrolled past.
        val first = matches.indexOfFirst { it.place.top >= pageTop() }
        if (first > 0) current = first
        reveal()
    }

    /** Looks again, after the page moved or changed. The chosen match stays the same one. */
    fun search() {
        if (!isOpen || query.isBlank()) {
            if (matches.isNotEmpty()) matches = emptyList()
            return
        }
        val chosen = matches.getOrNull(current)
        val found = ArrayList<Match>()
        page()?.let { collect(it, found) }
        found.sortWith(compareBy({ it.place.top }, { it.place.left }))
        val index = if (chosen == null) -1 else found.indexOfFirst(chosen::isSame)
        if (index >= 0) current = index else if (current >= found.size) current = (found.size - 1).coerceAtLeast(0)
        // Drawing them makes this look again, which has to come to an end.
        if (found.size != matches.size || !found.indices.all { found[it].isUnmoved(matches[it]) }) matches = found
        hasMore = ShownControls.mainScroller()?.let { KeyScroller.canScroll(it, 1) } == true
    }

    /** What it looks through, if something shows. */
    internal fun page(): SemanticsNode? {
        var found: SemanticsNode? = null
        fun visit(node: SemanticsNode) {
            if (node.config.getOrNull(FindableKey) == true) found = node
            else node.children.forEach(::visit)
        }
        ShownControls.owner?.unmergedRootSemanticsNode?.let(::visit)
        return found
    }

    private fun pageTop() = page()?.boundsInRoot?.top ?: 0f

    private fun collect(node: SemanticsNode, found: MutableList<Match>) {
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.let { read ->
            val layouts = ArrayList<TextLayoutResult>()
            if (node.layoutInfo.isPlaced && read(layouts)) for (layout in layouts) {
                val end = layout.getLineEnd(layout.lineCount - 1, visibleEnd = true)
                for (range in findMatches(layout.layoutInput.text.text, query)) if (range.last < end) found += Match(node, layout, range)
            }
        }
        node.children.forEach { collect(it, found) }
    }

    fun move(direction: Int) {
        if (query.isBlank()) return
        moving?.cancel()
        moving = scope.launch {
            search()
            val next = current + direction
            if (next in matches.indices) current = next
            else if (!findBeyond(direction)) {
                // It looked far enough for one press. The next one goes on from here.
                if (ShownControls.mainScroller()?.let { KeyScroller.canScroll(it, direction) } == true) return@launch
                // Around the end of the page.
                KeyScroller.reachEdge(isEnd = direction < 0)
                search()
                current = if (direction > 0) 0 else (matches.size - 1).coerceAtLeast(0)
            }
            center()
        }
    }

    /** Scrolls on until another match loads. Returns false at the end of the page, or after [MAX_STEPS]. */
    private suspend fun findBeyond(direction: Int): Boolean {
        val scroller = ShownControls.mainScroller() ?: return false
        val last = matches.getOrNull(current)
        repeat(MAX_STEPS) {
            if (!KeyScroller.canScroll(scroller, direction)) return false
            KeyScroller.by(scroller, direction * scroller.boundsInRoot.height * STEP_SHARE)
            search()
            // The one from before can still be there, with the new ones after it.
            val from = last?.let { matches.indexOfFirst(it::isSame) } ?: -1
            val next = if (from >= 0) from + direction else if (direction > 0) 0 else matches.lastIndex
            if (next in matches.indices) {
                current = next
                return true
            }
        }
        return false
    }

    private fun reveal() {
        moving?.cancel()
        moving = scope.launch { center() }
    }

    /** Brings the match to the middle, unless it can be seen well already. */
    private suspend fun center() {
        val match = matches.getOrNull(current) ?: return
        val scroller = ShownControls.mainScroller() ?: return
        val frame = KeyScroller.frameOf(scroller)
        val place = match.place
        if (place.top >= frame.top + frame.height * 0.1f && place.bottom <= frame.bottom - frame.height * 0.1f) return
        KeyScroller.by(scroller, place.center.y - frame.center.y)
        search()
    }
}
