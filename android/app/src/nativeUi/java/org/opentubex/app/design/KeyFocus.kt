package org.opentubex.app.design

import android.view.KeyEvent
import android.view.ViewGroup
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.keys.isFromGamepad

/** What opens may still have to load. */
private const val ATTEMPTS = 20
private const val INTERVAL_MS = 100L

/** Whether the user goes through the interface with keys, such as those of a remote. */
@Composable
fun usesKeys(): Boolean = LocalInputModeManager.current.inputMode == InputMode.Keyboard

/** Whether keys have led the focus to the control of these interactions. */
@Composable
internal fun InteractionSource.hasKeyFocus(): Boolean {
    val isFocused by collectIsFocusedAsState()
    return isFocused && usesKeys()
}

/**
 * A remote only passes through the fields of the TV layout, and opens the
 * keyboard with its center key. Compose starts it with the focus otherwise.
 *
 * @param isAtEnd see [leavesWithArrowKeys]
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun KeyboardOnCenterKey(focused: Boolean, isAtEnd: (FocusDirection) -> Boolean, content: @Composable (Modifier) -> Unit) {
    val isTv by rememberSetting("tvLayout", false)
    val waits by rememberUpdatedState(isTv && usesKeys())
    var requested by remember { mutableStateOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(focused) { if (!focused) requested = false }
    LaunchedEffect(requested) {
        if (!requested) return@LaunchedEffect
        // The field takes text a moment after this.
        repeat(2) { withFrameNanos { } }
        keyboard?.show()
    }
    InterceptPlatformTextInput({ request, next ->
        snapshotFlow { !waits || requested }.first { it }
        next.startInputMethod(request)
    }) {
        content(Modifier.leavesWithArrowKeys(isTv, isAtEnd).onPreviewKeyEvent { event ->
            (waits && !requested && event.key == Key.DirectionCenter && event.type == KeyEventType.KeyDown).also { if (it) requested = true }
        })
    }
}

/**
 * Compose itself leaves a field with the arrow keys of a remote, but not with
 * those that a TV or an app on a phone passes on, which come from a virtual device,
 * and not with the stick of a gamepad.
 *
 * @param isAtEnd whether the cursor has nowhere left to go in that direction, for a field with several lines, in which a remote moves the cursor
 */
@Composable
internal fun Modifier.leavesWithArrowKeys(isTv: Boolean = LocalShellLayout.current.isTv, isAtEnd: (FocusDirection) -> Boolean = { true }): Modifier {
    val focus = LocalFocusManager.current
    return onPreviewKeyEvent { event ->
        val direction = when (event.key) {
            Key.DirectionUp -> FocusDirection.Up
            Key.DirectionDown -> FocusDirection.Down
            Key.DirectionLeft -> FocusDirection.Left
            Key.DirectionRight -> FocusDirection.Right
            else -> null
        }
        val key = event.nativeKeyEvent
        direction != null && event.type == KeyEventType.KeyDown && (isTv && key.device?.isVirtual != false && isAtEnd(direction) || key.isFromGamepad) && focus.moveFocus(direction)
    }
}

/**
 * Whether the cursor of a field with several lines has nowhere left to go up or down.
 * The first and last line lead to the start and end of the text before that.
 */
internal fun TextFieldValue.isAtEnd(direction: FocusDirection) = when (direction) {
    FocusDirection.Up -> selection == TextRange(0)
    FocusDirection.Down -> selection == TextRange(text.length)
    else -> false
}

/** Whether the last key wrote something, unlike those that move through the interface. */
object KeyUse {
    private val MOVING = setOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_TAB, KeyEvent.KEYCODE_SPACE)
    var types by mutableStateOf(false)
        private set
    private var count by mutableIntStateOf(0)

    fun onKey(event: KeyEvent) {
        if (event.action != KeyEvent.ACTION_DOWN) return
        types = event.unicodeChar != 0 && event.keyCode !in MOVING
        count++
    }

    /** Each key that is pressed from now on. */
    internal fun presses(): Flow<Int> = snapshotFlow { count }.drop(1)

    /** Going back to touch forgets it, as Android itself takes the next key that moves. */
    internal fun forget() {
        types = false
    }
}

/** Whether the user moves with keys. Letters alone also leave the touch mode, but must not go into the first field. */
@Composable
internal fun movesWithKeys(): Boolean = usesKeys().also { if (!it) SideEffect(KeyUse::forget) } && !KeyUse.types

/**
 * Remotes, gamepads and keyboards go on in this area when it opens, or when its
 * [key] changes.
 *
 * @param traps keeps them from reaching what is behind the area
 */
@Composable
fun Modifier.keyFocusArea(key: Any?, traps: Boolean = false): Modifier {
    val focus = remember { FocusRequester() }
    val moves = movesWithKeys()
    var hasFocus by remember { mutableStateOf(false) }
    LaunchedEffect(key, moves) {
        if (!moves) return@LaunchedEffect
        repeat(ATTEMPTS) {
            if (hasFocus) return@LaunchedEffect
            runCatching { focus.requestFocus() }
            delay(INTERVAL_MS)
        }
    }
    return onFocusChanged { hasFocus = it.hasFocus }
        .focusRequester(focus)
        .then(if (traps) Modifier.trapsKeyFocus() else Modifier.focusGroup())
}

/** A finger leaves the focus in the field that it typed in, whose keyboard would lie over what opens and still write to it. */
@Composable
internal fun LeavesFieldBehind() {
    val focus = LocalFocusManager.current
    val moves = usesKeys()
    val window = LocalView.current.rootView as ViewGroup
    LaunchedEffect(Unit) { if (!moves) window.withoutNewFocus { focus.clearFocus() } }
}

/** Android 8 hands a focus that is cleared on to the first field of the window, whose keyboard then stays. */
private inline fun ViewGroup.withoutNewFocus(clear: () -> Unit) {
    val allowed = descendantFocusability
    descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    clear()
    descendantFocusability = allowed
}

/** A keyboard that is still there after this does not leave with the focus of its field. */
private const val KEYBOARD_MS = 600L

/**
 * [LeavesFieldBehind], for what opens in a window of its own. Such a window would
 * take the keyboard over with the focus, which makes the keyboard flash and moves
 * what is in the window.
 *
 * @return whether the window may take the focus, as the keyboard has left
 */
@Composable
internal fun takesFocusFromField(): Boolean {
    val density = LocalDensity.current
    val keyboard = WindowInsets.ime
    val moves = usesKeys()
    var takesFocus by remember { mutableStateOf(moves || keyboard.getBottom(density) == 0) }
    LeavesFieldBehind()
    LaunchedEffect(Unit) {
        withTimeoutOrNull(KEYBOARD_MS) { snapshotFlow { keyboard.getBottom(density) }.first { it == 0 } }
        takesFocus = true
    }
    return takesFocus
}

private val MOVES = setOf(FocusDirection.Up, FocusDirection.Down, FocusDirection.Left, FocusDirection.Right, FocusDirection.Next, FocusDirection.Previous)

/** Keeps keys and remotes from reaching what is behind the area. What opens above it can still take the focus. */
internal fun Modifier.trapsKeyFocus(): Modifier = focusProperties { onExit = { if (requestedFocusDirection in MOVES) cancelFocusChange() } }.focusGroup()
