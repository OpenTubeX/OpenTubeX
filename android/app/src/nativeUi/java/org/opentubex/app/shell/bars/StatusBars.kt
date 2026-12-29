package org.opentubex.app.shell.bars

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.ShellStatus
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType

/** The combined progress of everything that runs, directly above the bottom bar. Null while nothing runs. */
@Composable
internal fun rememberProgress(): Float? = rememberSlice<Float?>("shell.progress", null)

@Composable
internal fun ProgressBar(progress: Float, modifier: Modifier = Modifier) {
    val shown by animateFloatAsState(progress.coerceIn(0f, 100f) / 100f, ShellMotion.slowEffects(), label = "progress")
    val active = Otx.colors.primary
    Spacer(
        modifier
            .fillMaxWidth()
            .height(10.dp)
            .background(Otx.colors.navigation)
            .padding(horizontal = 12.dp, vertical = 2.dp)
            .semantics { progressBarRangeInfo = ProgressBarRangeInfo(progress / 100f, 0f..1f) }
            .drawBehind {
                val stroke = 4.dp.toPx()
                val y = size.height / 2
                val start = stroke / 2
                val length = size.width - stroke
                val end = start + length * shown
                val trackStart = end + stroke + 4.dp.toPx()
                if (trackStart < size.width - start) drawLine(active.copy(alpha = 0.24f), Offset(trackStart, y), Offset(size.width - start, y), stroke, StrokeCap.Round)
                if (shown > 0f) drawLine(active, Offset(start, y), Offset(end, y), stroke, StrokeCap.Round)
                drawCircle(active, stroke / 2, Offset(size.width - start, y))
            },
    )
}

/** Tells that the app has no connection, tries to reach it, or has it back. Tapping tries at once. */
@Composable
internal fun ConnectionBanner(status: ShellStatus, modifier: Modifier = Modifier) {
    val isShown = status.connection != "online" && !(PlayerSlot.isFullscreen && status.connection == "offline")
    // Keeps what it said while it fades out.
    var last by remember { mutableStateOf(status) }
    if (isShown) last = status
    AnimatedVisibility(isShown, modifier, enter = fadeIn(ShellMotion.defaultEffects()), exit = fadeOut(ShellMotion.defaultEffects())) {
        val isBack = last.connection == "restored"
        val colors = Otx.colors
        val color = if (isBack) Color(0xFF1E8E3E).copy(alpha = 0.3f).compositeOver(colors.card) else colors.token("md-sys-color-surface-container-highest", colors.text.copy(alpha = 0.12f).compositeOver(colors.card))
        val shape = Otx.shapes.full
        CompositionLocalProvider(LocalContentColor provides Otx.colors.text) {
            PressSurface(
                onClick = { if (!isBack) Core.launch("shell.retryConnection", NoInput()) },
                enabled = true,
                radius = 18.dp,
                color = color,
                modifier = Modifier.elevation(Elevation.Toast, shape).clip(shape).semantics { liveRegion = LiveRegionMode.Polite },
            ) {
                Row(Modifier.heightIn(min = 36.dp).padding(start = 10.dp, end = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    when {
                        isBack -> ShellIcon("wifi", size = 24.dp)
                        last.networkAvailable -> FtLoader(LoaderSize.Inline)
                        else -> ShellIcon("wifi-slash", size = 24.dp)
                    }
                    Text(
                        when {
                            isBack -> t("Connection.Back Online")
                            last.networkAvailable -> t("Connection.Reconnecting")
                            else -> t("Connection.Offline")
                        },
                        style = ShellType.label,
                    )
                }
            }
        }
    }
}

@Composable
internal fun Loader(modifier: Modifier = Modifier) {
    if (Otx.reducedMotion) {
        ShellIcon("arrows-rotate", modifier, size = 20.dp)
        return
    }
    val rotation by rememberInfiniteTransition(label = "loader").animateFloat(0f, 360f, infiniteRepeatable(tween(1200, easing = LinearEasing), RepeatMode.Restart), label = "loader")
    ShellIcon("arrows-rotate", modifier.graphicsLayer { rotationZ = rotation }, size = 20.dp)
}
