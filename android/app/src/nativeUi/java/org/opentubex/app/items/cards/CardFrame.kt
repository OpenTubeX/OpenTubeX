package org.opentubex.app.items.cards

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlin.math.abs
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.awaitEventOf
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.hasKeyFocus
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.cardKeys
import org.opentubex.app.items.entersForRemote
import org.opentubex.app.items.leavesUpAndDown
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.SwipeAction
import org.opentubex.app.shell.LocalShellLayout

/** Where a card is in its list, for lists whose cards join. */
data class CardPlace(val isFirst: Boolean = true, val isLast: Boolean = true) {
    companion object {
        val Alone = CardPlace()
    }
}

/** The cards are below something that keeps them from being used, which goes for their links as well. */
internal val LocalCardsAreCovered = staticCompositionLocalOf { false }

/** Keeps the focus from what is in a covered card. */
@Composable
internal fun Modifier.blocksInnerFocus(): Modifier = if (LocalCardsAreCovered.current) focusProperties { canFocus = false } else this

/**
 * What all cards do: a tap opens them, a long press opens their menu, and a
 * remote's focus enlarges them. Buttons inside of a card act on their own.
 *
 * @param onMenu null for cards without a menu
 * @param onMark marks the entry as seen or watched, for keyboards
 * @param stops where a remote finds the buttons in the card, see [entersForRemote]. Without it goes on to the next card, as
 *   the menu has all that the links in it do, see LIST_ITEM_SELECTOR in src/renderer/helpers/gamepadNavigation.js.
 * @param corner of the focus ring, before the roundness setting. No smaller than that of a row that cuts the card off.
 */
@Composable
internal fun CardFrame(
    onOpen: (() -> Unit)?,
    onMenu: (() -> Unit)?,
    onPress: () -> Unit = {},
    modifier: Modifier = Modifier,
    onMark: (() -> Unit)? = null,
    stops: FocusDirection? = null,
    interactions: MutableInteractionSource = remember { MutableInteractionSource() },
    corner: Dp = 16.dp,
    content: @Composable () -> Unit,
) {
    val haptics = rememberHaptics()
    val isTv = LocalShellLayout.current.isTv
    val radius = corner * Otx.shapes.roundness
    val press by rememberUpdatedState(onPress)
    LaunchedEffect(interactions) { interactions.interactions.collect { if (it is PressInteraction.Press) press() } }
    val reveal = remember { BringIntoViewRequester() }
    if (interactions.hasKeyFocus()) LaunchedEffect(Unit) {
        // Its whole title shows only now, see titleLines, which makes it taller than when the focus scrolled to it.
        withFrameNanos {}
        reveal.bringIntoView()
    }
    Box(
        modifier
            .bringIntoViewRequester(reveal)
            .fillMaxWidth()
            .cardKeys(onMenu, onMark)
            .then(if (isTv && stops != null) Modifier.entersForRemote(stops) else Modifier)
            .then(
                if (onOpen == null && onMenu == null) Modifier
                else Modifier.leavesUpAndDown().combinedClickable(
                    interactions, indication = null, role = Role.Button,
                    onLongClickLabel = onMenu?.let { t("Video.More Options") }, onLongClick = onMenu?.let { menu -> { haptics.tap(); menu() } },
                    hapticFeedbackEnabled = false, onClick = onOpen ?: {},
                ),
            )
            // Inside of what has the focus. Larger than the cards beside it, that would find those on its way up and down.
            .then(if (isTv) Modifier.focusLift(interactions, radius) else Modifier.focusRing(interactions, radius))
            .then(if (isTv && stops == null) Modifier.focusProperties { canFocus = false } else Modifier)
            .blocksInnerFocus(),
    ) { content() }
}

/** What a remote selects comes forward, on a card of its own with a ring around it, see tvLayout.css. */
@Composable
private fun Modifier.focusLift(interactions: MutableInteractionSource, corner: Dp): Modifier {
    val isFocused by interactions.collectIsFocusedAsState()
    val scale = animateFloatAsState(if (isFocused && !Otx.reducedMotion) 1.05f else 1f, Otx.motion.fastSpatial(), label = "focus")
    val lifted = zIndex(if (isFocused) 1f else 0f).graphicsLayer {
        scaleX = scale.value
        scaleY = scale.value
    }
    if (!isFocused) return lifted
    val ring = Otx.colors.primary
    val card = Otx.colors.card.copy(alpha = 1f)
    // Two filled shapes, as some graphics drivers lose parts of an outline that is scaled.
    return lifted.drawBehind {
        val width = 3.dp.toPx()
        drawRoundRect(ring, Offset(-width, -width), Size(size.width + 2 * width, size.height + 2 * width), CornerRadius(corner.toPx() + width))
        drawRoundRect(card, cornerRadius = CornerRadius(corner.toPx()))
    }
}

private const val SLOP = 10f
private const val SETTLE_MS = 200
private val SETTLE = CubicBezierEasing(0.2f, 0f, 0f, 1f)

private class Swipe(val direction: String, val width: Float)

/**
 * Lets a swipe over the card run the action that the settings name, see
 * src/renderer/composables/useThumbnailSwipe.js. The card follows the finger,
 * and shows the action's icon beside it, in red where it takes something back.
 */
@Composable
internal fun SwipeBox(target: ItemTarget, actions: ItemActions, content: @Composable () -> Unit) =
    SwipeBox({ actions.swipeAction(target, it) }, { actions.run(it.menu, it.item) }, content)

/**
 * @param find what a swipe to the `left` or `right` does, null when nothing
 * @param run does it, once the finger left the screen far enough from where it started
 */
@Composable
internal fun SwipeBox(find: suspend (direction: String) -> SwipeAction?, run: (SwipeAction) -> Unit, content: @Composable () -> Unit) {
    val left by rememberSetting("thumbnailLeftSwipeAction", "disabled")
    val right by rememberSetting("thumbnailRightSwipeAction", "disabled")
    if (left == "disabled" && right == "disabled") return content()

    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val offset = remember { Animatable(0f) }
    var swipe by remember { mutableStateOf<Swipe?>(null) }
    var action by remember { mutableStateOf<SwipeAction?>(null) }
    val currentFind by rememberUpdatedState(find)
    val currentRun by rememberUpdatedState(run)
    val reducedMotion = Otx.reducedMotion
    val background = Otx.colors.background

    Box(
        // Nothing else that reaches past the edges, such as the ring around what a remote selects, may be cut off.
        Modifier.drawWithContent { if (swipe == null) drawContent() else clipRect { this@drawWithContent.drawContent() } }.pointerInput(left, right) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                if (down.type != PointerType.Touch) return@awaitEachGesture
                var moved = down.position - down.position
                var found: CompletableDeferred<SwipeAction?>? = null
                val threshold = (size.width * 0.25f).coerceIn(48.dp.toPx(), 96.dp.toPx())
                val limit = maxOf(size.width * 0.55f, threshold)
                while (true) {
                    val event = awaitEventOf(down.id)
                    val change = event?.changes?.firstOrNull { it.id == down.id }
                    val isReleased = change != null && !change.pressed
                    val isDone = change == null || !change.pressed || event.changes.count { it.pressed } > 1
                    if (change != null) moved += change.positionChange()
                    if (found == null) {
                        // Something else, such as the scrolling page, took the finger first.
                        if (isDone || change.isConsumed) break
                        val slop = SLOP.dp.toPx()
                        if (abs(moved.y) > slop && abs(moved.y) >= abs(moved.x) / 1.5f) break
                        if (abs(moved.x) < slop || abs(moved.x) < abs(moved.y) * 1.5f) continue
                        val direction = if (moved.x < 0) "left" else "right"
                        if ((if (direction == "left") left else right) == "disabled") break
                        val answer = CompletableDeferred<SwipeAction?>()
                        found = answer
                        action = null
                        swipe = Swipe(direction, threshold)
                        val asked = currentFind
                        scope.launch { answer.complete(asked(direction).also { action = it }) }
                    }
                    change?.consume()
                    val current = swipe ?: break
                    val isNothing = found.isCompleted && action == null
                    val toward = if (current.direction == "left") moved.x.coerceIn(-limit, 0f) else moved.x.coerceIn(0f, limit)
                    if (isDone || isNothing) {
                        val runs = !isNothing && isReleased && abs(toward) >= threshold
                        val waiting = found
                        scope.launch {
                            if (runs) launch {
                                val picked = waiting.await() ?: return@launch
                                haptics.tap()
                                currentRun(picked)
                            }
                            if (reducedMotion) offset.snapTo(0f) else offset.animateTo(0f, tween(SETTLE_MS, easing = SETTLE))
                            if (swipe === current) swipe = null
                        }
                        break
                    }
                    scope.launch { offset.snapTo(toward) }
                }
            }
        },
    ) {
        swipe?.let { SwipeFeedback(it, action) { abs(offset.value) / it.width } }
        Box(
            Modifier
                .zIndex(1f)
                .graphicsLayer { translationX = offset.value }
                .drawBehind { if (offset.value != 0f) drawRect(background) },
        ) { content() }
    }
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.SwipeFeedback(swipe: Swipe, action: SwipeAction?, progress: () -> Float) {
    action ?: return
    val isLeft = swipe.direction == "left"
    val color = if (action.item.undo) Otx.colors.token("destructive-tinted-icon-color", Otx.colors.destructive) else Otx.colors.favorite
    val ripple = remember { Animatable(0f) }
    LaunchedEffect(swipe) { ripple.animateTo(1f, Otx.motion.fastSpatial()) }
    Box(
        Modifier.matchParentSize().clearAndSetSemantics {},
        // Directions are those of the finger, also in right-to-left layouts.
        if (isLeft) AbsoluteAlignment.CenterRight else AbsoluteAlignment.CenterLeft,
    ) {
        Box(
            Modifier
                .absolutePadding(left = if (isLeft) 0.dp else 8.dp, right = if (isLeft) 8.dp else 0.dp)
                .size(64.dp)
                .graphicsLayer { alpha = (progress() * 2).coerceAtMost(1f) }
                .drawBehind {
                    val share = progress().coerceAtMost(1f)
                    drawCircle(color, (size.minDimension / 2 + 4.dp.toPx()) * ripple.value, alpha = 0.06f + 0.1f * share)
                },
            Alignment.Center,
        ) { action.item.icon?.let { ItemIcon(it, null, Modifier.size(33.6.dp), color) } }
    }
}
