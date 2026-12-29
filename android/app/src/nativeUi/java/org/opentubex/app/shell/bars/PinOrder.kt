package org.opentubex.app.shell.bars

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.shell.MovePinInput
import org.opentubex.app.shell.NavigationPin
import org.opentubex.app.shell.NavigationState
import org.opentubex.app.shell.PinKind
import org.opentubex.app.shell.ui.Announcements

/** The order of the pins while one is moved, until the core confirms it. */
@Stable
internal class PinOrder(navigation: NavigationState) {
    private var navigation by mutableStateOf(navigation)
    private val dragged = mutableStateMapOf<PinKind, List<String>>()

    /** Only other pins or another order of them end a move, not a name or picture that loads. */
    fun follow(next: NavigationState) {
        for (kind in PinKind.entries) if (next.pins(kind).map(NavigationPin::id) != navigation.pins(kind).map(NavigationPin::id)) dragged -= kind
        navigation = next
    }

    fun pins(kind: PinKind): List<NavigationPin> {
        val pins = navigation.pins(kind)
        val order = dragged[kind] ?: return pins
        return pins.sortedBy { order.indexOf(it.id) }
    }

    fun keyOf(kind: PinKind, pin: NavigationPin) = "${kind.id}:${pin.id}"

    /** A pin was dragged over another one. They stay among those of their kind. */
    fun drag(from: Any, to: Any) {
        val kind = PinKind.entries.find { "$from".startsWith("${it.id}:") && "$to".startsWith("${it.id}:") } ?: return
        val order = pins(kind).toMutableList()
        val source = order.indexOfFirst { keyOf(kind, it) == from }
        val target = order.indexOfFirst { keyOf(kind, it) == to }
        if (source == -1 || target == -1) return
        order.add(target, order.removeAt(source))
        dragged[kind] = order.map(NavigationPin::id)
    }

    /** Saves where the pin was let go. */
    fun drop(kind: PinKind, pin: NavigationPin) {
        if (dragged[kind] != null) save(kind, pin, pins(kind).indexOfFirst { it.id == pin.id })
    }

    /** One place up or down, for keyboards and TalkBack. */
    fun move(kind: PinKind, pin: NavigationPin, offset: Int): Boolean {
        val pins = pins(kind)
        val index = pins.indexOfFirst { it.id == pin.id }
        val target = pins.getOrNull(index + offset) ?: return false
        drag(keyOf(kind, pin), keyOf(kind, target))
        save(kind, pin, index + offset)
        return true
    }

    private fun save(kind: PinKind, pin: NavigationPin, index: Int) {
        Core.launch("shell.movePin", MovePinInput(kind.id, pin.id, index)) { dragged -= kind }
        Announcements.say(t("Home Page.Section moved", "section" to pin.name, "position" to index + 1, "total" to pins(kind).size))
    }
}

/** The same one for as long as the pins show, as their handles keep the callbacks that they began with. */
@Composable
internal fun rememberPinOrder(navigation: NavigationState): PinOrder = remember { PinOrder(navigation) }.also { it.follow(navigation) }
