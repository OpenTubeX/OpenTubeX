package org.opentubex.app.library

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.browse.HeaderSelect
import org.opentubex.app.core.t
import org.opentubex.app.design.FieldAction
import org.opentubex.app.design.FieldVariant
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.flexBasis
import org.opentubex.app.design.hyphenated
import org.opentubex.app.items.OnFind
import org.opentubex.app.model.Select
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.Overlays

/** Wider pages have room for all controls beside the title. */
internal val WIDE_HEADER = 800.dp

/** What a page's search looks for. [query] is the one that the core has. */
internal class LibrarySearch(
    val label: String,
    val query: String,
    val onQuery: (String) -> Unit,
    /** Shows the field from the start, as for a list with nothing in it that the field adds to. */
    val startsOpen: Boolean = false,
    val action: FieldAction? = null,
    /** Something runs for the address in the field, which it can't change meanwhile. */
    val isBusy: Boolean = false,
    val maxLength: Int = 2000,
    val options: (@Composable () -> Unit)? = null,
)

/** Whether the field of a [search] shows, which a round button in the header opens and closes. */
internal class SearchToggle(val search: LibrarySearch, val shows: Boolean, val focus: FocusRequester, val onToggle: () -> Unit)

/** @return null for a page that offers no search */
@Composable
internal fun rememberSearchToggle(search: LibrarySearch?): SearchToggle? {
    var isOpen by rememberSaveable { mutableStateOf(false) }
    var closed by rememberSaveable { mutableStateOf(false) }
    // A search that is on must stay visible, also when the list shrinks to where none is offered.
    val shows = search != null && (isOpen || search.query.isNotEmpty() || (search.startsOpen && !closed))
    val focus = remember { FocusRequester() }
    // Not saved, as a search that comes back with its page must not open the keyboard.
    var takesFocus by remember { mutableStateOf(false) }
    LaunchedEffect(takesFocus) {
        if (takesFocus) runCatching { focus.requestFocus() }
        takesFocus = false
    }
    OnFind {
        if (search == null) return@OnFind
        takesFocus = true
        closed = false
        isOpen = true
    }
    return if (search == null) null else SearchToggle(search, shows, focus) {
        if (shows) search.onQuery("")
        closed = shows
        isOpen = !shows
        takesFocus = !shows
    }
}

@Composable
internal fun SearchButton(toggle: SearchToggle) = HeaderButton(
    if (toggle.shows) "xmark" else "magnifying-glass", if (toggle.shows) t("Close") else toggle.search.label, selected = toggle.shows, onClick = toggle.onToggle,
)

/**
 * The top of a page of the library: its title, the search that opens below, its
 * order, and its actions. What does not fit beside the title goes below it.
 *
 * @param pill follows the title, such as how many entries there are, and what that says to screen readers
 * @param controls more round buttons beside the search
 * @param place where the actions are on phones
 */
@Composable
internal fun LibraryHeader(
    icon: String,
    title: String,
    modifier: Modifier = Modifier,
    search: LibrarySearch? = null,
    sort: Select? = null,
    onSort: (String) -> Unit = {},
    pill: Pair<String, String>? = null,
    controls: @Composable () -> Unit = {},
    place: ActionsPlace = ActionsPlace.Below,
    actions: (@Composable RowScope.() -> Unit)? = null,
) {
    val isWide = Otx.window.pageWidth > WIDE_HEADER
    val toggle = rememberSearchToggle(search)
    val buttons = @Composable {
        if (toggle != null) SearchButton(toggle)
        controls()
    }
    Column(modifier.padding(top = 10.dp)) {
        if (isWide) {
            // The actions go below the title as a whole when they do not fit beside it.
            FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(20.dp, Alignment.End), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                PageTitle(icon, title, pill = pill)
                Row(Modifier.weight(1f).width(IntrinsicSize.Max), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    buttons()
                    // It only takes what the title and the actions leave of the row.
                    if (sort != null) BoxWithConstraints(Modifier.weight(1f, fill = false).widthIn(max = 320.dp).flexBasis(48.dp)) { SortControl(sort, maxWidth, onSort) }
                }
                if (actions != null) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { actions() }
            }
        } else {
            HeadingRow(place, { PageTitle(icon, title, pill = pill) }, {
                ButtonRow {
                    buttons()
                    if (sort != null) SortControl(sort, 48.dp, onSort)
                }
            }, { if (actions != null && place != ActionsPlace.Below) ButtonRow(content = actions) })
            if (actions != null && place == ActionsPlace.Below) ButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp), actions)
        }
        if (toggle?.shows == true) SearchRow(toggle)
    }
}

@Composable
internal fun ButtonRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) =
    Row(modifier, Arrangement.spacedBy(6.dp, Alignment.End), Alignment.CenterVertically, content)

/** Where the actions of a header are on phones. */
internal enum class ActionsPlace {
    /** In a row of their own. */
    Below,
    /** Next to the controls at the end while they fit, and in a row of their own otherwise. */
    WithControls,
    /** The same, but the controls stay next to the title while the actions fit. */
    Apart,
}

/** The title, its controls and the actions, each of which goes to the next row when it does not fit. */
@Composable
private fun HeadingRow(place: ActionsPlace, title: @Composable () -> Unit, controls: @Composable () -> Unit, actions: @Composable () -> Unit) =
    Layout(listOf(title, controls, actions), Modifier.fillMaxWidth()) { (title, controls, actions), constraints ->
        val gap = 8.dp.roundToPx()
        val width = constraints.maxWidth
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val name = title.single().measure(loose)
        val buttons = controls.single().measure(loose)
        val isSplit = name.width + gap + buttons.width > width
        val used = if (isSplit) buttons.width else name.width + gap + buttons.width
        val wanted = actions.firstOrNull()?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
        val fits = used + gap + wanted <= width
        val last = actions.firstOrNull()?.measure(if (fits) loose.copy(maxWidth = wanted) else loose.copy(minWidth = width))
        val top = if (isSplit) name.height + gap else 0
        val first = if (isSplit) buttons.height else maxOf(name.height, buttons.height)
        val below = top + first + gap
        layout(width, if (last == null) top + first else if (fits) top + maxOf(first, last.height) else below + last.height) {
            name.placeRelative(0, if (isSplit) 0 else (first - name.height) / 2)
            val end = if (last != null && fits) width - last.width - gap else width
            buttons.placeRelative(if (isSplit) 0 else if (last != null && fits && place == ActionsPlace.Apart) name.width + gap else end - buttons.width, top + (first - buttons.height) / 2)
            last?.placeRelative(width - last.width, if (fits) top + (first - last.height) / 2 else below)
        }
    }

/** The name of a page, as large as those of all pages. */
@Composable
internal fun PageTitle(icon: String, title: String, modifier: Modifier = Modifier, pill: Pair<String, String>? = null) = Row(
    modifier.heightIn(min = 48.dp),
    Arrangement.spacedBy(10.dp),
    Alignment.CenterVertically,
) {
    FtIcon(icon, null, Modifier.size(28.8.dp), Otx.colors.primary)
    Text(title, Modifier.weight(1f, fill = false).semantics { heading() }, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.pageTitle.hyphenated())
    if (pill != null) Text(
        pill.first,
        Modifier
            .background(Otx.colors.token("button-tonal-secondary", Otx.colors.cardInset), Otx.shapes.full)
            .padding(horizontal = 9.dp, vertical = 2.dp)
            .semantics { contentDescription = pill.second },
        maxLines = 1,
        style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold),
    )
}

@Composable
internal fun HeaderButton(icon: String, label: String, modifier: Modifier = Modifier, selected: Boolean? = null, enabled: Boolean = true, onClick: () -> Unit) =
    FtIconButton(icon, label, onClick, modifier, variant = IconButtonVariant.Accent, size = 48.dp, selected = selected, enabled = enabled)

/** A select, or where the [width] has no room for it, a button whose icon tells the order. */
@Composable
internal fun SortControl(sort: Select, width: Dp, onSort: (String) -> Unit) {
    val label = t("Global.Sort By")
    val icon = sort.icon ?: sort.options.find { it.value == sort.value }?.icon ?: sortIcon(sort.value)
    if (width >= 248.dp) {
        // The order itself matters more than what the field is for.
        HeaderSelect(label, sort, onSort, Modifier.fillMaxWidth(), icon, hasCaption = width >= 296.dp)
    } else {
        val overlays = LocalOverlays.current
        HeaderButton(icon, "$label: ${sort.options.find { it.value == sort.value }?.label.orEmpty()}") { overlays.choose(label, sort, onSort) }
    }
}

/** The icon of an order whose options carry none, see `getIconForSortPreference`. */
private fun sortIcon(order: String) = when {
    order.contains("earliest") || order.contains("oldest") -> "arrow-down-short-wide"
    else -> "arrow-down-wide-short"
}

/** One of several options from a sheet, where a page has no room for a select. The check mark takes the place of its icon. */
internal fun Overlays.choose(title: String, select: Select, onSelect: (String) -> Unit) = menu(
    title,
    select.options.map { option -> MenuEntry(option.label, if (option.value == select.value) "check" else option.icon, checked = option.value == select.value, detail = option.detail) { onSelect(option.value) } },
)

@Composable
internal fun SearchRow(toggle: SearchToggle) = Column(Modifier.padding(top = 16.dp), Arrangement.spacedBy(8.dp)) {
    val search = toggle.search
    val text = rememberTypedText(search.query, search.onQuery)
    Box {
        FtTextField(
            text.value, text::type, search.label, Modifier.fillMaxWidth(), FieldVariant.Rounded, icon = "magnifying-glass", clearable = !search.isBusy,
            enabled = !search.isBusy, action = search.action, onSubmit = search.action?.onClick, maxLength = search.maxLength, focusRequester = toggle.focus,
        )
        if (search.isBusy) FtLinearProgress(null, Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(horizontal = 24.dp), flat = true)
    }
    search.options?.invoke()
}
