package org.opentubex.app.player.controls

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.HoverTooltip
import org.opentubex.app.design.Otx

/** Buttons on the video look the same in every theme. */
internal val OnVideo = Color.White

private const val SQRT1_2 = 0.7071f
private val STANDARD = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)

/**
 * A button on the video with only an icon.
 *
 * @param isOn for a toggle, null for a button that only does something
 */
@Composable
internal fun PlayerButton(
    icon: String, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, size: Dp = 48.dp, shape: Dp = 40.dp, iconSize: Dp = 24.dp,
    fill: Color = Color.Transparent, isOn: Boolean? = null, enabled: Boolean = true, isCrossedOut: Boolean = false, onLongClick: (() -> Unit)? = null,
) = PlayerSurface(label, onClick, modifier.size(size), shape, fill, isOn, enabled, onLongClick) {
    Box(Modifier.size(iconSize)) {
        val slash by animateFloatAsState(if (isCrossedOut) 1f else 0f, tween(200, easing = STANDARD), label = "slash")
        FtIcon(icon, null, Modifier.size(iconSize).graphicsLayer { alpha = if (enabled) 1f else 0.4f }.crossedOut { slash }, OnVideo)
    }
}

/** Strikes an icon through, for captions that are off. @param reach how far the line has grown */
internal fun Modifier.crossedOut(reach: () -> Float = { 1f }) = drawWithContent {
    drawContent()
    val width = 2.5.dp.toPx()
    val half = (13.dp.toPx() - width / 2) * SQRT1_2 * reach()
    if (half > 0f) drawLine(OnVideo, Offset(center.x - half, center.y - half), Offset(center.x + half, center.y + half), width, StrokeCap.Round)
}

/** Anything on the video that reacts to touch, the mouse and a remote. */
@Composable
internal fun PlayerSurface(
    label: String, onClick: () -> Unit, modifier: Modifier = Modifier, shape: Dp? = null, fill: Color = Color.Transparent, isOn: Boolean? = null, enabled: Boolean = true,
    onLongClick: (() -> Unit)? = null, corner: Dp = 20.dp, content: @Composable BoxScope.() -> Unit,
) {
    val interactions = remember { MutableInteractionSource() }
    val isPressed by interactions.collectIsPressedAsState()
    val isFocused by interactions.collectIsFocusedAsState()
    val roundness = Otx.shapes.roundness
    Box(
        modifier
            .semantics {
                contentDescription = label
                if (isOn != null) stateDescription = if (isOn) t("Yes") else t("No")
            }
            .combinedClickable(interactions, null, enabled = enabled, role = Role.Button, onLongClick = onLongClick, onClick = onClick)
            .drawBehind {
                val area = if (shape == null) this.size else Size(minOf(shape.toPx(), this.size.width), minOf(shape.toPx(), this.size.height))
                val start = Offset((this.size.width - area.width) / 2, (this.size.height - area.height) / 2)
                val radius = CornerRadius(minOf((shape?.let { it / 2 } ?: corner).toPx() * roundness, area.minDimension / 2))
                if (fill.alpha > 0f) drawRoundRect(fill, start, area, radius)
                if (isPressed) drawRoundRect(OnVideo.copy(alpha = 0.14f), start, area, radius)
                if (isFocused) drawRoundRect(OnVideo, start, area, radius, Stroke(2.dp.toPx()))
            },
        Alignment.Center,
    ) {
        content()
        HoverTooltip(label, interactions)
    }
}

/** The rounded glass behind one control of the bar or a group of them, or nothing with the classic look. */
@Composable
internal fun Modifier.barGlass(isGlass: Boolean, glass: Glass = Glass.Pill): Modifier =
    if (isGlass) glass(glass, VisiblePart(height = 40.dp, radius = 20.dp * Otx.shapes.roundness)) else this

/** The corners of both halves on a grid of 24, see `.ft-play-pause-morph-icon` in controlBar.css. */
private val PLAY = floatArrayOf(8f, 6f, 11.5f, 8.1f, 11.5f, 15.9f, 8f, 18f, 11.5f, 8.1f, 18f, 12f, 18f, 12f, 11.5f, 15.9f)
private val PAUSE = floatArrayOf(6.45f, 5.48f, 10.15f, 5.48f, 10.15f, 18.52f, 6.45f, 18.52f, 13.85f, 5.48f, 17.55f, 5.48f, 17.55f, 18.52f, 13.85f, 18.52f)

private val PLAY_SIZE = 64.dp

/** The button in the middle of the video, whose triangle turns into two bars. */
@Composable
internal fun PlayButton(isPlaying: Boolean, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, fill: Color = Color.Black.copy(alpha = 0.2f), isRinged: Boolean = false) {
    val ring = Otx.colors.primary
    val morph by animateFloatAsState(if (isPlaying) 1f else 0f, tween(180, easing = STANDARD), label = "play")
    val path = remember { Path() }
    PlayerSurface(label, onClick, modifier.size(PLAY_SIZE).drawBehind { if (isRinged) drawCircle(ring, size.minDimension / 2 + 4.5.dp.toPx(), style = Stroke(3.dp.toPx())) }, PLAY_SIZE, fill) {
        Box(
            Modifier.size(52.dp).drawBehind {
                fun at(index: Int) = lerp(PLAY[index], PAUSE[index], morph) * size.width / 24
                path.rewind()
                for (corner in 0 until 8) {
                    if (corner % 4 == 0) path.moveTo(at(2 * corner), at(2 * corner + 1)) else path.lineTo(at(2 * corner), at(2 * corner + 1))
                    if (corner % 4 == 3) path.close()
                }
                drawPath(path, OnVideo)
            },
        )
    }
}

/**
 * Previous, play and next in the middle of the video, where play stays centered when a neighbor is missing.
 *
 * @param isRinged whether the keys are on the video itself, which play it too
 */
@Composable
internal fun CenterButtons(
    isPlaying: Boolean, label: String, showsPlay: Boolean, isRinged: Boolean, hasPrevious: Boolean, hasNext: Boolean, previousLabel: String, nextLabel: String,
    onPlay: () -> Unit, onSkip: (toNext: Boolean) -> Unit, modifier: Modifier = Modifier,
) {
    Row(modifier, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        SkipButton(hasPrevious, "player:previous", previousLabel) { onSkip(false) }
        if (showsPlay) PlayButton(isPlaying, label, onPlay, isRinged = isRinged) else Box(Modifier.size(PLAY_SIZE))
        SkipButton(hasNext, "player:next", nextLabel) { onSkip(true) }
    }
}

@Composable
private fun SkipButton(isShown: Boolean, icon: String, label: String, onClick: () -> Unit) {
    if (!isShown) return Box(Modifier.size(48.dp))
    // Only a shadow, so that play stands out and the icon stays legible over a bright video.
    val shadow = remember { Brush.radialGradient(listOf(Color.Black.copy(alpha = 0.25f), Color.Transparent)) }
    PlayerButton(icon, label, onClick, Modifier.drawBehind { drawCircle(shadow, size.minDimension * 0.36f) }, size = 48.dp, shape = 48.dp, iconSize = 36.dp)
}
