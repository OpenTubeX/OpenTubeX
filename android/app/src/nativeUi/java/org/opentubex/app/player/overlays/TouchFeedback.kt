package org.opentubex.app.player.overlays

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.RealTime
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.tabular
import org.opentubex.app.player.controls.Glass
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.awaitUnchanged
import org.opentubex.app.player.controls.formatSeconds
import org.opentubex.app.player.controls.glass

/** How far the taps at a side have skipped so far. */
@Composable
internal fun BoxScope.SkipFeedback(seconds: Double?) {
    var shown by remember { mutableStateOf(0.0) }
    if (seconds != null && seconds != 0.0) shown = seconds
    for (forward in listOf(false, true)) AnimatedVisibility(
        seconds != null && seconds != 0.0 && (shown > 0) == forward,
        Modifier.align(if (forward) Alignment.CenterEnd else Alignment.CenterStart).fillMaxWidth(0.4f), enter = fadeIn(Otx.motion.fastEffects()), exit = fadeOut(Otx.motion.fastEffects()),
    ) {
        Text(
            "${if (forward) "+" else "-"}${formatSeconds(kotlin.math.abs(shown))}s",
            Modifier.wrapContentWidth().background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(999.dp * Otx.shapes.roundness)).padding(horizontal = 18.dp, vertical = 8.dp),
            color = OnVideo, maxLines = 1, style = Otx.type.panelTitle.copy(fontSize = 20.sp, lineHeight = 25.sp, shadow = Shadow(Color.Black.copy(alpha = 0.6f), blurRadius = with(LocalDensity.current) { 2.dp.toPx() })).tabular(),
        )
    }
}

private const val UNLOCK_SHOWN_MS = 3_000L
private const val UNLOCK_HOLD_MS = 600

/** Takes every touch while the controls are locked. A tap shows the button that unlocks them again, once it is held. */
@Composable
internal fun BoxScope.TouchLock(onUnlock: () -> Unit) {
    var isShown by remember { mutableStateOf(true) }
    var touches by remember { mutableIntStateOf(0) }
    var isHeld by remember { mutableStateOf(false) }
    val progress = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    LaunchedEffect(touches, isHeld) {
        if (isHeld) return@LaunchedEffect
        awaitUnchanged(UNLOCK_SHOWN_MS) { touches to isHeld }
        isShown = false
    }
    BackHandler {
        isShown = true
        touches++
    }
    Box(
        Modifier.fillMaxSize().pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                down.consume()
                isShown = true
                touches++
                do {
                    val event = awaitPointerEvent()
                    event.changes.forEach { it.consume() }
                } while (event.changes.any { it.pressed })
            }
        },
    )
    val label = t("Video.Player.Lock Controls.Hold to Unlock")
    AnimatedVisibility(isShown, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 24.dp), enter = fadeIn(), exit = fadeOut()) {
        Row(
            Modifier.glass(Glass.TouchLock, Otx.shapes.full).clip(Otx.shapes.full)
                .drawBehind { drawRect(Color.White.copy(alpha = 0.3f), size = Size(size.width * progress.value, size.height)) }
                .heightIn(min = 48.dp)
                .semantics { role = Role.Button; contentDescription = label; onClick { onUnlock(); true } }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown().consume()
                        isHeld = true
                        val filling = scope.launch {
                            withContext(RealTime) { progress.animateTo(1f, tween(UNLOCK_HOLD_MS, easing = LinearEasing)) }
                            haptics.tap()
                            onUnlock()
                        }
                        waitForUpOrCancellation()
                        isHeld = false
                        touches++
                        filling.cancel()
                        scope.launch { progress.animateTo(0f, tween(150)) }
                    }
                }
                .padding(horizontal = 20.dp),
            Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
        ) {
            FtIcon("lock", null, Modifier.size(20.dp), OnVideo)
            Text(label, color = OnVideo, style = Otx.type.rowTitle.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium), maxLines = 1)
        }
    }
}

/** Lines at the edges of the display while a pinch comes close to filling it. */
@Composable
internal fun FillGlow(proximity: Float, modifier: Modifier = Modifier) {
    if (proximity <= 0f) return
    val color = Otx.colors.primary
    Box(modifier.fillMaxSize().drawBehind {
        val width = 28.dp.toPx()
        val glow = color.copy(alpha = 0.7f * proximity)
        drawRect(Brush.horizontalGradient(listOf(glow, Color.Transparent), 0f, width), size = Size(width, size.height))
        drawRect(Brush.horizontalGradient(listOf(Color.Transparent, glow), size.width - width, size.width), Offset(size.width - width, 0f), Size(width, size.height))
        drawRect(Brush.verticalGradient(listOf(glow, Color.Transparent), 0f, width), size = Size(size.width, width))
        drawRect(Brush.verticalGradient(listOf(Color.Transparent, glow), size.height - width, size.height), Offset(0f, size.height - width), Size(size.width, width))
    })
}
