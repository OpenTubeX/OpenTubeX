package org.opentubex.app.shell.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.HoverTooltip
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth

/** Names something for TalkBack that shows no text of its own. */
fun Modifier.labeled(label: String?): Modifier = if (label == null) this else semantics { contentDescription = label }

/** A corner size that follows the interface roundness setting. */
@Composable
fun roundness(): Float {
    val roundness by rememberSetting("uiRoundness", 100)
    return roundness.coerceIn(0, 200) / 100f
}

/** The fill of held surfaces and what lies on it, null for a surface that keeps its content's color. */
@Immutable
data class PressColors(val fill: Color, val content: Color? = null)

/** The press colors of a bar whose buttons differ from the neutral ones, such as the header's. */
val LocalPressColors = compositionLocalOf<PressColors?> { null }

/**
 * A surface that can be pressed: it fills with the theme's press color, and its
 * corners shrink while it is held, like every button of the app.
 *
 * @param radius the corners at rest; [pressedRadius] applies while pressed
 * @param ring what the focus ring follows instead, for a surface that is cut off by more than that at some corners
 */
@Composable
fun PressSurface(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
    longClickLabel: String? = null,
    label: String? = null,
    role: Role = Role.Button,
    enabled: Boolean = true,
    radius: Dp = 24.dp,
    pressedRadius: Dp = 12.dp,
    ring: Shape? = null,
    color: Color = Color.Transparent,
    pressedColor: Color = LocalPressColors.current?.fill ?: Otx.colors.pressed,
    contentColor: Color = LocalContentColor.current,
    pressedContentColor: Color = LocalPressColors.current?.content ?: contentColor,
    contentAlignment: Alignment = Alignment.Center,
    interaction: MutableInteractionSource = remember { MutableInteractionSource() },
    content: @Composable BoxScope.() -> Unit,
) {
    val pressed by interaction.collectIsPressedAsState()
    val focused by interaction.collectIsFocusedAsState()
    val scale = roundness()
    val corner by animateDpAsState((if (pressed) minOf(radius, pressedRadius) else radius) * scale, ShellMotion.fastSpatial(), label = "corner")
    val fill by animateColorAsState(if (pressed && enabled) pressedColor else color, ShellMotion.fastEffects(), label = "fill")
    val shape = RoundedCornerShape(corner.coerceAtLeast(0.dp))
    val haptics = rememberShellHaptics()
    Box(
        modifier
            .alpha(if (enabled) 1f else 0.4f)
            .clip(shape)
            .background(fill)
            // Touch leaves nothing focused, so the ring only shows for keyboards and remotes.
            .then(if (focused) Modifier.border(lineWidth(2.dp), Otx.colors.primary, ring ?: shape) else Modifier)
            .combinedClickable(
                interactionSource = interaction,
                indication = null,
                enabled = enabled,
                role = role,
                onClickLabel = null,
                onLongClickLabel = longClickLabel,
                onLongClick = onLongClick?.let { action -> { haptics(); action() } },
                hapticFeedbackEnabled = false,
                onClick = onClick,
            )
            .labeled(label),
        contentAlignment = contentAlignment,
    ) {
        CompositionLocalProvider(LocalContentColor provides if (pressed && enabled) pressedContentColor else contentColor) { content() }
    }
}

/**
 * A 48 dp button with only an icon.
 *
 * @param tooltip what a mouse shows, where the [label] says more, such as what the button is for
 */
@Composable
fun ShellIconButton(
    icon: String,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    iconSize: Dp = 24.dp,
    enabled: Boolean = true,
    active: Boolean = false,
    tint: Color = LocalContentColor.current,
    onLongClick: (() -> Unit)? = null,
    longClickLabel: String? = null,
    tooltip: String = label,
) {
    val interactions = remember { MutableInteractionSource() }
    PressSurface(
        onClick = onClick,
        onLongClick = onLongClick,
        longClickLabel = longClickLabel,
        label = label,
        enabled = enabled,
        radius = size / 2,
        color = if (active) Otx.colors.primary.copy(alpha = 0.16f) else Color.Transparent,
        contentColor = if (active) Otx.colors.primary else tint,
        interaction = interactions,
        modifier = modifier.size(size),
    ) {
        ShellIcon(icon, size = iconSize)
        HoverTooltip(tooltip, interactions)
    }
}

/**
 * A row of a sheet or menu: an icon, a label with an optional line below it, and
 * what [trailing] adds.
 *
 * @param iconSize of the drawn icon, which keeps to the middle of the room for one of 24 dp
 */
@Composable
fun ShellRow(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: String? = null,
    leading: (@Composable () -> Unit)? = null,
    detail: String? = null,
    active: Boolean = false,
    enabled: Boolean = true,
    tint: Color = Color.Unspecified,
    iconSize: Dp = 24.dp,
    iconTint: Color = if (tint == Color.Unspecified) Otx.colors.textSecondary else tint,
    minHeight: Dp = 48.dp,
    gap: Dp = 16.dp,
    radius: Dp = 12.dp,
    padding: Dp = 16.dp,
    activeTint: Color = Color.Unspecified,
    style: TextStyle = ShellType.body,
    onLongClick: (() -> Unit)? = null,
    longClickLabel: String? = null,
    /** Replaces the label and its detail, such as for text with marked parts. */
    text: (@Composable () -> Unit)? = null,
    trailing: @Composable RowScope.() -> Unit = {},
) {
    val colors = Otx.colors
    val content = (if (active) activeTint else tint).takeOrElse { tint.takeOrElse { colors.text } }
    PressSurface(
        onClick = onClick,
        onLongClick = onLongClick,
        longClickLabel = longClickLabel,
        enabled = enabled,
        radius = radius,
        color = if (active) colors.primary.copy(alpha = 0.2f) else Color.Transparent,
        contentColor = content,
        contentAlignment = Alignment.CenterStart,
        modifier = modifier.defaultMinSize(minHeight = minHeight),
    ) {
        Row(
            Modifier.padding(horizontal = padding, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(gap),
        ) {
            if (leading != null) leading()
            else if (icon != null) Box(Modifier.size(24.dp), Alignment.Center) { ShellIcon(icon, size = iconSize, tint = iconTint) }
            Column(Modifier.weight(1f)) {
                if (text != null) text() else Text(label, style = style, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (!detail.isNullOrEmpty()) Text(detail, style = ShellType.caption, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            trailing()
        }
    }
}
