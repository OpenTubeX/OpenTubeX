package org.opentubex.app.items

import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable

/**
 * The scroll position of an [ItemGrid]. After a while away from a page its list
 * has to load again, and a list with nothing in it would forget where it was.
 * So a restored position waits here until enough is back.
 */
@Stable
class ItemScroll internal constructor(internal val grid: LazyGridState, private var waiting: Position? = null) {
    internal class Position(val index: Int, val offset: Int)

    val isScrolling: Boolean get() = grid.isScrollInProgress

    suspend fun scrollToTop(animated: Boolean = true) {
        waiting = null
        // Gliding through hundreds of rows would load all of them.
        if (animated && grid.firstVisibleItemIndex > 60) grid.scrollToItem(60)
        if (animated) grid.animateScrollToItem(0) else grid.scrollToItem(0)
    }

    /** Called with each new content, before it is laid out. */
    internal fun restore(count: Int) {
        val position = waiting ?: return
        if (count <= position.index) return
        waiting = null
        grid.requestScrollToItem(position.index, position.offset)
    }

    /** The user scrolls on their own, so the old position no longer matters. */
    internal fun forgetRestored() {
        waiting = null
    }

    private fun save(): IntArray = waiting?.let { intArrayOf(it.index, it.offset) } ?: intArrayOf(grid.firstVisibleItemIndex, grid.firstVisibleItemScrollOffset)

    internal companion object {
        val Saver: Saver<ItemScroll, IntArray> = Saver({ it.save() }, { saved ->
            ItemScroll(LazyGridState(), Position(saved[0], saved[1]).takeIf { it.index > 0 || it.offset > 0 })
        })
    }
}

/** A position for the page, kept while the page can be returned to. Pages with tabs keep one for each [tab]. */
@Composable
fun rememberItemScroll(tab: String = ""): ItemScroll {
    val scrolls = rememberSaveable(saver = ScrollsSaver) { HashMap<String, ItemScroll>() }
    return scrolls.getOrPut(tab) { ItemScroll(LazyGridState()) }
}

private val ScrollsSaver: Saver<HashMap<String, ItemScroll>, Any> = androidx.compose.runtime.saveable.mapSaver(
    save = { scrolls -> scrolls.mapValues { (_, scroll) -> with(ItemScroll.Saver) { save(scroll) } } },
    restore = { saved -> saved.mapValuesTo(HashMap()) { (_, position) -> ItemScroll.Saver.restore(position as IntArray)!! } },
).let { saver ->
    @Suppress("UNCHECKED_CAST")
    saver as Saver<HashMap<String, ItemScroll>, Any>
}
