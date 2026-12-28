package org.opentubex.app.shell.overlays

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.Settings
import org.opentubex.app.design.Otx
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.Overlays
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.keys.FocusReturn

/** Something above the pages. The host removes it once it has left the screen. */
@Stable
internal sealed class OverlayLayer {
    /** Leaving, so it takes no more input. */
    var isClosing by mutableStateOf(false)
        private set

    /** Opened over a fullscreen video, whose panels, menus and sheets are dark in every theme. */
    val isOverVideo = PlayerSlot.isFullscreen

    /** Gets the focus back when this has gone. A menu that closes to open this one passes on its own. */
    val opener: FocusReturn? = ShellOverlays.layers.lastOrNull()?.takeIf(OverlayLayer::isClosing)?.opener ?: FocusReturn.now()
    var hasFocus = false

    fun close() {
        isClosing = true
    }
}

/**
 * Where the card of a [PromptSheet] is, and how it looks.
 *
 * @property fillsPhones whether [maxWidth] only counts in windows that are larger than a phone's
 * @property fitsContent whether it is only as wide as what is in it, up to [maxWidth]
 * @property hasSmallTitle whether narrow windows show a smaller title
 * @property shrinksTitle whether phones on their side do
 */
internal class PromptPlace(private val maxWidth: Dp = 640.dp, val atTop: Boolean = false, private val fillsPhones: Boolean = true, val fitsContent: Boolean = false, val hasSmallTitle: Boolean = false, val shrinksTitle: Boolean = true) {
    val width: Dp @Composable get() = promptWidth(maxWidth, fillsPhones)
}

/** How wide the card of a prompt gets, as most of them use the whole width of a phone, also on its side. */
@Composable
internal fun promptWidth(maxWidth: Dp, fillsPhones: Boolean = true): Dp = if (fillsPhones && Otx.window.isPhone) Dp.Infinity else maxWidth

/**
 * @property prompt null for a [BottomSheet]
 * @property bottom the space at the end of a [BottomSheet]
 */
internal class SheetLayer(val title: String?, val prompt: PromptPlace? = null, val bottom: Dp = 16.dp, val content: @Composable ColumnScope.(close: () -> Unit) -> Unit) : OverlayLayer()

/**
 * @property anchor where a [FloatingMenu] opens in the window, null for a [MenuSheet]
 * @property cutsTitle keeps a long title on one line
 */
internal class MenuLayer(val title: String?, val entries: List<MenuEntry>, val anchor: Rect? = null, val cutsTitle: Boolean = false) : OverlayLayer() {
    /** Where the cards of a [FloatingMenu] are, for a right click, which Compose does not tell apart from others. */
    var card = Rect.Zero
    var submenu = Rect.Zero

    operator fun contains(place: Offset) = place in card || place in submenu
}

/** Where a panel is, and how large. All of them fill a phone's window, apart from [Palette]. */
internal enum class PanelPlace {
    /** Hangs from a button of the header, without dimming the page. */
    Dropdown,
    /** In the middle, for something to read. */
    Middle,
    /** Near the top, with a header of its own, over the page on phones too. */
    Palette,
}

internal class PanelLayer(
    val place: PanelPlace,
    val width: Dp,
    /** Wide windows leave the header away for content that starts with one of its own. */
    val hidesHeaderWhenWide: Boolean,
    val title: @Composable () -> String,
    val onBack: @Composable () -> (() -> Unit)?,
    val actions: @Composable RowScope.(close: () -> Unit) -> Unit,
    /** The button that a [PanelPlace.Dropdown] hangs from, in the window. Null for the last one of the header. */
    val anchor: Rect?,
    val content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
) : OverlayLayer()

internal class PromptLayer(
    val title: String,
    val message: String?,
    val buttons: List<PromptButton>,
    val onDismiss: () -> Unit,
    val content: (@Composable ColumnScope.() -> Unit)?,
) : OverlayLayer() {
    private var isAnswered = false

    fun answer(button: PromptButton?) {
        if (isAnswered) return
        isAnswered = true
        close()
        if (button == null) onDismiss() else button.onSelect()
    }
}

/** A toast on screen. The core changes the message of those that count down. */
@Stable
internal class ShownToast(val toast: Toast, val coreId: Long? = null) {
    var message by mutableStateOf(toast.message)
    var isClosing by mutableStateOf(false)
}

private const val MAX_TOASTS = 5
private val ALERT_ICONS = setOf("circle-exclamation", "triangle-exclamation")

/** The state of everything above the pages, for the life of the process. Main thread only. */
internal object ShellOverlays : Overlays {
    val layers = mutableStateListOf<OverlayLayer>()
    /** Newest first. */
    val toasts = mutableStateListOf<ShownToast>()

    /** Something modal shows, so the pages and bars take no input. */
    val isModalOpen: Boolean get() = layers.any { !it.isClosing }

    val hasSheet: Boolean get() = layers.any { it is SheetLayer && it.prompt == null || it is MenuLayer && it.anchor == null }

    override fun sheet(title: String?, content: @Composable ColumnScope.(close: () -> Unit) -> Unit) {
        layers += SheetLayer(title, content = content)
    }

    override fun panel(
        title: @Composable () -> String,
        onBack: @Composable () -> (() -> Unit)?,
        actions: @Composable RowScope.(close: () -> Unit) -> Unit,
        content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
    ) {
        openPanel(PanelPlace.Dropdown, 440.dp, title = title, onBack = onBack, actions = actions, content = content)
    }

    fun openPanel(
        place: PanelPlace,
        width: Dp,
        hidesHeaderWhenWide: Boolean = false,
        anchor: Rect? = null,
        title: @Composable () -> String,
        onBack: @Composable () -> (() -> Unit)? = { null },
        actions: @Composable RowScope.(close: () -> Unit) -> Unit = {},
        content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
    ) {
        layers += PanelLayer(place, width, hidesHeaderWhenWide, title, onBack, actions, anchor, content)
    }

    override fun menu(title: String?, entries: List<MenuEntry>) {
        layers += MenuLayer(title, entries)
    }

    /** The menu of a tab. A hold that opened it can still turn into a drag, which closes it again. */
    fun openTabMenu(title: String?, entries: List<MenuEntry>): OverlayLayer = MenuLayer(title, entries, cutsTitle = true).also(layers::add)

    /** A menu for a mouse or keyboard at [anchor]. The entries of its row of buttons come first. */
    fun openFloatingMenu(title: String?, entries: List<MenuEntry>, anchor: Rect) {
        layers += MenuLayer(title, entries, anchor)
    }

    val floatingMenu: MenuLayer? get() = layers.firstNotNullOfOrNull { layer -> (layer as? MenuLayer)?.takeIf { it.anchor != null && !it.isClosing } }

    override fun prompt(
        title: String,
        message: String?,
        buttons: List<PromptButton>,
        onDismiss: () -> Unit,
        content: (@Composable ColumnScope.() -> Unit)?,
    ) {
        layers += PromptLayer(title, message, buttons, onDismiss, content)
    }

    override fun toast(toast: Toast) = toast(toast, coreId = null)

    fun toast(toast: Toast, coreId: Long?) {
        // The core left out unimportant toasts of its own already.
        if (coreId == null && Settings.get("onlyShowImportantToasts", false) && !toast.isImportant && !toast.asksOrWarns()) {
            toast.onClose()
            return
        }
        toasts.add(0, ShownToast(toast, coreId))
        // The oldest one that would leave by itself goes first.
        val shown = toasts.filterNot(ShownToast::isClosing)
        if (shown.size > MAX_TOASTS) shown.lastOrNull { it.toast.durationMs != Toast.PERSISTENT }?.isClosing = true
    }

    /** Undo buttons only offer to take back what a routine message confirms. */
    private fun Toast.asksOrWarns() = icon in ALERT_ICONS || buttons.any { it.icon != "arrow-rotate-left" }

    fun removeToast(toast: ShownToast) {
        if (toasts.remove(toast)) toast.toast.onClose()
    }

    /** Prompts and panels keep what they show in the activity, so they end with it. */
    fun closeAll() {
        layers.toList().filterIsInstance<PromptLayer>().forEach { it.answer(null) }
        layers.clear()
    }
}
