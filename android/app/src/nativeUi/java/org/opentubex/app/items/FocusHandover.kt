package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.shell.isPageCovered
import org.opentubex.app.shell.pages.PageFocus

/** Longer would take the focus from where the user has gone meanwhile. */
private const val RETURN_LIMIT_MS = 1_500L
private const val RETURN_INTERVAL_MS = 100L

/**
 * Gives the focus to the next card, or else to the one before, when the card
 * that has it leaves, such as after it was marked as seen in the New feed.
 * Coming back to a page gives it to the card that had it, wherever that is by
 * then. A video that was opened from the history, for example, moves to its top.
 *
 * @param last the card that has the focus, for the next time the page shows
 */
internal class FocusHandover(private val last: MutableState<String?>) {
    private class Place(val list: ItemList, var index: Int, val key: String)
    /** @param keys as in [PageFocus], from before the focus got lost */
    private class Next(val list: ItemList, val index: Int, val keys: Int)

    private var focused: Place? by mutableStateOf(null)
    /** The card that had the focus before something opened above the page, such as its menu, which can remove it. */
    private var covered: Place? by mutableStateOf(null)
    private var next: Next? by mutableStateOf(null)

    /** Something in the grid has the focus, which need not be a card. */
    var gridHasFocus by mutableStateOf(false)

    /** Runs as long as the grid shows, so what takes the focus as the page leaves changes nothing. */
    suspend fun follow() {
        snapshotFlow { gridHasFocus && focused == null && next == null }.collect { isOnOther -> if (isOnOther) last.value = null }
    }

    /** Runs as long as the list shows. */
    suspend fun watch(list: ItemList) {
        snapshotFlow { (focused ?: covered)?.takeIf { it.list === list }?.let { it to list.indexOf(it.key) } }.filterNotNull().collect { (left, index) ->
            if (index >= 0) {
                left.index = index
                return@collect
            }
            val isCovered = focused == null
            focused = null
            covered = null
            if (isCovered) {
                // A menu closes as its action runs, but a sheet or prompt that opened after it keeps the focus.
                snapshotFlow { isPageCovered() }.first { !it }
                if (gridHasFocus) return@collect
            }
            if (!list.isEmpty) next = Next(list, minOf(left.index, list.count - 1), PageFocus.keys)
        }
    }

    /**
     * @param places the lists that show, by the place of their first card in the grid
     * @param show scrolls to a place of the grid
     */
    suspend fun giveBack(inputMode: InputModeManager, places: () -> Map<Int, ItemList>, show: suspend (Int) -> Unit) {
        val wanted = last.value ?: return
        val keys = PageFocus.keys
        var given: Next? = null
        // Again until it has it or the user goes on, as the list can still change its order.
        withTimeoutOrNull(RETURN_LIMIT_MS) {
            while (inputMode.inputMode == InputMode.Keyboard && PageFocus.keys == keys && focused?.let { "${it.list.id}:${it.key}" } != wanted) {
                if (!PageFocus.isHeldOutside()) places().entries.find { (_, list) -> list.indexOfReturning(wanted) >= 0 }?.let { (start, list) ->
                    val index = list.indexOfReturning(wanted)
                    show(start + index)
                    next = Next(list, index, keys).also { given = it }
                }
                delay(RETURN_INTERVAL_MS)
            }
        }
        // A card that never came into view must not take the focus later. The one after a card that just left still may.
        if (next === given) next = null
    }

    private fun ItemList.indexOfReturning(card: String) = card.removePrefix("$id:").let { key -> if (key == card) -1 else indexOf(key) }

    @Composable
    fun modifier(list: ItemList, index: Int, key: String): Modifier {
        val requester = remember { FocusRequester() }
        val handed = next?.takeIf { it.list === list && it.index == index }
        if (handed != null) LaunchedEffect(Unit) {
            // The user may have gone on before this card came into view.
            if (handed.keys == PageFocus.keys) {
                // The focus returns to the top of the window as the other card goes.
                withFrameNanos {}
                runCatching { requester.requestFocus() }
            }
            next = null
        }
        return Modifier.focusRequester(requester).onFocusChanged {
            if (it.hasFocus) {
                focused = Place(list, index, key)
                covered = null
                last.value = "${list.id}:$key"
            } else if (focused?.key == key && list.indexOf(key) >= 0) {
                covered = focused.takeIf { isPageCovered() }
                focused = null
            }
        }
    }
}
