package org.opentubex.app.design

import android.os.Build
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import org.opentubex.app.core.Translations

/** The packs leave some padding in their grids, so a glyph beside text is this much larger than the text. */
private const val GLYPH_SCALE = 1.2f
private val DEFAULT_SIZE = 24.dp
// These read the same in both directions.
private val UNMIRRORED = setOf("magnifying-glass", "circle-question", "check", "verified")
private val REVERSED_QUESTION_MARK = setOf("ar", "fa", "ku", "ur")

/**
 * An icon of the registry (src/renderer/icons/iconMap.json) from the selected
 * pack, 24 dp unless [modifier] sets a size. [contentDescription] is null where
 * a label beside the icon says the same. Icons mirror in right-to-left layouts;
 * names with a prefix, such as `fab:youtube`, do not.
 */
@Composable
fun FtIcon(
    name: String,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current,
    pack: IconPack = Icons.current,
) {
    val glyph = remember(name, pack) { Icons.glyph(name, pack) }
    val description = if (contentDescription == null) {
        Modifier
    } else {
        Modifier.semantics {
            this.contentDescription = contentDescription
            role = Role.Image
        }
    }
    Spacer(modifier.size(DEFAULT_SIZE).then(description).then(GlyphElement(glyph, tint, mirrors(name))))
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
