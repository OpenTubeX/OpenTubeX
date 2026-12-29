package org.opentubex.app.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/** Whether the buttons sit in a [FtButtonGroup], which moves when one of them is pressed. */
private val LocalButtonGroup = compositionLocalOf { false }

/** How far a button of a group is pressed. */
private class GroupItem(val press: State<Float>) : ParentDataModifier {
    override fun Density.modifyParentData(parentData: Any?) = this@GroupItem
}

@Composable
internal fun Modifier.buttonGroupItem(interactions: InteractionSource): Modifier {
    if (!LocalButtonGroup.current) return this
    val pressed by interactions.collectIsPressedAsState()
    val press = animateFloatAsState(if (pressed) 1f else 0f, OtxMotion.fastSpatial())
    return then(remember(press) { GroupItem(press) })
}

/**
 * Buttons that belong together, in rows that wrap. A pressed button widens while
 * its neighbors narrow, without moving anything else.
 *
 * @param spreads whether they share the free space of their row, instead of standing side by side
 * @param parts whether the first one keeps to the start, away from the others
 */
@Composable
fun FtButtonGroup(
    modifier: Modifier = Modifier,
    alignment: Alignment.Horizontal = Alignment.CenterHorizontally,
    gap: Dp = 8.dp,
    margin: Dp = 5.dp,
    spreads: Boolean = false,
    rowGap: Dp = gap,
    parts: Boolean = false,
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(LocalButtonGroup provides true) {
        Layout(content, modifier.padding(vertical = margin)) { measurables, constraints ->
            val space = gap.roundToPx()
            val rowSpace = rowGap.roundToPx()
            val widths = measurables.map { it.maxIntrinsicWidth(Constraints.Infinity).coerceAtMost(constraints.maxWidth) }
            val rows = wrapRows(widths, space, constraints.maxWidth)
            val placeables = rows.map { row ->
                val changes = row.map { measurables[it].press() }
                row.mapIndexed { index, item ->
                    val grows = changes[index] * 8.dp.toPx()
                    val shrinks = ((changes.getOrNull(index - 1) ?: 0f) + (changes.getOrNull(index + 1) ?: 0f)) * 4.dp.toPx()
                    val width = (widths[item] + grows - shrinks).roundToInt().coerceAtLeast(0)
                    measurables[item].measure(Constraints(minWidth = width, maxWidth = width))
                }
            }
            val heights = placeables.map { row -> row.maxOf { it.height } }
            val rowWidths = rows.map { row -> row.sumOf { widths[it] } + space * (row.size - 1) }
            val width = (rowWidths.maxOrNull() ?: 0).coerceIn(constraints.minWidth, constraints.maxWidth)
            layout(width, (heights.sum() + rowSpace * (rows.size - 1).coerceAtLeast(0)).coerceIn(constraints.minHeight, constraints.maxHeight)) {
                var y = 0
                rows.forEachIndexed { rowIndex, row ->
                    var x = alignment.align(rowWidths[rowIndex], width, layoutDirection)
                    // Rows are aligned in the reading direction, and placeRelative mirrors them again.
                    if (layoutDirection == androidx.compose.ui.unit.LayoutDirection.Rtl) x = width - rowWidths[rowIndex] - x
                    val extra = if (spreads) (width - rowWidths[rowIndex]).coerceAtLeast(0) / (row.size + 1) else 0
                    if (spreads) x = extra
                    // The first button takes the free space of its row behind it.
                    val free = if (parts && rowIndex == 0) width - rowWidths[0] else 0
                    if (parts && rowIndex == 0) x = 0
                    row.forEachIndexed { index, item ->
                        val placeable = placeables[rowIndex][index]
                        // Its own size changes around the middle of where it rests.
                        placeable.placeRelative(x + (widths[item] - placeable.width) / 2, y + (heights[rowIndex] - placeable.height) / 2)
                        x += widths[item] + space + extra + if (index == 0) free else 0
                    }
                    y += heights[rowIndex] + rowSpace
                }
            }
        }
    }
}

private fun Measurable.press(): Float = (parentData as? GroupItem)?.press?.value ?: 0f

/** The indices of the items in each row. */
internal fun wrapRows(widths: List<Int>, gap: Int, available: Int): List<List<Int>> {
    val rows = ArrayList<MutableList<Int>>()
    var used = 0
    widths.forEachIndexed { index, width ->
        if (rows.isEmpty() || used + gap + width > available) {
            rows += mutableListOf(index)
            used = width
        } else {
            rows.last() += index
            used += gap + width
        }
    }
    return rows
}
