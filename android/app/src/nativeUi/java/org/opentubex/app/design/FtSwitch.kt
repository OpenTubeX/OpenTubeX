package org.opentubex.app.design

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

private val TRACK_WIDTH = 52.dp
private val TRACK_HEIGHT = 32.dp

/** The look of a switch, for a row that is the control as a whole. [interactions] are those of that row. */
@Composable
fun FtSwitchTrack(checked: Boolean, interactions: InteractionSource, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val colors = Otx.colors
    val pressed by interactions.collectIsPressedAsState()
    val hovered by interactions.collectIsHoveredAsState()
    val position by animateFloatAsState(if (checked) 1f else 0f, OtxMotion.fastSpatial())
    val thumbSize by animateDpAsState(if (pressed && enabled) 28.dp else 24.dp, OtxMotion.fastSpatial())
    val trackOff = colors.token("switch-track-off", colors.cardInset)
    val trackOn = colors.token("switch-track-on", colors.accent)
    // Only switching animates, and a change of the theme shows at once.
    val on by animateFloatAsState(if (checked) 1f else 0f, OtxMotion.defaultEffects())
    val track = lerp(trackOff, trackOn, on)
    val border = lerp(colors.token("switch-border-off", colors.textSecondary), trackOn, on)
    val thumb = lerp(colors.token("switch-thumb-off", colors.textSecondary), colors.token("switch-thumb-on", colors.onAccent), on)
    val thumbOutline = colors.token("toggle-thumb-outline-color", Color.Transparent)
    val halo = colors.accent.copy(alpha = 0.12f)
    val glyph = remember(checked, Icons.current) { Icons.glyph(if (checked) "check" else "minus") }
    val glyphColor = if (checked) trackOn else colors.token("switch-icon-off", colors.card)

    Canvas(modifier.size(TRACK_WIDTH, TRACK_HEIGHT).alpha(if (enabled) 1f else 0.38f)) {
        val radius = CornerRadius(size.height / 2)
        val line = 2.dp.toPx()
        drawRoundRect(track, cornerRadius = radius)
        drawRoundRect(border, Offset(line / 2, line / 2), Size(size.width - line, size.height - line), CornerRadius(radius.x - line / 2), Stroke(line))
        val travel = size.width - size.height
        val progress = if (layoutDirection == LayoutDirection.Rtl) 1 - position else position
        val center = Offset(size.height / 2 + travel * progress, size.height / 2)
        val diameter = thumbSize.toPx()
        if (hovered && enabled) drawCircle(halo, diameter / 2 + 6.dp.toPx(), center)
        drawCircle(thumb, diameter / 2, center)
        if (thumbOutline.alpha > 0f) drawCircle(thumbOutline, diameter / 2 - 0.5.dp.toPx(), center, style = Stroke(1.dp.toPx()))
        // 0.8 of the thumb as text, whose icons are 1.2 as large
        val icon = 24.dp.toPx() * 0.96f
        glyph?.let { drawGlyph(it, center - Offset(icon / 2, icon / 2), Size(icon, icon), glyphColor) }
    }
}

/** A switch with its label. All of it switches. */
@Composable
fun FtSwitch(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    description: String? = null,
    icon: String? = null,
    enabled: Boolean = true,
    /** Puts the switch at the end of the row. */
    trailing: Boolean = false,
    /** Follows the label, such as [FtHelp]. */
    after: (@Composable () -> Unit)? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    val content = if (enabled) 1f else 0.4f
    val style = Otx.type.plain.copy(fontWeight = FontWeight.Medium)
    Row(
        modifier
            .focusRing(interactions)
            .toggleable(checked, interactions, indication = null, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange)
            .heightIn(min = Otx.window.touchTarget)
            .padding(6.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        if (!trailing) FtSwitchTrack(checked, interactions, enabled = enabled)
        if (icon != null) FtIcon(icon, null, Modifier.size(iconSizeFor(style.fontSize)).alpha(content), Otx.colors.textSecondary)
        Column(Modifier.weight(1f, fill = trailing)) {
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(label, Modifier.weight(1f, fill = false).alpha(content), style = style)
                after?.invoke()
            }
            if (description != null) Text(description, Modifier.alpha(content), Otx.colors.textSecondary, style = Otx.type.supporting)
        }
        if (trailing) FtSwitchTrack(checked, interactions, enabled = enabled)
    }
}
