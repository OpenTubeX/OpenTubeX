package org.opentubex.app.design

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.roundToIntRect
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.shell.keys.comesFromRemote

/**
 * A field that suggests what to type while it has the focus.
 *
 * @param suggestions without duplicates
 * @param onSubmit for the action key and for a suggestion that is tapped
 * @param action submits the text as well, or the suggestion that the arrow keys chose
 */
@Composable
fun FtSuggestField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    suggestions: List<String>,
    onSubmit: (String) -> Unit,
    modifier: Modifier = Modifier,
    variant: FieldVariant = FieldVariant.Rounded,
    placeholder: String? = null,
    icon: String? = null,
    action: FieldAction? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    val focused by interactions.collectIsFocusedAsState()
    // Closed by a choice until something is typed again
    var closed by remember { mutableStateOf(false) }
    val choice = remember { SuggestionChoice() }
    val isListed = focused && !closed && suggestions.isNotEmpty()
    LaunchedEffect(isListed, suggestions) { choice.clear() }
    val isTv by rememberSetting("tvLayout", false)
    val context = LocalContext.current
    var bounds by remember { mutableStateOf(IntRect.Zero) }
    val density = LocalDensity.current
    val focus = LocalFocusManager.current
    fun submit(text: String) {
        closed = true
        focus.clearFocus()
        onSubmit(text)
    }
    val chosen = suggestions.getOrNull(choice.index)
    Box(
        modifier.onGloballyPositioned { bounds = it.boundsInWindow().roundToIntRect() }.onPreviewKeyEvent { event ->
            isListed && !isTv && !event.nativeKeyEvent.comesFromRemote(context) && choice.onKey(event, suggestions.size, canRemove = { false }, onPick = { submit(suggestions[it]) }, onRemove = {})
        },
    ) {
        FtTextField(
            chosen ?: value, { closed = false; choice.clear(); onValueChange(it) }, label, Modifier.fillMaxWidth(), variant, placeholder, icon, clearable = true,
            action = if (action == null || chosen == null) action else FieldAction(action.icon, action.label, action.enabled) { submit(chosen) },
            onSubmit = { submit(chosen ?: value) }, interactions = interactions,
        )
        if (isListed) {
            // A list that does not fit would be moved over the field.
            val below = LocalWindowInfo.current.containerSize.height - WindowInsets.ime.getBottom(density) - bounds.bottom
            val above = bounds.top - WindowInsets.statusBars.getTop(density)
            val opensAbove = with(density) { below.toDp() } < 160.dp && above > below
            Popup(if (opensAbove) AboveAnchor else BelowAnchor, { closed = true }, PopupProperties(focusable = false)) {
                GrayscaleWindow()
                CompositionLocalProvider(LocalDensity provides density) {
                    val room = with(density) { maxOf(below, if (opensAbove) above else 0).toDp() }
                    SuggestionList(suggestions, choice, with(density) { bounds.width.toDp() }, room, opensAbove, ::submit)
                }
            }
        }
    }
}

@Composable
private fun SuggestionList(
    suggestions: List<String>,
    choice: SuggestionChoice,
    width: Dp,
    room: Dp,
    opensAbove: Boolean,
    onSelect: (String) -> Unit,
) {
    val radius = 16.dp * Otx.shapes.roundness
    val shape = if (opensAbove) RoundedCornerShape(topStart = radius, topEnd = radius) else RoundedCornerShape(bottomStart = radius, bottomEnd = radius)
    val colors = Otx.colors
    val list = rememberLazyListState()
    LaunchedEffect(choice.index) { if (choice.index >= 0) list.showItem(choice.index) }
    LazyColumn(
        Modifier
            // Room for the shadow
            .padding(top = if (opensAbove) 12.dp else 0.dp, bottom = if (opensAbove) 0.dp else 12.dp)
            .width(width)
            .heightIn(max = minOf(Otx.window.height / 2, 320.dp, room - 12.dp))
            .elevation(Elevation.Menu, shape)
            .clip(shape)
            .blursBackdrop(LocalBackdrop.current, colors.blurs.searchBar, shape)
            .background(colors.searchBar)
            .focusGroup(),
        list,
    ) {
        itemsIndexed(suggestions, { _, suggestion -> suggestion }, { _, _ -> "suggestion" }) { index, suggestion ->
            val isChosen = index == choice.index
            val interactions = remember { MutableInteractionSource() }
            val hover = colors.token("dropdown-item-hover-color", colors.pressed)
            // The list cuts off the corners of the row at its outer end.
            val ring = shape.takeIf { index == if (opensAbove) 0 else suggestions.lastIndex }
            Row(
                Modifier
                    .fillMaxWidth()
                    .pressSurface(interactions, PressStyle(if (isChosen) hover else Color.Transparent, hover, focus = colors.primary, focusContrast = colors.focusContrast, ring = ring))
                    .clickable(interactions, indication = null, role = Role.Button) { onSelect(suggestion) }
                    .semantics { selected = isChosen }
                    .heightIn(min = Otx.window.touchTarget)
                    .padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(suggestion, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.field)
            }
        }
    }
}

private object BelowAnchor : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize) =
        IntOffset(anchorBounds.left, anchorBounds.bottom)
}

private object AboveAnchor : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize) =
        IntOffset(anchorBounds.left, anchorBounds.top - popupContentSize.height)
}
