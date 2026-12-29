package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.Backdrop
import org.opentubex.app.design.BesideField
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.elevation
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.showSheet
import org.opentubex.app.player.stage.HEADER_FILL
import org.opentubex.app.player.stage.HEADER_LINE
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

private enum class HeaderMenu { Filters, Sort }

/** The size of the buttons above comments that a page scrolls, and of the one that closes the search. */
private val BUTTON = 36.dp
/** How large a glyph is in them. */
private val GLYPH = 16.8.dp
/** The check of a filter that is on, which reaches out of its column in menus. */
private val CHECK = 19.2.dp
/** Of what lies behind the menus of a dock */
internal val DOCK_BLUR = 14.dp
/** How far the label of a field reaches out of its outline, which the spaces around it are meant for. */
internal val LABEL_RISE = 9.6.dp

/** The title in bold that a heading has without a style of its own. */
@Composable
internal fun headingStyle(): TextStyle = Otx.type.plain.copy(fontSize = 18.72.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)

/**
 * What the comments of a panel are ordered and narrowed by. In a sheet, the title is only their number.
 *
 * @param backdrop what the menus of a dock lie on
 */
@Composable
internal fun CommentsHeader(comments: CommentsUi, place: PanelPlace, backdrop: Backdrop?, onClose: (() -> Unit)?) {
    val state = comments.state
    var menu by remember { mutableStateOf<HeaderMenu?>(null) }
    val usesSheets = Otx.window.isPhone
    val close = { menu = null }
    val dock = { room: Dp -> if (place == PanelPlace.Dock) DockMenu(room, backdrop) else null }
    PanelHeader(
        (if (place == PanelPlace.Sheet) state?.countText else state?.title) ?: t("Comments.Comments"), "comment", place, onClose,
        titleStyle = Otx.type.panelTitle.copy(fontSize = 18.sp, fontWeight = if (place == PanelPlace.Sheet) FontWeight.SemiBold else FontWeight.Bold, letterSpacing = (-0.18).sp),
        actions = if (state == null) emptyList() else buildList {
            if (state.filters.canUse) add(PanelAction(
                "filter", t("Comments.Filter loaded comments"), isActive = state.filters.active, isSmall = true,
                menu = { room -> if (menu == HeaderMenu.Filters) FilterMenu(comments, state.filters, alignsEnd = true, dock(room), close) },
            ) { if (usesSheets) showFilters(comments) else menu = HeaderMenu.Filters })
            state.sort?.let { sort ->
                add(PanelAction(
                    "arrow-down-short-wide", t("Global.Sort By"), isActive = menu == HeaderMenu.Sort, isSmall = true,
                    menu = { room -> if (menu == HeaderMenu.Sort) SortMenu(comments, sort, dock(room), close) },
                ) { if (usesSheets) showSorts(comments, sort) else menu = HeaderMenu.Sort })
            }
            if (!state.disabled) add(PanelAction("arrows-rotate", t("Comments.Reload Comments"), isSmall = true) { comments.run("reload") })
        },
    )
    val isDock = place == PanelPlace.Dock
    if (state?.filters?.searches == true) CommentSearch(
        comments, state.filters,
        if (isDock) Modifier.background(HEADER_FILL).drawBehind { drawRect(HEADER_LINE, Offset(0f, size.height - 1.dp.toPx())) }.padding(start = 14.dp, top = 12.dp - LABEL_RISE, end = 14.dp, bottom = 12.dp)
        else Modifier.padding(start = 16.dp, top = 16.dp - LABEL_RISE, end = 16.dp, bottom = 8.dp),
        if (isDock) 21.6.dp else GLYPH,
    )
}

/** The same above comments that scroll with their page. */
@Composable
internal fun CommentsCardHeader(comments: CommentsUi, isNarrow: Boolean, modifier: Modifier = Modifier) {
    val state = comments.state ?: return
    if (!state.filters.canUse) return
    Column(modifier) {
        val title = @Composable { Text(state.title, Modifier.semantics { heading() }, style = headingStyle().copy(letterSpacing = (-0.19).sp)) }
        if (isNarrow) {
            title()
            CardActions(comments, state, fills = true, Modifier.fillMaxWidth().padding(top = 16.dp).withLabelAbove())
        } else Row(Modifier.fillMaxWidth().withLabelAbove(), Arrangement.SpaceBetween) {
            BesideField { title() }
            CardActions(comments, state, fills = false)
        }
        if (state.filters.searches) CommentSearch(comments, state.filters, Modifier.widthIn(max = 480.dp).padding(top = 16.dp - LABEL_RISE), GLYPH)
    }
}

@Composable
private fun CardActions(comments: CommentsUi, state: CommentsState, fills: Boolean, modifier: Modifier = Modifier) = CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides BUTTON) {
    Row(modifier, Arrangement.spacedBy(8.dp)) {
        val usesSheets = Otx.window.isPhone
        val filters = state.filters
        var showsFilters by remember { mutableStateOf(false) }
        if (filters.canUse) BesideField {
            // The menu hangs on the button, not on the room beside the field.
            Box {
                FtIconButton(
                    "filter", t("Comments.Filter loaded comments"), { if (usesSheets) showFilters(comments) else showsFilters = true },
                    Modifier.activeFill(filters.active, BUTTON), size = BUTTON, iconSize = GLYPH, tint = if (filters.active) Otx.colors.onSelected else Otx.colors.title,
                )
                if (showsFilters) FilterMenu(comments, filters, alignsEnd = !fills, dock = null) { showsFilters = false }
            }
        }
        BesideField { FtIconButton("arrows-rotate", t("Comments.Reload Comments"), { comments.run("reload") }, variant = IconButtonVariant.Base, size = BUTTON, iconSize = GLYPH, tint = Otx.colors.title) }
        state.sort?.let { sort ->
            FtSelect(
                t("Global.Sort By"), sort.options.map { SelectOption(it.id, it.label, it.icon) }, sort.selected, { id -> comments.run("sort") { put("sort", id) } },
                if (fills) Modifier.weight(1f) else Modifier.width(200.dp), icon = "arrow-down-short-wide",
            )
        }
    }
}

/** Marks a button whose filter, search or menu is on. In docks, that is lighter glass instead of the color of the theme. */
@Composable
internal fun Modifier.activeFill(isActive: Boolean, size: Dp, isDock: Boolean = false): Modifier {
    if (!isActive) return this
    val color = if (isDock) Color.White.copy(alpha = 0.34f) else Otx.colors.selected
    return drawBehind { drawCircle(color, size.toPx() / 2) }.semantics { selected = true }
}

/** Says why there are no comments. Those of a page can be loaded again from here. */
@Composable
internal fun NoComments(comments: CommentsUi, state: CommentsState, message: String, isPanel: Boolean, isNarrow: Boolean, modifier: Modifier) {
    val text = @Composable { textModifier: Modifier -> Text(message, textModifier.semantics { heading() }, textAlign = TextAlign.Center, style = headingStyle()) }
    if (isPanel || state.disabled) return Box(modifier.fillMaxWidth().padding(vertical = 24.dp), Alignment.Center) { text(Modifier) }
    if (isNarrow) Column(modifier.fillMaxWidth().padding(vertical = 16.dp), Arrangement.spacedBy(8.dp)) {
        CardActions(comments, state, fills = false, Modifier.align(Alignment.End))
        text(Modifier.fillMaxWidth())
    } else Row(modifier.fillMaxWidth().padding(vertical = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        text(Modifier.weight(1f))
        CardActions(comments, state, fills = false)
    }
}

@Composable
private fun CommentSearch(comments: CommentsUi, filters: CommentFilters, modifier: Modifier, closeGlyph: Dp) = Column(modifier.fillMaxWidth()) {
    var query by rememberSaveable { mutableStateOf(filters.query) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(comments) {
        if (comments.opensSearch) focus.requestFocus()
        comments.opensSearch = false
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FtTextField(
            query, { text -> query = text; comments.run("filter") { put("query", text) } }, t("Comments.Search loaded comments"), Modifier.weight(1f),
            placeholder = t("Form Inputs.Search Text Hint"), icon = "magnifying-glass", clearable = true, focusRequester = focus, keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        )
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides BUTTON) {
            BesideField { FtIconButton("angle-up", t("Comments.Close search"), { comments.run("filter") { put("toggle", "search") } }, size = BUTTON, iconSize = closeGlyph, tint = Otx.colors.title) }
        }
    }
    filters.resultText?.let { Text(it, Modifier.padding(top = 8.dp), Otx.colors.textSecondary, style = Otx.type.plainSmall.copy(fontSize = 13.sp, lineHeight = 17.sp)) }
}

private fun showSorts(comments: CommentsUi, sort: CommentSort) = ShellOverlays.menu(t("Global.Sort By"), sort.options.map { option ->
    val isSelected = option.id == sort.selected
    MenuEntry(option.label, if (isSelected) "check" else option.icon, checked = isSelected) { comments.run("sort") { put("sort", option.id) } }
})

/** The filters of phones. The sheet stays for further ones, except for the search, whose field is below it. */
private fun showFilters(comments: CommentsUi) = showSheet(t("Comments.Comment filters"), bottom = 12.dp) { close ->
    val filters = comments.state?.filters ?: return@showSheet
    Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 4.dp)) {
        for (filter in filters.options) FilterRow(filter, minHeight = 56.dp, padding = 24.dp, gap = 16.dp, glyph = 24.dp, radius = 0.dp, checkRoom = CHECK) {
            comments.toggle(filter)
            if (filter.id == "search") close()
        }
    }
}

private fun CommentsUi.toggle(filter: CommentFilter) {
    if (filter.id == "search") opensSearch = !filter.active
    run("filter") { put("toggle", filter.id) }
}

@Composable
private fun FilterMenu(comments: CommentsUi, filters: CommentFilters, alignsEnd: Boolean, dock: DockMenu?, onClose: () -> Unit) = MenuFrame(t("Comments.Comment filters"), alignsEnd, dock, onClose) {
    for (filter in filters.options) FilterRow(filter, minHeight = 40.dp, padding = 10.dp, gap = 10.dp, glyph = 19.2.dp, radius = 12.dp, checkRoom = 14.dp) {
        comments.toggle(filter)
        if (filter.id == "search") onClose()
    }
}

@Composable
private fun SortMenu(comments: CommentsUi, sort: CommentSort, dock: DockMenu?, onClose: () -> Unit) = MenuFrame(t("Global.Sort By"), alignsEnd = true, dock, onClose) {
    for (option in sort.options) FilterRow(CommentFilter(option.id, option.label, option.icon.orEmpty(), active = option.id == sort.selected), 40.dp, 10.dp, 10.dp, 19.2.dp, 12.dp, 14.dp, Role.RadioButton) {
        comments.run("sort") { put("sort", option.id) }
        onClose()
    }
}

/** Menus of a dock are glass like the dock itself, and get no wider than its [room]. */
private class DockMenu(val room: Dp, val backdrop: Backdrop?)

/** A menu that hangs from its button, or from the header of a dock. */
@Composable
private fun MenuFrame(label: String, alignsEnd: Boolean, dock: DockMenu?, onClose: () -> Unit, content: @Composable () -> Unit) = AnchoredPopup(8.dp, alignsEnd, takesFocus = true, onClose) {
    val colors = Otx.colors
    val shape = Otx.shapes.large
    val surface = if (dock == null) {
        Modifier.width(260.dp).elevation(Elevation.Menu, shape).background(colors.token("menu-dropdown", colors.card), shape)
            .border(lineWidth(1.dp), colors.border.copy(alpha = colors.border.alpha * 0.55f), shape)
    } else {
        Modifier.width(minOf(274.dp, dock.room)).elevation(Elevation.Menu, shape).blursBackdrop(dock.backdrop, DOCK_BLUR, shape, saturation = 1.05f)
            .background(if (dock.backdrop == null) colors.token("menu-dropdown", colors.card) else colors.token("fullscreen-dock-bg", colors.card), shape)
            .border(lineWidth(1.dp), Color.White.copy(alpha = 0.12f), shape)
    }
    Column(
        surface
            .padding(7.dp)
            .semantics { contentDescription = label },
    ) { content() }
}

@Composable
private fun FilterRow(filter: CommentFilter, minHeight: Dp, padding: Dp, gap: Dp, glyph: Dp, radius: Dp, checkRoom: Dp, role: Role = Role.Checkbox, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val isChosen = role == Role.RadioButton && filter.active
    val touched = if (isChosen) colors.selected else colors.pressed
    val style = PressStyle(if (isChosen) colors.selected else Color.Transparent, touched, touched, radius = radius * Otx.shapes.roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        Modifier
            .fillMaxWidth()
            .pressSurface(interactions, style)
            .toggleable(filter.active, interactions, null, role = role) { onClick() }
            .heightIn(min = minHeight)
            .padding(horizontal = padding, vertical = 8.dp),
        Arrangement.spacedBy(gap),
        Alignment.CenterVertically,
    ) {
        Box(Modifier.size(24.dp), Alignment.Center) {
            if (filter.thumbnail != null) FtAvatar(filter.thumbnail, 20.dp) else FtIcon(filter.icon, null, Modifier.size(glyph))
        }
        Text(filter.label, Modifier.weight(1f), overflow = TextOverflow.Ellipsis, style = Otx.type.plain)
        // The column of the check stays where nothing is on, so that labels never move.
        Box(Modifier.width(checkRoom)) { if (filter.active) FtIcon("check", null, Modifier.wrapContentWidth(Alignment.Start, unbounded = true).size(CHECK)) }
    }
}
