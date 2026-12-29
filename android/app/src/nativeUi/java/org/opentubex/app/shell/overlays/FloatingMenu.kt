package org.opentubex.app.shell.overlays

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.HoverTooltip
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.elevation
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.AnyIcon
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.MenuEntry

/** From the edges of the window */
private val MARGIN = 8.dp
/** Narrower windows show submenus below their entry, as there is no room beside it. */
private val SUBMENU_BESIDE_WIDTH = 600.dp
/** How long another entry must be pointed at to close an open submenu, as a mouse can cross some on its way there. */
private const val SWITCH_DELAY_MS = 150L

/** Where the pointer and the keys are in a menu. */
@Stable
private class FloatingMenuState(val entries: List<MenuEntry>) {
    /** The entry whose submenu shows */
    var open: Int? by mutableStateOf(null)
        private set
    var openBounds by mutableStateOf(Rect.Zero)
    val focus = List(entries.size) { FocusRequester() }
    private var focused: Int? = null
    var childFocus: List<FocusRequester> = emptyList()
        private set
    private var focusedChild: Int? = null

    /** Touches cannot hover, so a tap opens a submenu whose entry would run something for a click. */
    var isTouched = false
    /** The menu grows for a submenu that a mouse opens in it, and must not move away from under the mouse for that. */
    var keepsPlace by mutableStateOf(false)
    var left = 0
    var top = 0

    fun point(index: Int) {
        keepsPlace = true
        show(index)
    }

    fun focus(index: Int, child: Int? = null) {
        keepsPlace = false
        focused = index
        focusedChild = child
        show(index)
    }

    /** Shows the submenu of an entry, or none for an entry without one. */
    fun show(index: Int) {
        val next = index.takeIf { entries[it].submenu != null }
        if (next == open) return
        childFocus = next?.let { entries[it].submenu.orEmpty() }.orEmpty().map { FocusRequester() }
        open = next
    }

    /** @return whether the key is one that moves within menus */
    fun move(key: Key, forward: Key, backward: Key): Boolean {
        val entry = focused?.let(entries::get)
        when (key) {
            Key.DirectionDown -> step(1)
            Key.DirectionUp -> step(-1)
            Key.MoveHome -> step(1, from = -1)
            Key.MoveEnd -> step(-1, from = 0)
            forward -> if (entry?.quickAction == true) step(1) else if (focusedChild == null && open == focused) {
                childFocus.getOrNull(entry?.submenu.orEmpty().indexOfFirst(MenuEntry::enabled))?.requestFocus()
            }
            backward -> if (entry?.quickAction == true) step(-1) else if (focusedChild != null) focused?.let { focus[it].requestFocus() }
            else -> return false
        }
        return true
    }

    /** Within the submenu or menu that has the focus, and around its ends */
    private fun step(by: Int, from: Int? = null) {
        val child = focusedChild
        val list = if (child == null) entries else entries[focused ?: return].submenu.orEmpty()
        val targets = if (child == null) focus else childFocus
        var index = from ?: child ?: focused ?: if (by > 0) -1 else 0
        repeat(list.size) {
            index = (index + by).mod(list.size)
            if (list[index].enabled) {
                targets[index].requestFocus()
                return
            }
        }
    }
}

/**
 * The menu of a card at the mouse, or below the card for the menu key of a
 * keyboard, see FtContextMenu.vue. Touches open a [MenuSheet] instead.
 *
 * @param anchor where the menu opens, in the window
 */
@Composable
internal fun FloatingMenu(layer: MenuLayer, anchor: Rect, onGone: () -> Unit) {
    val state = remember(layer) { FloatingMenuState(layer.entries) }
    val expand = remember { Animatable(0f) }
    val enter = remember { Animatable(0f) }
    val leave = remember { Animatable(0f) }
    LaunchedEffect(layer.isClosing) {
        if (layer.isClosing) {
            leave.animateTo(1f, OtxMotion.fastEffects())
            onGone()
        } else {
            launch { expand.animateTo(1f, OtxMotion.fastSpatial()) }
            enter.animateTo(1f, OtxMotion.fastEffects())
        }
    }
    BackHandler(enabled = !layer.isClosing, layer::close)
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val start = if (isRtl) anchor.right else anchor.left
    val title = layer.title ?: t("Context Menu.Context Menu")
    val opensBeside = LocalShellLayout.current.width > SUBMENU_BESIDE_WIDTH
    val run = { entry: MenuEntry ->
        if (!layer.isClosing) {
            layer.close()
            entry.onSelect()
        }
    }
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer { alpha = 1f - leave.value }
            .keyFocusArea(layer, traps = true)
            .onPreviewKeyEvent { event ->
                when {
                    event.type != KeyEventType.KeyDown -> false
                    event.key == Key.Escape || event.key == Key.Tab -> true.also { layer.close() }
                    isRtl -> state.move(event.key, forward = Key.DirectionLeft, backward = Key.DirectionRight)
                    else -> state.move(event.key, forward = Key.DirectionRight, backward = Key.DirectionLeft)
                }
            }
            .semantics { paneTitle = title },
    ) {
        Box(
            Modifier.fillMaxSize().pointerInput(layer) {
                awaitEachGesture {
                    awaitFirstDown()
                    layer.close()
                }
            },
        )
        MenuCard(
            Modifier.placedInWindow(top = { state.top.takeIf { state.keepsPlace && state.open != null && !opensBeside } }) { size, area ->
                if (!state.keepsPlace || state.open == null || opensBeside) state.top = anchor.bottom.toInt().within(area.top, area.bottom - size.height)
                state.left = (if (isRtl) start.toInt() - size.width else start.toInt()).within(area.left, area.right - size.width)
                IntOffset(state.left, state.top)
            }.onGloballyPositioned { layer.card = it.boundsInRoot() }.notesPointer(state),
            appearance = {
                transformOrigin = TransformOrigin((start - state.left) / size.width.coerceAtLeast(1f), (anchor.bottom - state.top) / size.height.coerceAtLeast(1f))
                scaleX = 0.94f + 0.06f * expand.value
                scaleY = 0.8f + 0.2f * expand.value
                alpha = enter.value
            },
            // Its surface is behind most of it by then.
            contentAlpha = { ((enter.value - 0.3f) / 0.7f).coerceAtLeast(0f) },
        ) { MenuContent(state, opensBeside, run) }
        val open = state.open
        SideEffect { if (open == null || !opensBeside) layer.submenu = Rect.Zero }
        if (opensBeside && open != null) key(open) {
            val fade = remember { Animatable(0f) }
            LaunchedEffect(Unit) { fade.animateTo(1f, OtxMotion.fastEffects()) }
            MenuCard(
                Modifier.placedInWindow { size, area ->
                    val row = state.openBounds
                    // Over the edge of the menu, and with its first entry beside that of the menu.
                    val toLeft = row.left.toInt() + 2.dp.roundToPx() - size.width
                    val toRight = row.right.toInt() - 2.dp.roundToPx()
                    val fitsLeft = toLeft >= area.left
                    val fitsRight = toRight + size.width <= area.right
                    val prefersLeft = start > (area.left + area.right) / 2
                    val x = if (if (prefersLeft) fitsLeft || !fitsRight else fitsLeft && !fitsRight) toLeft else toRight
                    IntOffset(x.within(area.left, area.right - size.width), (row.top.toInt() - PADDING.roundToPx()).within(area.top, area.bottom - size.height))
                }.onGloballyPositioned { layer.submenu = it.boundsInRoot() }.notesPointer(state),
                appearance = { alpha = fade.value },
                contentAlpha = { fade.value },
            ) { Column(Modifier.scrollsRows(), Arrangement.spacedBy(2.dp)) { Submenu(state, open, run) } }
        }
    }
}

private val PADDING = 5.dp

private fun Int.within(least: Int, most: Int) = coerceAtMost(most).coerceAtLeast(least)

/**
 * Places something of any size that fits in the part of the window that nothing covers.
 *
 * @param top where it has to stay, and may only grow downwards from
 * @param place where it goes otherwise
 */
@Composable
private fun Modifier.placedInWindow(top: () -> Int? = { null }, place: Density.(size: IntSize, area: IntRect) -> IntOffset): Modifier {
    val insets = WindowInsets.safeDrawing
    return layout { measurable, constraints ->
        val margin = MARGIN.roundToPx()
        val area = IntRect(
            insets.getLeft(this, layoutDirection) + margin, insets.getTop(this) + margin,
            constraints.maxWidth - insets.getRight(this, layoutDirection) - margin, constraints.maxHeight - insets.getBottom(this) - margin,
        )
        val kept = top()
        val content = measurable.measure(Constraints(maxWidth = area.width.coerceAtLeast(0), maxHeight = (area.bottom - (kept ?: area.top)).coerceAtLeast(0)))
        val position = place(IntSize(content.width, content.height), area)
        layout(constraints.maxWidth, constraints.maxHeight) { content.place(position.x, kept ?: position.y) }
    }
}

/** Also keeps presses between the entries from closing the menu. */
private fun Modifier.notesPointer(state: FloatingMenuState) = pointerInput(state) {
    awaitPointerEventScope {
        while (true) state.isTouched = awaitPointerEvent(PointerEventPass.Initial).changes.first().type != PointerType.Mouse
    }
}

@Composable
private fun MenuCard(modifier: Modifier, appearance: GraphicsLayerScope.() -> Unit, contentAlpha: () -> Float, content: @Composable ColumnScope.() -> Unit) {
    val shape = Otx.shapes.large
    Box(modifier) {
        Box(Modifier.matchParentSize().graphicsLayer(appearance).elevation(Elevation.Menu, shape).background(Otx.colors.token("menu-container", Otx.colors.card), shape))
        Column(Modifier.graphicsLayer { alpha = contentAlpha() }.padding(PADDING), content = content)
    }
}

@Composable
private fun Modifier.scrollsRows() = widthIn(max = if (LocalShellLayout.current.isTv) 410.dp else 350.dp).width(IntrinsicSize.Max).scrollsWithBar()

@Composable
private fun ColumnScope.MenuContent(state: FloatingMenuState, opensBeside: Boolean, run: (MenuEntry) -> Unit) {
    val entries = state.entries
    val buttons = entries.count(MenuEntry::quickAction)
    // Menus of videos are as wide as each other. Those that list channels fit the names.
    val width = if (LocalShellLayout.current.isTv || entries.any { it.detail != null }) Modifier.weight(1f, fill = false).scrollsRows()
    else Modifier.weight(1f, fill = false).width(226.dp).scrollsWithBar()
    if (buttons > 0) {
        Row(Modifier.width(226.dp), Arrangement.spacedBy(2.dp)) {
            for (index in 0 until buttons) QuickButton(entries[index], Modifier.weight(1f).takesFocus(state.focus[index]) { state.focus(index) }) { run(entries[index]) }
        }
        Box(Modifier.width(226.dp).padding(vertical = 4.dp).height(lineWidth()).background(Otx.colors.divider))
    }
    Column(width, Arrangement.spacedBy(2.dp)) {
        for (index in buttons..entries.lastIndex) {
            val entry = entries[index]
            val isOpen = state.open == index
            if (entry.startsGroup && index > buttons) Separator()
            MenuItem(
                entry,
                Modifier.takesFocus(state.focus[index]) { state.focus(index) }.then(if (isOpen) Modifier.onGloballyPositioned { state.openBounds = it.boundsInRoot() } else Modifier),
                onPoint = {
                    if (state.open != null && !isOpen) delay(SWITCH_DELAY_MS)
                    state.point(index)
                },
            ) { if (entry.submenu != null && (state.isTouched || !entry.runsItself)) state.show(index) else run(entry) }
            if (isOpen && !opensBeside) Column(Modifier.padding(start = 12.dp), Arrangement.spacedBy(2.dp)) { Submenu(state, index, run) }
        }
    }
}

@Composable
private fun Submenu(state: FloatingMenuState, parent: Int, run: (MenuEntry) -> Unit) {
    val focus = state.childFocus
    state.entries[parent].submenu.orEmpty().forEachIndexed { index, entry ->
        if (entry.startsGroup && index > 0) Separator()
        MenuItem(entry, Modifier.takesFocus(focus[index]) { state.focus(parent, child = index) }) { run(entry) }
    }
}

private fun Modifier.takesFocus(requester: FocusRequester, onFocus: () -> Unit) = focusRequester(requester).onFocusChanged { if (it.isFocused) onFocus() }

@Composable
private fun Separator() = Box(Modifier.padding(horizontal = 7.dp, vertical = 4.dp).fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))

/** @param onPoint called while a mouse rests on it */
@Composable
private fun MenuItem(entry: MenuEntry, modifier: Modifier, onPoint: suspend () -> Unit = {}, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val isPointed by interactions.collectIsHoveredAsState()
    LaunchedEffect(isPointed) { if (isPointed) onPoint() }
    val colors = Otx.colors
    val isTv = LocalShellLayout.current.isTv
    val isChecked = entry.checked == true
    val content = if (!entry.enabled) colors.textTertiary else if (isChecked) colors.token("menu-selected-text-color", colors.text) else colors.text
    val icon = if (!entry.enabled || isChecked) content else colors.token("menu-accent", colors.primary)
    val stateText = entry.checked?.let { t(if (it) "Yes" else "No") }
    Row(
        modifier
            .fillMaxWidth()
            .menuSurface(interactions, if (isChecked) colors.token("menu-selected-tint-color", colors.primary).copy(alpha = 0.2f) else Color.Transparent)
            .clickable(interactions, indication = null, enabled = entry.enabled, role = Role.Button, onClick = onClick)
            .then(if (stateText == null) Modifier else Modifier.semantics { stateDescription = stateText })
            .heightIn(min = if (isTv) 48.dp else 20.dp + 8.dp * Otx.density)
            .padding(horizontal = if (isTv) 14.dp else 7.dp, vertical = if (isTv) 10.dp else 4.dp * Otx.density),
        Arrangement.spacedBy(7.dp),
        Alignment.CenterVertically,
    ) {
        Box(Modifier.size(16.dp), Alignment.Center) {
            if (entry.image != null) AsyncImage(entry.image, null, Modifier.size(16.dp).clip(CircleShape))
            else if (entry.icon != null) AnyIcon(entry.icon, null, Modifier.requiredSize(iconSizeFor(14.sp)), icon)
        }
        Column(Modifier.weight(1f)) {
            val style = if (isTv) Otx.type.body.copy(fontSize = 18.sp) else Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 17.5.sp)
            Text(entry.label, color = content, style = style)
            if (!entry.detail.isNullOrEmpty()) Text(entry.detail, color = colors.textSecondary, style = style.copy(fontSize = style.fontSize * 0.875f))
        }
        if (entry.submenu != null) FtIcon("angle-right", null, Modifier.size(14.dp), content)
    }
}

@Composable
private fun QuickButton(entry: MenuEntry, modifier: Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    Box(
        modifier
            .menuSurface(interactions, Color.Transparent)
            .clickable(interactions, indication = null, enabled = entry.enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = 30.dp),
        Alignment.Center,
    ) {
        if (entry.icon != null) AnyIcon(entry.icon, entry.label, Modifier.size(iconSizeFor(14.sp)), Otx.colors.token("menu-accent", Otx.colors.primary))
        HoverTooltip(entry.label, interactions)
    }
}

@Composable
private fun Modifier.menuSurface(interactions: MutableInteractionSource, container: Color): Modifier {
    val colors = Otx.colors
    val accent = colors.token("menu-accent", colors.primary)
    return pressSurface(
        interactions,
        PressStyle(
            container, PressStyle.stateLayer(container, accent, 0.08f), PressStyle.stateLayer(container, accent, 0.12f),
            radius = 12.dp * Otx.shapes.roundness, pressedRadius = 4.dp * Otx.shapes.roundness, focus = colors.text,
        ),
    )
}
