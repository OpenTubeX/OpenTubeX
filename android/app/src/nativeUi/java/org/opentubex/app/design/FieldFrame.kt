package org.opentubex.app.design

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalDensity

/** Where the label starts, after the corner of the outline */
private val LABEL_START = 12.dp
private val LABEL_ICON = 19.2.dp

/** Fields grow with the font size, so that their text keeps fitting, and never fall below a touch target. */
@Composable
internal fun fieldHeight(): Dp = maxOf(56.dp * LocalDensity.current.fontScale, Otx.window.touchTarget)

/** Puts what belongs to a labeled field beside the middle of its outline, in a row that is aligned to the top. */
@Composable
fun BesideField(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    Box(modifier.padding(top = labelRise()).height(fieldHeight()), Alignment.Center, content = content)
}

/** How far the label of an outlined field is above its outline. */
@Composable
internal fun labelRise(): Dp {
    val style = Otx.type.plainSmall
    return with(LocalDensity.current) { maxOf(LABEL_ICON, style.lineHeight.toDp()) } / 2
}

/** Leaves the label of an outlined field out of its height, so that the space around the field is the one around its outline. */
@Composable
internal fun Modifier.outlineBounds(): Modifier {
    val rise = labelRise()
    return layout { measurable, constraints ->
        val top = rise.roundToPx()
        val field = measurable.measure(constraints)
        layout(field.width, (field.height - top).coerceAtLeast(0)) { field.placeRelative(0, -top) }
    }
}

/**
 * The outline of text fields and selects, with the label in a notch of its upper
 * edge. The notch is a real gap, so it fits any surface. [content] is one element,
 * which gets the size of the outline.
 */
@Composable
internal fun OutlinedFrame(
    label: String?,
    icon: String?,
    focused: Boolean,
    isError: Boolean,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    minHeight: Dp = fieldHeight(),
    iconColor: Color = Color.Unspecified,
    content: @Composable () -> Unit,
) {
    val colors = Otx.colors
    val error = colors.token("red-500", colors.destructive)
    val line = if (isError) error else if (focused) colors.primary else colors.textSecondary
    val lineWidth by animateDpAsState(if (focused) 2.dp else 1.dp, OtxMotion.fastEffects())
    val radius = 4.dp * Otx.shapes.roundness
    var labelWidth by remember { mutableIntStateOf(0) }
    var labelRise by remember { mutableIntStateOf(0) }
    Layout(
        {
            content()
            if (label != null) {
                Row(
                    // The field itself is named after it.
                    Modifier.alpha(if (enabled) 1f else 0.38f).clearAndSetSemantics { }.padding(horizontal = 4.dp),
                    Arrangement.spacedBy(4.dp),
                    Alignment.CenterVertically,
                ) {
                    val color = if (isError) error else if (focused) colors.primary else colors.textSecondary
                    if (icon != null) FtIcon(icon, null, Modifier.size(LABEL_ICON), if (isError || iconColor == Color.Unspecified) color else iconColor)
                    Text(label, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plainSmall)
                }
            }
        },
        modifier.drawBehind {
            val top = labelRise.toFloat()
            val start = LABEL_START.toPx()
            val left = if (layoutDirection == LayoutDirection.Rtl) size.width - start - labelWidth else start
            clipRect(left, 0f, left + labelWidth, top + 3.dp.toPx(), ClipOp.Difference) {
                drawInnerStroke(
                    line.copy(alpha = line.alpha * if (enabled) 1f else 0.38f), 0f, lineWidth.toPx(),
                    Offset(0f, top), Size(size.width, size.height - top), CornerRadius(radius.toPx()),
                )
            }
        },
    ) { measurables, constraints ->
        val room = 2 * LABEL_START.roundToPx()
        val title = measurables.getOrNull(1)?.measure(
            Constraints(maxWidth = if (constraints.hasBoundedWidth) (constraints.maxWidth - room).coerceAtLeast(0) else Constraints.Infinity),
        )
        val rise = (title?.height ?: 0) / 2
        val least = minHeight.roundToPx()
        val field = measurables[0].measure(
            constraints.copy(
                minWidth = maxOf(constraints.minWidth, (title?.width ?: 0) + room).coerceAtMost(constraints.maxWidth),
                minHeight = least,
                maxHeight = if (constraints.hasBoundedHeight) maxOf(least, constraints.maxHeight - rise) else constraints.maxHeight,
            ),
        )
        labelWidth = title?.width ?: 0
        labelRise = rise
        // Also when it is asked how wide it would be, which no smallest width reaches.
        layout(constraints.constrainWidth(maxOf(field.width, labelWidth + room)), constraints.constrainHeight(field.height + rise)) {
            field.placeRelative(0, rise)
            title?.placeRelative(LABEL_START.roundToPx(), 0)
        }
    }
}
