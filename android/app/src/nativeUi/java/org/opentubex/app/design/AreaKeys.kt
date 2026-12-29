package org.opentubex.app.design

import android.os.SystemClock
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import java.lang.ref.WeakReference
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.shell.keys.comesFromRemote
import org.opentubex.app.shell.keys.isFromGamepad
import org.opentubex.app.shell.pages.PageFocus

private val Area = SemanticsPropertyKey<Any>("Area")
private val MenuRow = SemanticsPropertyKey<Unit>("MenuRow")
private val TabStart = SemanticsPropertyKey<StartTab>("TabStart")
/** How long the focus waits for the chosen tab, in milliseconds. */
private const val PATIENCE = 2000L

private data class StartTab(val value: Any?)

/** The tab that the focus goes to once it is the chosen one. Its page can come with a new row, such as the one with all new videos. */
private class ChosenTab(area: AreaKeys, val row: List<*>, val tab: Any?) {
    private val area = WeakReference(area)
    private val until = SystemClock.uptimeMillis() + PATIENCE
    private val key = PageFocus.keys

    /** The next key ends the wait, as it can lead somewhere else. */
    val isAwaited get() = PageFocus.keys == key && SystemClock.uptimeMillis() < until

    /** Whether the focus belongs into this [area]. Another row with the same tabs only gets it once the one with the key is gone. */
    fun leadsTo(area: AreaKeys) = this.area.get().let { it == null || it === area || it.chosen()?.config?.getOrNull(TabStart) != StartTab(tab) }

    /** Whether a key in this [row] comes right after the one that chose the tab, and maybe before that shows. */
    fun precedesKey(row: List<*>) = PageFocus.keys == key + 1 && SystemClock.uptimeMillis() < until && this.row == row
}

private var chosenTab by mutableStateOf<ChosenTab?>(null)

/** Finds the controls in an area by what they tell TalkBack, also those of a row that moves some of them into a menu. */
private class AreaKeys(private val view: View) {
    val marker = Modifier.semantics { this[Area] = this@AreaKeys }

    fun controls(): List<SemanticsNode> = (view as RootForTest).semanticsOwner.getAllSemanticsNodes(mergingEnabled = true).filter { node ->
        node.layoutInfo.isPlaced && SemanticsActions.RequestFocus in node.config && SemanticsProperties.Disabled !in node.config &&
            node.around().any { it.config.getOrNull(Area) === this }
    }

    /** The control of the chosen tab in a row of them. */
    fun chosen(): SemanticsNode? = controls().find { TabStart in it.config && it.config.getOrNull(SemanticsProperties.Selected) == true }
}

private fun SemanticsNode.requestFocus() = config.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() == true

private fun SemanticsNode.around() = generateSequence(this) { it.parent }

/** Buttons beside each other in a menu with [menuKeys]. */
internal fun Modifier.menuRow(): Modifier = semantics { this[MenuRow] = Unit }

/**
 * Up and down go through the controls of a menu and around its ends, and left and right through a [row][menuRow] of them.
 * Home and End go to the first and last one. A gamepad goes to what lies there. See handleMobileContextKeydown in
 * FtMobileContextMenu.vue.
 *
 * @param onBack for the arrow key that leads out of a submenu
 */
@Composable
internal fun Modifier.menuKeys(onBack: (() -> Unit)?): Modifier {
    val view = LocalView.current
    val area = remember(view) { AreaKeys(view) }
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return this.then(area.marker).onKeyEvent { event ->
        if (event.type != KeyEventType.KeyDown || event.isAltPressed || event.nativeKeyEvent.isFromGamepad) return@onKeyEvent false
        val controls = area.controls()
        val focused = controls.find { it.config.getOrNull(SemanticsProperties.Focused) == true }
        fun List<SemanticsNode>.beside(step: Int) = if (focused == null) if (step > 0) firstOrNull() else lastOrNull() else getOrNull((indexOf(focused) + step).mod(size))
        val target = when (event.key) {
            Key.MoveHome -> controls.firstOrNull()
            Key.MoveEnd -> controls.lastOrNull()
            Key.DirectionDown -> controls.beside(1)
            Key.DirectionUp -> controls.beside(-1)
            Key.DirectionLeft, Key.DirectionRight -> {
                val isBack = (event.key == Key.DirectionLeft) != isRtl
                val row = focused?.around()?.find { MenuRow in it.config }
                if (row == null) return@onKeyEvent isBack && onBack != null && true.also { onBack() }
                controls.filter { control -> control.around().any { it.id == row.id } }.beside(if (isBack) -1 else 1)
            }
            else -> return@onKeyEvent false
        }
        target?.requestFocus() == true
    }
}

/** What keys do while a tab of a row has the focus. The arrow keys of a remote or a gamepad only ever move the focus. */
enum class TabKeys {
    /** Left and right choose the tab beside it, and Home and End the first and last one, see src/renderer/helpers/tabKeys.js. */
    Choose,
    /** Left and right choose, but Home and End scroll the page. */
    ChooseBeside,
    /** Left and right only move the focus to the tab beside it. */
    Focus,
    /** For buttons beside each other, which are no tabs. */
    None,
}

/**
 * Belongs to each tab of a row with [tabKeys].
 *
 * @param value the tab that the keys go on from: this one, or the one that the control stands for
 */
internal fun Modifier.startsTabKeys(value: Any?): Modifier = semantics { this[TabStart] = StartTab(value) }

/**
 * Lets keys go from tab to tab, and around the ends of the row. The focus follows them.
 *
 * @param values the tabs that can be chosen, including those that the row has no room for
 */
@Composable
internal fun <T> Modifier.tabKeys(values: List<T>, selected: T, keys: TabKeys = TabKeys.Choose, onSelect: (T) -> Unit): Modifier {
    if (keys == TabKeys.None) return this
    val view = LocalView.current
    val context = LocalContext.current
    val area = remember(view) { AreaKeys(view) }
    val isTv by rememberSetting("tvLayout", false)
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    LaunchedEffect(chosenTab, values, selected) {
        val chosen = chosenTab ?: return@LaunchedEffect
        if (chosen.tab != selected || chosen.row != values) return@LaunchedEffect
        while (chosen.isAwaited) {
            withFrameNanos {}
            if (chosen.leadsTo(area) && area.chosen()?.requestFocus() == true) {
                PageFocus.staysOutside()
                break
            }
        }
    }
    return this.then(area.marker).onKeyEvent { event ->
        // Alt with a key moves through the pages.
        if (event.type != KeyEventType.KeyDown || event.isAltPressed) return@onKeyEvent false
        val step = when (event.key) {
            Key.MoveHome, Key.MoveEnd -> if (keys == TabKeys.Choose) 0 else return@onKeyEvent false
            Key.DirectionLeft, Key.DirectionRight -> if (isTv || event.nativeKeyEvent.comesFromRemote(context)) return@onKeyEvent false else if ((event.key == Key.DirectionLeft) != isRtl) -1 else 1
            else -> return@onKeyEvent false
        }
        val controls = area.controls()
        // The row can have buttons too.
        val focused = controls.find { it.config.getOrNull(SemanticsProperties.Focused) == true }?.around()?.firstNotNullOfOrNull { it.config.getOrNull(TabStart) } ?: return@onKeyEvent false
        val last = chosenTab?.takeIf { it.precedesKey(values) }
        val start = if (last == null) focused.value else last.tab
        val value = when (event.key) {
            Key.MoveHome -> values.first()
            Key.MoveEnd -> values.last()
            else -> values[(values.indexOfFirst { it == start } + step).mod(values.size)]
        }
        if (keys == TabKeys.Focus) return@onKeyEvent controls.find { it.config.getOrNull(TabStart)?.value == value }?.requestFocus() == true
        chosenTab = ChosenTab(area, values, value)
        if (value != if (last == null) selected else last.tab) onSelect(value)
        true
    }
}
