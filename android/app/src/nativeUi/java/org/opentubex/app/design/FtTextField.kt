package org.opentubex.app.design

import android.content.res.Configuration
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import java.math.BigDecimal
import kotlin.math.ceil
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.opentubex.app.core.t

enum class FieldVariant {
    /** In an outline that the label interrupts. */
    Outlined,
    /** On a fill with a line below, into which the label moves up. */
    Filled,
    /** The shape of search fields, which only have a placeholder. */
    Rounded,
}

/** The button at the end of a field, such as the one that searches. */
@Immutable
class FieldAction(val icon: String, val label: String, val enabled: Boolean = true, val onClick: () -> Unit)

/**
 * A field for text.
 *
 * @param label what the field is for. A rounded field shows its placeholder instead, or the label without one.
 * @param password hides the text until the button at its end is pressed
 * @param clearable offers to empty the field, as search fields do
 * @param onSubmit for the action key of the keyboard
 * @param onStepped after the buttons of a number changed it, which leave the focus where it is
 * @param selectsOnFocus selects all text when the field gets the focus, for values that are replaced as a whole
 */
@Composable
fun FtTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    variant: FieldVariant = FieldVariant.Outlined,
    placeholder: String? = null,
    icon: String? = null,
    supportingText: String? = null,
    isError: Boolean = false,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    password: Boolean = false,
    clearable: Boolean = false,
    action: FieldAction? = null,
    onSubmit: (() -> Unit)? = null,
    onStepped: () -> Unit = {},
    selectsOnFocus: Boolean = false,
    minLines: Int = 1,
    maxLength: Int = Int.MAX_VALUE,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    focusRequester: FocusRequester? = null,
    interactions: MutableInteractionSource = remember { MutableInteractionSource() },
) {
    // The field keeps the cursor and selection. The caller only has to know the text.
    var field by remember { mutableStateOf(TextFieldValue(value, TextRange(if (enabled) value.length else 0))) }
    if (field.text != value) {
        // A field that can't be changed shows the start of a long text.
        val isAtEnd = enabled && field.selection.end == field.text.length
        field = field.copy(value, TextRange(if (isAtEnd) value.length else field.selection.end.coerceAtMost(value.length)))
    }
    var revealed by remember(password, enabled) { mutableStateOf(false) }
    val focused by interactions.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused && selectsOnFocus) field = field.copy(selection = TextRange(0, field.text.length)) }

    val colors = Otx.colors
    val multiline = minLines > 1
    val name = if (variant == FieldVariant.Rounded && placeholder != null) placeholder else label
    val hint = if (variant == FieldVariant.Rounded) placeholder ?: label else placeholder
    val isAtEnd = { direction: FocusDirection -> !multiline || field.isAtEnd(direction) }
    val input: @Composable (Modifier) -> Unit = { inputModifier -> KeyboardOnCenterKey(focused, isAtEnd) { keys ->
        BasicTextField(
            field,
            { next ->
                val text = if (multiline) next.text else next.text.replace("\n", "")
                if (text.length <= maxLength || text.length < field.text.length) {
                    val changed = text != field.text
                    field = next.copy(text)
                    if (changed) onValueChange(text)
                }
            },
            inputModifier
                .then(keys)
                .then(if (focusRequester == null) Modifier else Modifier.focusRequester(focusRequester))
                .semantics {
                    contentDescription = name
                    if (isError && supportingText != null) error(supportingText)
                },
            enabled,
            readOnly,
            Otx.type.field.copy(color = colors.text),
            keyboardOptions.forField(password, onSubmit != null),
            if (onSubmit == null) KeyboardActions.Default else KeyboardActions { onSubmit() },
            singleLine = !multiline,
            minLines = minLines,
            visualTransformation = if (password && !revealed) PasswordVisualTransformation() else VisualTransformation.None,
            interactionSource = interactions,
            cursorBrush = SolidColor(colors.primary),
        ) { innerTextField ->
            Box(contentAlignment = if (multiline) Alignment.TopStart else Alignment.CenterStart) {
                if (field.text.isEmpty() && hint != null && (variant != FieldVariant.Filled || focused)) {
                    Text(hint, color = colors.token("input-placeholder", colors.textTertiary), maxLines = if (multiline) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis, style = Otx.type.field)
                }
                innerTextField()
            }
        }
    } }
    val end: @Composable () -> Unit = {
        if (clearable && field.text.isNotEmpty() && enabled) {
            FtIconButton(
                "xmark", t("Search Bar.Clear Input"), { onValueChange("") }, if (action == null) Modifier.padding(end = 6.dp) else Modifier,
                size = 32.dp, iconSize = 21.dp, tint = colors.textSecondary.copy(alpha = colors.textSecondary.alpha * 0.7f),
            )
        }
        if (!readOnly) NumberSteps(field.text, keyboardOptions.keyboardType, enabled, onValueChange, onStepped)
        if (password) {
            FtIconButton(
                if (revealed) "eye-slash" else "eye", t(if (revealed) "Form Inputs.Hide Password" else "Form Inputs.Show Password"),
                { revealed = !revealed }, iconSize = 28.8.dp, enabled = enabled,
            )
        }
        if (action != null) {
            FtIconButton(action.icon, action.label, action.onClick, Modifier, iconSize = 19.dp, enabled = enabled && action.enabled)
        }
    }

    Column(modifier) {
        when (variant) {
            FieldVariant.Outlined -> OutlinedFrame(label, icon, focused, isError, enabled) {
                FieldRow(input, end, enabled, multiline)
            }
            FieldVariant.Filled -> FilledFrame(label, icon, focused, isError, enabled, floats = focused || field.text.isNotEmpty()) {
                FieldRow(input, end, enabled, multiline, Modifier.padding(top = 16.dp))
            }
            FieldVariant.Rounded -> RoundedFrame(icon, focused, isError, enabled) {
                FieldRow(input, end, enabled, multiline, start = if (icon == null) 16.dp else 4.6.dp)
            }
        }
        if (supportingText != null) {
            Text(
                supportingText, Modifier.padding(start = 16.dp, top = 4.dp, end = 16.dp),
                if (isError) colors.token("red-500", colors.destructive) else colors.textSecondary, style = Otx.type.caption,
            )
        }
    }
}

/** What the buttons of a number take of its field. Touch screens show a number keypad, so there they would only take space. */
@Composable
internal fun numberStepsWidth(): Dp = if (LocalConfiguration.current.touchscreen == Configuration.TOUCHSCREEN_NOTOUCH) STEP_WIDTH * 2 else 0.dp

/** Steps a number while held. */
@Composable
private fun NumberSteps(value: String, type: KeyboardType, enabled: Boolean, onChange: (String) -> Unit, onStepped: () -> Unit) {
    if (numberStepsWidth() == 0.dp) return
    // Whole numbers count things, others are playback speeds.
    val step = if (type == KeyboardType.Number) BigDecimal.ONE else if (type == KeyboardType.Decimal) BigDecimal("0.01") else return
    val current by rememberUpdatedState(value)
    val change by rememberUpdatedState(onChange)
    val finish by rememberUpdatedState(onStepped)
    val number = value.toBigDecimalOrNull() ?: BigDecimal.ZERO
    for (sign in listOf(-1, 1)) {
        val canStep = enabled && (sign > 0 || number > step)
        Box(
            // Keys change the value in the field itself.
            Modifier.size(STEP_WIDTH).alpha(if (canStep) 1f else 0.38f).clearAndSetSemantics { }.pointerInput(sign, canStep) {
                if (!canStep) return@pointerInput
                detectTapGestures(onPress = {
                    coroutineScope {
                        val repeats = launch {
                            var pause = STEP_DELAY_MS
                            while (true) {
                                val next = (current.toBigDecimalOrNull() ?: BigDecimal.ZERO) + step * sign.toBigDecimal()
                                change(next.max(step).stripTrailingZeros().toPlainString())
                                delay(pause)
                                pause = STEP_INTERVAL_MS
                            }
                        }
                        tryAwaitRelease()
                        repeats.cancel()
                        finish()
                    }
                })
            },
            Alignment.Center,
        ) { FtIcon(if (sign < 0) "minus" else "plus", null, Modifier.size(20.dp), Otx.colors.textSecondary) }
    }
}

private val STEP_WIDTH = 40.dp
private const val STEP_DELAY_MS = 400L
private const val STEP_INTERVAL_MS = 60L

private fun KeyboardOptions.forField(password: Boolean, submits: Boolean) = copy(
    keyboardType = if (password && keyboardType == KeyboardType.Unspecified) KeyboardType.Password else keyboardType,
    autoCorrectEnabled = if (password) false else autoCorrectEnabled,
    imeAction = if (submits && imeAction == ImeAction.Unspecified) ImeAction.Done else imeAction,
)

@Composable
private fun FieldRow(
    input: @Composable (Modifier) -> Unit,
    end: @Composable () -> Unit,
    enabled: Boolean,
    multiline: Boolean,
    modifier: Modifier = Modifier,
    start: Dp = 16.dp,
) = Row(Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.38f), verticalAlignment = if (multiline) Alignment.Top else Alignment.CenterVertically) {
    input(modifier.weight(1f).padding(start = start, top = if (multiline) 16.dp else 0.dp, end = 12.dp, bottom = if (multiline) 16.dp else 0.dp))
    end()
}

@Composable
private fun RoundedFrame(icon: String?, focused: Boolean, isError: Boolean, enabled: Boolean, content: @Composable () -> Unit) {
    val colors = Otx.colors
    val radius = 28.dp * Otx.shapes.roundness
    val line = when {
        isError -> colors.token("red-500", colors.destructive)
        focused -> colors.primary
        else -> colors.token("input-border-color", Color.Transparent)
    }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = fieldHeight())
            .drawBehind {
                val corner = CornerRadius(radius.toPx().coerceAtMost(size.height / 2))
                drawRoundRect(colors.searchBar, cornerRadius = corner)
                drawInnerStroke(line, 0f, ceil((if (focused) 2.dp else 1.dp).toPx()), Offset.Zero, size, corner)
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) FtIcon(icon, null, Modifier.padding(start = 14.6.dp).size(16.8.dp).alpha(if (enabled) 1f else 0.38f), colors.textSecondary)
        content()
    }
}

@Composable
private fun FilledFrame(
    label: String,
    icon: String?,
    focused: Boolean,
    isError: Boolean,
    enabled: Boolean,
    floats: Boolean,
    content: @Composable () -> Unit,
) {
    val colors = Otx.colors
    val error = colors.token("red-500", colors.destructive)
    val line = if (isError) error else if (focused) colors.primary else colors.textSecondary
    val fill = colors.token("input-filled", colors.searchBar)
    val radius = 4.dp * Otx.shapes.roundness
    val position by animateFloatAsState(if (floats) 1f else 0f, OtxMotion.fastSpatial())
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Box(
        Modifier
            .fillMaxWidth()
            .heightIn(min = fieldHeight())
            .drawBehind {
                val corner = radius.toPx()
                // Only the upper corners are round.
                drawRoundRect(fill, cornerRadius = CornerRadius(corner))
                drawRect(fill, Offset(0f, size.height - corner), Size(size.width, corner))
                val width = (if (focused) 3.dp else 1.dp).toPx()
                drawRect(line, Offset(0f, size.height - width), Size(size.width, width))
            },
        Alignment.CenterStart,
    ) {
        content()
        Row(
            Modifier
                .padding(horizontal = 16.dp)
                .offset { IntOffset(0, (-14.dp.toPx() * position).toInt()) }
                .graphicsLayer {
                    val scale = 1f - 0.25f * position
                    scaleX = scale
                    scaleY = scale
                    transformOrigin = TransformOrigin(if (rtl) 1f else 0f, 0.5f)
                }
                .alpha(if (enabled) 1f else 0.38f),
            Arrangement.spacedBy(6.dp),
            Alignment.CenterVertically,
        ) {
            val color = if (isError) error else if (focused) colors.primary else colors.textSecondary
            if (icon != null) FtIcon(icon, null, Modifier.size(16.8.dp), color)
            Text(label, Modifier.clearAndSetSemantics { }, color, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.field)
        }
    }
}
