package org.opentubex.app.library

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtSpinningIcon
import org.opentubex.app.design.Tone

/** @param name for screen readers, where [label] is shortened */
internal class FillingButton(
    val icon: String,
    val label: String?,
    val name: String = label.orEmpty(),
    val tone: Tone = Tone.Accent,
    val isSelected: Boolean? = null,
    val isEnabled: Boolean = true,
    /** The icon turns, as the action runs. */
    val isBusy: Boolean = false,
    /** The label says what the icon does not, so those of the other buttons go first. */
    val keepsLabel: Boolean = false,
    val onClick: () -> Unit,
)

/**
 * Buttons that share the width of a phone. The space that their labels leave is
 * spread evenly. Where the labels don't fit, those at the end go first.
 *
 * @param fills whether the buttons grow to fill the row, instead of being as wide as they need
 */
@Composable
internal fun FillingButtons(buttons: List<FillingButton>, modifier: Modifier = Modifier, gap: Dp = 6.dp, fills: Boolean = true, size: ButtonSize = ButtonSize.ExtraSmall) = SubcomposeLayout(modifier) { constraints ->
    val gaps = gap.roundToPx() * (buttons.size - 1)
    val space = constraints.maxWidth - gaps
    val least = 48.dp.roundToPx()
    // Only measured, to learn how wide the labels are.
    val full = buttons.mapIndexed { index, button -> maxOf(least, subcompose("probe$index") { Button(button, size, showsLabel = button.label != null) }.single().measure(Constraints()).width) }
    val labeled = buttons.indices.filter { buttons[it].label != null }.sortedBy { !buttons[it].keepsLabel }.toMutableList()
    while (labeled.isNotEmpty() && labeled.sumOf { full[it] } + least * (buttons.size - labeled.size) > space) labeled.removeAt(labeled.lastIndex)
    val widths = buttons.indices.map { if (it in labeled) full[it] else least }
    val extra = if (fills) (space - widths.sum()).coerceAtLeast(0) / buttons.size.coerceAtLeast(1) else 0
    val shown = buttons.mapIndexed { index, button ->
        val width = widths[index] + extra
        subcompose(index) { Button(button, size, showsLabel = index in labeled) }.single().measure(Constraints(minWidth = width, maxWidth = width, minHeight = least))
    }
    layout(if (fills) constraints.maxWidth else shown.sumOf { it.width } + gaps, shown.maxOfOrNull { it.height } ?: 0) {
        var x = 0
        for (button in shown) {
            button.placeRelative(x, 0)
            x += button.width + gap.roundToPx()
        }
    }
}

@Composable
private fun Button(button: FillingButton, size: ButtonSize, showsLabel: Boolean) = FtButton(
    button.onClick, Modifier.semantics { contentDescription = button.name }, ButtonVariant.Tonal, button.tone, size,
    selected = button.isSelected, enabled = button.isEnabled,
) {
    val icon = Modifier.size(16.8.dp)
    if (button.isBusy) FtSpinningIcon("arrows-rotate", null, icon) else FtButtonIcon(button.icon, modifier = icon)
    if (showsLabel) Text(button.label.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis)
}
