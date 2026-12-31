package org.opentubex.app.items

import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import org.opentubex.app.core.t
import org.opentubex.app.design.focusRing
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.keys.OwnKeys
import org.opentubex.app.shell.keys.comesFromRemote
import org.opentubex.app.shell.keys.ownsKeys
import org.opentubex.app.shell.keys.tileHandle

/**
 * Lets the handle of a list's entry move it with the keys, and with the actions
 * of a screen reader. See src/renderer/helpers/keyboardReorder.js.
 *
 * @param radius the corners of its focus ring
 * @param toEnds whether Home and End move it to either end
 * @param onMove gets the new place, which is outside of the list when a key leads past either end
 */
@Composable
internal fun Modifier.moveKeys(label: String, index: Int, count: Int, radius: Dp, toEnds: Boolean, onMove: (Int) -> Unit): Modifier {
    val interactions = remember { MutableInteractionSource() }
    // A remote needs its arrows to get past the handle.
    val isTv = LocalShellLayout.current.isTv
    val context = LocalContext.current
    val actions = buildList {
        if (index > 0) add(CustomAccessibilityAction(t("User Playlists.Move Up")) { onMove(index - 1); true })
        if (index < count - 1) add(CustomAccessibilityAction(t("User Playlists.Move Down")) { onMove(index + 1); true })
    }
    return focusRing(interactions, radius)
        .ownsKeys(if (toEnds) OwnKeys.ARROWS_AND_ENDS else OwnKeys.ARROWS)
        .onKeyEvent { event ->
            if (isTv || event.hasModifier || event.nativeKeyEvent.comesFromRemote(context)) return@onKeyEvent false
            val place = when (event.key) {
                Key.DirectionUp -> index - 1
                Key.DirectionDown -> index + 1
                Key.MoveHome -> if (toEnds) 0 else return@onKeyEvent false
                Key.MoveEnd -> if (toEnds) count - 1 else return@onKeyEvent false
                else -> return@onKeyEvent false
            }
            // Also at either end, where a held key would lead the focus away.
            if (event.type == KeyEventType.KeyDown) onMove(place)
            true
        }
        .focusable(!isTv, interactions)
        .tileHandle()
        .semantics {
            contentDescription = label
            customActions = actions
        }
}
