package org.opentubex.app.browse

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtOptionsSheet
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.registryName
import org.opentubex.app.model.Choice
import org.opentubex.app.model.Select

internal fun Select.choices(): List<SelectOption<String>> = options.map { SelectOption(it.value, it.label, icon = it.icon?.let(::registryName), image = it.image) }

internal val Select.chosen: Choice? get() = options.find { it.value == value }

/** A choice of the core as a field with its label, such as how a list is sorted. */
@Composable
internal fun ChoiceField(label: String, select: Select, onSelect: (String) -> Unit, modifier: Modifier = Modifier, icon: String? = select.icon ?: select.chosen?.icon) =
    FtSelect(label, select.options.map { SelectOption(it.value, it.label) }, select.value, onSelect, modifier, icon = icon?.let(::registryName))

/**
 * The same without its outlined label, for the crowded rows of a header.
 *
 * @param icon before the chosen option
 * @param hasCaption whether the label shows after the icon
 */
@Composable
internal fun HeaderSelect(label: String, select: Select, onSelect: (String) -> Unit, modifier: Modifier = Modifier, icon: String? = select.chosen?.icon?.let(::registryName), hasCaption: Boolean = false) {
    var isOpen by remember { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val radius = 4.dp * Otx.shapes.roundness
    val style = PressStyle(Color.Transparent, colors.text.copy(alpha = 0.04f), colors.text.copy(alpha = 0.08f), radius, focus = colors.primary, focusContrast = colors.focusContrast)
    val chosen = select.chosen
    Row(
        modifier
            .height(36.dp)
            .border(lineWidth(1.dp), colors.textSecondary, RoundedCornerShape(radius))
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, role = Role.DropdownList) { isOpen = true }
            .semantics {
                contentDescription = label
                stateDescription = chosen?.label.orEmpty()
            }
            .padding(horizontal = 11.dp),
        Arrangement.spacedBy(6.dp),
        Alignment.CenterVertically,
    ) {
        if (icon != null && hasCaption) Row(Modifier.widthIn(min = 69.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            FtIcon(icon, null, Modifier.size(19.2.dp), colors.textTertiary)
            Text(label, color = colors.textTertiary, maxLines = 1, style = Otx.type.supporting.copy(fontSize = 12.8.sp))
        }
        else if (icon != null) FtIcon(icon, null, Modifier.size(20.dp), colors.textSecondary)
        Text(chosen?.label.orEmpty(), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting)
        FtIcon("angle-down", null, Modifier.size(18.dp), colors.textTertiary)
    }
    if (isOpen) FtOptionsSheet(label, select.choices(), select.value, onSelect, { isOpen = false })
}

/** A choice behind a round button, which shows the chosen one by its icon. */
@Composable
internal fun ChoiceButton(label: String, select: Select, onSelect: (String) -> Unit, modifier: Modifier = Modifier, size: Dp = 36.dp, icon: String = select.chosen?.icon ?: "filter") {
    var isOpen by remember { mutableStateOf(false) }
    Tight(size, modifier) { FtIconButton(registryName(icon), label, { isOpen = true }, variant = IconButtonVariant.Accent, size = size, iconSize = if (size < 48.dp) 20.dp else 24.dp) }
    if (isOpen) FtOptionsSheet(label, select.choices(), select.value, onSelect, { isOpen = false })
}
