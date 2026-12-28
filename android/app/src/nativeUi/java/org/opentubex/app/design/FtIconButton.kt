package org.opentubex.app.design

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t

enum class IconButtonVariant {
    /** Only the icon, until it is touched. */
    Plain,
    /** On a neutral fill. */
    Base,
    Primary,
    Accent,
    Destructive,
    /** The icon in the color of favorites. */
    Favorite,
}

/**
 * A round button with only an icon. [label] names it for screen readers and shows
 * while a mouse rests on it.
 *
 * @param size of the shape. The area that reacts to touch is never smaller than 48 dp.
 * @param selected whether it is on, for a button that keeps a state or has a menu open
 */
@Composable
fun FtIconButton(
    icon: String,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: IconButtonVariant = IconButtonVariant.Plain,
    size: Dp = 40.dp,
    iconSize: Dp = 24.dp,
    selected: Boolean? = null,
    enabled: Boolean = true,
    spins: Boolean = false,
    tint: Color = Color.Unspecified,
    onLongClick: (() -> Unit)? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    val haptics = rememberHaptics()
    val colors = Otx.colors
    val shapes = Otx.shapes
    val style = remember(colors, shapes, variant, selected, size) { colors.iconButtonStyle(variant, selected == true, size, shapes.roundness) }
    val content = when {
        tint != Color.Unspecified -> tint
        variant == IconButtonVariant.Favorite -> colors.favorite
        variant == IconButtonVariant.Plain -> if (selected == true) colors.onActive else LocalContentColor.current
        else -> colors.text
    }
    Box(
        modifier
            .minimumInteractiveComponentSize()
            .size(size)
            .alpha(if (enabled) 1f else 0.5f)
            .pressSurface(interactions, style, state = selected)
            .combinedClickable(
                interactions, indication = null, enabled = enabled, role = Role.Button,
                onLongClickLabel = onLongClick?.let { t("Video.More Options") }, onLongClick = onLongClick?.let { { haptics.tap(); it() } }, hapticFeedbackEnabled = false, onClick = onClick,
            )
            .semantics {
                contentDescription = label
                if (selected != null) this.selected = selected
            },
        Alignment.Center,
    ) {
        if (spins) FtSpinningIcon(icon, null, Modifier.size(iconSize), content) else FtIcon(icon, null, Modifier.size(iconSize), content)
        HoverTooltip(label, interactions)
    }
}

private fun OtxColors.iconButtonStyle(variant: IconButtonVariant, selected: Boolean, size: Dp, roundness: Float): PressStyle {
    val shape = PressStyle(
        Color.Transparent,
        // A circle at every roundness
        radius = size / 2, pressedRadius = 12.dp * roundness,
        focus = primary, focusContrast = focusContrast,
    )
    val rest = when (variant) {
        IconButtonVariant.Plain, IconButtonVariant.Favorite -> {
            val touched = if (selected) active else pressed
            return shape.copy(container = if (selected) active else Color.Transparent, hovered = touched, pressed = touched)
        }
        IconButtonVariant.Base -> token("icon-button-base", cardInset)
        IconButtonVariant.Primary -> token("icon-button-primary", cardInset)
        IconButtonVariant.Accent -> token("icon-button-secondary", cardInset)
        IconButtonVariant.Destructive -> token("icon-button-destructive", cardInset)
    }
    // It takes the shape and tint that a selected button has.
    if (selected && variant == IconButtonVariant.Accent) {
        return shape.copy(container = token("button-selected-secondary", active), hovered = token("selected-container-hover-color", active), pressed = token("selected-container-hover-color", active), radius = 12.dp * roundness)
    }
    val held = PressStyle.stateLayer(rest, text, 0.12f)
    return shape.copy(container = if (selected) held else rest, hovered = if (selected) held else PressStyle.stateLayer(rest, text, 0.08f), pressed = held)
}
