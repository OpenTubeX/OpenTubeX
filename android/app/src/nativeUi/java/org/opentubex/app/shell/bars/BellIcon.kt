package org.opentubex.app.shell.bars

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.keyframes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import org.opentubex.app.design.Otx
import org.opentubex.app.shell.UnreadCount
import org.opentubex.app.shell.ui.ShellIcon

private const val WIGGLE_MS = 800

/** The bell, which rings when notifications come in. */
@Composable
internal fun BellIcon(counts: UnreadCount, tint: Color) {
    val angle = remember { Animatable(0f) }
    val reduced = Otx.reducedMotion
    var seen by remember { mutableIntStateOf(counts.arrivals) }
    LaunchedEffect(counts.arrivals) {
        if (counts.arrivals == seen) return@LaunchedEffect
        seen = counts.arrivals
        if (reduced) return@LaunchedEffect
        angle.animateTo(0f, keyframes {
            durationMillis = WIGGLE_MS
            for ((part, degrees) in listOf(0.15f to 14f, 0.3f to -12f, 0.45f to 9f, 0.6f to -6f, 0.75f to 3f)) degrees at (WIGGLE_MS * part).toInt()
        })
    }
    ShellIcon(
        if (counts.unread > 0) "bell" else if (counts.count > 0) "bell-plain" else "bell-outline",
        Modifier.graphicsLayer { rotationZ = angle.value; transformOrigin = TransformOrigin(0.5f, 0.1f) },
        tint = tint,
    )
}
