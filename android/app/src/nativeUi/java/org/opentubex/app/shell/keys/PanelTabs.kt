package org.opentubex.app.shell.keys

import android.view.KeyEvent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.isPageCovered
import org.opentubex.app.shell.pages.LocalPage
import org.opentubex.app.shell.pages.PageFocus
import org.opentubex.app.shell.search.SearchState

/** Belongs to the page, but not to the panel that its tabs switch. */
private val AbovePanel = SemanticsPropertyKey<Unit>("AbovePanel")

internal fun Modifier.abovePanel(): Modifier = semantics { this[AbovePanel] = Unit }

/**
 * Left and right choose the tab of a page without the focus on its row, see
 * src/renderer/composables/usePanelArrowNavigation.js. Main thread only.
 */
internal object PanelTabs {
    private class Choice(val tabs: List<String>, val tab: String) {
        val key = PageFocus.keys
    }

    class Panel {
        var tabs: List<String> = emptyList()
        var selected: String? = null
        var isRtl = false
        var onSelect: (String) -> Unit = {}

        fun goesForward(event: KeyEvent) = (event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) != isRtl

        /** @return false for what is no tab, such as a search */
        fun choose(event: KeyEvent): Boolean {
            // A held key can come before the last choice shows.
            val from = last?.takeIf { it.tabs == tabs && it.key + 1 == PageFocus.keys }?.tab ?: selected
            val index = tabs.indexOf(from)
            if (index < 0) return false
            val tab = tabs[(index + if (goesForward(event)) 1 else -1).mod(tabs.size)]
            last = Choice(tabs, tab)
            if (tab != from) onSelect(tab)
            return true
        }
    }

    private var shown: Panel? = null
    private var last: Choice? = null

    fun show(panel: Panel) {
        shown = panel
    }

    fun hide(panel: Panel) {
        if (shown === panel) shown = null
    }

    /**
     * The keys that nothing in the panel has got: the first one after touch, which Android takes to show the focus, and
     * those right after one that chose a tab, as what had the focus has left with the last one.
     */
    fun handle(event: KeyEvent): Boolean {
        if (!event.isSideways || event.isFromGamepad) return false
        val follows = event.action == KeyEvent.ACTION_DOWN && last?.key?.plus(1) == PageFocus.keys
        if (!follows && !PageKeys.isLoneRelease(event)) return false
        if (isPageCovered() || PlayerSlot.isFullscreen || SearchState.isOpen || ShownControls.isTyping) return false
        return shown?.choose(event) == true
    }
}

private val KeyEvent.isSideways get() = (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) && hasNoModifiers()

/**
 * Lets left and right choose the tab of the page from anything in here that has no use for them. The cards go first,
 * as long as there is another one on that side. Belongs around the panel, and what is not part of it [says so][abovePanel].
 */
@Composable
internal fun Modifier.panelArrows(tabs: List<String>, selected: String?, onSelect: (String) -> Unit): Modifier {
    // A remote goes on to what lies there, such as the rail.
    if (LocalShellLayout.current.isTv) return this
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val panel = remember { PanelTabs.Panel() }
    SideEffect {
        panel.tabs = tabs
        panel.selected = selected
        panel.isRtl = isRtl
        panel.onSelect = onSelect
    }
    if (LocalPage.current?.isPresented == true) DisposableEffect(panel) {
        PanelTabs.show(panel)
        onDispose { PanelTabs.hide(panel) }
    }
    return onKeyEvent { event ->
        val key = event.nativeKeyEvent
        if (key.action != KeyEvent.ACTION_DOWN || !key.isSideways || key.isFromGamepad) return@onKeyEvent false
        val focused = ShownControls.focused() ?: return@onKeyEvent false
        val usesArrows = SemanticsActions.SetText in focused.config || focused.config.getOrNull(SemanticsProperties.Role) == Role.DropdownList
        if (focused.isTile && focused.hasTileBeside(panel.goesForward(key))) return@onKeyEvent false
        if (usesArrows || focused.ancestors().any { AbovePanel in it.config || it.isTile }) return@onKeyEvent false
        panel.choose(key)
    }
}
