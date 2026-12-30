package org.opentubex.app.shell

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.hypot
import kotlin.math.sin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.opentubex.app.R
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.COOKIE_INNER_RADIUS
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.design.OtxPolygons
import org.opentubex.app.design.addPolygon
import org.opentubex.app.shell.ui.labeled

private val COOKIE_SIZE = 160.dp
/** The logo's share of the cookie. */
private const val LOGO_SHARE = 0.6f
private const val SIGN_FADE_MS = 140
private const val PROGRESS_FADE_MS = 120

/**
 * Covers the app until its first page can show: the sign in a turning cookie.
 * A window in the same shape then opens and uncovers the app, see
 * src/renderer/helpers/startupSplash.js.
 *
 * @param isBlank shows only the background, as the user turned the splash off
 */
@Composable
internal fun Splash(isReady: Boolean, isBlank: Boolean, onGone: () -> Unit, modifier: Modifier = Modifier) {
    val reduced = Otx.reducedMotion
    val reveal = remember { Animatable(0f) }
    val sign = remember { Animatable(1f) }
    val progress = remember { Animatable(1f) }
    LaunchedEffect(isReady) {
        if (!isReady) return@LaunchedEffect
        if (!reduced && !isBlank) coroutineScope {
            launch { sign.animateTo(0f, tween(SIGN_FADE_MS, easing = EaseOut)) }
            launch { progress.animateTo(0f, tween(PROGRESS_FADE_MS, easing = LinearEasing)) }
            // The window covers the corners at 1, from where the spring would only overshoot.
            reveal.updateBounds(upperBound = 1f)
            reveal.animateTo(1f, OtxMotion.fastSpatial())
        }
        onGone()
    }
    val colors = Otx.colors
    if (!isReady) BehindSystemBars(BarLevel.Splash, colors.background, colors.background)
    val container = colors.primary.copy(alpha = 0.24f).compositeOver(colors.background)
    val content = colors.primary.copy(alpha = 0.4f).compositeOver(if (colors.isDark) Color(0xFFEEEEEE) else Color(0xFF212121))
    val turn = if (reduced || isBlank) null else {
        rememberInfiniteTransition(label = "splash").animateFloat(0f, 360f, infiniteRepeatable(tween(12_000, easing = LinearEasing), RepeatMode.Restart), label = "turn")
    }
    val logo = painterResource(R.drawable.logo_mark)
    val cookie = remember { Path() }
    Box(
        modifier
            .fillMaxSize()
            .labeled("OpenTubeX")
            .pointerInput(Unit) {}
            .drawBehind {
                fun cookieOf(diameter: Float) = cookie.apply {
                    rewind()
                    addPolygon(OtxPolygons.cookie9, center - Offset(diameter / 2, diameter / 2), Size(diameter, diameter))
                }
                val rest = COOKIE_SIZE.toPx()
                val full = hypot(size.width, size.height) / 2 / COOKIE_INNER_RADIUS
                if (reveal.value == 0f) drawRect(colors.background)
                else clipPath(cookieOf(full * reveal.value), ClipOp.Difference) { drawRect(colors.background) }
                if (isBlank) return@drawBehind
                // The sign grows ahead of the window's edge while it fades.
                val diameter = rest + (full - rest) * reveal.value
                rotate(turn?.value ?: 0f) { drawPath(cookieOf(diameter), container, sign.value) }
                val side = diameter * LOGO_SHARE
                translate(center.x - side / 2, center.y - side / 2) { with(logo) { draw(Size(side, side), sign.value, ColorFilter.tint(content)) } }
            },
        contentAlignment = Alignment.Center,
    ) {
        // Below the cookie, which stays in the middle of the screen.
        if (!isBlank) WavyProgress(colors.primary, container, Modifier.offset(y = COOKIE_SIZE / 2 + 28.dp + 6.dp).graphicsLayer { alpha = progress.value })
    }
}

/** A wave that travels along a line for as long as the app loads, see src/renderer/startup/splash.css. */
@Composable
private fun WavyProgress(color: Color, track: Color, modifier: Modifier = Modifier) {
    val transition = if (Otx.reducedMotion) null else rememberInfiniteTransition(label = "progress")
    val position = transition?.animateFloat(-0.27f, 0.855f, infiniteRepeatable(tween(1800, easing = CubicBezierEasing(0.4f, 0f, 0.6f, 1f)), RepeatMode.Restart), label = "position")
    val phase = transition?.animateFloat(0f, 1f, infiniteRepeatable(tween(500, easing = LinearEasing), RepeatMode.Restart), label = "phase")
    Canvas(modifier.size(160.dp, 12.dp)) {
        val stroke = 4.dp.toPx()
        val middle = size.height / 2
        val start = (position?.value ?: 0.27f) * size.width
        val end = start + 0.45f * size.width
        clipRect(start, 0f, end, size.height, ClipOp.Difference) {
            drawLine(track, Offset(stroke / 2, middle), Offset(size.width - stroke / 2, middle), stroke, StrokeCap.Round)
        }
        // A gap sets it apart from the line.
        val (left, right) = maxOf(start + stroke, 0f) to minOf(end - stroke, size.width)
        if (right <= left) return@Canvas
        val length = 24.dp.toPx()
        val travel = phase?.value ?: 0f
        val wave = Path()
        var x = left
        while (true) {
            val y = middle + sin(((x - start) / length - travel) * 2 * PI).toFloat() * 3.dp.toPx()
            if (x == left) wave.moveTo(x, y) else wave.lineTo(x, y)
            if (x == right) break
            x = minOf(x + 2f, right)
        }
        clipRect(left, 0f, right, size.height) { drawPath(wave, color, style = Stroke(stroke, cap = StrokeCap.Round)) }
    }
}
