package org.opentubex.app.browse

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.model.NextRefresh

/**
 * When a feed was refreshed, and when it refreshes by itself next.
 *
 * @param never shows without a [lastRefresh]
 */
@Composable
internal fun RefreshStatus(
    name: String,
    lastRefresh: String?,
    modifier: Modifier = Modifier,
    never: String? = null,
    next: NextRefresh? = null,
    interval: Long? = null,
    style: TextStyle = Otx.type.caption,
) =
    Column(modifier) {
        if (lastRefresh != null) StatusText(t("Feed.Feed Last Updated", "feedName" to name, "date" to lastRefresh), lastRefresh, style)
        else if (never != null) StatusText(never, never, style)
        if (next != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                if (interval != null && interval > 0) Countdown(next.at, interval)
                StatusText(t("Feed.Next Auto Refresh", "date" to next.text), next.text, style)
            }
        }
    }

/** Shortens to the date where the whole text does not fit. */
@Composable
private fun StatusText(text: String, date: String, style: TextStyle) = Layout({
    for (line in listOf(text, date)) Text(line, color = Otx.colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
}) { (whole, short), constraints ->
    val shown = (if (whole.maxIntrinsicWidth(Constraints.Infinity) <= constraints.maxWidth) whole else short).measure(constraints)
    layout(shown.width, shown.height) { shown.place(0, 0) }
}

/** Refreshes a feed, or cancels that while it runs. */
@Composable
internal fun RefreshButton(name: String, isRefreshing: Boolean, enabled: Boolean, onRefresh: () -> Unit, onCancel: (() -> Unit)?) = Tight(32.dp) {
    if (isRefreshing && onCancel != null) FtIconButton("xmark", t("Feed.Cancel Refresh"), onCancel, variant = IconButtonVariant.Primary, size = 32.dp, iconSize = 14.4.dp)
    else FtIconButton("arrows-rotate", t("Feed.Refresh Feed", "subscriptionName" to name), onRefresh, variant = IconButtonVariant.Primary, size = 32.dp, iconSize = 14.4.dp, enabled = enabled && !isRefreshing)
}

private val OUTLINE by lazy { path("M7 5h4M7 13h4M7.5 5c0 2 .5 2.75 1.5 4-1 1.25-1.5 2-1.5 4M10.5 5c0 2-.5 2.75-1.5 4 1 1.25 1.5 2 1.5 4") }
private val SAND by lazy { path("m7.75 6.5 1.25 2.25 1.25-2.25ZM9 9.25l-1.25 2.25h2.5Z") }
private fun path(data: String): Path = PathParser().parsePathString(data).toPath()

/** A ring that empties until the next refresh, around an hourglass that turns over each minute, and all the time in the last one. */
@Composable
private fun Countdown(at: Long, interval: Long) {
    var remaining by remember(at) { mutableLongStateOf(at - System.currentTimeMillis()) }
    val turn = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val stands = Otx.reducedMotion
    LaunchedEffect(at, lifecycle, stands) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                remaining = maxOf(0L, at - System.currentTimeMillis())
                if (remaining == 0L) break
                val seconds = remaining / 1000
                if (!stands && (seconds < 60 || seconds % 60 == 0L)) launch {
                    turn.snapTo(0f)
                    turn.animateTo(360f, tween(1000, easing = if (seconds < 60) LinearEasing else FastOutSlowInEasing))
                }
                delay(1000)
            }
        }
    }
    val color = Otx.colors.textTertiary
    Canvas(
        Modifier.size(if (Otx.window.isNarrow) 14.dp else 20.dp).clearAndSetSemantics {}.pointerInput(stands) {
            detectTapGestures {
                if (!stands) scope.launch {
                    turn.snapTo(0f)
                    turn.animateTo(360f, tween(1000))
                }
            }
        },
    ) {
        val unit = size.width / 18f
        val line = Stroke(2 * unit, cap = StrokeCap.Round)
        drawCircle(color, 7 * unit, alpha = 0.25f, style = line)
        val share = (remaining.toFloat() / interval).coerceIn(0f, 1f)
        drawArc(color, -90f, 360f * share, useCenter = false, topLeft = Offset(2 * unit, 2 * unit), size = Size(14 * unit, 14 * unit), style = line)
        rotate(turn.value) {
            scale(unit, unit, Offset.Zero) {
                drawPath(OUTLINE, color, style = Stroke(1.25f))
                drawPath(SAND, color)
            }
        }
    }
}
