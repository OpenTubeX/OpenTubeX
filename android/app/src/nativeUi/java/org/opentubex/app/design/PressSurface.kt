package org.opentubex.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.Interaction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.floor
import kotlin.math.hypot
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * How a control looks at rest and while it is used. Radii are already scaled by
 * the roundness setting, and at most half of the control's size shows, so a
 * large one makes a pill.
 */
@Immutable
data class PressStyle(
    val container: Color,
    val hovered: Color = container,
    val pressed: Color = hovered,
    val radius: Dp = 0.dp,
    /** Pressing is a signature of the interface: round controls turn into rounded squares. */
    val pressedRadius: Dp = radius,
    val border: Color = Color.Transparent,
    val borderWidth: Dp = 1.dp,
    val focus: Color = Color.Unspecified,
    /** The inner line of the focus ring, which keeps it visible on any fill. */
    val focusContrast: Color = Color.Transparent,
    /** What the focus ring follows instead of [radius], for a control that is cut off by more than that at some corners. */
    val ring: Shape? = null,
    val ripples: Boolean = false,
    /** How far the surface reaches past the control at its start and end. */
    val outset: Dp = 0.dp,
) {
    companion object {
        /** The flat layer of [content] on a [container] that most controls show for hovering and pressing. */
        fun stateLayer(container: Color, content: Color, alpha: Float): Color =
            if (container.alpha == 0f) content.copy(alpha = alpha) else content.copy(alpha = alpha).compositeOver(container)
    }
}

/**
 * Draws the container of a control behind it, with its hover and press states,
 * its press shape and the ring that keyboards, D-pads and gamepads focus. The
 * animations run while drawing, so they neither recompose nor measure anything.
 *
 * @param state what the control shows, such as whether it is selected. A new
 *   style animates only when this changes too, and not when the theme does.
 */
fun Modifier.pressSurface(interactions: InteractionSource, style: PressStyle, state: Any? = null): Modifier =
    this then PressSurfaceElement(interactions, style, state)

private data class PressSurfaceElement(
    val interactions: InteractionSource,
    val style: PressStyle,
    val state: Any?,
) : ModifierNodeElement<PressSurfaceNode>() {
    override fun create() = PressSurfaceNode(interactions, style, state)
    override fun update(node: PressSurfaceNode) = node.update(interactions, style, state)
    override fun InspectorInfo.inspectableProperties() {
        name = "pressSurface"
        properties["style"] = style
    }
}

private class PressSurfaceNode(
    private var interactions: InteractionSource,
    private var style: PressStyle,
    private var state: Any?,
) : Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    private val active = ArrayList<Interaction>(2)
    private var watching: Job? = null

    // Lists show many controls that nobody touches, so these only exist while something changes.
    private var progress: Animatable<Float, AnimationVector1D>? = null
    private var ripple: Animatable<Float, AnimationVector1D>? = null
    private var fromColor = Color.Transparent
    private var fromBorder = Color.Transparent
    private var fromRadius = 0f
    private var radiusProgress: Animatable<Float, AnimationVector1D>? = null
    private var clip: Path? = null
    private var lastSize = Size.Zero
    private var lastDensity = 1f

    override val shouldAutoInvalidate get() = false

    private val isPressed get() = active.any { it is PressInteraction.Press || it is DragInteraction.Start }
    private val isHovered get() = active.any { it is HoverInteraction.Enter }
    private val isFocused get() = active.any { it is FocusInteraction.Focus }
    private val targetColor get() = if (isPressed) style.pressed else if (isHovered) style.hovered else style.container
    private val targetRadius get() = shownRadius(if (isPressed) style.pressedRadius else style.radius)

    /** In pixels, and no more than shows, so that a pill starts to change at once. */
    private fun shownRadius(radius: Dp) = (radius.value * lastDensity).coerceAtMost(lastSize.minDimension / 2)

    override fun onAttach() = watch()

    override fun onDetach() = reset()

    override fun onReset() = reset()

    fun update(interactions: InteractionSource, style: PressStyle, state: Any?) {
        if (this.interactions !== interactions) {
            this.interactions = interactions
            reset()
            if (isAttached) watch()
        }
        if (this.style == style) {
            this.state = state
            return
        }
        if (this.state != state) change { this.style = style } else this.style = style
        this.state = state
        invalidateDraw()
    }

    private fun reset() {
        active.clear()
        progress = null
        radiusProgress = null
        ripple = null
    }

    private fun watch() {
        watching?.cancel()
        watching = coroutineScope.launch {
            interactions.interactions.collect { interaction ->
                val wasPressed = isPressed
                change {
                    when (interaction) {
                        is PressInteraction.Press, is HoverInteraction.Enter, is FocusInteraction.Focus, is DragInteraction.Start -> active += interaction
                        is PressInteraction.Release -> active -= interaction.press
                        is PressInteraction.Cancel -> active -= interaction.press
                        is HoverInteraction.Exit -> active -= interaction.enter
                        is FocusInteraction.Unfocus -> active -= interaction.focus
                        is DragInteraction.Stop -> active -= interaction.start
                        is DragInteraction.Cancel -> active -= interaction.start
                    }
                }
                if (wasPressed && !isPressed && style.ripples) startRipple()
            }
        }
    }

    /** Animates from what shows now to what shows after [block]. */
    private inline fun change(block: () -> Unit) {
        val color = currentColor()
        val border = currentBorder()
        val radius = currentRadius()
        val previousColor = targetColor
        val previousRadius = targetRadius
        val previousBorder = style.border
        block()
        if (!isAttached) return
        invalidateDraw()
        // Nothing has shown yet that could change into something else.
        if (lastSize == Size.Zero) return
        if (targetColor != previousColor || style.border != previousBorder) {
            fromColor = color
            fromBorder = border
            val animation = Animatable(0f)
            progress = animation
            coroutineScope.launch {
                animation.animateTo(1f, OtxMotion.defaultEffects())
                if (progress === animation) progress = null
            }
        }
        if (targetRadius != previousRadius) {
            fromRadius = radius
            val animation = Animatable(0f)
            radiusProgress = animation
            coroutineScope.launch {
                animation.animateTo(1f, OtxMotion.fastSpatial())
                if (radiusProgress === animation) radiusProgress = null
            }
        }
    }

    private fun startRipple() {
        val animation = Animatable(0f)
        ripple = animation
        coroutineScope.launch {
            animation.animateTo(1f, OtxMotion.slowEffects())
            if (ripple === animation) ripple = null
        }
    }

    private fun currentColor() = progress?.let { lerp(fromColor, targetColor, it.value) } ?: targetColor
    private fun currentBorder() = progress?.let { lerp(fromBorder, style.border, it.value) } ?: style.border
    private fun currentRadius() = radiusProgress?.let { fromRadius + (targetRadius - fromRadius) * it.value } ?: targetRadius

    override fun ContentDrawScope.draw() {
        lastDensity = density
        lastSize = size
        val outset = style.outset.toPx()
        val area = Size(size.width + 2 * outset, size.height)
        val radius = CornerRadius(currentRadius().coerceIn(0f, area.minDimension / 2))
        val start = Offset(-outset, 0f)
        val color = currentColor()
        if (color.alpha > 0f) drawRoundRect(color, start, area, radius)
        ripple?.let { drawRipple(it.value, start, area, radius) }
        val border = currentBorder()
        if (border.alpha > 0f) drawInnerStroke(border, 0f, style.borderWidth.toPx(), start, area, radius)
        drawContent()
        if (isFocused && style.focus != Color.Unspecified && currentValueOf(LocalInputModeManager).inputMode == InputMode.Keyboard) {
            val ring = style.ring
            if (ring == null) drawFocusRing(style.focus, style.focusContrast, start, area, radius) else drawFocusRing(style.focus, style.focusContrast, ring)
        }
    }

    /** A white circle that spreads from the center once the control is let go, and fades out. */
    private fun DrawScope.drawRipple(progress: Float, start: Offset, area: Size, radius: CornerRadius) {
        val path = clip ?: Path().also { clip = it }
        path.rewind()
        path.addRoundRect(RoundRect(start.x, start.y, start.x + area.width, start.y + area.height, radius))
        clipPath(path) {
            drawCircle(Color.White, hypot(area.width, area.height) / 2 * progress, center, alpha = 0.3f * (1 - progress).coerceIn(0f, 1f))
        }
    }
}

/** A border as wide as the WebView draws it, which rounds down to whole pixels. A blurred or wider one stands out too much. */
@Composable
@ReadOnlyComposable
fun lineWidth(width: Dp = 1.dp): Dp {
    val density = LocalDensity.current.density
    // `Modifier.border` rounds up, so this stays just below the whole pixel.
    return ((floor(width.value * density).coerceAtLeast(1f) - 0.01f) / density).dp
}

/** The ring around what keys focus, with a line around it that stands out from any background. */
internal fun DrawScope.drawFocusRing(color: Color, contrast: Color, start: Offset, area: Size, radius: CornerRadius) {
    drawInnerStroke(contrast, 0f, 1.dp.toPx(), start, area, radius)
    drawInnerStroke(color, 1.dp.toPx(), 2.dp.toPx(), start, area, radius)
}

/** The same along a [shape] whose corners can differ. */
internal fun DrawScope.drawFocusRing(color: Color, contrast: Color, shape: Shape) {
    val frame = (shape.createOutline(size, layoutDirection, this) as? Outline.Rounded)?.roundRect ?: RoundRect(0f, 0f, size.width, size.height)
    fun line(color: Color, inset: Float, thickness: Float) {
        val width = floor(thickness).coerceAtLeast(1f)
        val middle = inset + width / 2
        fun CornerRadius.inside() = CornerRadius((x - middle).coerceAtLeast(0f))
        val path = Path()
        path.addRoundRect(
            RoundRect(
                frame.left + middle, frame.top + middle, frame.right - middle, frame.bottom - middle,
                frame.topLeftCornerRadius.inside(), frame.topRightCornerRadius.inside(), frame.bottomRightCornerRadius.inside(), frame.bottomLeftCornerRadius.inside(),
            ),
        )
        drawPath(path, color, style = Stroke(width))
    }
    line(contrast, 0f, 1.dp.toPx())
    line(color, 1.dp.toPx(), 2.dp.toPx())
}

/** A line of [thickness], in whole pixels like [lineWidth], that starts [inset] inside of the edge. */
internal fun DrawScope.drawInnerStroke(color: Color, inset: Float, thickness: Float, start: Offset, area: Size, radius: CornerRadius) {
    val width = floor(thickness).coerceAtLeast(1f)
    val middle = inset + width / 2
    drawRoundRect(
        color,
        start + Offset(middle, middle),
        Size((area.width - 2 * middle).coerceAtLeast(0f), (area.height - 2 * middle).coerceAtLeast(0f)),
        CornerRadius((radius.x - middle).coerceAtLeast(0f)),
        Stroke(width),
    )
}
