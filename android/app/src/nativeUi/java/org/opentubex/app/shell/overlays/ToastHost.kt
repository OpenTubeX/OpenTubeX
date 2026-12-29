package org.opentubex.app.shell.overlays

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import kotlin.math.abs
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.design.follow
import org.opentubex.app.items.cards.drawProgress
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellMotion

/** Opaque, as a blur would cost too much for something that lies above pages that move. */
private val TOAST_COLOR = Color(0xFF1C1C1C)

/** A countdown shows real time, whatever the animation speed. */
private object RealTime : MotionDurationScale {
    override val scaleFactor = 1f
}

/**
 * The toasts, newest at the edge. The two newest can be read, and older ones
 * peek out behind them until there is room.
 */
@Composable
internal fun ToastHost(modifier: Modifier = Modifier) {
    val position by rememberSetting("toastPosition", "bottom-center")
    val isTop = position.startsWith("top")
    val toasts = ShellOverlays.toasts
    Layout(
        modifier = modifier,
        content = {
            for (toast in toasts) key(toast) { ToastCard(toast, isTop, position) }
        },
    ) { measurables, constraints ->
        val gap = 10.dp.roundToPx()
        val readable = measurables.take(READABLE).map { it.measure(Constraints(maxWidth = constraints.maxWidth, maxHeight = constraints.maxHeight)) }
        // Older toasts take the size of the last readable one, so that they tuck under it however long their message is.
        val placeables = readable + measurables.drop(READABLE).map { it.measure(Constraints.fixed(readable.last().width, readable.last().height)) }
        var height = 0
        val offsets = placeables.mapIndexed { index, placeable ->
            if (index < READABLE) height.also { height += placeable.height + gap }
            // Behind the last readable toast, with only an edge in view.
            else height - gap - placeable.height + (index - READABLE + 1) * gap
        }
        val total = (height - gap).coerceAtLeast(0) + (placeables.size - READABLE).coerceAtLeast(0) * gap
        layout(constraints.maxWidth, total) {
            placeables.forEachIndexed { index, placeable ->
                val x = when {
                    position.endsWith("left") -> 0
                    position.endsWith("right") -> constraints.maxWidth - placeable.width
                    else -> (constraints.maxWidth - placeable.width) / 2
                }
                val y = if (isTop) offsets[index] else total - offsets[index] - placeable.height
                placeable.placeWithLayer(x, y, zIndex = -index.toFloat()) {
                    val depth = (index - READABLE + 1).coerceAtLeast(0)
                    scaleX = 1f - depth * 0.05f
                    scaleY = scaleX
                    alpha = if (depth > 3) 0f else 1f
                }
            }
        }
    }
}

private const val READABLE = 2

/** Toasts leave through the nearest edge of the screen. Centered ones go to either side. */
private fun String.swipeRange() = when {
    endsWith("left") -> Float.NEGATIVE_INFINITY..0f
    endsWith("right") -> 0f..Float.POSITIVE_INFINITY
    else -> Float.NEGATIVE_INFINITY..Float.POSITIVE_INFINITY
}

@Composable
private fun ToastCard(shown: ShownToast, isTop: Boolean, position: String) {
    val swipeRange = position.swipeRange()
    val toast = shown.toast
    val scope = rememberCoroutineScope()
    val entered = remember { Animatable(0f) }
    val swipe = remember { Animatable(0f) }
    val left = remember { Animatable(1f) }
    var isHeld by remember { mutableStateOf(false) }
    val accessibility = LocalAccessibilityManager.current
    val duration = accessibility?.takeIf { toast.durationMs != Toast.PERSISTENT }
        ?.calculateRecommendedTimeoutMillis(toast.durationMs, containsIcons = toast.icon != null, containsText = true, containsControls = toast.buttons.isNotEmpty())
        ?: toast.durationMs
    val close = { shown.isClosing = true }

    LaunchedEffect(shown.isClosing) {
        entered.animateTo(if (shown.isClosing) 0f else 1f, if (shown.isClosing) ShellMotion.fastEffects() else ShellMotion.settle(300))
        if (shown.isClosing) ShellOverlays.removeToast(shown)
    }
    if (duration != Toast.PERSISTENT) {
        LaunchedEffect(duration) {
            // Time stops while a finger rests on the toast.
            snapshotFlow { isHeld }.collectLatest { held ->
                if (held) return@collectLatest
                withContext(RealTime) { left.animateTo(0f, tween((duration * left.value).toInt(), easing = LinearEasing)) }
                close()
            }
        }
    }

    val showsTimeout by rememberSetting("showToastTimeoutIndicator", true)
    val line = Otx.colors.primary
    val roundness = Otx.shapes.roundness
    val shape = Otx.shapes.large
    val dragState = rememberDraggableState { delta -> scope.follow(swipe, (swipe.value + delta).coerceIn(swipeRange)) }
    val swipeThreshold = with(LocalDensity.current) { 45.dp.toPx() }
    Box(
        Modifier
            .graphicsLayer {
                val progress = entered.value
                alpha = progress * (1f - abs(swipe.value) / (size.width.coerceAtLeast(1f)))
                translationX = swipe.value
                translationY = (1f - progress) * 15.dp.toPx() * if (isTop) -1 else 1
                scaleX = 0.95f + 0.05f * progress
                scaleY = scaleX
            }
            .widthIn(max = 720.dp)
            .elevation(Elevation.Toast, shape)
            .clip(shape)
            .background(TOAST_COLOR)
            .drawWithContent {
                drawContent()
                if (showsTimeout && duration != Toast.PERSISTENT) {
                    // It shrinks to the side of the screen where the toast is.
                    val isRtl = layoutDirection == LayoutDirection.Rtl
                    val flips = if (isRtl) position.endsWith("left") else position.endsWith("right")
                    scale(if (flips) -1f else 1f, 1f) { drawProgress(left.value, 16.dp.toPx() * roundness, line, (2.dp * roundness).coerceIn(2.dp, 4.dp)) }
                }
            }
            .draggable(
                dragState,
                Orientation.Horizontal,
                enabled = toast.isDismissible && !shown.isClosing,
                onDragStarted = { isHeld = true },
                onDragStopped = { velocity ->
                    isHeld = false
                    if (abs(swipe.value) > swipeThreshold || (abs(velocity) > swipeThreshold * 10 && velocity in swipeRange)) close()
                    else scope.launch { swipe.animateTo(0f, ShellMotion.settle(150)) }
                },
            )
            .semantics {
                liveRegion = LiveRegionMode.Polite
                if (toast.isDismissible) dismiss { close(); true }
            },
    ) {
        CompositionLocalProvider(LocalContentColor provides Color.White) {
            PressSurface(
                onClick = {
                    if (toast.closesOnSelect) close()
                    toast.onSelect?.invoke()
                },
                enabled = !shown.isClosing,
                radius = 16.dp * roundness,
                pressedRadius = 16.dp * roundness,
                pressedColor = if (toast.onSelect == null) Color.Transparent else Color.White.copy(alpha = 0.08f),
                contentAlignment = Alignment.CenterStart,
            ) { ToastContent(shown, close) }
        }
    }
}

@Composable
private fun ToastContent(shown: ShownToast, close: () -> Unit) {
    val toast = shown.toast
    val message = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            ToastPicture(toast)
            Text(shown.message, Modifier.weight(1f, fill = false), style = Otx.type.plain)
        }
    }
    val padding = Modifier.padding(start = if (toast.image != null && !toast.isAvatar) 10.dp else 18.dp, top = 12.dp, end = 18.dp, bottom = 12.dp)
    if (toast.buttons.isEmpty()) return Box(padding) { message() }
    ToastRow(padding, message, centersBelow = toast.verticalButtons) {
        if (toast.verticalButtons) Column(Modifier.width(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
            for (button in toast.buttons) ToastButton(button, close, Modifier.padding(horizontal = 5.dp).fillMaxWidth())
        } else FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (button in toast.buttons) ToastButton(button, close, Modifier.padding(5.dp))
        }
    }
}

/** What a message needs at least to have its buttons beside it. */
private val MESSAGE_WIDTH = 200.dp

/** The buttons at the end of the message, or below it where it gets too narrow, see `.toastMessage` in FtToast.css. */
@Composable
private fun ToastRow(modifier: Modifier, message: @Composable () -> Unit, centersBelow: Boolean, buttons: @Composable () -> Unit) =
    Layout(listOf(message, buttons), modifier) { (texts, actions), constraints ->
        val gap = 12.dp.roundToPx()
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val end = actions.single().measure(loose)
        val width = constraints.constrainWidth(texts.single().maxIntrinsicWidth(Constraints.Infinity) + gap + end.width)
        val isBelow = MESSAGE_WIDTH.roundToPx() + gap + end.width > width
        val text = texts.single().measure(loose.copy(maxWidth = if (isBelow) width else width - gap - end.width))
        val height = constraints.constrainHeight(if (isBelow) text.height + gap + end.height else maxOf(text.height, end.height))
        layout(width, height) {
            text.placeRelative(0, if (isBelow) 0 else (height - text.height) / 2)
            end.placeRelative(if (isBelow && centersBelow) (width - end.width) / 2 else width - end.width, if (isBelow) height - end.height else (height - end.height) / 2)
        }
    }

@Composable
private fun ToastPicture(toast: Toast) {
    val image = toast.image
    var failed by remember(image) { mutableStateOf(false) }
    when {
        image != null && !failed -> AsyncImage(
            model = image,
            contentDescription = null,
            onError = { failed = true },
            contentScale = ContentScale.Crop,
            modifier = if (toast.isAvatar) Modifier.padding(horizontal = 2.dp).size(18.dp).clip(CircleShape) else Modifier.size(64.dp, 36.dp).clip(RoundedCornerShape(8.dp)),
        )
        toast.icon != null -> ShellIcon(toast.icon, Modifier.alpha(0.85f), size = 22.dp)
    }
}

@Composable
private fun ToastButton(button: PromptButton, close: () -> Unit, modifier: Modifier = Modifier) = FtButton(
    button.label,
    {
        close()
        button.onSelect()
    },
    // Narrower than the default of other buttons
    modifier.widthIn(min = 48.dp),
    button.icon,
    if (button.primary) ButtonVariant.Tonal else ButtonVariant.Outlined,
    size = ButtonSize.Toast,
    // Toasts stay dark in every theme, so an unfilled button cannot use its text color.
    color = if (button.primary) null else ButtonColor(Color.Transparent, Color.White, Color.White.copy(alpha = 0.6f)),
)
