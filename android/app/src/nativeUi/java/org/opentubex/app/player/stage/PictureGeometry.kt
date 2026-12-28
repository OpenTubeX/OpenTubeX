package org.opentubex.app.player.stage

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Where the picture is in its box, and how zooming moves it. See src/renderer/helpers/player/videoZoom.js. */
object PictureGeometry {
    val ZOOM_LEVELS = listOf(1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f)
    const val MAX_ZOOM = 3f
    /** Pinching goes on until the picture fills the display, as portrait videos need more for that. */
    private const val MAX_FILL_ZOOM = 8f
    private const val SNAP_DISTANCE = 0.08f
    private const val GLOW_DISTANCE = 0.1f

    /** The picture without zoom: as large as fits, or as large as covers the box. */
    fun fit(box: Size, aspectRatio: Float, covers: Boolean = false): Rect {
        if (box.minDimension <= 0f || aspectRatio <= 0f) return Rect.Zero
        val wide = Size(box.width, box.width / aspectRatio)
        val tall = Size(box.height * aspectRatio, box.height)
        val size = if ((wide.height <= box.height) != covers) wide else tall
        return Rect(Offset((box.width - size.width) / 2, (box.height - size.height) / 2), size)
    }

    /** [offset] is from -1 to 1 in both directions, as far as the zoom leaves room. */
    fun zoomed(rect: Rect, zoom: Float, offset: Offset): Rect {
        if (zoom == 1f) return rect
        val size = Size(rect.width * zoom, rect.height * zoom)
        val center = rect.center + Offset(offset.x * rect.width * (zoom - 1) / 2, offset.y * rect.height * (zoom - 1) / 2)
        return Rect(center - Offset(size.width / 2, size.height / 2), size)
    }

    /** The zoom at which the picture leaves no bars in the box, null when that needs none or too much. */
    fun fillZoom(box: Size, fitted: Rect): Float? {
        if (fitted.isEmpty) return null
        return max(box.width / fitted.width, box.height / fitted.height).takeIf { it > 1f && it <= MAX_FILL_ZOOM }
    }

    fun step(zoom: Float, up: Boolean): Float =
        if (up) ZOOM_LEVELS.firstOrNull { it > zoom + 0.001f } ?: max(zoom, MAX_ZOOM) else ZOOM_LEVELS.lastOrNull { it < zoom - 0.001f } ?: 1f

    class Pinch(val zoom: Float, val offset: Offset)

    /** Keeps what was between the fingers there. All points are relative to the center of the picture without zoom. */
    fun pinch(startZoom: Float, startOffset: Offset, startFocal: Offset, focal: Offset, scale: Float, size: Size, maxZoom: Float): Pinch {
        val zoom = min(max(maxZoom, startZoom), max(1f, startZoom * scale))
        fun axis(length: Float, offset: Float, from: Float, to: Float): Float {
            val content = (from - offset * length * (startZoom - 1) / 2) / startZoom
            val range = length * (zoom - 1) / 2
            return if (range <= 0f) 0f else ((to - zoom * content) / range).coerceIn(-1f, 1f)
        }
        return Pinch(zoom, Offset(axis(size.width, startOffset.x, startFocal.x, focal.x), axis(size.height, startOffset.y, startFocal.y, focal.y)))
    }

    /** From 0 to 1, how close the zoom is to filling the display. */
    fun fillProximity(zoom: Float, fill: Float?): Float = if (fill == null) 0f else max(0f, 1 - abs(zoom - fill) / GLOW_DISTANCE)
    fun snapsToFill(zoom: Float, fill: Float?): Boolean = fill != null && abs(zoom - fill) <= SNAP_DISTANCE
}
