package org.opentubex.app.design

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measured
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.layout.VerticalAlignmentLine
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/** Lists get at least this much of a card, also when the rest of it leaves them nothing. */
private val LEAST_LIST = 112.dp

/** Lists refuse a height without end, and what scrolls by itself shows as a whole at this one. */
private const val NO_LIMIT = 1 shl 15

/**
 * The column of a card that is no higher than its window, such as a prompt or a
 * sheet. Parts with a weight, which scroll by themselves, share what the others
 * leave. Once that is too little, as above a keyboard on a phone on its side,
 * the column scrolls as a whole, so that every field and button stays in reach.
 *
 * @param inset above and below the content, which scrolls with it
 */
@Composable
internal fun FittingColumn(modifier: Modifier = Modifier, inset: Dp = 0.dp, horizontalAlignment: Alignment.Horizontal = Alignment.Start, content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(modifier, propagateMinConstraints = true) {
        val room = constraints.maxHeight
        Layout({ FittingScope.content() }, Modifier.scrollsWithBar().padding(vertical = inset)) { measurables, constraints ->
            val parts = measurables.map { it.parentData as? Part }
            val free = Constraints(maxWidth = constraints.maxWidth, maxHeight = NO_LIMIT)
            val placeables = measurables.mapIndexed { index, part -> if ((parts[index]?.weight ?: 0f) > 0f) null else part.measure(free) }.toMutableList()
            val left = room - 2 * inset.roundToPx() - placeables.sumOf { it?.height ?: 0 }
            val weights = parts.sumOf { it?.weight?.toDouble() ?: 0.0 }
            measurables.forEachIndexed { index, part ->
                if (placeables[index] != null) return@forEachIndexed
                val share = parts[index]!!
                val height = (left * share.weight / weights).roundToInt().coerceAtLeast(LEAST_LIST.roundToPx())
                placeables[index] = part.measure(free.copy(minHeight = if (share.fills) height else 0, maxHeight = height))
            }
            val width = placeables.maxOfOrNull { it!!.width }?.coerceAtLeast(constraints.minWidth) ?: constraints.minWidth
            layout(width, placeables.sumOf { it!!.height }) {
                var y = 0
                placeables.forEachIndexed { index, placeable ->
                    placeable!!.place((parts[index]?.alignment ?: horizontalAlignment).align(placeable.width, width, layoutDirection), y)
                    y += placeable.height
                }
            }
        }
    }
}

private data class Part(val weight: Float = 0f, val fills: Boolean = false, val alignment: Alignment.Horizontal? = null)

private class PartModifier(private val change: (Part) -> Part) : ParentDataModifier {
    override fun Density.modifyParentData(parentData: Any?) = change(parentData as? Part ?: Part())
}

/** What the content of a [FittingColumn] knows as the scope of a column. */
private object FittingScope : ColumnScope {
    override fun Modifier.weight(weight: Float, fill: Boolean): Modifier = then(PartModifier { it.copy(weight = weight, fills = fill) })
    override fun Modifier.align(alignment: Alignment.Horizontal): Modifier = then(PartModifier { it.copy(alignment = alignment) })
    override fun Modifier.alignBy(alignmentLine: VerticalAlignmentLine): Modifier = this
    override fun Modifier.alignBy(alignmentLineBlock: (Measured) -> Int): Modifier = this
}
