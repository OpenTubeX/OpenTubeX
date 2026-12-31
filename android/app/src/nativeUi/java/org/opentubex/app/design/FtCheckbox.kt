package org.opentubex.app.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.triStateToggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val MARK = 18.dp

/** Where the label of a checkbox starts. */
internal val CHECKBOX_START = 32.dp

/** The look of a checkbox, for a row that is the control as a whole. */
@Composable
fun FtCheckboxMark(state: ToggleableState, interactions: InteractionSource, modifier: Modifier = Modifier) = ControlFillScope {
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val on = state != ToggleableState.Off
    val fill by animateFloatAsState(if (on) 1f else 0f, OtxMotion.fastEffects())
    val mark by animateFloatAsState(if (on) 1f else 0f, OtxMotion.fastSpatial())
    val press by animateFloatAsState(if (interactions.collectIsPressedAsState().value) 1f else 0f, OtxMotion.fastSpatial())
    val halo = haloColor(interactions, if (on) colors.primary else colors.text, strong = on)
    Canvas(modifier.size(MARK).scale(1f - 0.15f * press)) {
        if (halo.alpha > 0f) drawCircle(halo, 20.dp.toPx() / (1f - 0.15f * press))
        val radius = CornerRadius(2.dp.toPx() * roundness)
        if (fill > 0f) drawRoundRect(colors.primary.copy(alpha = fill), cornerRadius = radius)
        drawInnerStroke(lerp(colors.textSecondary, colors.primary, fill), 0f, 2.dp.toPx(), Offset.Zero, size, radius)
        if (mark > 0f) {
            if (state == ToggleableState.Indeterminate) {
                val half = 5.dp.toPx() * mark
                drawLine(colors.onPrimary, center - Offset(half, 0f), center + Offset(half, 0f), 2.dp.toPx())
            } else {
                drawCheck(colors.onPrimary, mark)
            }
        }
    }
}

/** Two strokes that meet at a corner, which grow from the middle of the box. */
private fun DrawScope.drawCheck(color: Color, scale: Float) {
    fun point(x: Float, y: Float) = center + Offset(x.dp.toPx() * scale, y.dp.toPx() * scale)
    val path = Path().apply {
        point(-4.8f, 0.2f).let { moveTo(it.x, it.y) }
        point(-1.4f, 3.6f).let { lineTo(it.x, it.y) }
        point(5f, -2.8f).let { lineTo(it.x, it.y) }
    }
    drawPath(path, color, style = Stroke(2.dp.toPx()))
}

/** The circle around a small control while a pointer is on it. */
@Composable
internal fun haloColor(interactions: InteractionSource, color: Color, strong: Boolean): Color {
    val pressed by interactions.collectIsPressedAsState()
    val hovered by interactions.collectIsHoveredAsState()
    return when {
        pressed -> color.copy(alpha = if (strong) 0.2f else 0.12f)
        hovered -> color.copy(alpha = if (strong) 0.12f else 0.08f)
        else -> Color.Transparent
    }
}

/** A checkbox with its label. All of it reacts. */
@Composable
fun FtCheckbox(
    label: String,
    state: ToggleableState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    help: String? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    Row(
        modifier
            .fillMaxWidth()
            .focusRing(interactions, outset = 6.dp)
            .triStateToggleable(state, interactions, indication = null, enabled = enabled, role = Role.Checkbox, onClick = onClick)
            .heightIn(min = Otx.window.touchTarget)
            .padding(vertical = 12.dp)
            .alpha(if (enabled) 1f else 0.38f),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FtCheckboxMark(state, interactions)
        Text(label, Modifier.padding(start = CHECKBOX_START - MARK).weight(1f, fill = false), style = Otx.type.body)
        if (help != null) FtHelp(help, Modifier.padding(start = 6.dp))
    }
}

@Composable
fun FtCheckbox(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    help: String? = null,
) = FtCheckbox(label, ToggleableState(checked), { onCheckedChange(!checked) }, modifier, enabled, help)

/** One of several choices that check boxes or radio buttons offer. */
class Choice<out T>(val value: T, val label: String, val enabled: Boolean = true, val help: String? = null)

/** The look of a radio button, for a row that is the control as a whole. */
@Composable
fun FtRadioMark(selected: Boolean, interactions: InteractionSource, modifier: Modifier = Modifier, color: Color = Otx.colors.accent, size: Dp = 20.dp) {
    val ring = Otx.colors.textSecondary
    val fill by animateFloatAsState(if (selected) 1f else 0f, OtxMotion.fastEffects())
    val dot by animateFloatAsState(if (selected) 1f else 0f, OtxMotion.fastSpatial())
    val press by animateFloatAsState(if (interactions.collectIsPressedAsState().value) 1f else 0f, OtxMotion.fastSpatial())
    val halo = haloColor(interactions, color, strong = true)
    Canvas(modifier.size(size).scale(1f - 0.15f * press)) {
        if (halo.alpha > 0f) drawCircle(halo, 18.dp.toPx() / (1f - 0.15f * press))
        drawCircle(lerp(ring, color, fill), this.size.minDimension / 2 - 1.dp.toPx(), style = Stroke(2.dp.toPx()))
        if (dot > 0f) drawCircle(color, 5.dp.toPx() * dot)
    }
}

/** One of several values, each with a radio button. */
@Composable
fun <T> FtRadioList(
    choices: List<Choice<T>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
) = Column(modifier.selectableGroup()) {
    if (title != null) Text(title, Modifier.semantics { heading() }, style = Otx.type.rowTitle)
    for (choice in choices) {
        val interactions = remember { MutableInteractionSource() }
        Row(
            Modifier
                .fillMaxWidth()
                .focusRing(interactions, outset = 6.dp)
                .selectable(choice.value == selected, interactions, indication = null, enabled = choice.enabled, role = Role.RadioButton) { onSelect(choice.value) }
                .heightIn(min = Otx.window.touchTarget)
                .padding(vertical = 12.dp)
                .alpha(if (choice.enabled) 1f else 0.38f),
            Arrangement.spacedBy(12.dp),
            Alignment.CenterVertically,
        ) {
            FtRadioMark(choice.value == selected, interactions)
            Text(choice.label, Modifier.weight(1f, fill = false), style = Otx.type.body)
            if (choice.help != null) FtHelp(choice.help)
        }
    }
}
