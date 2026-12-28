package org.opentubex.app.player.stage

import android.view.TextureView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.neverEqualPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.viewinterop.AndroidView
import kotlin.math.roundToInt
import org.opentubex.app.design.LocalWindowBackdrop

/** How the picture of the current video looks, wherever it is. */
class PictureLook(
    val aspectRatio: Float,
    /** Fills the box and leaves out what is too much, as Shorts and the mini player do. */
    val covers: Boolean = false,
    val zoom: () -> Float = { 1f },
    val offset: () -> Offset = { Offset.Zero },
    /** In degrees, which can pass over 360 while it turns. */
    val rotation: () -> Float = { 0f },
    val isMirrored: Boolean = false,
    val kind: VideoSurface.Kind = VideoSurface.Kind.Surface,
) {
    /** Whether width and height have changed places. */
    fun isQuarterTurned() = (rotation() / 90f).roundToInt() % 2 != 0
}

/**
 * The place of the video. Only one of them has it at a time, the one with
 * [isActive]. [onPlaced] gets the part of the box that the picture covers.
 *
 * @param isCovered whether something still hides the picture completely, which surfaces above then blur instead
 * @param background around the picture, transparent for a glow behind it
 */
@Composable
fun VideoPicture(look: PictureLook, isActive: Boolean, modifier: Modifier = Modifier, isCovered: Boolean = false, background: Color = Color.Black, onPlaced: (Rect) -> Unit = {}, content: @Composable BoxScope.() -> Unit = {}) {
    var size by remember { mutableStateOf(Size.Zero) }
    var coordinates by remember { mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy()) }
    val recording = LocalWindowBackdrop.current
    val fitted = PictureGeometry.fit(size, if (look.isQuarterTurned()) 1 / look.aspectRatio else look.aspectRatio, look.covers)
    SideEffect { onPlaced(fitted) }

    fun move(to: LayoutCoordinates?) {
        if (!isActive || look.kind != VideoSurface.Kind.Surface || to == null || !to.isAttached) return
        val rect = PictureGeometry.zoomed(PictureGeometry.fit(to.size.toSize(), look.aspectRatio, look.covers), look.zoom(), look.offset())
        // Moving layers around it, such as those of a page that slides, scale and shift it as well.
        val origin = to.positionInWindow()
        val end = to.localToWindow(Offset(to.size.width.toFloat(), to.size.height.toFloat()))
        val scaleX = if (to.size.width == 0) 1f else (end.x - origin.x) / to.size.width
        val scaleY = if (to.size.height == 0) 1f else (end.y - origin.y) / to.size.height
        fun Rect.inWindow() = Rect(origin.x + left * scaleX, origin.y + top * scaleY, origin.x + right * scaleX, origin.y + bottom * scaleY)
        VideoSurface.moveTo(rect.inWindow())
        recording?.cutHole(if (isCovered) Rect.Zero else rect.intersect(to.size.toSize().toRect()).inWindow())
    }
    DisposableEffect(recording, isActive, look.kind) {
        if (isActive && look.kind == VideoSurface.Kind.Texture && recording != null) VideoSurface.Texture.onFrame = recording::notifyChanged
        onDispose {
            recording?.cutHole(Rect.Zero)
            if (isActive) VideoSurface.Texture.onFrame = {}
        }
    }

    Box(
        modifier
            .onSizeChanged { size = it.toSize() }
            .onGloballyPositioned {
                coordinates = it
                move(it)
            }
            .clipToBounds()
            .drawBehind {
                drawRect(background)
                if (!isActive || look.kind != VideoSurface.Kind.Surface) return@drawBehind
                val picture = PictureGeometry.zoomed(PictureGeometry.fit(this.size, look.aspectRatio, look.covers), look.zoom(), look.offset())
                    .intersect(this.size.toRect())
                move(coordinates)
                // The surface is behind the window, which has to be transparent here for it to show.
                if (picture.width > 0 && picture.height > 0) drawRect(Color.Transparent, picture.topLeft, picture.size, blendMode = BlendMode.Clear)
            },
    ) {
        if (isActive && look.kind == VideoSurface.Kind.Texture) TexturePicture(look, fitted)
        content()
    }
    if (isActive) SideEffect { VideoSurface.show(look.kind) }
}

@Composable
private fun BoxScope.TexturePicture(look: PictureLook, fitted: Rect) {
    var current by remember { mutableStateOf<TextureView?>(null) }
    DisposableEffect(current) { onDispose { current?.let(VideoSurface.Texture::leave) } }
    AndroidView(
        VideoSurface.Texture::create,
        Modifier.fillMaxSize().graphicsLayer {
            // The view fills the box, so it is scaled to the picture's own shape before it turns.
            val quarter = look.isQuarterTurned()
            val width = if (quarter) fitted.height else fitted.width
            val height = if (quarter) fitted.width else fitted.height
            if (size.width <= 0f || size.height <= 0f) return@graphicsLayer
            transformOrigin = TransformOrigin.Center
            rotationZ = look.rotation()
            val zoom = look.zoom()
            translationX = look.offset().x * fitted.width * (zoom - 1) / 2
            translationY = look.offset().y * fitted.height * (zoom - 1) / 2
            scaleX = width / size.width * zoom * (if (look.isMirrored) -1 else 1)
            scaleY = height / size.height * zoom
        },
        update = {
            current = it
            VideoSurface.Texture.showIn(it)
        },
    )
}
