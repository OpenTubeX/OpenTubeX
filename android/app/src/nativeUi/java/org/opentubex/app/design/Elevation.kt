package org.opentubex.app.design

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.platform.InspectorInfo
import kotlin.math.ceil
import kotlin.math.roundToInt

/** One `box-shadow` of CSS, in dp. */
internal class BoxShadow(val y: Int, val blur: Int, val alpha: Float, val spread: Int = 0)

/**
 * The shadows of what lies above the page, as the WebView interface gives them
 * with `box-shadow`. Android's own elevation puts its light above the window, so
 * a sheet at the bottom would hardly have an edge in light themes.
 */
enum class Elevation(internal vararg val shadows: BoxShadow) {
    Card(BoxShadow(1, 2, 0.1f)),
    Button(BoxShadow(1, 3, 0.25f)),
    Tooltip(BoxShadow(2, 6, 0.15f, spread = 2)),
    /** Lists that belong to a field. */
    Menu(BoxShadow(2, 6, 0.15f, spread = 2), BoxShadow(1, 2, 0.3f)),
    /** At the bottom of the window. */
    Sheet(BoxShadow(-4, 20, 0.18f)),
    /** The bar of the video above the navigation. */
    Bar(BoxShadow(-4, 18, 0.2f)),
    /** Bars that float over the page. */
    FloatingBar(BoxShadow(4, 16, 0.24f), BoxShadow(1, 3, 0.16f)),
    /** Messages over the page. */
    Toast(BoxShadow(4, 16, 0.35f)),
    /** Notices over a video. */
    Notice(BoxShadow(10, 28, 0.35f)),
    /** Hangs from a button. */
    Dropdown(BoxShadow(16, 40, 0.55f), BoxShadow(3, 10, 0.45f)),
    /** The options of a control. */
    Dialog(BoxShadow(12, 32, 0.28f)),
    ColorPicker(BoxShadow(12, 36, 0.45f)),
    /** In the middle of the window. */
    Prompt(BoxShadow(12, 40, 0.38f)),
    /** Small and larger surfaces on a video, and the menu of the player. */
    GlassButton(BoxShadow(2, 8, 0.28f)),
    GlassPanel(BoxShadow(2, 8, 0.35f)),
    PlayerMenu(BoxShadow(8, 24, 0.32f)),
    /** Beside a fullscreen video. */
    Dock(BoxShadow(8, 30, 0.45f)),
}

/**
 * Draws the shadows around the [shape], and nothing below it, as the surface can
 * be translucent. Its size may change in every frame, such as while a sheet is
 * dragged, for which Compose's `dropShadow` would blur the whole shape again.
 */
fun Modifier.elevation(elevation: Elevation, shape: Shape): Modifier = then(ElevationElement(elevation, shape))

private data class ElevationElement(val elevation: Elevation, val shape: Shape) : ModifierNodeElement<ElevationNode>() {
    override fun create() = ElevationNode(elevation, shape)

    override fun update(node: ElevationNode) {
        node.elevation = elevation
        node.shape = shape
        node.invalidateDraw()
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "elevation"
    }
}

private class ElevationNode(var elevation: Elevation, var shape: Shape) : Modifier.Node(), DrawModifierNode {
    private var masks = emptyList<ShadowMask>()
    private val hole = androidx.compose.ui.graphics.Path()

    override fun ContentDrawScope.draw() {
        val outline = shape.createOutline(size, layoutDirection, this)
        val frame = when (outline) {
            is Outline.Rounded -> outline.roundRect
            is Outline.Rectangle -> RoundRect(outline.rect)
            is Outline.Generic -> RoundRect(outline.bounds)
        }
        if (frame.width > 0 && frame.height > 0) {
            masks = elevation.shadows.mapIndexed { index, shadow -> maskOf(shadow, frame, masks.getOrNull(index)) }
            hole.rewind()
            hole.addOutline(outline)
            clipPath(hole, ClipOp.Difference) { elevation.shadows.forEachIndexed { index, shadow -> draw(shadow, masks[index], frame) } }
        }
        drawContent()
    }

    private fun DrawScope.maskOf(shadow: BoxShadow, frame: RoundRect, last: ShadowMask?): ShadowMask {
        val key = ShadowMask.Key.of(frame, blur = shadow.blur * density, spread = shadow.spread * density)
        return if (last?.key == key) last else ShadowMask(key)
    }

    private fun DrawScope.draw(shadow: BoxShadow, mask: ShadowMask, frame: RoundRect) = drawIntoCanvas { canvas ->
        val spread = shadow.spread * density
        mask.draw(canvas.nativeCanvas, frame.left - spread, frame.top - spread + shadow.y * density, frame.width + 2 * spread, frame.height + 2 * spread, shadow.alpha)
    }
}

/**
 * The blurred shape. Its corners have their real size, while what is between
 * them is a single row and column that stretch to any size.
 */
private class ShadowMask(val key: Key) {
    /**
     * Everything is in pixels of the picture, of which one covers [scale] pixels on screen, as a wide blur has no detail.
     *
     * @property width what the shape measures, up to where its middle can stretch
     * @property radii of the corners from the top left on clockwise
     */
    data class Key(val width: Float, val height: Float, val radii: List<Float>, val sigma: Float, val scale: Int) {
        /** How far the blur reaches out of the shape, and also into it. */
        val reach get() = ceil(3 * sigma).toInt()
        /** What the corners need on each side, before the shape's edge is straight and even. */
        val corner get() = ceil(radii.max()).toInt() + reach

        companion object {
            fun of(frame: RoundRect, blur: Float, spread: Float): Key {
                // CSS blurs with half of its radius as the standard deviation.
                val sigma = blur / 2
                val scale = (sigma / 4).toInt().coerceIn(1, 8)
                fun radius(corner: CornerRadius) = if (corner.x <= 0f) 0f else (corner.x + spread) / scale
                val radii = listOf(radius(frame.topLeftCornerRadius), radius(frame.topRightCornerRadius), radius(frame.bottomRightCornerRadius), radius(frame.bottomLeftCornerRadius))
                val whole = Key(0f, 0f, radii, sigma / scale, scale)
                val most = 2f * whole.corner + 1
                return whole.copy(width = minOf(most, (frame.width + 2 * spread) / scale), height = minOf(most, (frame.height + 2 * spread) / scale))
            }
        }
    }

    private val picture: Bitmap = run {
        val reach = key.reach
        val bitmap = Bitmap.createBitmap(ceil(key.width).toInt() + 2 * reach, ceil(key.height).toInt() + 2 * reach, Bitmap.Config.ALPHA_8)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        // Skia turns the radius that Android takes into this deviation.
        paint.maskFilter = BlurMaskFilter(((key.sigma - 0.5f) / 0.57735f).coerceAtLeast(0.1f), BlurMaskFilter.Blur.NORMAL)
        val shape = Path().apply {
            addRoundRect(RectF(reach.toFloat(), reach.toFloat(), reach + key.width, reach + key.height), FloatArray(8) { key.radii[it / 2] }, Path.Direction.CW)
        }
        Canvas(bitmap).drawPath(shape, paint)
        bitmap
    }
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val from = android.graphics.Rect()
    private val to = RectF()

    fun draw(canvas: android.graphics.Canvas, left: Float, top: Float, width: Float, height: Float, alpha: Float) {
        paint.alpha = (alpha * 255).roundToInt()
        val columns = cuts(picture.width, left, width)
        val rows = cuts(picture.height, top, height)
        for (row in 0 until rows.size / 2 - 1) for (column in 0 until columns.size / 2 - 1) {
            from.set(columns[2 * column].toInt(), rows[2 * row].toInt(), columns[2 * column + 2].toInt(), rows[2 * row + 2].toInt())
            to.set(columns[2 * column + 1], rows[2 * row + 1], columns[2 * column + 3], rows[2 * row + 3])
            canvas.drawBitmap(picture, from, to, paint)
        }
    }

    /** Pairs of a place in the picture and the one it has on screen, where its pieces begin and end. */
    private fun cuts(length: Int, start: Float, size: Float): FloatArray {
        val scale = key.scale
        // On whole pixels, as pieces that end between them would show a seam.
        val first = (start - key.reach * scale).roundToInt().toFloat()
        val corner = key.reach + key.corner
        if (length <= 2 * corner) return floatArrayOf(0f, first, length.toFloat(), first + length * scale)
        val end = (start + size + key.reach * scale).roundToInt().toFloat()
        return floatArrayOf(
            0f, first,
            corner.toFloat(), first + corner * scale,
            (length - corner).toFloat(), maxOf(first + corner * scale, end - corner * scale),
            length.toFloat(), maxOf(first + 2 * corner * scale, end),
        )
    }
}
