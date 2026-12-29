package org.opentubex.app.design

import android.os.SystemClock
import android.util.Log
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.hypot
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

private const val TOUCH_AGE_MS = 5_000L
private const val RECORDING_TIMEOUT_MS = 250L
/** How far a cookie of size 1 covers in every direction from its center. */
internal const val COOKIE_INNER_RADIUS = 0.4f

/**
 * Shows the theme of the settings. A new one grows over a picture of the old one
 * from the control that was touched, as src/renderer/helpers/themeReveal.js does.
 */
@Composable
internal fun RevealedTheme(content: @Composable () -> Unit) {
    val target = Themes.palette(isSystemInDarkTheme())
    var shown by remember { mutableStateOf(target) }
    val reveal = remember { Reveal() }
    val layer = rememberGraphicsLayer()
    val lifecycle = LocalLifecycleOwner.current.lifecycle

    LaunchedEffect(target) {
        if (target === shown) return@LaunchedEffect
        val animates = !Themes.isPreviewing && InterfaceMotion.scaleFactor > 0f && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        if (animates) {
            try {
                val drawn = CompletableDeferred<Unit>()
                reveal.recording = drawn
                // A window that is covered may not draw at all.
                if (withTimeoutOrNull(RECORDING_TIMEOUT_MS) { drawn.await() } != null) reveal.picture = layer.toImageBitmap()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                // Before Android 9, pages with some kinds of images cannot be captured.
                Log.i("OpenTubeXTheme", "The theme changes without an animation", error)
            } finally {
                reveal.recording = null
            }
        }
        shown = target
        reveal.run()
    }

    OtxTheme(shown) {
        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(Unit) {
                    awaitPointerEventScope {
                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            event.changes.firstOrNull { it.changedToDownIgnoreConsumed() }?.let { reveal.onTouch(it.position) }
                        }
                    }
                }
                .drawWithContent {
                    val recording = reveal.recording
                    if (recording != null) {
                        layer.record { this@drawWithContent.drawContent() }
                        drawLayer(layer)
                        recording.complete(Unit)
                    } else {
                        drawContent()
                    }
                    with(reveal) { drawPicture() }
                },
        ) { content() }
    }
}

private class Reveal {
    /** Waits for the page to draw into the layer that becomes the [picture]. */
    var recording by mutableStateOf<CompletableDeferred<Unit>?>(null)
    var picture by mutableStateOf<ImageBitmap?>(null)
    private val progress = Animatable(0f)
    private val cookie = OtxPolygons.cookie9
    private val hole = Path()
    private var touch = Offset.Unspecified
    private var touchedAt = 0L

    fun onTouch(position: Offset) {
        touch = position
        touchedAt = SystemClock.uptimeMillis()
    }

    suspend fun run() {
        if (picture == null) return
        try {
            if (SystemClock.uptimeMillis() - touchedAt > TOUCH_AGE_MS) touch = Offset.Unspecified
            progress.snapTo(0f)
            // The hole covers the window at 1, where the spring would only overshoot.
            progress.updateBounds(upperBound = 1f)
            progress.animateTo(1f, OtxMotion.defaultSpatial())
        } finally {
            picture = null
        }
    }

    fun ContentDrawScope.drawPicture() {
        val old = picture ?: return
        val center = if (touch.isValid()) touch else size.run { Offset(width / 2, height / 2) }
        val farthest = listOf(Offset.Zero, Offset(size.width, 0f), Offset(0f, size.height), Offset(size.width, size.height))
            .maxOf { hypot(it.x - center.x, it.y - center.y) }
        val diameter = farthest / COOKIE_INNER_RADIUS * progress.value
        hole.rewind()
        hole.addPolygon(cookie, center - Offset(diameter / 2, diameter / 2), Size(diameter, diameter))
        clipPath(hole, ClipOp.Difference) { drawImage(old) }
    }

    private fun Offset.isValid() = x.isFinite() && y.isFinite()
}
