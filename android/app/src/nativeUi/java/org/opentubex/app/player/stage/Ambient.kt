package org.opentubex.app.player.stage

import android.graphics.Canvas as BitmapCanvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.toSize
import androidx.core.graphics.createBitmap
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.BehindWindow
import org.opentubex.app.design.Grayscale
import org.opentubex.app.design.Otx
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.PlayerModel

private const val WIDTH = 80
private const val HEIGHT = 45
private val WHOLE = Rect(0, 0, WIDTH, HEIGHT)
private val FILTERED = Paint(Paint.FILTER_BITMAP_FLAG)
private const val INTERVAL_MS = 100L
/** A paused video needs this many more samples until its colors have settled. */
private const val SETTLING_SAMPLES = 16
private const val BLEND = 0.14f
/** How far the colors run into each other behind the whole window, in samples. */
private const val BACKDROP_BLUR = 5

/** The colors of the video, blended over time so that cuts do not flash. */
internal class AmbientColors {
    private val sample = createBitmap(WIDTH, HEIGHT)
    private val turned = createBitmap(WIDTH, HEIGHT)
    private val pixels = IntArray(WIDTH * HEIGHT)
    private val softPixels = IntArray(WIDTH * HEIGHT)
    private val levels = FloatArray(WIDTH * HEIGHT * 3)
    private var isFirst = true
    private val picture = createBitmap(WIDTH, HEIGHT)
    val image: ImageBitmap = picture.asImageBitmap()
    private val softPicture = createBitmap(WIDTH, HEIGHT)
    /** The same without any shapes, as a blur over the whole window would cost too much. */
    val softImage: ImageBitmap = softPicture.asImageBitmap()
    /** Changes with the images, whose drawing reads it. */
    var version by mutableIntStateOf(0)
        private set

    /** Takes the colors of the frame that shows for [show]. False when there is none. */
    suspend fun sample(rotation: Int, isMirrored: Boolean, softens: Boolean): Boolean {
        // The one for the glass of the controls will do.
        val copy = PictureCopies.latest()
        if (copy == null && !VideoSurface.copyInto(sample)) return false
        withContext(Dispatchers.Default) {
            if (copy != null) BitmapCanvas(sample).drawBitmap(copy, null, WHOLE, FILTERED)
            val shown = if (rotation == 0 && !isMirrored) sample else turned.also {
                val matrix = Matrix().apply {
                    postTranslate(-WIDTH / 2f, -HEIGHT / 2f)
                    postRotate(rotation.toFloat())
                    if (rotation % 180 != 0) postScale(WIDTH.toFloat() / HEIGHT, HEIGHT.toFloat() / WIDTH)
                    if (isMirrored) postScale(-1f, 1f)
                    postTranslate(WIDTH / 2f, HEIGHT / 2f)
                }
                BitmapCanvas(it).drawBitmap(sample, matrix, FILTERED)
            }
            shown.getPixels(pixels, 0, WIDTH, 0, 0, WIDTH, HEIGHT)
            blend()
            if (softens) {
                pixels.copyInto(softPixels)
                repeat(2) { blurRows(softPixels, WIDTH, HEIGHT); blurColumns(softPixels, WIDTH, HEIGHT) }
            }
        }
        return true
    }

    fun show(softens: Boolean) {
        picture.setPixels(pixels, 0, WIDTH, 0, 0, WIDTH, HEIGHT)
        if (softens) softPicture.setPixels(softPixels, 0, WIDTH, 0, 0, WIDTH, HEIGHT)
        version++
    }

    private fun blend() {
        val part = if (isFirst) 1f else BLEND
        isFirst = false
        for (index in pixels.indices) {
            val color = pixels[index]
            for (channel in 0 until 3) {
                val at = index * 3 + channel
                levels[at] += (((color shr (16 - 8 * channel)) and 0xFF) - levels[at]) * part
            }
            pixels[index] = opaque(levels[index * 3].toInt(), levels[index * 3 + 1].toInt(), levels[index * 3 + 2].toInt())
        }
    }

    private fun blurRows(pixels: IntArray, width: Int, height: Int) {
        for (row in 0 until height) blurLine(pixels, row * width, 1, width)
    }

    private fun blurColumns(pixels: IntArray, width: Int, height: Int) {
        for (column in 0 until width) blurLine(pixels, column, width, height)
    }

    private val line = IntArray(maxOf(WIDTH, HEIGHT))

    /** Replaces each pixel of a line with the mean of its neighbors, whose sum moves along. */
    private fun blurLine(pixels: IntArray, start: Int, step: Int, length: Int) {
        for (index in 0 until length) line[index] = pixels[start + index * step]
        var red = 0
        var green = 0
        var blue = 0
        fun add(index: Int, sign: Int) {
            val color = line[index.coerceIn(0, length - 1)]
            red += sign * (color shr 16 and 0xFF)
            green += sign * (color shr 8 and 0xFF)
            blue += sign * (color and 0xFF)
        }
        for (index in -BACKDROP_BLUR..BACKDROP_BLUR) add(index, 1)
        val count = 2 * BACKDROP_BLUR + 1
        for (index in 0 until length) {
            pixels[start + index * step] = opaque(red / count, green / count, blue / count)
            add(index + BACKDROP_BLUR + 1, 1)
            add(index - BACKDROP_BLUR, -1)
        }
    }

    private fun opaque(red: Int, green: Int, blue: Int) = (0xFF shl 24) or (red shl 16) or (green shl 8) or blue
}

/** The light that the video casts around itself, and with a setting on the whole window. */
internal object Ambient {
    /** Null while nothing glows. */
    var colors: AmbientColors? by mutableStateOf(null)
        private set
    private var backdrop: (DrawScope.(origin: Offset) -> Unit)? by mutableStateOf(null)
    /** Ends together with the page of the video, as the page that follows would flash until the next composition otherwise. */
    val glow by derivedStateOf { backdrop?.takeIf { PlayerStage.isOnPage } }

    @Composable
    fun Follow(model: PlayerModel, state: PlayerState, place: PlayerStage.Place) {
        val isEnabled by rememberSetting("ambientMode", false)
        val expands by rememberSetting("expandedAmbientMode", false)
        val window = LocalWindowInfo.current.containerSize
        val aspect = state.video?.aspectRatio?.let { if (model.options.rotation % 180 == 0) it else 1 / it }
        // In fullscreen, only the bars beside the picture and the panels show it.
        val hasRoom = place != PlayerStage.Place.Fullscreen || PlayerStage.docks.open.isNotEmpty() ||
            aspect != null && PictureGeometry.fit(window.toSize(), aspect).let { window.width - it.width > 1 || window.height - it.height > 1 }
        // On other pages the video is only a guest, whose light stays out of them.
        val glows = isEnabled && hasRoom && state.hasFirstFrame && !model.showsArtwork(state) && !model.isVr(state) && !model.options.hideVideo &&
            (place == PlayerStage.Place.Inline || place == PlayerStage.Place.Fullscreen || expands && place == PlayerStage.Place.Mini && PlayerStage.isOnPage)
        DisposableEffect(glows) {
            colors = if (glows) AmbientColors() else null
            onDispose { colors = null }
        }
        val current = colors
        val fillsWindow = current != null && expands && place != PlayerStage.Place.Fullscreen
        DisposableEffect(current, fillsWindow, window) {
            if (fillsWindow && current != null) backdrop = { origin -> drawBackdrop(current, model, origin, window) }
            onDispose { backdrop = null }
        }
        if (current == null) return
        val options by rememberUpdatedState(model.options)
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        // The way to the mini player and back needs every frame for itself.
        val rests = PlayerStage.mini.isMoving
        LaunchedEffect(current, state.isPlaying, state.key, rests, fillsWindow, options.rotation, options.mirrored) {
            if (rests) return@LaunchedEffect
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                snapshotFlow { model.controller.firstFrames }.collectLatest {
                    var left = SETTLING_SAMPLES
                    while (state.isPlaying || left-- > 0) {
                        if (current.sample(options.rotation, options.mirrored, softens = fillsWindow)) {
                            if (state.isPlaying) BehindWindow.awaitNextFrame()
                            current.show(softens = fillsWindow)
                        }
                        delay(INTERVAL_MS)
                    }
                }
            }
        }
    }
}

/** A glow in the colors of the video, behind or around it. */
@Composable
internal fun AmbientGlow(colors: AmbientColors, opacity: Float, blur: Dp, model: PlayerModel, modifier: Modifier = Modifier) {
    val strength by rememberSetting("ambientModeStrength", 50)
    Canvas(
        // Before Android 12, the picture is only stretched, which is nearly as soft.
        modifier.then(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Modifier.blur(blur, BlurredEdgeTreatment.Unbounded) else Modifier),
    ) {
        if (colors.version > 0) drawImage(
            colors.image, dstSize = IntSize(size.width.toInt(), size.height.toInt()), alpha = (opacity * strength / 50f).coerceIn(0f, 1f), colorFilter = Grayscale.contentFilter(model.page.downloaded),
            filterQuality = FilterQuality.High,
        )
    }
}

private fun DrawScope.drawBackdrop(colors: AmbientColors, model: PlayerModel, origin: Offset, window: IntSize) {
    if (colors.version > 0) drawImage(
        colors.softImage, dstOffset = origin.round(), dstSize = window, alpha = (0.32f * Settings.get("ambientModeStrength", 50) / 50f).coerceIn(0f, 1f),
        colorFilter = Grayscale.contentFilter(model.page.downloaded), filterQuality = FilterQuality.High,
    )
}

/** The light around the player on its page: a bright edge, and a dim one that reaches further down. */
@Composable
internal fun BoxScope.AmbientHalo(model: PlayerModel) {
    val colors = Ambient.colors ?: return
    val width = Otx.window.width
    val blur = (width * 0.04f).coerceIn(24.dp, 52.dp)
    AmbientGlow(colors, 0.2f, (width * 0.05f).coerceIn(32.dp, 72.dp), model, Modifier.matchParentSize().reaching(1.08f, 1.37f))
    AmbientGlow(colors, 0.42f, blur, model, Modifier.matchParentSize().reaching(1.08f, 1.14f))
}

/** Is larger than its place without taking more room. A little of it reaches out at the top, and most at the bottom. */
private fun Modifier.reaching(width: Float, height: Float) = layout { measurable, constraints ->
    val inner = measurable.measure(Constraints.fixed((constraints.maxWidth * width).toInt(), (constraints.maxHeight * height).toInt()))
    layout(constraints.maxWidth, constraints.maxHeight) { inner.place((constraints.maxWidth - inner.width) / 2, -(constraints.maxHeight * 0.05f).toInt()) }
}
