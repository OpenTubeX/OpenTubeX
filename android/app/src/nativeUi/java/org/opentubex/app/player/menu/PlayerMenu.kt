package org.opentubex.app.player.menu

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.player.controls.ControlsState
import org.opentubex.app.player.controls.Glass
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerButton
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.Storyboard
import org.opentubex.app.player.controls.glass
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.PlayerModel

/** The page below the player stays where it is when the menu is at its end. */
private object KeepsScroll : NestedScrollConnection {
    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset = available

    override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity = available
}

/**
 * The menu of the player. On phones it covers the picture, and on tablets it
 * opens above its button.
 */
@Composable
internal fun BoxScope.PlayerMenu(model: PlayerModel, state: PlayerState, storyboard: Storyboard?, isFullscreen: Boolean, covers: Boolean, isGlass: Boolean, insets: PaddingValues) {
    val controls = model.controls
    val isGrid by rememberSetting("usePlayerMenuGrid", true)
    val look = remember(isGrid, isFullscreen, covers) { if (!covers) MenuLook.popup(isGrid) else if (isFullscreen) MenuLook.large(isGrid) else MenuLook.inline(isGrid) }
    val isOpen = controls.isMenuOpen
    if (isOpen) BackHandler { controls.closeSubmenu() }
    var playerEnd by remember { mutableFloatStateOf(0f) }
    val fromEnd = with(LocalDensity.current) { abs(playerEnd - controls.menuEnd).toDp() }
    if (!covers) Spacer(Modifier.fillMaxSize().onGloballyPositioned { player -> playerEnd = player.boundsInWindow().right })
    if (isOpen && !covers) Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null, onClickLabel = t("Close")) { controls.closeMenu() })
    AnimatedVisibility(
        isOpen, if (covers) Modifier.fillMaxSize() else Modifier.align(Alignment.BottomEnd).padding(end = fromEnd, bottom = insets.calculateBottomPadding() + 64.dp),
        enter = fadeIn(tween(150)) + scaleIn(tween(200), initialScale = 0.95f), exit = fadeOut(tween(150)) + scaleOut(tween(150), targetScale = 0.97f),
    ) {
        val name = t("Video.More Options")
        // A popup of tiles stays as high for the pages behind them.
        var rootHeight by remember { mutableIntStateOf(0) }
        val density = LocalDensity.current
        val glass = if (covers) Glass.CoveringMenu else Glass.Menu
        val shape = if (covers) RectangleShape else Otx.shapes.large
        val frame = (if (covers) Modifier.fillMaxSize() else Modifier.width(400.dp).heightIn(max = minOf(340.dp, Otx.window.height / 2))).then(if (isGlass) Modifier.glass(glass, shape) else Modifier.background(glass.classicColor, shape)).clip(shape)
        CompositionLocalProvider(LocalMenuLook provides look) {
            Box(frame.clickable(remember { MutableInteractionSource() }, null) { if (covers) controls.closeSubmenu() }.semantics { paneTitle = name }.padding(if (covers) insets else PaddingValues())) {
                AnimatedContent(
                    controls.menu,
                    transitionSpec = {
                        val goesIn = targetState.size >= initialState.size
                        (fadeIn(tween(150)) + scaleIn(tween(300, easing = ZOOM), initialScale = if (goesIn) 0.96f else 1.04f)) togetherWith fadeOut(tween(0)) using null
                    },
                    contentKey = { it.lastOrNull() }, label = "menu",
                ) { path ->
                    val id = path.lastOrNull() ?: return@AnimatedContent
                    val page = if (id == ControlsState.ROOT) Submenus.Page(null) { Entries(model, state, isFullscreen) } else Submenus.of(id, model, state, storyboard)
                    // The place below a fullscreen menu keeps it in the middle, unless the page has something to put there.
                    val isRoot = id == ControlsState.ROOT
                    val least = if (covers || !isGrid || isRoot) 0.dp else with(density) { rootHeight.toDp() }
                    MenuPage(page, covers, least, Modifier.onSizeChanged { if (isRoot) rootHeight = it.height }.padding(bottom = if (!covers || page.footer != null && isFullscreen) 0.dp else if (isFullscreen) TARGET else 8.dp))
                }
                if (covers) PlayerButton("player:close", t("Close"), { controls.closeMenu() }, Modifier.align(Alignment.TopEnd))
            }
        }
    }
}

private val ZOOM = CubicBezierEasing(0.2f, 0f, 0f, 1f)
private val TARGET = 48.dp
private val POPUP_HEADER = 36.dp
private val POPUP_TITLE_LIFT = 7.dp

/**
 * A page of the menu with its header, whose Back button leads to the page before it.
 * What the header offers sits at its end while it fits beside the title, and above the content otherwise.
 */
@Composable
private fun MenuPage(page: Submenus.Page, covers: Boolean, least: Dp, modifier: Modifier) {
    val look = LocalMenuLook.current
    val controls = LocalControls.current
    val start = remember { MenuStart(controls.leftSubmenu) }
    val header = when {
        covers -> TARGET
        page.title != null -> POPUP_HEADER + look.padding
        else -> 0.dp
    }
    CompositionLocalProvider(LocalMenuStart provides start) { SubcomposeLayout(modifier.then(if (covers) Modifier.fillMaxSize() else Modifier.fillMaxWidth())) { constraints ->
        val width = constraints.maxWidth
        val top = header.roundToPx()
        val end = (if (covers) TARGET else 12.dp).roundToPx()
        // The title in a popup is in the middle between the edge of the popup and the line below it.
        val middle = if (covers) top else (header - POPUP_TITLE_LIFT + look.padding).roundToPx()
        val loose = Constraints(maxWidth = width)
        val action = page.action?.let { subcompose("action", it).map { part -> part.measure(loose) } }.orEmpty()
        val title = page.title?.let { subcompose("title") { HeaderTitle(it, Modifier.width(IntrinsicSize.Max)) }.first().maxIntrinsicWidth(top) } ?: 0
        val fits = action.isEmpty() || title + 8.dp.roundToPx() + action.sumOf { it.width } + end <= width
        val bar = if (page.title == null) emptyList() else subcompose("header") {
            Header(page.title, covers, centersTitle = !covers && (action.isEmpty() || !page.isActionWide))
        }.map { it.measure(Constraints.fixed(width, top)) }
        val body = subcompose("body") { Body(page, covers, (least - header).coerceAtLeast(0.dp), page.action.takeUnless { fits }) }.map {
            it.measure(Constraints(width, width, if (covers) constraints.maxHeight - top else 0, (constraints.maxHeight - top).coerceAtLeast(0)))
        }
        layout(width, top + (body.maxOfOrNull { it.height } ?: 0)) {
            body.forEach { it.place(0, top) }
            bar.forEach { it.place(0, 0) }
            if (fits) action.forEach { it.place(width - end - it.width, (middle - it.height) / 2) }
        }
    } }
}

/** Its divider lines up with those in the content. */
@Composable
private fun Header(title: String, covers: Boolean, centersTitle: Boolean) {
    val controls = LocalControls.current
    val look = LocalMenuLook.current
    val width = lineWidth()
    Box(Modifier.fillMaxSize().padding(horizontal = look.padding).padding(top = if (covers) 0.dp else look.padding).drawBehind {
        val line = width.toPx()
        drawRect(OnVideo.copy(alpha = 0.2f), Offset(0f, size.height - line), Size(size.width, line))
    }) {
        PlayerSurface(t("Back"), { controls.closeSubmenu() }, Modifier.fillMaxSize(), corner = 10.dp) {
            HeaderTitle(title, Modifier.align(Alignment.CenterStart).fillMaxWidth(), startsAt = -look.padding, isCentered = centersTitle)
        }
    }
}

@Composable
private fun HeaderTitle(title: String, modifier: Modifier = Modifier, startsAt: Dp = 0.dp, isCentered: Boolean = false) {
    val look = LocalMenuLook.current
    val icon = if (look.isPopup) 10.dp else 12.dp + startsAt
    val text = icon + look.headerIcon + if (look.isPopup) 12.dp else 10.dp
    Box(if (look.isPopup) modifier.padding(bottom = POPUP_TITLE_LIFT) else modifier) {
        FtIcon("player:back", null, Modifier.align(Alignment.CenterStart).padding(start = icon).size(look.headerIcon), OnVideo)
        Text(
            title, Modifier.align(if (isCentered) Alignment.Center else Alignment.CenterStart).padding(start = text, end = if (isCentered) text else 0.dp).semantics { heading() },
            OnVideo, style = Otx.type.label.copy(fontSize = look.title, fontWeight = FontWeight.Normal), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Short pages stand in the middle of the space, and long ones scroll. */
@Composable
private fun Body(page: Submenus.Page, covers: Boolean, least: Dp, action: (@Composable () -> Unit)?) = Column(if (covers) Modifier.fillMaxSize() else Modifier.fillMaxWidth()) {
    val look = LocalMenuLook.current
    val scroll = rememberScrollState()
    val focus = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    var footerHeight by remember { mutableIntStateOf(0) }
    val center = least - with(LocalDensity.current) { footerHeight.toDp() }
    val start = LocalMenuStart.current
    LaunchedEffect(Unit) {
        if (input.inputMode != InputMode.Keyboard) return@LaunchedEffect
        val isAtStart = runCatching { start.focus.requestFocus(FocusDirection.Enter) }.getOrDefault(false)
        if (!isAtStart) runCatching { focus.requestFocus() }
    }
    BoxWithConstraints(Modifier.weight(1f, fill = covers).menuScrollbar(scroll)) {
        val height = maxHeight
        Column(
            Modifier.nestedScroll(KeepsScroll).verticalScroll(scroll).heightIn(min = if (covers) height else center.coerceIn(0.dp, height)).padding(look.padding).fillMaxWidth(),
            if (!look.isGrid || page.startsAtTop) Arrangement.Top else if (action != null) Arrangement.SpaceEvenly else Arrangement.Center, Alignment.CenterHorizontally,
        ) {
            action?.invoke()
            Column(Modifier.focusRequester(focus).focusGroup().widthIn(max = if (page.title == null) look.width - look.padding * 2 else Dp.Unspecified).fillMaxWidth(), Arrangement.spacedBy(if (look.isGrid) look.gap else 0.dp), content = page.content)
        }
    }
    page.footer?.let { footer ->
        Column(Modifier.onSizeChanged { footerHeight = it.height }) {
            Box(Modifier.fillMaxWidth().padding(horizontal = look.padding).height(lineWidth()).background(OnVideo.copy(alpha = 0.2f)))
            val place = Modifier.padding(horizontal = look.padding).padding(top = 4.dp, bottom = look.padding)
            if (look.isGrid) SharedRow(4.dp, place, footer) else Column(place) { footer() }
        }
    }
}

/** Shows how much of the menu there is, as it can end between two rows. */
private fun Modifier.menuScrollbar(scroll: ScrollState): Modifier = drawWithContent {
    drawContent()
    if (scroll.maxValue == 0 || scroll.maxValue == Int.MAX_VALUE) return@drawWithContent
    val margin = 2.dp.toPx()
    val track = size.height - 2 * margin
    val length = track * size.height / (size.height + scroll.maxValue)
    val width = 6.dp.toPx()
    drawRoundRect(
        OnVideo.copy(alpha = 0.4f), Offset(size.width - 10.dp.toPx() - width, margin + (track - length) * scroll.value / scroll.maxValue), Size(width, length), CornerRadius(width / 2),
    )
}

internal val LocalControls = staticCompositionLocalOf<ControlsState> { error("No player") }

@Composable
private fun Entries(model: PlayerModel, state: PlayerState, isFullscreen: Boolean) {
    val look = LocalMenuLook.current
    val entries = rememberMenuEntries(model, state, isFullscreen)
    val tiles = @Composable {
        for (entry in entries) MenuTile(entry) {
            if (entry.opensSubmenu) model.controls.openSubmenu(entry.id)
            else {
                if (!entry.staysOpen) model.controls.closeMenu()
                entry.onClick()
                model.controls.touch()
            }
        }
    }
    if (look.isGrid) TileGrid(look.tileWidth, look.gap, content = tiles) else Column(Modifier.fillMaxWidth()) { tiles() }
}
