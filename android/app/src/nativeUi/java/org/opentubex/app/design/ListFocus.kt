package org.opentubex.app.design

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Leads the focus to entries of a lazy list, most of which only exist once the list has scrolled to them. */
@Stable
internal class ListFocus(private val list: LazyListState, private val scope: CoroutineScope, start: Int) {
    /** The entry that had the focus last, -1 before that. */
    var focused = -1
        private set
    /** The entry that gets the focus as soon as it is there, -1 for none. */
    private var target by mutableIntStateOf(start)

    /** @param place where the entry is in the list, which can have headings between its entries */
    fun moveTo(index: Int, place: Int = index) {
        target = index
        // With one before it, which the heading of its group can cover.
        if (list.layoutInfo.visibleItemsInfo.none { it.index == place }) scope.launch { list.scrollToItem((place - 1).coerceAtLeast(0)) }
    }

    /** Belongs to what gets the focus of an entry, or to the entry itself, whose first control then gets it. */
    @Composable
    fun entry(index: Int): Modifier {
        val focus = remember { FocusRequester() }
        if (index == target) LaunchedEffect(Unit) {
            focus.requestFocus()
            target = -1
        }
        return Modifier.focusRequester(focus).onFocusChanged { if (it.hasFocus) focused = index }
    }
}

/** @param start the entry that has the focus at first, -1 for none */
@Composable
internal fun rememberListFocus(list: LazyListState, start: Int = -1): ListFocus {
    val scope = rememberCoroutineScope()
    return remember(list, scope) { ListFocus(list, scope, start) }
}
