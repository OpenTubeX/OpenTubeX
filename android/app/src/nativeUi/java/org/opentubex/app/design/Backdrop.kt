package org.opentubex.app.design

import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RenderEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.GlobalPositionAwareModifierNode
import androidx.compose.ui.node.LayoutAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.node.requireGraphicsContext
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.roundToIntRect
import androidx.compose.ui.unit.toIntSize
import androidx.compose.ui.unit.toRect
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/**
 * How much the translucent surfaces of a custom theme blur what is behind them,
 * 0 for none. Only surfaces that lie over something else than a plain color
 * need it: badges on thumbnails, headers that stay while their list scrolls,
 * and what opens above the page.
 */
@Immutable
class OtxBlurs internal constructor(values: Map<String, Int>) {
    val card = values["card-bg-blur"].orNone()
    val searchBar = values["search-bar-blur"].orNone()
    val thumbnailBadge = values["thumbnail-badge-blur"].orNone()

    companion object {
        val None = OtxBlurs(emptyMap())

        /** Older versions show the translucent color alone, like browsers without `backdrop-filter`. */
        internal val isSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

        private fun Int?.orNone(): Dp = if (this == null || !isSupported) 0.dp else dp
    }
}

/**
 * Content that surfaces above it show blurred. It is recorded once, for all of them.
 *
 * @property base what is behind the content where that lets it through
 * @property outer another recording that this one is a part of
 */
@Stable
class Backdrop internal constructor(internal val layer: GraphicsLayer, internal val base: Color, private val outer: Backdrop? = null) {
    internal var coordinates: LayoutCoordinates? by mutableStateOf(null)
    /** Where the content is cut out for [BehindWindow], in pixels of the window. */
    internal var hole: Rect by mutableStateOf(Rect.Zero)
        private set
    /** Counts what changes in the content without being drawn anew by the interface, such as the frames of a texture. */
    internal var changes: Int by mutableIntStateOf(0)
        private set

    /** Empty once the picture behind the window no longer shows here. */
    fun cutHole(place: Rect) {
        hole = place
        outer?.cutHole(place)
    }

    fun notifyChanged() {
        changes++
        outer?.notifyChanged()
    }
}

/**
 * A picture that the system shows behind the window, as it does with a video on
 * its own surface. The interface cannot record that, so surfaces above it get
 * copies of its frames, but only while there are such surfaces.
 */
object BehindWindow {
    /** One copy, whose pixels do not change. */
    @Immutable
    class Frame(val image: ImageBitmap)

    /** In pixels of the window. It may be larger than the hole that shows it. */
    var place: Rect by mutableStateOf(Rect.Zero)
    /** The last copy. As it changes with the picture, only drawing may read it. */
    var frame: Frame? by mutableStateOf(null)
        private set
    /** Surfaces show from now on. Before the first copy they do not, as they would change once it comes. */
    var isReady: Boolean by mutableStateOf(false)
        private set
    // Flows, as observing the state of the interface costs more than such a copy itself.
    private val copies = MutableStateFlow<Frame?>(null)
    private val drawn = MutableStateFlow<Frame?>(null)
    private var surfaces by mutableIntStateOf(0)
    /** Whether something translucent lies above it or is about to. */
    val isCovered: Boolean get() = surfaces > 0

    /** Asks for copies until a call with -1. */
    fun count(change: Int) {
        surfaces += change
    }

    /** Shows a new copy, or null once nothing lies above the picture any more. */
    fun show(next: Frame?) {
        frame = next
        copies.value = next
        isReady = next != null
    }

    /** Nothing can copy the picture, so surfaces show the color that they fill themselves with alone. */
    fun showWithoutCopies() {
        isReady = true
    }

    internal fun onDrawn(frame: Frame) {
        drawn.value = frame
    }

    /** Waits until the last copy has reached the display. One that nobody sees needs no successor. */
    suspend fun awaitDrawn() {
        val last = copies.value ?: return
        drawn.first { it === last }
    }

    /** Waits for the next copy, so that what else changes gets into the same drawn frame. False at once while none come. */
    suspend fun awaitNextFrame(): Boolean {
        val last = copies.value ?: return false
        withTimeoutOrNull(NEXT_FRAME_LIMIT_MS) { copies.first { it !== last } }
        return true
    }

    private const val NEXT_FRAME_LIMIT_MS = 50L
}

/** What is behind the surfaces here, or null where nothing gets blurred. */
val LocalBackdrop = staticCompositionLocalOf<Backdrop?> { null }

/**
 * The same for windows that open from inside of the recorded content, such as the
 * dialog of a control. A surface in there would draw the recording into itself.
 */
val LocalWindowBackdrop = staticCompositionLocalOf<Backdrop?> { null }

/**
 * The recording for [recordsBackdrop], or null while no surface above it has a [blur].
 * Its content gets it as [LocalWindowBackdrop].
 */
@Composable
fun rememberBackdrop(blur: Dp, base: Color = Otx.colors.background): Backdrop? {
    if (blur <= 0.dp || !OtxBlurs.isSupported) return null
    val layer = rememberGraphicsLayer()
    val outer = LocalWindowBackdrop.current
    return remember(layer, base, outer) { Backdrop(layer, base, outer) }
}

/** Draws the content through [backdrop], where surfaces above find it. */
fun Modifier.recordsBackdrop(backdrop: Backdrop?): Modifier = if (backdrop == null) this else then(RecordElement(backdrop))

/**
 * Draws what is behind a translucent surface blurred, below the color that the
 * surface fills itself with.
 *
 * @param dim how dark the scrim between both is
 * @param saturation of the colors behind it, 1 for as they are
 */
fun Modifier.blursBackdrop(backdrop: Backdrop?, blur: Dp, shape: Shape, dim: Float = 0f, saturation: Float = 1f): Modifier =
    // On a layer of its own, as each frame of a video behind it draws it anew, and only it.
    if (backdrop == null || blur <= 0.dp) this else graphicsLayer().then(BlurElement(backdrop, blur, shape, dim, saturation))

/** The [cardBackground] of what lies above other content. */
@Composable
fun Modifier.raisedCardBackground(shape: Shape, dim: Float = 0f, hasOwnGlow: Boolean = false): Modifier =
    blursBackdrop(LocalBackdrop.current, Otx.colors.blurs.card, shape, dim).cardBackground(shape, hasOwnGlow)

/** The fill of what lies on a thumbnail. */
@Composable
fun Modifier.badgeBackground(shape: Shape): Modifier =
    blursBackdrop(LocalBackdrop.current, Otx.colors.blurs.thumbnailBadge, shape).background(Otx.colors.thumbnailBadge, shape)

private data class RecordElement(val backdrop: Backdrop) : ModifierNodeElement<RecordNode>() {
    override fun create() = RecordNode(backdrop)

    override fun update(node: RecordNode) {
        node.backdrop = backdrop
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "recordsBackdrop"
    }
}

private class RecordNode(var backdrop: Backdrop) : Modifier.Node(), DrawModifierNode, LayoutAwareModifierNode {
    override fun onPlaced(coordinates: LayoutCoordinates) {
        backdrop.coordinates = coordinates
    }

    override fun ContentDrawScope.draw() {
        val layer = backdrop.layer
        layer.record { this@draw.drawContent() }
        drawLayer(layer)
    }
}

private data class BlurElement(val backdrop: Backdrop, val blur: Dp, val shape: Shape, val dim: Float, val saturation: Float) : ModifierNodeElement<BlurNode>() {
    override fun create() = BlurNode(backdrop, blur, shape, dim, saturation)

    override fun update(node: BlurNode) {
        node.backdrop = backdrop
        node.blur = blur
        node.shape = shape
        node.dim = dim
        node.saturation = saturation
        node.invalidateDraw()
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "blursBackdrop"
    }
}

/**
 * The blurred layer refers to the recorded one instead of copying it, so that it
 * follows whatever moves in there without being drawn anew by the interface.
 */
private class BlurNode(var backdrop: Backdrop, var blur: Dp, var shape: Shape, var dim: Float, var saturation: Float) :
    Modifier.Node(), DrawModifierNode, GlobalPositionAwareModifierNode {
    private var layer: GraphicsLayer? = null
    private var filter: BackdropFilter? = null
    /** From the start of the recorded content, which can be in another window. */
    private var offset = Offset.Unspecified
    private var isAboveHole = false

    override fun onDetach() {
        layer?.let(requireGraphicsContext()::releaseGraphicsLayer)
        layer = null
        offset = Offset.Unspecified
        countAboveHole(false)
    }

    override fun onGloballyPositioned(coordinates: LayoutCoordinates) {
        val source = backdrop.coordinates?.takeIf(LayoutCoordinates::isAttached) ?: return
        val next = coordinates.positionOnScreen() - source.positionOnScreen()
        if (next == offset) return
        offset = next
        invalidateDraw()
    }

    override fun ContentDrawScope.draw() {
        val source = backdrop.coordinates?.takeIf(LayoutCoordinates::isAttached)
        if (offset.isValid() && source != null) {
            val outline = shape.createOutline(size, layoutDirection, this)
            val bounds = outline.bounds.roundToIntRect()
            val area = bounds.toRect().translate(offset)
            val origin = source.positionInWindow()
            val hole = backdrop.hole.translate(-origin)
            val isAboveHole = !hole.isEmpty && hole.overlaps(area)
            countAboveHole(isAboveHole)
            val frame = if (isAboveHole) BehindWindow.frame else null
            if (isAboveHole && !BehindWindow.isReady) return
            if ((!isAboveHole || frame != null) && !bounds.isEmpty) drawBlurred(outline, bounds, area, hole, BehindWindow.place.translate(-origin), frame)
            if (frame != null) BehindWindow.onDrawn(frame)
        }
        drawContent()
    }

    private fun ContentDrawScope.drawBlurred(outline: Outline, bounds: IntRect, area: Rect, hole: Rect, place: Rect, frame: BehindWindow.Frame?) {
        val blurred = layer ?: requireGraphicsContext().createGraphicsLayer().also { layer = it }
        val filter = filter?.takeIf { it.deviation == blur.toPx() && it.saturation == saturation } ?: BackdropFilter(blur.toPx(), saturation).also { filter = it }
        blurred.renderEffect = filter.effect
        // Reading it draws this anew for every frame of a texture.
        @Suppress("UNUSED_EXPRESSION") backdrop.changes
        blurred.record(size = bounds.size) {
            translate(-area.left, -area.top) {
                drawLayer(backdrop.layer)
                // The hole erases what is below it, so that goes in afterwards.
                if (frame != null) clipRect(hole.left, hole.top, hole.right, hole.bottom) {
                    drawImage(frame.image, dstOffset = place.topLeft.round(), dstSize = place.size.toIntSize(), blendMode = BlendMode.DstOver)
                }
            }
            drawRect(backdrop.base, blendMode = BlendMode.DstOver)
        }
        clipPath(Path().apply { addOutline(outline) }) {
            translate(bounds.left.toFloat(), bounds.top.toFloat()) { drawLayer(blurred) }
            if (dim > 0f) drawRect(Color.Black.copy(alpha = dim))
        }
    }

    private fun countAboveHole(next: Boolean) {
        if (next == isAboveHole) return
        isAboveHole = next
        BehindWindow.count(if (next) 1 else -1)
    }
}

/** @property deviation of the blur, in pixels */
private class BackdropFilter(val deviation: Float, val saturation: Float) {
    val effect: RenderEffect = run {
        // Android takes a radius, where CSS has the standard deviation.
        val radius = ((deviation - 0.5f) / 0.57735f).coerceAtLeast(0.1f)
        // At its edges, the blur continues with a mirror image of the surface, as in Chromium.
        val blur = BlurEffect(radius, radius, TileMode.Mirror)
        if (saturation == 1f || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@run blur
        val colors = ColorMatrixColorFilter(ColorMatrix().apply { setSaturation(saturation) })
        android.graphics.RenderEffect.createColorFilterEffect(colors, blur.asAndroidRenderEffect()).asComposeRenderEffect()
    }
}

/** A [picture] that fills the box, and what lies on it. Custom themes can blur the picture behind that. */
@Composable
fun BoxScope.WithBackdrop(blur: Dp, picture: @Composable BoxScope.() -> Unit, content: @Composable BoxScope.() -> Unit) {
    val backdrop = rememberBackdrop(blur)
    if (backdrop == null) {
        picture()
        return content()
    }
    CompositionLocalProvider(LocalWindowBackdrop provides backdrop) { Box(Modifier.matchParentSize().recordsBackdrop(backdrop), content = picture) }
    CompositionLocalProvider(LocalBackdrop provides backdrop) { content() }
}
