package org.opentubex.app.design

import android.os.Build
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlin.math.roundToInt
import org.opentubex.app.core.Translations

/** The packs leave some padding in their grids, so a glyph beside text is this much larger than the text. */
private const val GLYPH_SCALE = 1.2f
private val DEFAULT_SIZE = 24.dp
// These read the same in both directions.
private val UNMIRRORED = setOf("magnifying-glass", "circle-question", "check", "verified")
private val REVERSED_QUESTION_MARK = setOf("ar", "fa", "ku", "ur")

private const val EMOJI = "emoji:"
private const val IMAGE = "image:"
private const val CHECKED = "checked:"

/** A disc with a check mark cut out of it. */
private const val CHECK_BADGE = "M8 0a8 8 0 1 0 0 16A8 8 0 1 0 8 0M3.2 8.4 4.8 6.8 6.8 8.8 11.2 4.4 12.8 6 6.8 12z"
private const val CHECK_BADGE_GRID = 16f

/**
 * An icon of the registry (src/renderer/icons/iconMap.json) from the selected
 * pack, `emoji:` with an emoji, or `image:` with an address. The last two get a
 * check badge with `checked:` before them. It is 24 dp unless [modifier] sets a
 * size. [contentDescription] is null where a label beside the icon says the
 * same. Icons mirror in right-to-left layouts; names with a prefix, such as
 * `fab:youtube`, do not.
 */
@Composable
fun FtIcon(
    name: String,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current,
    pack: IconPack = Icons.current,
) {
    val describe: SemanticsPropertyReceiver.() -> Unit = {
        if (contentDescription != null) {
            this.contentDescription = contentDescription
            role = Role.Image
        }
    }
    val place = modifier.size(DEFAULT_SIZE)
    // An emoji is text, which screen readers would read beside the label.
    if (name.startsWith(CHECKED) || name.startsWith(EMOJI) || name.startsWith(IMAGE)) return CustomIcon(name, place.clearAndSetSemantics(describe), tint)
    val glyph = remember(name, pack) { Icons.glyph(name, pack) }
    Spacer(place.then(if (contentDescription == null) Modifier else Modifier.semantics(properties = describe)).then(GlyphElement(glyph, tint, mirrors(name))))
}

/** An emoji or a picture, which keep their colors. [tint] is that of the badge. */
@Composable
private fun CustomIcon(name: String, modifier: Modifier, tint: Color) {
    val icon = name.removePrefix(CHECKED)
    val badge = if (icon == name) Modifier else Modifier.checkBadge(tint)
    if (icon.startsWith(IMAGE)) return AsyncImage(icon.removePrefix(IMAGE), null, modifier.then(badge), contentScale = ContentScale.Fit)
    BoxWithConstraints(modifier.then(badge), Alignment.Center) {
        // As large as the drawn part of an icon, whatever the font size setting says
        val size = with(LocalDensity.current) { (maxWidth / GLYPH_SCALE).toSp() }
        Text(icon.removePrefix(EMOJI), Modifier.unbounded(), maxLines = 1, softWrap = false, style = Otx.type.label.copy(fontSize = size, lineHeight = size, letterSpacing = 0.sp))
    }
}

/** The badge of FtIcon.vue, which overlaps the corner. The icon leaves a gap around it, so both show on any background. */
private fun Modifier.checkBadge(color: Color) = drawWithCache {
    val center = Offset(size.width * 0.8f, size.height * 0.8f)
    val gap = Path().apply { addOval(Rect(center, size.width * 0.4f)) }
    val badge = PathParser().parsePathString(CHECK_BADGE).toPath().apply {
        fillType = PathFillType.EvenOdd
        val scale = size.width * 0.64f / CHECK_BADGE_GRID
        transform(Matrix().apply { scale(scale, scale) })
        translate(center - Offset(1f, 1f) * (scale * CHECK_BADGE_GRID / 2))
    }
    onDrawWithContent {
        clipPath(gap, ClipOp.Difference) { this@onDrawWithContent.drawContent() }
        drawPath(badge, color)
    }
}

/** Lets an emoji be wider than the icon it stands for. */
private fun Modifier.unbounded() = layout { measurable, constraints ->
    val placeable = measurable.measure(Constraints())
    val width = constraints.constrainWidth(placeable.width)
    val height = placeable.height.coerceAtMost(constraints.maxHeight)
    layout(width, height) { placeable.place((width - placeable.width) / 2, (height - placeable.height) / 2) }
}

/** An icon that turns for as long as something is in progress. */
@Composable
fun FtSpinningIcon(name: String, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) {
    if (Otx.reducedMotion) return FtIcon(name, contentDescription, modifier, tint)
    val angle by rememberInfiniteTransition().animateFloat(0f, 360f, infiniteRepeatable(tween(2000, easing = LinearEasing)))
    FtIcon(name, contentDescription, modifier.graphicsLayer { rotationZ = angle }, tint)
}

/**
 * The size of an icon that belongs to text of this size, as an icon in the WebView interface that takes its text's size.
 * It follows the font size of the app's settings, but not that of Android's, which only scales text there.
 */
@Composable
fun iconSizeFor(fontSize: TextUnit): Dp = (fontSize.value * GLYPH_SCALE * LocalDensity.current.fontScale / LocalConfiguration.current.fontScale).dp

@Composable
private fun mirrors(name: String): Boolean = when {
    ':' in name -> false
    name == "circle-question" -> Translations.catalog.locale.substringBefore('-') in REVERSED_QUESTION_MARK
    else -> name !in UNMIRRORED
}

private data class GlyphElement(val glyph: Glyph?, val tint: Color, val mirrors: Boolean) : ModifierNodeElement<GlyphNode>() {
    override fun create() = GlyphNode(glyph, tint, mirrors)

    override fun update(node: GlyphNode) {
        node.glyph = glyph
        node.tint = tint
        node.mirrors = mirrors
        node.invalidateDraw()
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "glyph"
    }
}

private class GlyphNode(var glyph: Glyph?, var tint: Color, var mirrors: Boolean) : Modifier.Node(), DrawModifierNode {
    // The parent composable sets everything that this draws.
    override val shouldAutoInvalidate get() = false

    override fun ContentDrawScope.draw() {
        glyph?.let { drawGlyph(it, Offset.Zero, size, tint, mirrors && layoutDirection == LayoutDirection.Rtl) }
    }
}

/** For controls that draw their parts themselves. The glyph sits in the middle of the area. */
internal fun DrawScope.drawGlyph(glyph: Glyph, topLeft: Offset, area: Size, tint: Color, mirrored: Boolean = false) {
    val side = area.minDimension
    // Before Android 9 the GPU draws paths at the size of their grid and with stray triangles.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return drawPicture(glyph, topLeft, area, tint, mirrored)
    val scale = side / Glyph.GRID
    withTransform({
        val start = topLeft.x + (area.width - side) / 2
        translate(if (mirrored) start + side else start, topLeft.y + (area.height - side) / 2)
        scale(if (mirrored) -scale else scale, scale, Offset.Zero)
    }) {
        for (layer in glyph.layers) drawPath(layer.path, tint, layer.alpha)
    }
}

private fun DrawScope.drawPicture(glyph: Glyph, topLeft: Offset, area: Size, tint: Color, mirrored: Boolean) {
    val side = area.minDimension.roundToInt()
    if (side <= 0) return
    val picture = glyph.picture(side)
    val start = Offset(topLeft.x + (area.width - side) / 2, topLeft.y + (area.height - side) / 2)
    withTransform({ if (mirrored) scale(-1f, 1f, start + Offset(side / 2f, side / 2f)) }) { drawImage(picture, start, colorFilter = ColorFilter.tint(tint)) }
}
