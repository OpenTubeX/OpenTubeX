package org.opentubex.app.library

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToInt
import kotlin.math.sqrt
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxPolygons
import org.opentubex.app.design.PolygonShape
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.userText
import org.opentubex.app.model.StatsPoint

/** With more points than this, only the last one and the chosen one have a dot. */
private const val DENSE_POINTS = 31
/** The plot is laid out on a canvas of this size. */
private const val GRID_WIDTH = 700f
private const val GRID_HEIGHT = 220f
private const val PLOT_START = 10f
private const val PLOT_END = 690f
private const val BASELINE = 190f
private const val PLOT_HEIGHT = 160f
private val GRID_LINES = listOf(30f, 83f, 136f, 190f)

/** What a point says to screen readers. */
private val StatsPoint.spoken get() = listOf("$fullLabel: $duration").plus(channels.map { "${it.name}, ${it.duration}" }).joinToString("; ")

/**
 * The watch time of a period. Touching the plot, or resting a mouse on it, tells
 * about the closest point. Arrow keys and screen readers go from point to point.
 */
@Composable
internal fun WatchTimeLine(points: List<StatsPoint>, label: String, modifier: Modifier = Modifier) {
    if (points.isEmpty()) return
    var selected by remember(points) { mutableStateOf<Int?>(null) }
    val colors = Otx.colors
    val density = LocalDensity.current
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val sweep = remember { Animatable(0f) }
    val reducedMotion = Otx.reducedMotion
    LaunchedEffect(Unit) { if (reducedMotion) sweep.snapTo(1f) else sweep.animateTo(1f, tween(600, easing = LinearOutSlowInEasing)) }
    val haptics = rememberHaptics()
    val interactions = remember { MutableInteractionSource() }
    val height = if (Otx.window.isNarrow) 190.dp else 240.dp
    val highest = maxOf(points.maxOf(StatsPoint::seconds), 1.0)
    val cookie = remember { PolygonShape(OtxPolygons.cookie6) }
    val chosen = selected
    Column(modifier) {
        BoxWithConstraints(Modifier.fillMaxWidth().height(height)) {
            val size = with(density) { Size(maxWidth.toPx(), height.toPx()) }
            val places = remember(points, size, isRtl) {
                points.mapIndexed { index, point ->
                    Offset(plotX(index, points.size, size.width, isRtl), (BASELINE - (point.seconds / highest).toFloat() * PLOT_HEIGHT) / GRID_HEIGHT * size.height)
                }
            }
            val line = remember(places) { smoothPath(places) }
            val area = remember(places) {
                Path().apply {
                    addPath(line)
                    lineTo(places.last().x, BASELINE / GRID_HEIGHT * size.height)
                    lineTo(places.first().x, BASELINE / GRID_HEIGHT * size.height)
                    close()
                }
            }
            fun closest(x: Float) = places.indices.minBy { abs(places[it].x - x) }
            fun select(index: Int?) {
                if (index != null && index != selected) haptics.tap()
                selected = index
            }
            Canvas(
                Modifier
                    .fillMaxSize()
                    .focusRing(interactions, 8.dp)
                    .pointerInput(points, places) { detectTapGestures { select(closest(it.x).takeIf { index -> index != selected }) } }
                    .pointerInput(points, places) { detectHorizontalDragGestures(onDragStart = { select(closest(it.x)) }) { change, _ -> select(closest(change.position.x)) } }
                    .pointerInput(points, places) {
                        awaitPointerEventScope {
                            while (true) {
                                val event = awaitPointerEvent()
                                val pointer = event.changes.first()
                                if (pointer.type != PointerType.Mouse) continue
                                if (event.type == PointerEventType.Move) selected = closest(pointer.position.x) else if (event.type == PointerEventType.Exit) selected = null
                            }
                        }
                    }
                    .onKeyEvent { event ->
                        if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                        val current = selected ?: points.lastIndex
                        val next = when (event.key) {
                            Key.DirectionRight -> current + if (isRtl) -1 else 1
                            Key.DirectionLeft -> current - if (isRtl) -1 else 1
                            Key.MoveHome -> 0
                            Key.MoveEnd -> points.lastIndex
                            else -> return@onKeyEvent false
                        }
                        // Past the ends the focus moves on.
                        if (next !in points.indices && selected != null) return@onKeyEvent false
                        selected = next.coerceIn(points.indices)
                        true
                    }
                    .onFocusChanged { if (!it.isFocused) selected = null }
                    .focusable(interactionSource = interactions)
                    .semantics {
                        contentDescription = label
                        val current = selected ?: points.lastIndex
                        stateDescription = points[current].spoken
                        progressBarRangeInfo = ProgressBarRangeInfo(current.toFloat(), 0f..points.lastIndex.toFloat().coerceAtLeast(1f), maxOf(0, points.size - 2))
                        setProgress { value ->
                            selected = value.roundToInt().coerceIn(points.indices)
                            true
                        }
                    },
            ) {
                val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 7.dp.toPx()))
                for (y in GRID_LINES) {
                    val top = y / GRID_HEIGHT * size.height
                    drawLine(colors.textTertiary.copy(alpha = 0.2f), Offset(PLOT_START / GRID_WIDTH * size.width, top), Offset(PLOT_END / GRID_WIDTH * size.width, top), 1.dp.toPx(), pathEffect = dash)
                }
                val shown = size.width * sweep.value
                clipRect(if (isRtl) size.width - shown else 0f, -size.height, if (isRtl) size.width else shown, 2 * size.height) {
                    drawPath(area, Brush.verticalGradient(listOf(colors.primary.copy(alpha = 0.38f), colors.primary.copy(alpha = 0f)), 0f, size.height * BASELINE / GRID_HEIGHT))
                    drawPath(line, colors.primary, style = Stroke(4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
                if (chosen != null) drawLine(colors.textTertiary.copy(alpha = 0.5f), Offset(places[chosen].x, 0f), Offset(places[chosen].x, BASELINE / GRID_HEIGHT * size.height), 1.dp.toPx())
                places.forEachIndexed { index, place ->
                    val isLast = index == places.lastIndex
                    if (places.size > DENSE_POINTS && !isLast && index != chosen) return@forEachIndexed
                    // Each one pops in once the line has reached it.
                    val passed = if (isRtl) size.width - place.x else place.x
                    val pop = ((shown - passed) / (size.width * 0.08f)).coerceIn(0f, 1f).let { if (sweep.value >= 1f) 1f else it }
                    val scale = pop * if (index == chosen) if (isLast) 1.2f else 1.5f else 1f
                    if (scale <= 0f) return@forEachIndexed
                    if (isLast) {
                        val side = 32.dp.toPx() * scale
                        val outline = cookie.createOutline(Size(side, side), layoutDirection, this)
                        translate(place.x - side / 2, place.y - side / 2) { drawOutline(outline, colors.primary) }
                    } else {
                        // A ring in the color of the card keeps the dots apart from the line.
                        drawCircle(colors.cardInset, 8.dp.toPx() * scale, place)
                        drawCircle(colors.primary, 5.dp.toPx() * scale, place)
                    }
                }
            }
            if (chosen != null) Tooltip(points[chosen], places[chosen], 20.dp)
        }
        Labels(points, isRtl)
    }
}

/** Where a point stands on a plot of this width. */
private fun plotX(index: Int, count: Int, width: Float, isRtl: Boolean): Float {
    val x = (PLOT_START + index * (PLOT_END - PLOT_START) / maxOf(count - 1, 1)) / GRID_WIDTH * width
    return if (isRtl) width - x else x
}

/** Every label below its point, or as many as there is room for, counted from the last one, which stands out. */
@Composable
private fun Labels(points: List<StatsPoint>, isRtl: Boolean) {
    val measurer = rememberTextMeasurer()
    val style = Otx.type.caption.copy(fontSize = 11.5.sp, lineHeight = 15.sp)
    val isNarrow = Otx.window.isNarrow
    val texts = remember(points, style) { points.map { measurer.measure(it.label, style) } }
    val last = remember(points, style) { measurer.measure(points.last().label, style.copy(fontWeight = FontWeight.Bold)) }
    val colors = Otx.colors
    val height = with(LocalDensity.current) { (texts.maxOf { it.size.height }).toDp() }
    Canvas(Modifier.fillMaxWidth().height(height)) {
        val every = ceil(points.size / 14f).toInt() * if (isNarrow) 2 else 1
        var next: Float? = null
        for (index in points.lastIndex downTo 0 step every) {
            val isLast = index == points.lastIndex
            val text = if (isLast) last else texts[index]
            val left = (plotX(index, points.size, size.width, isRtl) - text.size.width / 2f).coerceIn(0f, (size.width - text.size.width).coerceAtLeast(0f))
            // The last one moves inwards to stay within the plot, and can reach the one before.
            if (next != null && (if (isRtl) left < next else left + text.size.width > next)) continue
            next = if (isRtl) left + text.size.width else left
            drawText(text, if (isLast) colors.primary else colors.textTertiary, Offset(left, 0f))
        }
    }
}

/** A monotone cubic curve, which stays smooth without overshooting a value or going below zero (Fritsch-Carlson). */
private fun smoothPath(points: List<Offset>): Path = Path().apply {
    moveTo(points[0].x, points[0].y)
    if (points.size < 2) return@apply
    val step = points[1].x - points[0].x
    val slopes = points.zipWithNext { a, b -> (b.y - a.y) / step }
    val tangents = FloatArray(points.size) { index ->
        when {
            index == 0 -> slopes.first()
            index == points.lastIndex -> slopes.last()
            slopes[index - 1] * slopes[index] <= 0 -> 0f
            else -> (slopes[index - 1] + slopes[index]) / 2
        }
    }
    slopes.forEachIndexed { index, slope ->
        if (slope == 0f) {
            tangents[index] = 0f
            tangents[index + 1] = 0f
            return@forEachIndexed
        }
        val before = tangents[index] / slope
        val after = tangents[index + 1] / slope
        val magnitude = before * before + after * after
        if (magnitude > 9) {
            val scale = 3 / sqrt(magnitude)
            tangents[index] = scale * before * slope
            tangents[index + 1] = scale * after * slope
        }
    }
    for (index in 1..points.lastIndex) {
        val (from, to) = points[index - 1] to points[index]
        cubicTo(from.x + step / 3, from.y + tangents[index - 1] * step / 3, to.x - step / 3, to.y - tangents[index] * step / 3, to.x, to.y)
    }
}

/** The weeks beside each other, of which the current one stands out. */
@Composable
internal fun WeeklyBars(weeks: List<StatsPoint>, label: String, modifier: Modifier = Modifier) {
    val highest = maxOf(weeks.maxOfOrNull(StatsPoint::seconds) ?: 0.0, 1.0)
    var selected by remember(weeks) { mutableStateOf<Int?>(null) }
    var bounds by remember { mutableStateOf(emptyMap<Int, Offset>()) }
    // A label that wraps on a narrow screen shortens all bars.
    var lines by remember(weeks) { mutableIntStateOf(1) }
    val barHeight = 252.dp - LABEL_LINE * lines
    Box(modifier.fillMaxWidth().semantics { contentDescription = label; isTraversalGroup = true }) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            weeks.forEachIndexed { index, week ->
                val isCurrent = index == weeks.lastIndex
                val share by animateFloatAsState(if (week.seconds > 0) maxOf((week.seconds / highest).toFloat(), LEAST_BAR) else 0f, Otx.motion.defaultSpatial(), label = "bar")
                Week(week, share, barHeight, { lines = maxOf(lines, it) }, isCurrent, index == selected, Modifier.weight(1f).onGloballyPositioned { bounds = bounds + (index to Offset(it.positionInParent().x + it.size.width / 2f, barHeight.value)) }) {
                    selected = if (selected == index) null else index
                }
            }
        }
        selected?.let { index ->
            bounds[index]?.let { place ->
                val top = with(LocalDensity.current) { barHeight.toPx() * (1 - (weeks[index].seconds / highest).toFloat()) }
                Tooltip(weeks[index], Offset(place.x, top), 8.dp)
            }
        }
    }
}

private val LABEL_LINE = 13.1.dp
/** What shows of a week with hardly any time. */
private const val LEAST_BAR = 0.03f

@Composable
private fun Week(week: StatsPoint, share: Float, barHeight: Dp, onLines: (Int) -> Unit, isCurrent: Boolean, isSelected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val bar = if (isCurrent) colors.primary else colors.primary.copy(alpha = if (isSelected) 0.7f else 0.45f).compositeOver(colors.cardInset)
    Column(
        modifier
            .focusRing(interactions, 12.dp)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = week.spoken },
        Arrangement.spacedBy(8.dp),
        Alignment.CenterHorizontally,
    ) {
        Canvas(Modifier.fillMaxWidth(0.85f).wrapContentWidth().widthIn(max = 32.dp).fillMaxWidth().height(barHeight)) {
            val track = Path().apply { addRoundRect(RoundRect(Rect(Offset.Zero, size), CornerRadius(size.width / 2))) }
            drawPath(track, colors.textTertiary.copy(alpha = 0.1f))
            // The end of the track rounds the bottom of the bar, also of one that is hardly there.
            if (share > 0f) clipPath(track) {
                val filled = size.height * share.coerceIn(0f, 1f)
                drawRoundRect(bar, Offset(0f, size.height - filled), Size(size.width, filled + size.width), CornerRadius(size.width / 2))
            }
        }
        Text(
            week.label, Modifier.clearAndSetSemantics { }, if (isCurrent) colors.primary else colors.textTertiary, textAlign = TextAlign.Center,
            style = Otx.type.caption.copy(fontSize = 10.4.sp, lineHeight = 13.1.sp, fontWeight = if (isCurrent) FontWeight.Bold else FontWeight.Normal), onTextLayout = { onLines(it.lineCount) },
        )
    }
}

/** What was watched at [place], above it where there is room, and always within the chart. */
@Composable
private fun Tooltip(point: StatsPoint, place: Offset, gap: Dp) {
    val colors = Otx.colors
    val ink = colors.card.copy(alpha = 1f)
    Layout(
        { TooltipCard(point, ink, Modifier.clearAndSetSemantics { }.shadow(6.dp, Otx.shapes.medium).background(colors.text.copy(alpha = 0.94f).compositeOver(ink), Otx.shapes.medium).padding(horizontal = 10.dp, vertical = 7.dp)) },
        Modifier.zIndex(1f),
    ) { measurables, constraints ->
        val shown = measurables.single().measure(constraints.copy(minWidth = 0, minHeight = 0, maxHeight = Constraints.Infinity))
        // It takes no room of its own.
        layout(0, 0) {
            val space = gap.roundToPx()
            val above = place.y.roundToInt() - space - shown.height
            shown.place((place.x.roundToInt() - shown.width / 2).coerceIn(0, maxOf(0, constraints.maxWidth - shown.width)), if (above >= -48.dp.roundToPx()) above else place.y.roundToInt() + space)
        }
    }
}

/** The day, its time, and the channels with theirs at the other end. */
@Composable
private fun TooltipCard(point: StatsPoint, ink: Color, modifier: Modifier) {
    val style = Otx.type.caption
    Layout(
        {
            Text(point.fullLabel, color = ink, style = style.copy(fontWeight = FontWeight.Bold))
            Text(point.duration, color = ink, style = style)
            for (channel in point.channels) {
                Text(channel.name, color = ink.copy(alpha = 0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.userText())
                Text(channel.duration, color = ink.copy(alpha = 0.8f), maxLines = 1, style = style)
            }
        },
        modifier,
    ) { measurables, constraints ->
        val between = 12.dp.roundToPx()
        val loose = Constraints(maxWidth = constraints.maxWidth)
        val heading = measurables.take(2).map { it.measure(loose) }
        val rows = measurables.drop(2).chunked(2) { (name, time) ->
            val duration = time.measure(loose)
            name.measure(Constraints(maxWidth = (constraints.maxWidth - duration.width - between).coerceIn(0, 180.dp.roundToPx()))) to duration
        }
        val width = maxOf(heading.maxOf { it.width }, rows.maxOfOrNull { (name, time) -> name.width + between + time.width } ?: 0)
        val gaps = if (rows.isEmpty()) 0 else 6.dp.roundToPx() + 2.dp.roundToPx() * (rows.size - 1)
        layout(width, heading.sumOf { it.height } + rows.sumOf { maxOf(it.first.height, it.second.height) } + gaps) {
            var y = 0
            for (line in heading) {
                line.placeRelative(0, y)
                y += line.height
            }
            rows.forEachIndexed { index, (name, time) ->
                y += if (index == 0) 6.dp.roundToPx() else 2.dp.roundToPx()
                name.placeRelative(0, y)
                time.placeRelative(width - time.width, y)
                y += maxOf(name.height, time.height)
            }
        }
    }
}
