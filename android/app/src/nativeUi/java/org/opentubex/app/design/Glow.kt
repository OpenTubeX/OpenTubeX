package org.opentubex.app.design

import android.graphics.ComposeShader
import android.graphics.Matrix
import android.graphics.PorterDuff
import android.os.Build
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.LinearGradientShader
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RadialGradientShader
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.GlobalPositionAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** The page behind everything: its color, or the Tally themes' field of soft glows, which stays while pages scroll over it. */
@Composable
fun PageBackground(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) =
    Box(modifier.fillMaxSize().pageBackground(), content = content)

/** The background of [PageBackground] for something that moves over it, such as a page during a swipe. */
@Composable
fun Modifier.pageBackground(): Modifier = then(GlowElement(Field.of(LocalOtxPalette.current, card = false), null))

/**
 * The color of a card or the page's own cards. With the Tally themes, the glow of
 * the window shows through them at the place they have in it.
 *
 * @param isOwn whether the card has a glow of its own instead, as those that open above a page do
 */
@Composable
fun Modifier.cardBackground(shape: Shape = Otx.shapes.medium, isOwn: Boolean = false): Modifier =
    then(GlowElement(Field.of(LocalOtxPalette.current, card = true), shape.takeUnless { it === RectangleShape }, isOwn))

/**
 * The color of a card whose glow belongs to itself and not to the window, as in a
 * sheet, where it stays while the sheet moves. Themes without a glow show nothing here,
 * as the sheet has the same color.
 */
@Composable
fun Modifier.ownCardGlow(shape: Shape): Modifier = if (LocalOtxPalette.current.glow) cardBackground(shape, isOwn = true) else this

/** The gradients of `--bg-image` and `--card-bg-image` in themes.css. */
private class Field(
    private val base: Color,
    /** The top, 40 % and bottom of the slanted gradient below the glows, or null for a plain color. */
    private val gradient: List<Color>?,
    private val glow: Color,
    private val softGlow: Color,
    private val ink: Color,
) {
    /** For the sizes of windows that show it, as dialogs have windows of their own. */
    private val rendered = LinkedHashMap<Size, State<List<Brush>>>()

    /** Draws the part of the window's field that is at [offset] and as large as this scope. */
    fun DrawScope.drawField(offset: Offset, window: Size) {
        if (gradient == null) return drawRect(base)
        val layers = rendered[window] ?: render(window)
        translate(-offset.x, -offset.y) { for (layer in layers.value) drawRect(layer, offset, size) }
    }

    /** Draws all of the window's field into this scope, which spares it gradients of its own. */
    fun DrawScope.drawWholeField(window: Size) {
        if (gradient == null) return drawRect(base)
        val layers = rendered[window] ?: render(window)
        scale(size.width / window.width, size.height / window.height, Offset.Zero) { for (layer in layers.value) drawRect(layer, size = window) }
    }

    /**
     * Filling the window with gradients in each frame is most of what drawing a
     * page costs, so a picture takes their place once it is ready.
     */
    private fun render(window: Size): State<List<Brush>> {
        val shaders = shaders(window)
        // At once instead of one after the other, which the GPU cannot do before Android 9.
        val layers = mutableStateOf(
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) shaders.map { ShaderBrush(it) }
            else listOf(ShaderBrush(shaders.reduce { below, above -> ComposeShader(below, above, PorterDuff.Mode.SRC_OVER) })),
        )
        if (rendered.size == MAX_WINDOWS) rendered.remove(rendered.keys.first())
        rendered[window] = layers
        renderer.launch {
            val image = ImageBitmap(ceil(window.width / PICTURE_SCALE).toInt(), ceil(window.height / PICTURE_SCALE).toInt(), hasAlpha = false)
            val canvas = Canvas(image)
            canvas.scale(1f / PICTURE_SCALE, 1f / PICTURE_SCALE)
            // The same shaders must not draw on two threads.
            for (shader in shaders(window)) canvas.drawRect(0f, 0f, window.width, window.height, Paint().apply { this.shader = shader })
            image.prepareToDraw()
            val picture = ImageShader(image).apply { setLocalMatrix(Matrix().apply { setScale(PICTURE_SCALE, PICTURE_SCALE) }) }
            layers.value = listOf(ShaderBrush(picture))
        }
        return layers
    }

    /** From the bottom to the top. */
    private fun shaders(size: Size): List<Shader> {
        // A line at 165° through the middle, as long as CSS makes it.
        val angle = Math.toRadians(165.0)
        val direction = Offset(sin(angle).toFloat(), -cos(angle).toFloat())
        val half = (abs(size.width * direction.x) + abs(size.height * direction.y)) / 2
        val middle = Offset(size.width / 2, size.height / 2)
        return listOf(
            LinearGradientShader(middle - direction * half, middle + direction * half, gradient!!, listOf(0f, 0.4f, 1f)),
            glow(softGlow, size, x = 0.5f, y = 1f, width = 0.7f, height = 0.4f, end = 0.55f),
            glow(ink, size, x = 0.9f, y = 0.2f, width = 0.6f, height = 0.45f, end = 0.5f),
            glow(glow, size, x = 0.15f, y = 0.1f, width = 0.8f, height = 0.5f, end = 0.55f),
        )
    }

    /** An ellipse: a circle that is stretched vertically. */
    private fun glow(color: Color, size: Size, x: Float, y: Float, width: Float, height: Float, end: Float): Shader {
        val center = Offset(size.width * x, size.height * y)
        val radius = size.width * width * end
        return RadialGradientShader(center, radius, listOf(color, color.copy(alpha = 0f))).apply {
            setLocalMatrix(Matrix().apply { setScale(1f, size.height * height * end / radius, center.x, center.y) })
        }
    }

    companion object {
        /** Half of the window's pixels in each direction are plenty for soft light. */
        private const val PICTURE_SCALE = 2f
        private const val MAX_WINDOWS = 3
        private val renderer = CoroutineScope(Dispatchers.Default)

        // Every card of a palette shares the field, and with it the gradients. One page can have cards of two palettes.
        private const val MAX_PALETTES = 3
        private val palettes = ArrayDeque<Fields>()

        fun of(palette: OtxPalette, card: Boolean): Field {
            val fields = palettes.find { it.palette === palette } ?: Fields(palette).also {
                if (palettes.size == MAX_PALETTES) palettes.removeFirst()
                palettes += it
            }
            return if (card) fields.card else fields.page
        }
    }
}

private class Fields(val palette: OtxPalette) {
    val page = field(palette.colors.background, palette.colors.token("bg-gradient-start", palette.colors.background))
    val card = field(palette.colors.card, palette.colors.card)

    private fun field(base: Color, top: Color) = Field(
        base,
        if (palette.glow) listOf(top, base, palette.colors.token("bg-gradient-end", base)) else null,
        palette.colors.token("bg-glow-accent", Color.Transparent),
        palette.colors.token("bg-glow-accent-soft", Color.Transparent),
        palette.colors.token("bg-glow-ink", Color.Transparent),
    )
}

/** Without a [shape], the field fills its bounds. */
private data class GlowElement(val field: Field, val shape: Shape?, val isOwn: Boolean = false) : ModifierNodeElement<GlowNode>() {
    override fun create() = GlowNode(field, shape, isOwn)

    override fun update(node: GlowNode) {
        node.field = field
        node.shape = shape
        node.isOwn = isOwn
        node.outline = null
        node.invalidateDraw()
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "glow"
    }
}

private class GlowNode(var field: Field, var shape: Shape?, var isOwn: Boolean) : Modifier.Node(), DrawModifierNode, GlobalPositionAwareModifierNode {
    var outline: Path? = null
    private var outlineSize = Size.Unspecified
    private var outlineDirection = LayoutDirection.Ltr
    private var position = Offset.Zero
    private var window = Size.Zero

    override val shouldAutoInvalidate get() = false

    override fun onGloballyPositioned(coordinates: LayoutCoordinates) {
        val root = coordinates.findRootCoordinates()
        val next = root.localPositionOf(coordinates, Offset.Zero)
        val nextWindow = Size(root.size.width.toFloat(), root.size.height.toFloat())
        if (next == position && nextWindow == window) return
        position = next
        window = nextWindow
        invalidateDraw()
    }

    override fun ContentDrawScope.draw() {
        val shape = shape
        if (window.isEmpty()) {
            // Not placed yet
        } else if (shape == null) {
            with(field) { drawField(position, window) }
        } else {
            var clip = outline
            if (clip == null || outlineSize != size || outlineDirection != layoutDirection) {
                clip = Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@draw)) }
                outline = clip
                outlineSize = size
                outlineDirection = layoutDirection
            }
            clipPath(clip) { with(field) { if (isOwn) drawWholeField(window) else drawField(position, window) } }
        }
        drawContent()
    }
}
