package org.opentubex.app.design

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type

/**
 * The suggestion below a field that the arrow keys of a keyboard chose. The
 * field keeps the focus and shows its text, to go on typing from there, as in
 * FtInput.vue. A remote moves the focus into the list instead.
 *
 * @param start -1 for the field itself, which then lies between the last
 *   suggestion and the first one. A list that only shows while a suggestion is
 *   likely starts at 0 instead, and Tab takes that one too.
 */
@Stable
class SuggestionChoice(private val start: Int = -1) {
    var index by mutableIntStateOf(start)
        private set
    /** The button that removes the suggestion is chosen instead. */
    var isRemoving by mutableStateOf(false)
        private set

    fun clear() {
        index = start
        isRemoving = false
    }

    /** @return whether the key was one for the list, which the field must not get */
    fun onKey(event: KeyEvent, count: Int, canRemove: (Int) -> Boolean, onPick: (Int) -> Unit, onRemove: (Int) -> Unit): Boolean {
        if (event.type != KeyEventType.KeyDown || count == 0) return false
        val chosen = index.takeIf { it in 0 until count }
        when (event.key) {
            Key.DirectionDown -> choose(if (index + 1 < count) index + 1 else start)
            Key.DirectionUp -> choose(if (index <= start) count - 1 else index - 1)
            Key.DirectionRight -> if (chosen != null && canRemove(chosen)) isRemoving = true else return false
            Key.DirectionLeft -> if (isRemoving) isRemoving = false else return false
            Key.Enter, Key.NumPadEnter, Key.DirectionCenter, Key.Tab -> {
                if (chosen == null || event.key == Key.Tab && start < 0) return false
                val removes = isRemoving
                clear()
                if (removes) onRemove(chosen) else onPick(chosen)
            }
            else -> return false
        }
        return true
    }

    private fun choose(next: Int) {
        index = next
        isRemoving = false
    }
}

/** Brings a row into view without moving a list that shows all of it already. */
internal suspend fun LazyListState.showItem(index: Int) {
    val row = layoutInfo.visibleItemsInfo.find { it.index == index }
    if (row == null || row.offset < layoutInfo.viewportStartOffset || row.offset + row.size > layoutInfo.viewportEndOffset) scrollToItem(index)
}
