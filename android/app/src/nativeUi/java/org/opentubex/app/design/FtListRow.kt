package org.opentubex.app.design

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/**
 * A row of a menu, sheet or list: a leading icon or picture, a title with an
 * optional line below, and something at the end.
 *
 * @param selected tints the row, for the chosen one of several
 * @param opensMore shows an arrow at the end, for rows that lead to more rows or a page
 */
@Composable
fun FtListRow(
    title: String,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    supporting: String? = null,
    icon: String? = null,
    selected: Boolean? = null,
    enabled: Boolean = true,
    isDestructive: Boolean = false,
    opensMore: Boolean = false,
    /** Takes the place of the icon, such as a [FtAvatar]. */
    leading: (@Composable () -> Unit)? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val density = Otx.density
    val style = remember(colors, roundness, selected) {
        val rest = if (selected == true) colors.token("menu-dropdown-selected", colors.selected) else Color.Transparent
        PressStyle(
            rest,
            if (selected == true) PressStyle.stateLayer(rest, colors.text, 0.08f) else colors.pressed,
            radius = 12.dp * roundness, pressedRadius = 4.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast,
        )
    }
    val label = if (isDestructive) colors.token("button-destructive-label", colors.errorText) else colors.text
    Row(
        modifier
            .fillMaxWidth()
            .pressSurface(interactions, style, state = selected)
            .then(
                if (onClick == null) Modifier
                else Modifier.clickable(interactions, indication = null, enabled = enabled, role = Role.Button, onClick = onClick),
            )
            .semantics { if (selected != null) this.selected = selected }
            .heightIn(min = maxOf(Otx.window.touchTarget, 24.dp + 24.dp * density))
            .alpha(if (enabled) 1f else 0.5f)
            .padding(horizontal = 12.dp, vertical = 12.dp * density.coerceAtMost(1f)),
        Arrangement.spacedBy(16.dp),
        Alignment.CenterVertically,
    ) {
        if (leading != null) {
            leading()
        } else if (icon != null) {
            FtIcon(icon, null, Modifier.size(24.dp), if (isDestructive) colors.token("button-destructive-icon", colors.errorText) else colors.textSecondary)
        }
        Column(Modifier.weight(1f)) {
            Text(title, color = label, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.body)
            if (supporting != null) Text(supporting, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting)
        }
        if (opensMore) FtIcon("angle-right", null, Modifier.size(24.dp), colors.textSecondary)
        else if (selected == true) FtIcon("check", null, Modifier.size(24.dp), colors.primary)
    }
}
