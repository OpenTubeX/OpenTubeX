package org.opentubex.app.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** An option of [FtFilterChips]. */
class Chip<out T>(val value: T, val label: String, val icon: String? = null)

/** A chip that is on or off. A check mark takes the place of its icon while it is on. */
@Composable
fun FtFilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: String? = null,
    /** Whether it is one of several of which one is on, instead of a switch of its own. */
    exclusive: Boolean = false,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = remember(colors, roundness, selected) {
        val rest = if (selected) colors.selected else Color.Transparent
        PressStyle(
            rest, PressStyle.stateLayer(rest, colors.text, 0.08f), PressStyle.stateLayer(rest, colors.text, 0.12f),
            radius = (if (selected) 12.dp else 8.dp) * roundness,
            border = if (selected) Color.Transparent else colors.token("chip-outline", colors.border),
            focus = colors.primary, focusContrast = colors.focusContrast,
        )
    }
    val click = if (exclusive) {
        Modifier.selectable(selected, interactions, indication = null, role = Role.RadioButton, onClick = onClick)
    } else {
        Modifier.toggleable(selected, interactions, indication = null, role = Role.Checkbox) { onClick() }
    }
    // Starts where it ends for a chip that is on from the start, so only a choice pops in.
    val pop = animateFloatAsState(if (selected) 1f else 0f, OtxMotion.fastSpatial())
    Row(
        modifier
            .heightIn(min = 40.dp)
            .pressSurface(interactions, style, state = selected)
            .then(click)
            .padding(start = if (selected || icon != null) 9.dp else 17.dp, top = 5.dp, end = 17.dp, bottom = 5.dp),
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        if (selected) {
            FtIcon("check", null, Modifier.size(21.6.dp).graphicsLayer { scaleX = pop.value; scaleY = pop.value }, colors.onSelected)
        } else if (icon != null) {
            FtIcon(icon, null, Modifier.size(21.6.dp), colors.primary)
        }
        Text(label, color = if (selected) colors.onSelected else colors.text, style = Otx.type.supporting)
    }
}

/** A chosen option that a tap removes. */
@Composable
fun FtRemovableChip(label: String, removeLabel: String, onRemove: () -> Unit, modifier: Modifier = Modifier) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val radius = 12.dp * Otx.shapes.roundness
    val style = remember(colors, radius) {
        val rest = colors.selected
        PressStyle(
            rest, PressStyle.stateLayer(rest, colors.text, 0.08f), PressStyle.stateLayer(rest, colors.text, 0.12f),
            radius = radius, focus = colors.primary, focusContrast = colors.focusContrast,
        )
    }
    Row(
        modifier
            .heightIn(min = 40.dp)
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onRemove)
            .semantics { contentDescription = removeLabel }
            .padding(start = 12.dp, top = 5.dp, end = 8.dp, bottom = 5.dp),
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        Text(label, Modifier.weight(1f, fill = false).clearAndSetSemantics {}, colors.onSelected, style = Otx.type.supporting)
        FtIcon("xmark", null, Modifier.size(18.dp), colors.onSelected)
    }
}

@Composable
private fun <T> ChipRows(chips: List<Chip<T>>, isSelected: (T) -> Boolean, onClick: (T) -> Unit, modifier: Modifier, title: String?, exclusive: Boolean) =
    Column(if (exclusive) modifier.selectableGroup() else modifier) {
        if (title != null) {
            Text(
                title, Modifier.padding(bottom = 8.dp).semantics { heading() }, Otx.colors.textSecondary,
                style = Otx.type.plainSmall.copy(fontWeight = FontWeight.SemiBold),
            )
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (chip in chips) FtFilterChip(chip.label, isSelected(chip.value), { onClick(chip.value) }, icon = chip.icon, exclusive = exclusive)
        }
    }

/** One of several options. */
@Composable
fun <T> FtFilterChips(chips: List<Chip<T>>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier, title: String? = null) =
    ChipRows(chips, { it == selected }, onSelect, modifier, title, exclusive = true)

/** Any number of several options. */
@Composable
fun <T> FtMultiFilterChips(chips: List<Chip<T>>, selected: Set<T>, onSelectedChange: (Set<T>) -> Unit, modifier: Modifier = Modifier, title: String? = null) =
    ChipRows(chips, { it in selected }, { onSelectedChange(if (it in selected) selected - it else selected + it) }, modifier, title, exclusive = false)
