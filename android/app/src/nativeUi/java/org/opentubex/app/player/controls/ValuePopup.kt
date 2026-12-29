package org.opentubex.app.player.controls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.opentubex.app.core.t
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.tabular

/** What a gesture or key just changed, such as the volume. */
@Stable
class ValuePopup {
    class Value(val text: String, val icon: String?, val level: Float?, val stays: Boolean)

    var value: Value? by mutableStateOf(null)
        private set

    /**
     * @param level from 0 to 1, drawn as a bar
     * @param stays until [hide], for as long as a finger holds it
     */
    fun show(text: String, icon: String? = null, level: Float? = null, stays: Boolean = false) {
        value = Value(text, icon, level, stays)
    }

    /** An end of the part that repeats. */
    fun showAbPoint(isStart: Boolean, seconds: Double) = show("${t(if (isStart) "Video.Player.A-B Repeat.Point A" else "Video.Player.A-B Repeat.Point B")} ${formatExactTime(seconds)}", "player:abRepeat")

    fun hide() {
        value = null
    }
}

private const val VISIBLE_MS = 2_000L

@Composable
internal fun ValuePopupView(popup: ValuePopup, modifier: Modifier = Modifier) {
    val value = popup.value
    var shown by remember { mutableStateOf(value) }
    if (value != null) shown = value
    LaunchedEffect(value) {
        if (value == null || value.stays) return@LaunchedEffect
        delay(VISIBLE_MS)
        popup.hide()
    }
    AnimatedVisibility(
        value != null, modifier,
        enter = fadeIn(Otx.motion.fastEffects()) + scaleIn(Otx.motion.fastSpatial(), initialScale = 0.8f),
        exit = fadeOut(tween(150)) + scaleOut(tween(150), targetScale = 0.92f),
    ) {
        val current = shown ?: return@AnimatedVisibility
        Row(
            Modifier.clip(Otx.shapes.full).background(Color.Black.copy(alpha = 0.6f)).heightIn(min = 48.dp)
                .padding(start = if (current.icon == null) 20.dp else 6.dp, end = 20.dp).padding(vertical = 6.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            if (current.icon != null) ControlFillScope {
                Box(Modifier.size(36.dp).background(Otx.colors.primary, CircleShape), Alignment.Center) {
                    FtIcon(current.icon, null, Modifier.size(20.dp), tint = Otx.colors.onPrimary)
                }
            }
            if (current.level != null) LevelBar(current.level)
            Text(current.text, style = Otx.type.label.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold).tabular(), color = Color.White, maxLines = 2)
        }
    }
}

@Composable
private fun LevelBar(level: Float) {
    val color = Otx.colors.primary
    Canvas(Modifier.size(112.dp, 6.dp)) {
        val gap = 4.dp.toPx()
        val radius = CornerRadius(size.height / 2)
        val end = size.width * level.coerceIn(0f, 1f)
        if (end > size.height) drawRoundRect(color, size = Size(maxOf(size.height, end - gap / 2), size.height), cornerRadius = radius)
        val rest = if (end > 0f) end + gap / 2 else 0f
        if (rest < size.width - size.height) drawRoundRect(color.copy(alpha = 0.38f), Offset(rest, 0f), Size(size.width - rest, size.height), radius)
        drawCircle(color, size.height / 3, Offset(size.width - size.height / 2, size.height / 2))
    }
}
