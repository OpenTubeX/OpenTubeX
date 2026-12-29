package org.opentubex.app.shell.keys

import android.view.KeyEvent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import org.opentubex.app.design.ListFocus
import org.opentubex.app.items.hasModifier
import org.opentubex.app.shell.LocalShellLayout

/** The keys that what has the focus uses itself, which the player beside it then leaves alone. Main thread only. */
internal object OwnKeys {
    val ARROWS = setOf(KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN)
    val ARROWS_AND_ENDS = ARROWS + KeyEvent.KEYCODE_MOVE_HOME + KeyEvent.KEYCODE_MOVE_END

    private var owner: Any? = null
    private var keys: Set<Int> = emptySet()

    fun has(event: KeyEvent): Boolean = owner != null && event.keyCode in keys && event.hasNoModifiers()

    fun take(owner: Any, keys: Set<Int>) {
        this.owner = owner
        this.keys = keys
    }

    fun letGo(owner: Any) {
        if (this.owner === owner) this.owner = null
    }
}

/** Keeps the player from the [keys] while something in here has the focus. */
@Composable
internal fun Modifier.ownsKeys(keys: Set<Int>): Modifier {
    val owner = remember { Any() }
    DisposableEffect(owner) { onDispose { OwnKeys.letGo(owner) } }
    return onFocusChanged { if (it.hasFocus) OwnKeys.take(owner, keys) else OwnKeys.letGo(owner) }
}

/**
 * Lets up and down go from row to row of a list, and from its ends on to the other one, as in WatchVideoChapters.vue.
 * Those of a remote or a gamepad lead to what lies there.
 */
@Composable
internal fun Modifier.rowArrows(rows: ListFocus, count: Int, onMove: () -> Unit): Modifier {
    if (LocalShellLayout.current.isTv) return this
    val context = LocalContext.current
    return ownsKeys(OwnKeys.ARROWS).onPreviewKeyEvent { event ->
        val step = when (event.key) {
            Key.DirectionUp -> -1
            Key.DirectionDown -> 1
            else -> return@onPreviewKeyEvent false
        }
        if (event.hasModifier) return@onPreviewKeyEvent false
        if (event.type == KeyEventType.KeyDown) {
            onMove()
            if (event.nativeKeyEvent.comesFromRemote(context)) return@onPreviewKeyEvent false
            rows.moveTo((rows.focused + step).mod(count))
        }
        true
    }
}
