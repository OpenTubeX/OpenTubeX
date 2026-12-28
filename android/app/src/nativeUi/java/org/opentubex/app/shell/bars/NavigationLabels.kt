package org.opentubex.app.shell.bars

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import org.opentubex.app.shell.ui.ShellType

internal class BarLabels(val texts: List<String>, val size: TextUnit)

private const val BASE_SIZE = 12f
private const val MIN_SIZE = 10f

/**
 * Fits the labels of the bottom bar on one line at one shared size, down to 10.
 * A label that is too long for that size takes its short spelling, instead of
 * shrinking every other one.
 */
@Composable
internal fun rememberBarLabels(full: List<String>, short: List<String>, active: Int, itemWidth: Dp): BarLabels {
    val measurer = rememberTextMeasurer()
    // Texts are measured in whole pixels.
    val room = with(LocalDensity.current) { ceil(itemWidth.toPx()) }
    val style = ShellType.style(BASE_SIZE.toInt(), 16, FontWeight.Medium)
    return remember(full, short, active, room, measurer, style) {
        fun width(index: Int, text: String): Float {
            val shown = if (index == active) style.copy(fontWeight = FontWeight.Bold) else style
            return measurer.measure(text, shown, maxLines = 1, softWrap = false).multiParagraph.maxIntrinsicWidth.coerceAtLeast(1f)
        }
        val fullWidths = full.mapIndexed(::width)
        val shortWidths = short.mapIndexed(::width)
        val scale = fullWidths.zip(shortWidths) { long, brief -> room / minOf(long, brief) }.minOrNull() ?: 1f
        val size = (BASE_SIZE * scale).coerceIn(MIN_SIZE, BASE_SIZE)
        BarLabels(full.indices.map { if (fullWidths[it] * size / BASE_SIZE <= room) full[it] else short[it] }, size.sp)
    }
}
