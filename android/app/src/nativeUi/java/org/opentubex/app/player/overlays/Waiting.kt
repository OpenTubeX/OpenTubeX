package org.opentubex.app.player.overlays

import android.os.SystemClock
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import kotlinx.coroutines.delay
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtSpinningIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxPolygons
import org.opentubex.app.design.PolygonShape
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.tabular
import org.opentubex.app.items.sheets.copyLink
import org.opentubex.app.player.controls.Glass
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.glass
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.PlayerModel

// Material's dark error container, as these notices are always on video.
private val ErrorContainer = Color(0xFF93000A)
private val OnErrorContainer = Color(0xFFFFDAD6)

/** Short pauses while seeking show nothing. */
private const val SPINNER_DELAY_MS = 400L

@Composable
internal fun rememberShowsSpinner(isWaiting: Boolean): Boolean {
    var isLong by remember { mutableStateOf(false) }
    LaunchedEffect(isWaiting) {
        if (isWaiting) delay(SPINNER_DELAY_MS)
        isLong = isWaiting
    }
    return isWaiting && isLong
}

@Composable
internal fun BufferSpinner(isWaiting: Boolean, modifier: Modifier = Modifier) {
    AnimatedVisibility(rememberShowsSpinner(isWaiting), modifier, enter = fadeIn(tween(150)), exit = fadeOut(tween(100))) {
        val label = t("Theme Discovery.Loading")
        val transition = rememberInfiniteTransition(label = "spinner")
        val turn by transition.animateFloat(0f, 360f, infiniteRepeatable(tween(1800, easing = LinearEasing)), label = "turn")
        val sweep by transition.animateFloat(8f, 8f, infiniteRepeatable(keyframes { durationMillis = 1400; 8f at 0 using FastOutSlowInEasing; 250f at 700 using FastOutSlowInEasing; 8f at 1400 }), label = "sweep")
        val offset by transition.animateFloat(0f, 360f, infiniteRepeatable(keyframes { durationMillis = 1400; 0f at 0 using FastOutSlowInEasing; 40f at 700 using FastOutSlowInEasing; 360f at 1400 }), label = "offset")
        val rests = Otx.reducedMotion
        Canvas(Modifier.size(57.dp).semantics { contentDescription = label }) {
            val width = 6.dp.toPx()
            val inset = width / 2 + 1.5.dp.toPx()
            val area = Size(size.width - 2 * inset, size.height - 2 * inset)
            drawCircle(Color.Black.copy(alpha = 0.18f), size.minDimension / 2, style = Stroke(width + 3.dp.toPx()))
            drawArc(Color.White.copy(alpha = 0.2f), 0f, 360f, false, Offset(inset, inset), area, style = Stroke(width))
            drawArc(Color.White, turn + offset - 90f, if (rests) 90f else sweep, false, Offset(inset, inset), area, style = Stroke(width, cap = StrokeCap.Round))
        }
    }
}

/** The server asked for some patience, so this counts the time down. */
@Composable
internal fun WaitCountdown(wait: PlayerState.Wait, modifier: Modifier = Modifier) {
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    ShownEffect(wait) {
        while (true) {
            now = SystemClock.elapsedRealtime()
            delay(100)
        }
    }
    val remaining = (wait.endsAtMs - now).coerceAtLeast(0)
    val seconds = ceil(remaining / 1000.0).toInt()
    val label = t(
        if (wait.reason == PlayerState.Wait.Reason.AD) "Video.Watch.Remaining preroll-ad time: {remindingTimeSeconds}s" else "Video.Watch.Remaining SABR backoff time: {remindingTimeSeconds}s",
        "remindingTimeSeconds" to seconds,
    )
    val progress = Otx.colors.primary
    Column(modifier.semantics { liveRegion = LiveRegionMode.Polite; contentDescription = label }, Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        Box(Modifier.size(92.dp).background(Color.Black.copy(alpha = 0.82f), CircleShape), Alignment.Center) {
            Canvas(Modifier.size(92.dp)) {
                drawCircle(Color.White.copy(alpha = 0.22f), size.minDimension / 2 - 0.5.dp.toPx(), style = Stroke(1.dp.toPx()))
                val radius = 38.dp.toPx()
                val topLeft = Offset(center.x - radius, center.y - radius)
                drawArc(Color.White.copy(alpha = 0.24f), 0f, 360f, false, topLeft, Size(radius * 2, radius * 2), style = Stroke(4.dp.toPx()))
                val part = if (wait.durationMs > 0) remaining.toFloat() / wait.durationMs else 0f
                drawArc(progress, -90f, 360f * part, false, topLeft, Size(radius * 2, radius * 2), style = Stroke(4.dp.toPx(), cap = StrokeCap.Round))
            }
            Text("$seconds", Modifier.clearAndSetSemantics {}, OnVideo, style = Otx.type.rowTitle.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold).tabular())
        }
    }
}

/** A lost connection or a server that the page waits for, or why the streams had to be replaced. */
@Composable
internal fun StreamNotices(model: PlayerModel, state: PlayerState, modifier: Modifier = Modifier) {
    val notice = model.page.recoveryNotice
    when {
        state.isWaitingForConnection -> StreamNotice(modifier, "wifi-slash", isError = false, LiveRegionMode.Polite) { textModifier ->
            NoticeText(t("Video.Player.You appear to be offline"), t("Video.Player.Playback will resume automatically when your connection comes back"), textModifier)
        }
        // What was buffered plays first.
        model.page.waitingForConnection && (state.isBuffering || state.error != null) -> StreamNotice(modifier, "server", isError = true, LiveRegionMode.Polite) { textModifier ->
            NoticeText(t("Video.Server Unreachable"), t("Video.Retrying Automatically"), textModifier)
            StreamNoticeButton("arrows-rotate", t("Video.Retry Now"), isFilled = true, spins = state.isBuffering) {
                model.handle.action("retryConnection")
                model.controller.retry()
            }
        }
        notice != null -> {
            val context = LocalContext.current
            StreamNotice(modifier, "circle-exclamation", isError = true, LiveRegionMode.Assertive) { textModifier ->
                Column(textModifier, Arrangement.spacedBy(8.dp)) {
                    Text(notice, color = OnVideo, style = Otx.type.supporting, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        StreamNoticeButton("copy", t("Copy")) { context.copyLink(notice, t("Video.Player.Stream Recovery.Error Copied")) }
                        StreamNoticeButton("xmark", t("Close")) {
                            model.handle.action("dismissRecoveryNotice")
                            model.controller.play()
                        }
                    }
                }
            }
        }
    }
}

/** @param content gets the modifier for the text beside the icon */
@Composable
private fun StreamNotice(modifier: Modifier, icon: String, isError: Boolean, region: LiveRegionMode, content: @Composable RowScope.(Modifier) -> Unit) {
    val isPhone = Otx.window.width <= 680.dp
    val shape = Otx.shapes.largeIncreased
    Row(
        modifier
            .padding(if (isPhone) 8.dp else 12.dp)
            .widthIn(max = 640.dp)
            .glass(Glass.Notice, shape)
            .padding(12.dp)
            .semantics { liveRegion = region },
        Arrangement.spacedBy(if (isPhone) 8.dp else 12.dp),
        Alignment.CenterVertically,
    ) {
        Box(Modifier.size(if (isPhone) 36.dp else 40.dp).background(if (isError) ErrorContainer else Color.White.copy(alpha = 0.12f), remember { PolygonShape(OtxPolygons.cookie9) }), Alignment.Center) {
            FtIcon(icon, null, Modifier.size(iconSizeFor(20.sp)), if (isError) OnErrorContainer else OnVideo)
        }
        content(Modifier.weight(1f, fill = false))
    }
}

@Composable
private fun NoticeText(title: String, description: String, modifier: Modifier) {
    val isPhone = Otx.window.width <= 680.dp
    Column(modifier) {
        Text(title, color = OnVideo, style = Otx.type.rowTitle.copy(fontSize = if (isPhone) 14.sp else 16.sp, lineHeight = if (isPhone) 20.sp else 24.sp, fontWeight = FontWeight.Medium))
        Text(description, color = OnVideo.copy(alpha = 0.72f), style = Otx.type.supporting.copy(fontSize = if (isPhone) 12.sp else 14.sp, lineHeight = if (isPhone) 16.sp else 20.sp))
    }
}

@Composable
private fun StreamNoticeButton(icon: String, label: String, isFilled: Boolean = false, spins: Boolean = false, onClick: () -> Unit) {
    val color = if (isFilled) Color(0xFF1D1B20) else OnVideo
    PlayerSurface(label, onClick, corner = 20.dp, fill = if (isFilled) Color.White else Color.White.copy(alpha = 0.14f)) {
        Row(Modifier.heightIn(min = 40.dp).padding(start = 10.dp, end = 14.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            if (spins) FtSpinningIcon(icon, null, Modifier.size(16.dp), color) else FtIcon(icon, null, Modifier.size(16.dp), color)
            Text(label, color = color, style = Otx.type.label, maxLines = 1)
        }
    }
}

@Composable
internal fun NoticeButton(icon: String?, label: String, onClick: () -> Unit) = PlayerSurface(label, onClick, Modifier.padding(vertical = 5.dp), corner = 6.dp, fill = Color.White.copy(alpha = 0.10f)) {
    Row(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        if (icon != null) FtIcon(icon, null, Modifier.size(16.dp), OnVideo)
        Text(label, color = OnVideo, style = Otx.type.label.copy(fontSize = 13.sp), maxLines = 1)
    }
}
