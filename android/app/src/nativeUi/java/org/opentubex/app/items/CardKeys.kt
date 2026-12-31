package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.keys.MouseMenu
import org.opentubex.app.shell.keys.Shortcuts
import org.opentubex.app.shell.keys.focusEndOfRow
import org.opentubex.app.shell.keys.isFromGamepad

/**
 * The keys of the card that has the focus.
 *
 * @param onMenu for the menu key
 * @param onMark for the shortcut that marks an entry as seen or watched
 */
internal fun Modifier.cardKeys(onMenu: (() -> Unit)?, onMark: (() -> Unit)?): Modifier = onKeyEvent { event ->
    val action = when {
        event.type != KeyEventType.KeyDown -> null
        event.key == Key.Menu || event.key == Key.F10 && event.isShiftPressed -> onMenu?.let { { MouseMenu.openForKey(it) } }
        event.nativeKeyEvent.repeatCount == 0 && Shortcuts.isFor(event.nativeKeyEvent, "SITUATIONAL.MARK_SEEN_OR_WATCHED") -> onMark
        else -> null
    }
    action?.invoke()
    action != null
}

/**
 * Lets the left and right arrow keys follow the order of the cards, from the end
 * of a row to the next one. On a TV and for a gamepad they stop there, as what lies
 * beside the page is reached that way. Up and down also pass the controls between two rows.
 *
 * @param rowSteps how many controls above each other lead from one row to the next
 */
@Composable
internal fun Modifier.wrapsRows(index: Int, count: Int, columns: Int, rowSteps: Int = 1): Modifier {
    if (LocalShellLayout.current.isTv) return this
    val focus = LocalFocusManager.current
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return onKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.hasModifier) return@onKeyEvent false
        val column = index % columns
        val wraps = !event.nativeKeyEvent.isFromGamepad
        when (event.key) {
            if (isRtl) Key.DirectionLeft else Key.DirectionRight ->
                wraps && column == columns - 1 && index < count - 1 && focus.moveToRow(FocusDirection.Down, rowSteps).also { if (it) focusEndOfRow(isLast = false) }
            if (isRtl) Key.DirectionRight else Key.DirectionLeft ->
                wraps && column == 0 && index > 0 && focus.moveToRow(FocusDirection.Up, rowSteps).also { if (it) focusEndOfRow(isLast = true) }
            Key.DirectionDown -> rowSteps > 1 && index / columns < (count - 1) / columns && focus.moveToRow(FocusDirection.Down, rowSteps)
            Key.DirectionUp -> rowSteps > 1 && index >= columns && focus.moveToRow(FocusDirection.Up, rowSteps)
            else -> false
        }
    }
}

/**
 * Lets up and down go on to the cards above and below from anything in a card, instead of to what else is in it. On a
 * TV they stop there too. Belongs before what makes the card focusable.
 */
@Composable
internal fun Modifier.leavesUpAndDown(): Modifier {
    if (LocalShellLayout.current.isTv) return this
    val card = remember { FocusRequester() }
    var isInside by remember { mutableStateOf(false) }
    return onFocusChanged { isInside = it.hasFocus && !it.isFocused }.onKeyEvent { event ->
        val isVertical = event.key == Key.DirectionUp || event.key == Key.DirectionDown
        // The search for what lies there starts at the card then.
        if (isInside && isVertical && event.type == KeyEventType.KeyDown && !event.hasModifier) card.requestFocus()
        false
    }.focusRequester(card)
}

/**
 * Lets a remote reach the buttons in a card, which the search for the next focus leaves out while the card has it.
 *
 * @param stops down for buttons that come after the card, or right for a single one at its end
 */
@Composable
internal fun Modifier.entersForRemote(stops: FocusDirection): Modifier {
    val focus = LocalFocusManager.current
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val card = remember { FocusRequester() }
    var state by remember { mutableStateOf<FocusState?>(null) }
    val (into, back) = when {
        stops == FocusDirection.Down -> Key.DirectionDown to Key.DirectionUp
        isRtl -> Key.DirectionLeft to Key.DirectionRight
        else -> Key.DirectionRight to Key.DirectionLeft
    }
    return onFocusChanged { state = it }.onKeyEvent { event ->
        val isOnCard = state?.isFocused == true
        when {
            event.type != KeyEventType.KeyDown -> false
            event.key == into -> isOnCard && focus.moveFocus(FocusDirection.Enter)
            event.key == back -> !isOnCard && card.requestFocus()
            else -> false
        }
    }.focusRequester(card)
}

internal val KeyEvent.hasModifier get() = isAltPressed || isCtrlPressed || isMetaPressed || isShiftPressed

private fun FocusManager.moveToRow(row: FocusDirection, steps: Int): Boolean {
    repeat(steps) { if (!moveFocus(row)) return false }
    return true
}
