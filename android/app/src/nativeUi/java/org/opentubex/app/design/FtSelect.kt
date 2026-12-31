package org.opentubex.app.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import org.opentubex.app.core.t

/**
 * Runs when a control opens something, for what is around the control. A screen
 * reader opens it without a touch or a key that could be seen from there.
 */
internal val LocalOnOpen = staticCompositionLocalOf<() -> Unit> { {} }

/** Longer lists get a search field. */
private const val SEARCH_FROM = 11

/** An option of [FtSelect] and [FtOptionsSheet]. */
class SelectOption<out T>(
    val value: T,
    val label: String,
    /** Its picture: the name of an icon, the address of an image, or a color, of which a transparent one shows as an empty ring. */
    val icon: String? = null,
    val image: String? = null,
    val color: Color? = null,
    /** The heading that it is below. Options of a group follow each other. */
    val group: String? = null,
    val enabled: Boolean = true,
    /** Draws the name in this font. */
    val font: FontFamily? = null,
    /** At the end of its row, and after the name in the field, such as the size of a download. */
    val detail: String? = null,
)

/**
 * A field that shows the chosen option, and opens the others in a dialog.
 *
 * @param showsLabel whether the outline carries the label. Without it, something
 *   beside the field has to, such as the title of a settings row.
 */
@Composable
fun <T> FtSelect(
    label: String,
    options: List<SelectOption<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    icon: String? = null,
    showsLabel: Boolean = true,
    searchable: Boolean = options.size >= SEARCH_FROM,
    loading: Boolean = false,
    enabled: Boolean = true,
    /** The color of [icon], for a choice that the theme shows in it. */
    iconColor: Color = Color.Unspecified,
    /** Tells that the options are about to show, for those that load then. */
    onOpen: () -> Unit = {},
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val chosen = options.firstOrNull { it.value == selected }
    SelectField(label, chosen?.label.orEmpty(), modifier, icon, showsLabel, enabled, open, chosen, iconColor) {
        onOpen()
        open = true
    }
    if (open) FtOptionsSheet(label, options, selected, onSelect, { open = false }, searchable, loading)
}

/** A field for any number of options, which shows their names, or [emptyLabel] for none. */
@Composable
fun <T> FtMultiSelect(
    label: String,
    options: List<SelectOption<T>>,
    selected: Set<T>,
    onSelectedChange: (Set<T>) -> Unit,
    modifier: Modifier = Modifier,
    emptyLabel: String = "",
    icon: String? = null,
    showsLabel: Boolean = true,
    searchable: Boolean = options.size >= SEARCH_FROM,
    loading: Boolean = false,
    enabled: Boolean = true,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val names = options.filter { it.value in selected }.joinToString { it.label }.ifEmpty { emptyLabel }
    SelectField(label, names, modifier, icon, showsLabel, enabled, open, null) { open = true }
    if (open) {
        FtCompactSheet(label, { open = false }) {
            OptionsList(options, searchable, loading, isSelected = { it in selected }, multiple = true) {
                onSelectedChange(if (it in selected) selected - it else selected + it)
            }
        }
    }
}

/** The options of a [FtSelect] by themselves, for other controls that open them. */
@Composable
fun <T> FtOptionsSheet(
    title: String,
    options: List<SelectOption<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    onClosed: () -> Unit,
    searchable: Boolean = options.size >= SEARCH_FROM,
    loading: Boolean = false,
) = FtCompactSheet(title, onClosed) { close ->
    OptionsList(options, searchable, loading, isSelected = { it == selected }, multiple = false) {
        if (it != selected) onSelect(it)
        close()
    }
}

@Composable
private fun SelectField(
    label: String,
    value: String,
    modifier: Modifier,
    icon: String?,
    showsLabel: Boolean,
    enabled: Boolean,
    open: Boolean,
    chosen: SelectOption<*>?,
    iconColor: Color = Color.Unspecified,
    onClick: () -> Unit,
) {
    val interactions = remember { MutableInteractionSource() }
    val onOpen = LocalOnOpen.current
    val focused by interactions.collectIsFocusedAsState()
    val byKeyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    val colors = Otx.colors
    val turn by animateFloatAsState(if (open) 180f else 0f, OtxMotion.defaultSpatial())
    val highlighted = open || (focused && byKeyboard)
    OutlinedFrame(
        label.takeIf { showsLabel }, icon, highlighted, isError = false, enabled, modifier, iconColor = iconColor,
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .pressSurface(
                    interactions,
                    PressStyle(Color.Transparent, colors.text.copy(alpha = 0.04f), colors.text.copy(alpha = 0.08f), radius = 4.dp * Otx.shapes.roundness),
                )
                .clickable(interactions, indication = null, enabled = enabled, role = Role.DropdownList) {
                    onOpen()
                    onClick()
                }
                .semantics {
                    contentDescription = label
                    stateDescription = value
                }
                .padding(start = 17.dp, end = 10.dp)
                .alpha(if (enabled) 1f else 0.4f),
            Arrangement.spacedBy(8.dp),
            Alignment.CenterVertically,
        ) {
            if (chosen != null) OptionPicture(chosen, 16)
            Text(value, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.field.copy(fontFamily = chosen?.font ?: Otx.type.family))
            chosen?.detail?.let { Text(it, color = colors.textSecondary, maxLines = 1, style = Otx.type.supporting) }
            FtIcon("angle-down", null, Modifier.size(20.dp).graphicsLayer { rotationZ = turn }, colors.textTertiary)
        }
    }
}

@Composable
private fun <T> ColumnScope.OptionsList(
    options: List<SelectOption<T>>,
    searchable: Boolean,
    loading: Boolean,
    isSelected: (T) -> Boolean,
    multiple: Boolean,
    onClick: (T) -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var searches by remember { mutableStateOf(false) }
    val found by remember(options) {
        derivedStateOf { if (query.isBlank()) options else options.filter { it.label.contains(query.trim(), ignoreCase = true) } }
    }
    // Belong to the sheet and not to what a search found, as the focus would leave the field with every new result otherwise.
    val (list, keys) = key(options.isEmpty()) {
        val chosen = options.indexOfFirst { isSelected(it.value) }
        // Opens at the chosen option, with one above it to show that there are more.
        val list = rememberLazyListState((options.placeOf(chosen.coerceAtLeast(0)) - 1).coerceAtLeast(0))
        val focus = rememberListFocus(list, if (usesKeys() && !searches && query.isBlank()) chosen.coerceAtLeast(0) else -1)
        list to remember(focus) { OptionKeys(focus) }
    }
    SideEffect { keys.options = found }
    if (searchable) Box(Modifier.padding(horizontal = 12.dp).padding(top = 4.dp)) {
        FtTextField(
            query, { query = it }, t("Form Inputs.Search Text Hint"),
            Modifier.onFocusChanged { searches = it.hasFocus }.onPreviewKeyEvent { it.key == Key.DirectionDown && it.type == KeyEventType.KeyDown && keys.enter() },
            FieldVariant.Rounded, icon = "magnifying-glass", clearable = !loading,
        )
        if (loading) FtLoader(LoaderSize.Inline, Modifier.align(Alignment.CenterEnd).padding(end = 14.dp))
    }
    // The options so far can be chosen already.
    val showsLoader = loading && !searchable
    if (found.isEmpty() && showsLoader) return Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(LoaderSize.Inline) }
    if (found.isEmpty()) {
        Text(t("CommandPalette.No Results"), Modifier.fillMaxWidth().padding(24.dp), Otx.colors.textSecondary)
        return
    }
    LazyColumn(
        Modifier.weight(1f, fill = false).ftScrollbar(list, stays = true).then(if (multiple) Modifier else Modifier.selectableGroup()).onPreviewKeyEvent(keys::onKey),
        list,
        PaddingValues(start = 12.dp, top = 8.dp, end = 12.dp, bottom = 16.dp),
    ) {
        var count = 0
        for ((group, members) in found.groupBy { it.group }) {
            if (group != null) stickyHeader(key = "group $group", contentType = "group") { GroupHeading(group) }
            val first = count
            itemsIndexed(members, contentType = { _, _ -> "option" }) { index, option ->
                OptionRow(option, isSelected(option.value), multiple, keys.focus.entry(first + index)) { onClick(option.value) }
            }
            count += members.size
        }
        if (showsLoader) item("loader", "loader") { Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { FtLoader(LoaderSize.Inline) } }
    }
}

/** How far Page Up and Page Down go, as in FtSelect.vue. */
private const val PAGE = 10

/** Home, End, Page Up and Page Down among options. */
@Stable
private class OptionKeys(val focus: ListFocus) {
    var options: List<SelectOption<*>> = emptyList()

    /** Goes to the first option, unless there is none. */
    fun enter(): Boolean {
        val first = enabledFrom(0, 1) ?: return false
        focus.moveTo(first, options.placeOf(first))
        return true
    }

    fun onKey(event: KeyEvent): Boolean {
        if (event.type != KeyEventType.KeyDown) return false
        val (index, step) = when (event.key) {
            Key.MoveHome -> 0 to 1
            Key.MoveEnd -> options.lastIndex to -1
            Key.PageUp -> (focus.focused - PAGE).coerceAtLeast(0) to -1
            Key.PageDown -> (focus.focused + PAGE).coerceAtMost(options.lastIndex) to 1
            else -> return false
        }
        val next = enabledFrom(index, step) ?: enabledFrom(index, -step) ?: return true
        focus.moveTo(next, options.placeOf(next))
        return true
    }

    private fun enabledFrom(index: Int, step: Int) = generateSequence(index) { it + step }.takeWhile { it in options.indices }.find { options[it].enabled }
}

/** Where an option is in the list, whose groups have headings. */
private fun List<SelectOption<*>>.placeOf(index: Int) = index + take(index + 1).mapNotNull { it.group }.distinct().size

@Composable
private fun GroupHeading(label: String) {
    val colors = Otx.colors
    Text(
        label,
        Modifier
            .fillMaxWidth()
            .background(colors.text.copy(alpha = 0.05f).compositeOver(colors.card.copy(alpha = 1f)), Otx.shapes.small)
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .semantics { heading() },
        colors.textSecondary,
        style = Otx.type.supporting.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
    )
}

@Composable
private fun OptionRow(option: SelectOption<*>, selected: Boolean, multiple: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = remember(colors, roundness) {
        PressStyle(
            Color.Transparent, colors.text.copy(alpha = 0.08f), colors.text.copy(alpha = 0.12f),
            radius = 12.dp * roundness, focus = colors.accent, focusContrast = colors.focusContrast,
        )
    }
    val click = if (multiple) {
        Modifier.toggleable(selected, interactions, indication = null, enabled = option.enabled, role = Role.Checkbox) { onClick() }
    } else {
        Modifier.selectable(selected, interactions, indication = null, enabled = option.enabled, role = Role.RadioButton, onClick = onClick)
    }
    Row(
        modifier
            .fillMaxWidth()
            .pressSurface(interactions, style)
            .then(click)
            .heightIn(min = Otx.window.touchTarget)
            .padding(horizontal = 16.dp, vertical = 12.dp)
            .alpha(if (option.enabled) 1f else 0.4f),
        Arrangement.spacedBy(20.dp),
        Alignment.CenterVertically,
    ) {
        if (multiple) FtCheckboxMark(ToggleableState(selected), interactions) else FtRadioMark(selected, interactions, color = colors.primary, size = 22.dp)
        OptionPicture(option, 20)
        Text(
            option.label, Modifier.weight(1f),
            // Names of languages lie at the side that they are read from.
            style = Otx.type.body.copy(fontFamily = option.font ?: Otx.type.family, letterSpacing = 0.5.sp, textDirection = TextDirection.Content),
        )
        option.detail?.let { Text(it, color = Otx.colors.textSecondary, maxLines = 1, style = Otx.type.supporting) }
    }
}

@Composable
private fun OptionPicture(option: SelectOption<*>, size: Int) {
    when {
        // The glyph reaches beyond the place that it takes.
        option.icon != null -> FtIcon(option.icon, null, Modifier.size(maxOf(size, 18).dp).requiredSize(size.dp * 1.2f), Otx.colors.textSecondary)
        option.image != null -> AsyncImage(option.image, null, Modifier.size(maxOf(size, 18).dp).clip(CircleShape), contentScale = ContentScale.Crop)
        option.color == Color.Transparent -> Box(Modifier.size(10.dp).border(lineWidth(1.dp), Otx.colors.textTertiary, CircleShape))
        // The line keeps colors close to the dialog's own visible.
        option.color != null -> Box(Modifier.size(10.dp).background(option.color, CircleShape).border(lineWidth(1.dp), Otx.colors.text.copy(alpha = 0.25f), CircleShape))
    }
}
