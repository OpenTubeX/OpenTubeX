package org.opentubex.app.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import org.opentubex.app.core.t

/**
 * A slider with its label and value. The value changes while it is dragged with
 * [onPreview], and [onChange] gets the one it is let go at. A touch alone does
 * not move it, so scrolling a page over it is safe.
 *
 * @param format makes the text of a value, such as with its unit or `Off` for the least one
 * @param showsLabel puts the label and value above, and otherwise only the value beside the track
 * @param showsValue false for the track alone, where the value already shows elsewhere
 * @param labelGap is between the label and the room of the track that takes touches
 * @param after follows the label
 */
@Composable
fun FtSlider(
    label: String,
    value: Float,
    onChange: (Float) -> Unit,
    range: ClosedFloatingPointRange<Float>,
    step: Float,
    modifier: Modifier = Modifier,
    onPreview: (Float) -> Unit = {},
    format: (Float) -> String = { formatStep(it, step) },
    showsLabel: Boolean = true,
    enabled: Boolean = true,
    showsValue: Boolean = true,
    labelGap: Dp = 0.dp,
    after: (@Composable () -> Unit)? = null,
    /** Draws the slider in another style. The fraction runs from left to right. */
    drawTrack: (DrawScope.(fraction: Float) -> Unit)? = null,
) {
    // What is being picked, until the saved value follows.
    var picked by remember(value) { mutableStateOf<Float?>(null) }
    val shown = picked ?: value
    val text = format(shown)
    val interactions = remember { MutableInteractionSource() }
    val state by rememberUpdatedState(SliderState(range, step) { picked = it; onPreview(it) })
    val change by rememberUpdatedState(onChange)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl

    val track: @Composable (Modifier) -> Unit = { trackModifier ->
        val pressed by interactions.collectIsPressedAsState()
        SliderTrack(
            state.fractionOf(shown),
            pressed,
            drawTrack,
            trackModifier
                .height(48.dp)
                .focusRing(interactions)
                .onKeyEvent { event ->
                    val steps = when (event.key) {
                        Key.DirectionLeft -> if (rtl) 1 else -1
                        Key.DirectionRight -> if (rtl) -1 else 1
                        Key.PageDown -> -maxOf(1, state.steps / 10)
                        Key.PageUp -> maxOf(1, state.steps / 10)
                        Key.MoveHome -> -state.steps
                        Key.MoveEnd -> state.steps
                        else -> 0
                    }
                    if (!enabled || steps == 0) return@onKeyEvent false
                    if (event.type == KeyEventType.KeyDown) change(state.stepBy(shown, steps).also(state.preview))
                    true
                }
                .focusable(enabled, interactions)
                .semantics {
                    contentDescription = label
                    stateDescription = text
                    progressBarRangeInfo = ProgressBarRangeInfo(shown, range, state.steps - 1)
                    if (enabled) {
                        setProgress { target ->
                            change(state.snap(target).also(state.preview))
                            true
                        }
                    } else {
                        disabled()
                    }
                }
                .then(
                    if (enabled) {
                        Modifier.pointerInput(rtl) {
                            awaitEachGesture {
                                val down = awaitFirstDown()
                                val press = PressInteraction.Press(down.position)
                                interactions.tryEmit(press)
                                fun pick(x: Float): Float {
                                    val fraction = (x / size.width).coerceIn(0f, 1f)
                                    return state.at(if (rtl) 1 - fraction else fraction).also(state.preview)
                                }
                                var result: Float? = null
                                val drag = awaitHorizontalTouchSlopOrCancellation(down.id) { move, _ -> move.consume(); result = pick(move.position.x) }
                                if (drag != null) {
                                    horizontalDrag(drag.id) { move -> move.consume(); result = pick(move.position.x) }
                                } else {
                                    // Either let go without moving, which is a tap, or a scroll that something else took.
                                    val up = currentEvent.changes.firstOrNull { it.id == down.id && it.changedToUp() }
                                    if (up != null && abs(up.position.y - down.position.y) < viewConfiguration.touchSlop) {
                                        up.consume()
                                        result = pick(up.position.x)
                                    }
                                }
                                interactions.tryEmit(PressInteraction.Release(press))
                                result?.let(change)
                            }
                        }
                    } else {
                        Modifier
                    },
                ),
        )
    }

    if (!showsValue) return track(modifier.alpha(if (enabled) 1f else 0.38f))
    // Equal room for every value, so that nothing moves while it changes.
    val widest = remember(range, step, format) { listOf(range.start, range.endInclusive).map(format).maxBy(String::length) }
    if (showsLabel) {
        Column(modifier.widthIn(max = 390.dp).alpha(if (enabled) 1f else 0.38f), Arrangement.spacedBy(labelGap)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(t("Display Label", "label" to label, "value" to text), Modifier.weight(1f, fill = false), style = Otx.type.body.tabular())
                after?.invoke()
            }
            track(Modifier.fillMaxWidth())
        }
    } else {
        Row(modifier.alpha(if (enabled) 1f else 0.38f), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { track(Modifier.fillMaxWidth()) }
            // Short values keep the room of longer ones, so that the tracks of a list end at one line.
            Box(Modifier.widthIn(min = 35.dp)) {
                Text(widest, Modifier.alpha(0f).clearAndSetSemantics { }, maxLines = 1, style = Otx.type.body.tabular())
                Text(text, maxLines = 1, style = Otx.type.body.tabular())
            }
        }
    }
}

/** A slider for whole numbers, such as most settings are. */
@Composable
fun FtSlider(
    label: String,
    value: Int,
    onChange: (Int) -> Unit,
    range: IntRange,
    modifier: Modifier = Modifier,
    step: Int = 1,
    unit: String = "",
    onPreview: (Int) -> Unit = {},
    minLabel: String? = null,
    showsLabel: Boolean = true,
    enabled: Boolean = true,
) = FtSlider(
    label, value.toFloat(), { onChange(it.roundToInt()) }, range.first.toFloat()..range.last.toFloat(), step.toFloat(), modifier,
    { onPreview(it.roundToInt()) }, { if (minLabel != null && it.roundToInt() == range.first) minLabel else "${it.roundToInt()}$unit" }, showsLabel, enabled,
)

/** As many decimals as the step has. */
internal fun formatStep(value: Float, step: Float): String {
    val decimals = java.math.BigDecimal(step.toString()).stripTrailingZeros().scale().coerceAtLeast(0)
    return "%.${decimals}f".format(java.util.Locale.ROOT, value)
}

internal class SliderState(private val range: ClosedFloatingPointRange<Float>, private val step: Float, val preview: (Float) -> Unit) {
    private val length = range.endInclusive - range.start
    val steps = if (step > 0) (length / step).roundToInt().coerceAtLeast(1) else 1

    fun fractionOf(value: Float) = if (length > 0) ((value - range.start) / length).coerceIn(0f, 1f) else 0f
    fun at(fraction: Float) = snap(range.start + length * fraction)
    /** Rounded, as multiples such as 31 * 0.05 are a little off, which would show in a saved value. */
    fun snap(value: Float) = (((range.start + ((value - range.start) / step).roundToInt() * step) * 1000.0).roundToLong() / 1000.0).toFloat().coerceIn(range)
    fun stepBy(value: Float, count: Int) = snap(value + step * count)
}

/** The expressive slider of Material: a bar on both sides of an upright handle. */
@Composable
private fun SliderTrack(fraction: Float, pressed: Boolean, drawTrack: (DrawScope.(Float) -> Unit)?, modifier: Modifier) {
    if (drawTrack != null) return Box(modifier.drawBehind { drawTrack(fraction) })
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = colors.token("slider-track", colors.textTertiary)
    val press by animateFloatAsState(if (pressed) 1f else 0f, OtxMotion.fastEffects())
    val handle = lerp(colors.primary, colors.token("primary-color-active", colors.primary), press)
    val path = remember { Path() }
    Box(
        modifier.drawBehind {
            scale(if (layoutDirection == LayoutDirection.Rtl) -1f else 1f, 1f) {
                val handleWidth = 4.dp.toPx()
                val gap = 6.dp.toPx()
                val height = 16.dp.toPx()
                val top = (size.height - height) / 2
                val position = handleWidth / 2 + (size.width - handleWidth) * fraction
                val outer = CornerRadius(height / 2 * roundness.coerceAtMost(1f))
                val inner = CornerRadius(handleWidth / 2 * roundness)
                val activeEnd = position - handleWidth / 2 - gap
                val restStart = position + handleWidth / 2 + gap
                drawBar(path, colors.primary, Rect(0f, top, activeEnd, top + height), outer, inner)
                drawBar(path, rest, Rect(restStart, top, size.width, top + height), inner, outer)
                val dot = 2.dp.toPx()
                val dotCenter = size.width - height / 2
                if (dotCenter - dot > restStart) drawCircle(colors.primary, dot, Offset(dotCenter, size.height / 2))
                val handleHeight = 44.dp.toPx()
                drawRoundRect(handle, Offset(position - handleWidth / 2, (size.height - handleHeight) / 2), Size(handleWidth, handleHeight), inner)
            }
        },
    )
}

private fun DrawScope.drawBar(path: Path, color: Color, bounds: Rect, start: CornerRadius, end: CornerRadius) {
    if (bounds.width <= 0f) return
    path.rewind()
    path.addRoundRect(RoundRect(bounds, start, end, end, start))
    drawPath(path, color)
}
