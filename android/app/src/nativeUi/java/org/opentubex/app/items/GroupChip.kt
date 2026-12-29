package org.opentubex.app.items

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.userText
import org.opentubex.app.model.GroupTab

/** The measures of the chips of a row, which decides from them how many fit. */
internal object GroupChips {
    val gap = 4.dp
    /** With the outline, which counts as part of the space. */
    val side: Dp @Composable get() = 14.dp + lineWidth()
    val maxWidth = 256.dp
    val iconGap = 8.dp
    val icon = DpSize(20.dp, 19.2.dp)

    /** Emojis and pictures are as wide as the text is high. */
    fun iconWidth(icon: String) = if (icon.startsWith("emoji:") || icon.startsWith("image:")) 16.dp else this.icon.width
    val textStyle: TextStyle @Composable @ReadOnlyComposable get() = Otx.type.label.copy(fontSize = 16.sp, lineHeight = 20.sp)
}

/** A group of channels or playlists to choose, in an outline until it is selected. */
@Composable
internal fun GroupChip(group: GroupTab, isSelected: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    ChipRow(isSelected, interactions, Modifier.selectable(isSelected, interactions, indication = null, role = Role.Tab, onClick = onClick).startsTabKeys(group.id)) {
        group.icon?.let { ItemIcon(it, null, Modifier.width(GroupChips.iconWidth(it)).requiredSize(if (it.startsWith("image:")) 16.dp else GroupChips.icon.height), if (isSelected) LocalContentColor.current else Otx.colors.primary) }
        Text(group.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = GroupChips.textStyle.userText())
    }
}

/** Does something with the groups beside it. What adds another one has a dashed outline. */
@Composable
internal fun GroupActionChip(label: String, onClick: () -> Unit, isDashed: Boolean = false, content: @Composable RowScope.() -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val click = Modifier.clickable(interactions, indication = null, role = Role.Button, onClick = onClick).semantics { contentDescription = label }
    ChipRow(isSelected = false, interactions, click, isDashed, side = if (isDashed) GroupChips.side else 11.dp, content = content)
}

@Composable
private fun ChipRow(
    isSelected: Boolean,
    interactions: MutableInteractionSource,
    click: Modifier,
    isDashed: Boolean = false,
    side: Dp = GroupChips.side,
    content: @Composable RowScope.() -> Unit,
) {
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = if (isSelected) colors.primary.copy(alpha = 0.16f).compositeOver(colors.card) else Color.Transparent
    val style = PressStyle(
        rest, PressStyle.stateLayer(rest, colors.text, 0.08f), PressStyle.stateLayer(rest, colors.text, 0.12f), radius = 8.dp * roundness, pressedRadius = 4.dp * roundness,
        border = if (isSelected || isDashed) Color.Transparent else colors.divider, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    val dash = colors.divider
    val line = lineWidth()
    CompositionLocalProvider(LocalContentColor provides if (isSelected) colors.text else colors.textSecondary) {
        ProvideTextStyle(GroupChips.textStyle) {
            Row(
                Modifier
                    .widthIn(max = GroupChips.maxWidth)
                    .defaultMinSize(48.dp, 48.dp)
                    .pressSurface(interactions, style, isSelected)
                    .drawBehind {
                        if (isDashed) drawRoundRect(dash, cornerRadius = CornerRadius(8.dp.toPx() * roundness), style = Stroke(line.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))))
                    }
                    .then(click)
                    .padding(horizontal = side),
                Arrangement.spacedBy(GroupChips.iconGap, Alignment.CenterHorizontally),
                Alignment.CenterVertically,
                content,
            )
        }
    }
}
