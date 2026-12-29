package org.opentubex.app.design

import androidx.compose.foundation.Indication
import androidx.compose.foundation.IndicationNodeFactory
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.FocusInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatableNode
import androidx.compose.ui.node.DelegatingNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/**
 * The ring around what a keyboard, D-pad or gamepad focuses, for items without a
 * [pressSurface]. [radius] is that of the item, already scaled by the roundness,
 * and [outset] keeps the ring clear of content that starts at the item's edge.
 */
@Composable
fun Modifier.focusRing(interactions: InteractionSource, radius: Dp = 4.dp * Otx.shapes.roundness, outset: Dp = 0.dp): Modifier {
    val colors = Otx.colors
    return pressSurface(
        interactions,
        PressStyle(Color.Transparent, radius = radius, focus = colors.primary, focusContrast = colors.focusContrast, outset = outset),
    )
}

/**
 * What everything pressable shows that brings nothing of its own: a ripple, and
 * for keys the ring. [shape] is that of the item, which would cut off a ring with
 * smaller corners. Without one, it has those that most items have.
 */
@Immutable
internal data class RingedRipple(private val shape: Shape?) : IndicationNodeFactory {
    override fun create(interactionSource: InteractionSource): DelegatableNode = RingedRippleNode(interactionSource, shape)
}

/** For circles and pills. */
internal val RoundRipple: Indication = RingedRipple(CircleShape)

private class RingedRippleNode(interactions: InteractionSource, shape: Shape?) : DelegatingNode() {
    init {
        // Compose never draws the delegates of a node that draws by itself, so the ring is one of them too.
        delegate(ripple().create(interactions))
        delegate(RingNode(interactions, shape))
    }
}

/** Draws only the ring, over the ripple. The ripple draws the content, which a second node would draw once more. */
private class RingNode(private val interactions: InteractionSource, private val shape: Shape?) :
    Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    private var isFocused by mutableStateOf(false)

    override fun onAttach() {
        coroutineScope.launch {
            var focused = 0
            interactions.interactions.collect {
                if (it is FocusInteraction.Focus) focused++ else if (it is FocusInteraction.Unfocus) focused--
                isFocused = focused > 0
            }
        }
    }

    override fun ContentDrawScope.draw() {
        if (isFocused && currentValueOf(LocalInputModeManager).inputMode == InputMode.Keyboard) {
            val colors = currentValueOf(LocalOtxColors)
            drawFocusRing(colors.primary, colors.focusContrast, shape ?: currentValueOf(LocalOtxShapes).medium)
        }
    }
}

/** Pressable without a surface of its own, such as a name or heading. Only keys and remotes see where they are. */
@Composable
fun Modifier.press(label: String? = null, interactions: MutableInteractionSource = remember { MutableInteractionSource() }, onClick: () -> Unit): Modifier {
    return focusRing(interactions, outset = 4.dp).clickable(interactions, indication = null, onClickLabel = label, role = Role.Button, onClick = onClick)
}
