package org.opentubex.app.design

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

/** A few values side by side, each a tile with its icon above its name. */
@Composable
fun <T> FtChoiceTiles(choices: List<Tab<T>>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier) = Row(
    modifier.fillMaxWidth().height(IntrinsicSize.Max).background(Otx.colors.cardInset, Otx.shapes.large).padding(4.dp).selectableGroup(),
    Arrangement.spacedBy(4.dp),
) {
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    for (choice in choices) {
        val isSelected = choice.value == selected
        val interactions = remember { MutableInteractionSource() }
        val rest = if (isSelected) colors.selected else Color.Transparent
        val touched = if (isSelected) rest else colors.token("side-nav-hover-color", colors.pressed)
        val style = PressStyle(rest, touched, touched, 12.dp * roundness, 8.dp * roundness, focus = colors.text)
        val content = if (isSelected) colors.onSelected else colors.text
        Column(
            Modifier
                .weight(1f)
                .fillMaxHeight()
                .pressSurface(interactions, style, isSelected)
                .selectable(isSelected, interactions, indication = null, role = Role.RadioButton) { onSelect(choice.value) }
                .heightIn(min = 56.dp)
                .padding(horizontal = 4.dp, vertical = 6.dp),
            Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
            Alignment.CenterHorizontally,
        ) {
            if (choice.icon != null) FtIcon(choice.icon, null, Modifier.size(24.dp), content)
            Text(choice.label, color = content, textAlign = TextAlign.Center, style = Otx.type.plain.copy(fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal))
        }
    }
}
