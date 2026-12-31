package org.opentubex.app.items.cards

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import coil3.compose.LocalPlatformContext
import coil3.request.ImageRequest
import coil3.size.Size as CoilSize
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.delay
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.DurationText
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.design.WithBackdrop
import org.opentubex.app.design.badgeBackground
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.model.Badge
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.QuickBookmarkBadge

internal const val VIDEO_RATIO = 16f / 9f
internal const val SHORT_RATIO = 2f / 3f
internal const val BOX_ART_RATIO = 3f / 4f

/** Above and below the text of a badge. That is higher than its line height says, as Compose leaves the font its own. */
private val BADGE_SPACE = 2.25.dp

private const val PREVIEW_DELAY_MS = 250L
private const val STRIP_FRAME_MS = 800L

/** Smaller ones, in rows of a panel, have smaller badges as well. */
enum class ThumbnailSize(internal val badge: Float) { Full(15f), Compact(12f) }

/**
 * The thumbnail of a video, playlist or item of another site, with everything
 * that lies on it.
 *
 * @param interactions of the card, which the corners and the preview follow
 * @param durationHovers of what a mouse has to be on to see the regular length, the thumbnail itself by default
 */
@Composable
fun CardThumbnail(
    item: ListItem,
    interactions: InteractionSource,
    modifier: Modifier = Modifier,
    ratio: Float = VIDEO_RATIO,
    size: ThumbnailSize = ThumbnailSize.Full,
    durationHovers: InteractionSource? = null,
    overlay: @Composable BoxScope.() -> Unit = {},
) {
    val roundness = Otx.shapes.roundness
    val dim = Otx.colors.watchedOverlay
    val line = Otx.colors.primary
    val progress = item.progress ?: 0f
    val hovers = remember { MutableInteractionSource() }
    Box(
        modifier
            .hoverable(hovers)
            .fillMaxWidth()
            .aspectRatio(ratio)
            .thumbnailShape(interactions)
            .drawWithContent {
                drawContent()
                if (progress > 0f) drawProgress(progress / 100f, 12.dp.toPx() * roundness, line)
            },
    ) {
        WithBackdrop(
            Otx.colors.blurs.thumbnailBadge,
            picture = {
                ItemImage(
                    item.thumbnail,
                    Modifier.fillMaxSize().then(if (item.watched) Modifier.drawWithContent { drawDimmed(dim) } else Modifier),
                    contentScale = if (item.fitThumbnail) ContentScale.Fit else ContentScale.Crop,
                    fallbackIcon = item.placeholderIcon ?: if (ratio == BOX_ART_RATIO) "gamepad" else null,
                    isDownloaded = item.badge?.downloaded == true,
                )
                item.preview?.let { ThumbnailPreview(it, isStrip = item.type == "media", interactions, hovers) }
            },
        ) {
            overlay()
            TopBadges(item, size)
            item.quickBookmark?.let { SavedBadge(it, Modifier.align(Alignment.TopEnd).padding(4.dp), size) }
            item.badge?.let { ThumbnailBadge(it, interactions, Modifier.align(Alignment.BottomEnd).padding(4.dp), size, durationHovers ?: hovers) }
        }
    }
}

/** Pressing the card tightens the corners of its thumbnail one step. */
@Composable
internal fun Modifier.thumbnailShape(interactions: InteractionSource, radius: Dp = 12.dp, pressed: Dp = 8.dp): Modifier {
    val roundness = Otx.shapes.roundness
    val isPressed by interactions.collectIsPressedAsState()
    val corner = animateDpAsState((if (isPressed) pressed else radius) * roundness, OtxMotion.fastSpatial(), label = "corner")
    return graphicsLayer {
        shape = RoundedCornerShape(corner.value.coerceAtLeast(0.dp))
        clip = true
    }
}

private fun ContentDrawScope.drawDimmed(color: Color) {
    drawContent()
    drawRect(color)
}

@Composable
private fun BoxScope.TopBadges(item: ListItem, size: ThumbnailSize) {
    val label = item.label
    val position = item.position
    // In rows of a panel, it is at the bottom, below the number of the row.
    val isAbove = item.watched && size == ThumbnailSize.Full
    // Leaves the other corner to the badge of the quick bookmark playlist.
    val end = if (item.quickBookmark != null) 36.dp else 0.dp
    if (item.watched) BadgeText(t("Video.Watched"), if (isAbove) Modifier.align(Alignment.TopStart).padding(end = end) else Modifier.align(Alignment.BottomStart).padding(4.dp), size)
    if (position != null) BadgeText(position.toString(), Modifier.align(Alignment.TopStart).padding(4.dp).padding(top = if (isAbove) 24.dp else 0.dp), ThumbnailSize.Compact)
    if (label != null) {
        val top = (if (isAbove) 28 else 4) + if (position != null) 24 else 0
        Row(
            Modifier
                .align(Alignment.TopStart)
                .padding(start = 4.dp, top = top.dp, end = if (top == 4) maxOf(end, 4.dp) else 4.dp)
                .badgeBackground(Otx.shapes.small)
                .padding(horizontal = 5.dp, vertical = BADGE_SPACE),
            Arrangement.spacedBy(4.dp),
            Alignment.CenterVertically,
        ) {
            FtIcon(label.icon, null, Modifier.size(iconSizeFor(12.sp)), Otx.colors.text)
            Text(label.text, color = Otx.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = badgeStyle(12f))
        }
    }
}

@Composable
private fun badgeStyle(size: Float) = Otx.type.supporting.copy(fontSize = size.sp, lineHeight = (size * 1.2f).sp)

@Composable
private fun BadgeText(text: String, modifier: Modifier, size: ThumbnailSize) =
    Text(
        text, modifier.badgeBackground(Otx.shapes.small).padding(horizontal = 4.dp, vertical = BADGE_SPACE),
        Otx.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = badgeStyle(size.badge),
    )

/** Tells that a video is in the quick bookmark playlist. */
@Composable
internal fun SavedBadge(bookmark: QuickBookmarkBadge, modifier: Modifier, size: ThumbnailSize) =
    Box(modifier.badgeBackground(Otx.shapes.small).padding(horizontal = 4.dp, vertical = BADGE_SPACE)) {
        ItemIcon(bookmark.icon, bookmark.label, Modifier.size(iconSizeFor(size.badge.sp)), Otx.colors.text)
    }

/** The length of a video, or that it is live or not out yet, and whether it is on the device. */
@Composable
fun ThumbnailBadge(badge: Badge, interactions: InteractionSource, modifier: Modifier = Modifier, size: ThumbnailSize = ThumbnailSize.Full, hovers: InteractionSource = interactions) {
    val isLive = badge.kind == "live" || badge.kind == "station"
    val content = if (isLive) Color.White else Otx.colors.text
    Row(
        (if (isLive) modifier.background(Color(0xFFFF2222), Otx.shapes.small) else modifier.badgeBackground(Otx.shapes.small)).padding(horizontal = 4.dp, vertical = BADGE_SPACE),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val icon = Modifier.size(iconSizeFor(size.badge.sp))
        if (badge.kind == "station") FtIcon("tower-broadcast", null, icon, content)
        if (badge.downloaded) FtIcon("circle-down", t("Downloads.Downloaded"), icon, content)
        if (badge.music) FtIcon("music", t("Video.Music Video Badge"), icon, content)
        if (badge.text.isNotEmpty()) DurationText(if (isLive) badge.text.uppercase() else badge.text, badge.regular, interactions, color = content, style = badgeStyle(size.badge), hovers = hovers)
    }
}

/**
 * An animation of the video while a mouse rests on its thumbnail or a finger on its card, or a remote selects it.
 * Other sites have a strip of still frames instead.
 */
@Composable
private fun BoxScope.ThumbnailPreview(url: String, isStrip: Boolean, interactions: InteractionSource, hovers: InteractionSource) {
    val isHovered by hovers.collectIsHoveredAsState()
    val isPressed by interactions.collectIsPressedAsState()
    val blurs by rememberSetting("blurThumbnails", false)
    val mode by rememberSetting("thumbnailPreviewMode", "animated")
    // Touches open the page right away, and the frames of a strip are too slow for them.
    val isWanted = (isHovered || (isPressed && !isStrip)) && !blurs && mode != "off" && !Otx.reducedMotion
    var plays by remember(url) { mutableStateOf(false) }
    LaunchedEffect(isWanted) {
        if (isWanted) delay(PREVIEW_DELAY_MS)
        plays = isWanted
    }
    if (!plays) return
    if (!isStrip) {
        var isReal by remember(url) { mutableStateOf(false) }
        AsyncImage(
            url, null, Modifier.fillMaxSize().graphicsLayer { alpha = if (isReal) 1f else 0f },
            // YouTube answers with a tiny picture where it has no animation.
            onSuccess = { isReal = it.result.image.width > 120 },
            contentScale = ContentScale.Crop,
        )
        return
    }
    var painter by remember(url) { mutableStateOf<AsyncImagePainter.State.Success?>(null) }
    // It has no place of its own, whose size Coil would wait for.
    val context = LocalPlatformContext.current
    AsyncImage(remember(url) { ImageRequest.Builder(context).data(url).size(CoilSize.ORIGINAL).build() }, null, Modifier.size(0.dp), onSuccess = { painter = it })
    val strip = painter ?: return
    val image = strip.result.image
    val frames = (image.height / (image.width / VIDEO_RATIO)).roundToInt()
    if (frames <= 1) return
    var frame by remember(url) { mutableIntStateOf(0) }
    LaunchedEffect(url) {
        while (true) {
            delay(STRIP_FRAME_MS)
            frame = (frame + 1) % frames
        }
    }
    Canvas(Modifier.matchParentSize()) {
        val height = size.width * image.height / image.width
        drawContext.transform.translate(0f, -frame * height / frames)
        with(strip.painter) { draw(Size(size.width, height)) }
    }
}

/**
 * How far a video was watched, as a line that follows the rounded bottom of the
 * thumbnail, half around each corner. See FtEmbeddedProgress.vue.
 */
internal fun DrawScope.drawProgress(share: Float, cornerRadius: Float, color: Color, width: Dp = 3.dp) {
    val line = width.toPx()
    val inset = line / 2
    val radius = cornerRadius.coerceAtLeast(inset).coerceAtMost(size.minDimension / 2)
    val arc = (radius - inset).coerceAtLeast(0f)
    val angle = PI.toFloat() / 4
    val bottom = size.height - inset
    val path = Path().apply {
        val degrees = Math.toDegrees(angle.toDouble()).toFloat()
        moveTo(radius - arc * sin(angle), size.height - radius + arc * cos(angle))
        if (arc > 0f) arcTo(androidx.compose.ui.geometry.Rect(Offset(radius, size.height - radius), arc), 90f + degrees, -degrees, false)
        lineTo(size.width - radius, bottom)
        if (arc > 0f) arcTo(androidx.compose.ui.geometry.Rect(Offset(size.width - radius, size.height - radius), arc), 90f, -degrees, false)
    }
    val measure = PathMeasure().apply { setPath(path, false) }
    val shown = Path()
    measure.getSegment(0f, measure.length * share.coerceIn(0f, 1f), shown, true)
    scale(if (layoutDirection == LayoutDirection.Rtl) -1f else 1f, 1f) {
        drawPath(shown, color, style = Stroke(line, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}
