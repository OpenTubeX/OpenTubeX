package org.opentubex.app.design

import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t

enum class ButtonVariant { Filled, Tonal, Outlined, Text, Elevated }

/** Which of the theme's colors a control takes. */
enum class Tone { Primary, Accent, Destructive }

enum class ButtonSize(internal val height: Dp, internal val padding: Dp, internal val gap: Dp, internal val text: Float, internal val line: Float) {
    /** For labels that share a narrow row. */
    Tight(48.dp, 6.dp, 4.dp, 14f, 20f),
    Snug(48.dp, 10.dp, 6.dp, 14f, 20f),
    ExtraSmall(48.dp, 12.dp, 8.dp, 14f, 20f),
    Small(48.dp, 16.dp, 8.dp, 14f, 20f),
    Medium(56.dp, 24.dp, 8.dp, 16f, 20f),
    Large(96.dp, 48.dp, 12.dp, 24f, 32f),
    ExtraLarge(136.dp, 64.dp, 16.dp, 32f, 40f),
    /** Beside the message of a toast. */
    Toast(48.dp, 10.dp, 8.dp, 14f, 20f),
}

/** The colors of a button that belongs to something with a color of its own, such as a service. */
@Immutable
class ButtonColor(val container: Color, val content: Color, val border: Color = content)

/**
 * A button with a label. Actions need an [icon] beside it.
 *
 * @param selected for a button that keeps a state, whether it is on
 * @param square starts as a rounded square instead of a pill. A selected button swaps the two.
 */
@Composable
fun FtButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: String? = null,
    variant: ButtonVariant = ButtonVariant.Tonal,
    tone: Tone = Tone.Accent,
    size: ButtonSize = ButtonSize.Small,
    selected: Boolean? = null,
    square: Boolean = false,
    enabled: Boolean = true,
    color: ButtonColor? = null,
    onLongClick: (() -> Unit)? = null,
) = FtButton(onClick, modifier, variant, tone, size, selected, square, enabled, color, onLongClick) {
    if (icon != null) FtButtonIcon(icon)
    // A long label in a narrow place wraps before it is cut off.
    Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
}

/** A button with content of its own, which gets the button's text style and color. */
@Composable
fun FtButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: ButtonVariant = ButtonVariant.Tonal,
    tone: Tone = Tone.Accent,
    size: ButtonSize = ButtonSize.Small,
    selected: Boolean? = null,
    square: Boolean = false,
    enabled: Boolean = true,
    color: ButtonColor? = null,
    onLongClick: (() -> Unit)? = null,
    content: @Composable RowScope.() -> Unit,
) {
    val interactions = remember { MutableInteractionSource() }
    val shapes = Otx.shapes
    val pill = size.height / 2 * shapes.roundness
    val radius = if (square == (selected == true)) pill else 12.dp * shapes.roundness
    val look = buttonLook(variant, tone, selected == true, color)
    val style = look.style.copy(radius = radius, pressedRadius = 8.dp * shapes.roundness)
    val typography = Otx.type
    val text = remember(typography, size) { typography.label.copy(fontSize = size.text.sp, lineHeight = size.line.sp, fontWeight = FontWeight.Medium) }
    val shape = shapes.corner(size.height / 2)
    val haptics = rememberHaptics()
    val click = if (onLongClick == null) {
        Modifier.clickable(interactions, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
    } else {
        Modifier.combinedClickable(
            interactions, indication = null, enabled = enabled, role = Role.Button,
            onLongClickLabel = t("Video.More Options"), onLongClick = { haptics.tap(); onLongClick() }, hapticFeedbackEnabled = false, onClick = onClick,
        )
    }
    CompositionLocalProvider(LocalContentColor provides look.content, LocalButtonIconColor provides look.icon) {
        ProvideTextStyle(text) {
            Row(
                modifier
                    .buttonGroupItem(interactions)
                    .defaultMinSize(64.dp, size.height)
                    .alpha(if (enabled) 1f else 0.38f)
                    .then(
                        if (variant == ButtonVariant.Elevated) {
                            Modifier.elevation(Elevation.Button, shape)
                        } else {
                            Modifier
                        },
                    )
                    .pressSurface(interactions, style, state = selected)
                    .then(click)
                    .then(if (selected == null) Modifier else Modifier.semantics { this.selected = selected })
                    .shrinkingPadding(size.padding + BORDER)
                    .padding(vertical = if (size <= ButtonSize.ExtraSmall) 4.dp else 8.dp),
                Arrangement.spacedBy(size.gap, Alignment.CenterHorizontally),
                Alignment.CenterVertically,
                content,
            )
        }
    }
}

/** Buttons keep the room of an outline, also those without one. */
private val BORDER = 1.dp

/** Padding that gives way first when a button of a group narrows, so that its label stays whole. */
private fun Modifier.shrinkingPadding(padding: Dp) = layout { measurable, constraints ->
    val full = padding.roundToPx()
    val least = (padding - 4.dp).roundToPx()
    val content = measurable.measure(constraints.offset(horizontal = -2 * least).copy(minWidth = 0))
    val width = constraints.constrainWidth(content.width + 2 * full)
    layout(width, content.height) { content.placeRelative((width - content.width) / 2, 0) }
}

/** An icon as large as the button's text needs it. */
@Composable
fun FtButtonIcon(name: String, contentDescription: String? = null, modifier: Modifier = Modifier) {
    val size = iconSizeFor(LocalTextStyle.current.fontSize)
    val tint = LocalButtonIconColor.current
    FtIcon(name, contentDescription, modifier.size(size), if (tint == Color.Unspecified) LocalContentColor.current else tint)
}

private val LocalButtonIconColor = compositionLocalOf { Color.Unspecified }

private class ButtonLook(val style: PressStyle, val content: Color, val icon: Color = Color.Unspecified)

@Composable
private fun buttonLook(variant: ButtonVariant, tone: Tone, selected: Boolean, custom: ButtonColor?): ButtonLook {
    // A label on an accent fill needs the colors made for that.
    val fills = variant == ButtonVariant.Filled && !selected
    val colors = if (fills) LocalOtxPalette.current.controlFill else Otx.colors
    return remember(colors, variant, tone, selected, custom) { colors.buttonLook(variant, tone, selected, custom) }
}

private fun OtxColors.buttonLook(variant: ButtonVariant, tone: Tone, selected: Boolean, custom: ButtonColor?): ButtonLook {
    val suffix = when (tone) {
        Tone.Primary -> "primary"
        Tone.Accent -> "secondary"
        Tone.Destructive -> "destructive"
    }
    if (selected) {
        val container = custom?.let { it.container.asTint(0.24f, card) } ?: token("button-selected-$suffix", this.selected)
        // A softer tint instead of a layer in the label's color, which would cost contrast
        val touched = custom?.let { it.container.asTint(0.2f, card) } ?: token("selected-container-hover-color", container)
        return ButtonLook(ringed(PressStyle(container, touched, touched), text), text)
    }
    if (variant == ButtonVariant.Filled) {
        if (custom != null) {
            val style = PressStyle(custom.container, layer(custom.container, custom.content, 0.08f), layer(custom.container, custom.content, 0.12f))
            return ButtonLook(ringed(style.copy(ripples = true), custom.content), custom.content)
        }
        val (fill, hovered, pressed) = when (tone) {
            Tone.Primary -> Triple(primary, "primary-color-hover", "primary-color-active")
            Tone.Accent -> Triple(accent, "accent-color-hover", "accent-color-active")
            Tone.Destructive -> Triple(destructive, "destructive-hover-color", "destructive-active-color")
        }
        val content = when (tone) {
            Tone.Primary -> onPrimary
            Tone.Accent -> onAccent
            Tone.Destructive -> onDestructive
        }
        // They may be translucent in custom themes, which would leave the label on what is behind the button.
        val style = PressStyle(fill, token(hovered, fill).copy(alpha = 1f), token(pressed, fill).copy(alpha = 1f), ripples = true)
        return ButtonLook(ringed(style, content), content)
    }
    val destructive = tone == Tone.Destructive
    val label = when {
        destructive -> token("button-destructive-label", errorText)
        variant == ButtonVariant.Tonal -> token("button-tonal-label", text)
        variant == ButtonVariant.Elevated -> token("button-elevated-label", text)
        else -> custom?.content ?: token("button-outlined-label", text)
    }
    val container = when (variant) {
        ButtonVariant.Tonal -> custom?.let { it.container.asTint(0.16f, card) } ?: token("button-tonal-$suffix", cardInset)
        ButtonVariant.Elevated -> token("button-elevated", card)
        else -> Color.Transparent
    }
    val hovered = layer(container, label, 0.08f)
    // On a tint, a stronger layer would cost the label contrast. The shape and ripple show the press.
    val pressed = if (variant == ButtonVariant.Tonal) hovered else layer(container, label, 0.12f)
    val style = PressStyle(container, hovered, pressed, border = if (variant == ButtonVariant.Outlined) custom?.border ?: textSecondary else Color.Transparent, ripples = true)
    return ButtonLook(ringed(style, label), label, if (destructive) token("button-destructive-icon", label) else Color.Unspecified)
}

private fun layer(container: Color, content: Color, alpha: Float) = PressStyle.stateLayer(container, content, alpha)

private fun OtxColors.ringed(style: PressStyle, content: Color) = style.copy(focus = content, focusContrast = Color.Transparent)

