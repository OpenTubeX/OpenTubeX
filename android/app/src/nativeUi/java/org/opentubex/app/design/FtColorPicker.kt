package org.opentubex.app.design

import android.content.ClipData
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.opentubex.app.core.t

/** A color that the picker offers to copy, such as another one of the same theme. */
class NamedColor(val label: String, val color: Color)

/** A field that shows a color with its code, and opens the picker. The parameters are those of [FtColorPicker]. */
@Composable
fun FtColorField(
    label: String,
    color: Color,
    onChange: (Color) -> Unit,
    modifier: Modifier = Modifier,
    allowsAlpha: Boolean = false,
    others: List<NamedColor> = emptyList(),
    blur: Int? = null,
    onBlurChange: (Int) -> Unit = {},
    onApply: () -> Unit = {},
    onReset: (() -> Unit)? = null,
) {
    var open by remember { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(colors.card, radius = 8.dp * roundness, pressedRadius = 4.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        modifier
            .fillMaxWidth()
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, role = Role.Button) { open = true }
            .heightIn(min = Otx.window.touchTarget)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        Arrangement.spacedBy(10.dp),
        Alignment.CenterVertically,
    ) {
        FtColorSwatch(color, Modifier.size(38.dp, 32.dp))
        Text(label, Modifier.weight(1f), style = Otx.type.body)
        Text(color.toHex(), color = colors.textTertiary, style = Otx.type.caption.copy(fontFamily = FontFamily.Monospace))
    }
    if (open) FtColorPicker(label, color, onChange, { open = false }, allowsAlpha, others, blur, onBlurChange, onApply, onReset)
}

/** A color, on a checkerboard that shows through if it is translucent. */
@Composable
fun FtColorSwatch(color: Color, modifier: Modifier = Modifier) {
    val shape = Otx.shapes.extraSmall
    Box(modifier.clip(shape).drawBehind { drawCheckerboard(); drawRect(color) }.border(lineWidth(1.dp), Otx.colors.border, shape))
}

/**
 * Picks a color. The new color shows at once through [onChange], and closing the
 * picker any other way than with its button returns to the one it opened with.
 *
 * @param blur the strength of a blur behind translucent colors, for custom themes, with [onBlurChange]
 * @param onApply the button closes the picker, so the color stays
 * @param onReset returns to what the picker opened with, for values that only look like [color]. Otherwise [onChange] gets that color again.
 */
@Composable
fun FtColorPicker(
    title: String,
    color: Color,
    onChange: (Color) -> Unit,
    onClosed: () -> Unit,
    allowsAlpha: Boolean = false,
    others: List<NamedColor> = emptyList(),
    blur: Int? = null,
    onBlurChange: (Int) -> Unit = {},
    onApply: () -> Unit = {},
    onReset: (() -> Unit)? = null,
) {
    val original = remember { color }
    val originalBlur = remember { blur }
    var picked by remember { mutableStateOf(Hsv.of(if (allowsAlpha) color else color.copy(alpha = 1f))) }
    var isPicked by remember { mutableStateOf(false) }
    var applied by remember { mutableStateOf(false) }
    val change by rememberUpdatedState(onChange)
    fun pick(next: Hsv) {
        picked = next
        isPicked = true
        change(next.toColor())
    }
    fun reset() {
        pick(Hsv.of(original, picked.hue))
        onReset?.invoke()
        isPicked = false
        originalBlur?.let(onBlurChange)
    }
    val changed = isPicked || blur != originalBlur

    // Without a scrim, as the interface behind it shows the color.
    FtDialogWindow({ if (!applied && changed) reset(); onClosed() }, DialogLook.Bare) { close, motion ->
        val shape = Otx.shapes.large
        Column(
            motion
                .padding(12.dp)
                .widthIn(max = 320.dp)
                .elevation(Elevation.ColorPicker, shape)
                .clip(shape)
                .raisedCardBackground(shape)
                .border(lineWidth(1.dp), Otx.colors.border, shape)
                // Only taps beside the picker close it.
                .pointerInput(Unit) { detectTapGestures { } }
                .padding(14.dp),
            Arrangement.spacedBy(12.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f).semantics { heading() }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.rowTitle)
                FtIconButton("arrow-rotate-left", t("Color Picker.Reset Color"), ::reset, enabled = changed)
                FtIconButton("check", t("Color Picker.Apply Color"), { applied = true; onApply(); close() })
            }
            Column(Modifier.weight(1f, fill = false).scrollsWithBar(), Arrangement.spacedBy(12.dp)) {
                SaturationField(picked, ::pick)
                PickerSlider(t("Color Picker.Hue"), null, picked.hue / 359, { pick(picked.copy(hue = it * 359)) }) { HUES }
                if (allowsAlpha) {
                    val opaque = picked.copy(alpha = 1f).toColor()
                    PickerSlider(
                        t("Color Picker.Opacity"), "${(picked.alpha * 100).roundToInt()}%", picked.alpha, { pick(picked.copy(alpha = it)) }, checkered = true,
                    ) {
                        listOf(opaque.copy(alpha = 0f), opaque)
                    }
                }
                if (blur != null) {
                    val track = Otx.colors.subtleSurface
                    PickerSlider(
                        t("Color Picker.Backdrop Blur"), "$blur px", blur / 40f, { onBlurChange((it * 40).roundToInt()) }, enabled = picked.alpha < 1f,
                    ) { listOf(track, track) }
                }
                HexField(picked, allowsAlpha) { pick(Hsv.of(it, picked.hue)) }
                if (others.isNotEmpty()) ColorSources(others) { pick(Hsv.of(if (allowsAlpha) it else it.copy(alpha = 1f), picked.hue)) }
            }
        }
    }
}

private val HUES = listOf(Color.Red, Color.Yellow, Color.Green, Color.Cyan, Color.Blue, Color.Magenta, Color.Red)

@Composable
private fun SaturationField(color: Hsv, onPick: (Hsv) -> Unit) {
    val current by rememberUpdatedState(color)
    val pick by rememberUpdatedState(onPick)
    val interactions = remember { MutableInteractionSource() }
    val radius = 8.dp * Otx.shapes.roundness
    val label = t("Color Picker.Saturation and Brightness")
    Box(
        Modifier
            .fillMaxWidth()
            .height(150.dp)
            .semantics {
                contentDescription = label
                stateDescription = "${(color.saturation * 100).roundToInt()}%, ${(color.value * 100).roundToInt()}%"
            }
            .onKeyEvent { event ->
                val step = if (event.isShiftPressed) 0.1f else 0.01f
                val next = when (event.key) {
                    Key.DirectionLeft -> current.copy(saturation = (current.saturation - step).coerceIn(0f, 1f))
                    Key.DirectionRight -> current.copy(saturation = (current.saturation + step).coerceIn(0f, 1f))
                    Key.DirectionUp -> current.copy(value = (current.value + step).coerceIn(0f, 1f))
                    Key.DirectionDown -> current.copy(value = (current.value - step).coerceIn(0f, 1f))
                    else -> return@onKeyEvent false
                }
                // At its ends, the keys move on to the next control.
                if (next == current) return@onKeyEvent false
                if (event.type == KeyEventType.KeyDown) pick(next)
                true
            }
            .focusRing(interactions, radius)
            .focusable(interactionSource = interactions)
            .pointerInput(Unit) {
                fun at(position: Offset) = pick(
                    current.copy(saturation = (position.x / size.width).coerceIn(0f, 1f), value = 1 - (position.y / size.height).coerceIn(0f, 1f)),
                )
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    at(down.position)
                    drag(down.id) { it.consume(); at(it.position) }
                }
            }
            .drawBehind {
                val corner = CornerRadius(radius.toPx())
                drawRoundRect(Hsv(color.hue, 1f, 1f).toColor(), cornerRadius = corner)
                drawRoundRect(Brush.horizontalGradient(listOf(Color.White, Color.White.copy(alpha = 0f))), cornerRadius = corner)
                drawRoundRect(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0f), Color.Black)), cornerRadius = corner)
                drawThumb(Offset(size.width * color.saturation, size.height * (1 - color.value)), 7.dp)
            },
    )
}

@Composable
private fun PickerSlider(
    label: String,
    value: String?,
    fraction: Float,
    onPick: (Float) -> Unit,
    enabled: Boolean = true,
    checkered: Boolean = false,
    colors: () -> List<Color>,
) = Column {
    Row {
        Text(label, Modifier.weight(1f), style = Otx.type.supporting)
        if (value != null) Text(value, style = Otx.type.supporting.tabular())
    }
    val pick by rememberUpdatedState(onPick)
    val current by rememberUpdatedState(fraction)
    val interactions = remember { MutableInteractionSource() }
    Box(
        Modifier
            .fillMaxWidth()
            .height(36.dp)
            .semantics {
                contentDescription = label
                if (value != null) stateDescription = value
                progressBarRangeInfo = ProgressBarRangeInfo(fraction.coerceIn(0f, 1f), 0f..1f)
                if (enabled) {
                    setProgress { target ->
                        pick(target.coerceIn(0f, 1f))
                        true
                    }
                } else {
                    disabled()
                }
            }
            .onKeyEvent { event ->
                val step = when (event.key) {
                    Key.DirectionLeft -> -0.01f
                    Key.DirectionRight -> 0.01f
                    else -> return@onKeyEvent false
                }
                if (enabled && event.type == KeyEventType.KeyDown) pick((current + step).coerceIn(0f, 1f))
                enabled
            }
            .focusRing(interactions)
            .focusable(enabled, interactions)
            .pointerInput(enabled) {
                if (!enabled) return@pointerInput
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    pick((down.position.x / size.width).coerceIn(0f, 1f))
                    drag(down.id) { it.consume(); pick((it.position.x / size.width).coerceIn(0f, 1f)) }
                }
            }
            .drawBehind {
                val height = 10.dp.toPx()
                val top = (size.height - height) / 2
                val corner = CornerRadius(height / 2)
                val alpha = if (enabled) 1f else 0.5f
                if (checkered) drawCheckerboard(Offset(0f, top), Size(size.width, height))
                drawRoundRect(Brush.horizontalGradient(colors()), Offset(0f, top), Size(size.width, height), corner, alpha)
                drawThumb(Offset(7.dp.toPx() + (size.width - 14.dp.toPx()) * fraction, size.height / 2), 8.dp)
            },
    )
}

private fun DrawScope.drawThumb(center: Offset, radius: Dp) {
    drawCircle(Color.Black, radius.toPx(), center, style = Stroke(1.dp.toPx()))
    drawCircle(Color.White, radius.toPx() - 1.5.dp.toPx(), center, style = Stroke(2.dp.toPx()))
}

private fun DrawScope.drawCheckerboard(topLeft: Offset = Offset.Zero, area: Size = size) {
    val cell = 6.dp.toPx()
    drawRect(Color.White, topLeft, area)
    var row = 0
    while (row * cell < area.height) {
        var column = row % 2
        while (column * cell < area.width) {
            val x = column * cell
            val y = row * cell
            drawRect(Color(0xFFBBBBBB), topLeft + Offset(x, y), Size(minOf(cell, area.width - x), minOf(cell, area.height - y)))
            column += 2
        }
        row++
    }
}

@Composable
private fun HexField(color: Hsv, allowsAlpha: Boolean, onPick: (Color) -> Unit) {
    val shown = color.toColor().toHex()
    var text by remember(shown) { mutableStateOf(shown) }
    var copies by remember { mutableIntStateOf(0) }
    var copied by remember { mutableStateOf(false) }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val label = t("Color Picker.Hex Color")
    LaunchedEffect(copies) {
        if (copies == 0) return@LaunchedEffect
        copied = true
        delay(2000)
        copied = false
    }
    val parsed = parseHexColor(text)
    FtTextField(
        text,
        {
            text = it
            // Six digits are a color. Three could be the start of six, so they wait for the action key.
            if (it.trim().removePrefix("#").length >= 6) parseHexColor(it)?.let { next -> onPick(if (allowsAlpha) next else next.copy(alpha = 1f)) }
        },
        label,
        supportingText = if (parsed == null && text != shown) t("Color Picker.Invalid Color") else null,
        isError = parsed == null,
        selectsOnFocus = true,
        maxLength = if (allowsAlpha) 9 else 7,
        keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii),
        onSubmit = { parsed?.let { onPick(if (allowsAlpha) it else it.copy(alpha = 1f)) } ?: run { text = shown } },
        action = FieldAction(if (copied) "check" else "copy", t(if (copied) "Color Picker.Color Copied" else "Color Picker.Copy Color")) {
            scope.launch {
                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(label, shown)))
                copies++
            }
        },
    )
}

@Composable
private fun ColorSources(others: List<NamedColor>, onPick: (Color) -> Unit) {
    var open by remember { mutableStateOf(false) }
    FtButton(t("Color Picker.Copy From Another Color"), { open = !open }, Modifier.fillMaxWidth(), icon = "copy", variant = ButtonVariant.Outlined)
    if (!open) return
    Column {
        for (other in others) {
            FtListRow(
                other.label, onClick = { open = false; onPick(other.color) }, supporting = other.color.toHex(),
                leading = { FtColorSwatch(other.color, Modifier.size(28.dp)) },
            )
        }
    }
}
