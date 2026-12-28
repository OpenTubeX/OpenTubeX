package org.opentubex.app.player.controls

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.Grayscale
import org.opentubex.app.design.Otx
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.player.captions.cssColor
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.sponsorblock.SegmentRules

private const val FRAMES_PER_BAR = 7
private const val MIN_FRAME_WIDTH = 96f
private const val MAX_HEIGHT_SHARE = 0.25f

/** What shows above the seek bar while a finger looks for a moment: frames of the video, the time and the chapter. */
@Composable
internal fun SeekPreviewView(
    model: PlayerModel, state: PlayerState, preview: SeekPreview, storyboard: Storyboard?, sheets: StoryboardSheets, playerWidth: Dp, playerHeight: Dp, modifier: Modifier = Modifier,
) {
    val time = model.seeking.target ?: return
    val usesStrip by rememberSetting("showSeekBarFilmstrip", true)
    val hidesPopularity by rememberSetting("hidePopularityGraph", false)
    val showsSwipedFrame by rememberSetting("showMobileSeekPreview", true)
    val range = model.seeking.range(state)
    val span = range.endInclusive - range.start
    if (span <= 0) return
    val density = LocalDensity.current
    val filter = Grayscale.contentFilter(model.page.downloaded)
    val frame = storyboard?.at(time)
    val x = if (preview.isShown) preview.x else with(density) { THUMB_RADIUS.toPx() + ((time - range.start) / span).toFloat() * (playerWidth.toPx() - 2 * THUMB_RADIUS.toPx()) }

    val secondsPerPixel = span / with(density) { playerWidth.toPx() }
    val segment = SegmentRules.at(model.sponsorBlock.playback.segments, time, secondsPerPixel)
    val maximum = model.media.popularity.maxOfOrNull { it.intensity } ?: 0.0
    val isMostReplayed = !hidesPopularity && maximum > 0 && model.media.popularity.any { it.intensity == maximum && time >= it.startSeconds && time < it.endSeconds }
    val label = buildAnnotatedString {
        append(if (state.isLive) "-${formatTime(range.endInclusive - time)}" else formatTime(time))
        if (isMostReplayed) append(" · ${t("Video.Player.Most Replayed")}")
        if (segment != null) {
            append(" · ")
            withStyle(SpanStyle(cssColor(segment.color, Color.White))) { append(segment.label) }
        }
    }
    val chapter = model.chapters.lastOrNull { it.startSeconds <= time }?.title

    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Column(Modifier.followingX(x, playerWidth), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
            if (chapter != null) Text(
                chapter, Modifier.widthIn(max = playerWidth * 0.8f).clip(Otx.shapes.corner(15.dp)).background(Color(27, 27, 27).copy(alpha = 0.67f)).padding(horizontal = 10.dp, vertical = 6.dp),
                Color.White, style = Otx.type.caption.copy(fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.Bold).userText(), textAlign = TextAlign.Center,
                maxLines = if (playerHeight < 240.dp) 1 else 3, overflow = TextOverflow.Ellipsis,
            )
            // Of the seeks away from the bar, only a swipe shows where it leads.
            val showsFrame = if (preview.isShown) !usesStrip else model.seeking.showsSwipeTarget && showsSwipedFrame
            if (frame != null && showsFrame) {
                val height = min(90f, playerHeight.value * 0.4f).dp
                Canvas(Modifier.size(height * frame.aspectRatio, height).clip(Otx.shapes.small)) {
                    drawRect(Color.Black)
                    drawFrame(frame, sheets, Offset.Zero, size, filter)
                }
            }
            TimePill(label)
        }
        if (storyboard != null && usesStrip && preview.isShown) Filmstrip(preview, storyboard, sheets, time, range, x, playerWidth, playerHeight, filter)
        else SideEffect { preview.pixelsPerSecond = null }
    }
}

private val THUMB_RADIUS = 6.dp

@Composable
private fun TimePill(label: AnnotatedString) = Text(
    label, Modifier.clip(Otx.shapes.corner(15.dp)).background(Color(27, 27, 27).copy(alpha = 0.67f)).padding(horizontal = 10.dp, vertical = 5.dp),
    Color.White, style = Otx.type.caption.copy(fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.SemiBold).tabular(), maxLines = 1,
)

/** Centers something above a place of the bar, but within the player. */
private fun Modifier.followingX(x: Float, width: Dp) = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minWidth = 0))
    val full = constraints.maxWidth
    layout(full, placeable.height) { placeable.place((x - placeable.width / 2).roundToInt().coerceIn(0, max(0, full - placeable.width)), 0) }
}

/** The frames around the moment, which move under a line at the finger. */
@Composable
private fun Filmstrip(
    preview: SeekPreview, storyboard: Storyboard, sheets: StoryboardSheets, time: Double, range: ClosedRange<Double>, x: Float, width: Dp, playerHeight: Dp, filter: ColorFilter?,
) {
    val current = storyboard.nearest(time) ?: return
    val density = LocalDensity.current
    val height = min(max(width.value / FRAMES_PER_BAR, MIN_FRAME_WIDTH) / current.aspectRatio, playerHeight.value * MAX_HEIGHT_SHARE).dp
    val frameWidth = with(density) { height.toPx() } * current.aspectRatio
    // The last one is often cut short by the end of the video.
    val interval = storyboard.frames.maxOf { it.duration }
    val pixelsPerSecond = (frameWidth / interval).toFloat()
    SideEffect {
        preview.pixelsPerSecond = pixelsPerSecond
        preview.stripHeight = with(density) { height.toPx() }
    }
    DisposableEffect(Unit) { onDispose { preview.pixelsPerSecond = null } }
    val isFiner = pixelsPerSecond >= with(density) { width.toPx() } / (range.endInclusive - range.start) * 2
    val gap = Color.Black.copy(alpha = 0.6f)
    Box(Modifier.fillMaxWidth().height(height).clip(Otx.shapes.small).background(gap), Alignment.BottomCenter) {
        Canvas(Modifier.fillMaxWidth().height(height)) {
            // A picture shows the video at its start, so that is where its middle belongs.
            fun left(start: Double) = x + ((start - interval / 2 - time) * pixelsPerSecond).toFloat()
            fun draw(frame: Storyboard.Frame, left: Float) {
                drawFrame(frame, sheets, Offset(left, 0f), Size(frameWidth, size.height), filter)
                drawRect(gap, Offset(left + frameWidth - 2.dp.toPx(), 0f), Size(2.dp.toPx(), size.height))
            }
            var index = current.index
            while (index > 0 && left(storyboard.frames[index].start) > 0) index--
            while (index < storyboard.frames.size && left(storyboard.frames[index].start) < size.width) {
                val frame = storyboard.frames[index++]
                draw(frame, left(frame.start))
            }
            // The last one again where the video goes on past it
            val last = storyboard.frames.last()
            if (index == storyboard.frames.size && last.start + interval / 2 < range.endInclusive) draw(last, left(last.start + interval))
            drawRect(Color.Black.copy(alpha = 0.4f), Offset(x - 2.dp.toPx(), 0f), Size(4.dp.toPx(), size.height))
            drawRect(Color.White, Offset(x - 1.dp.toPx(), 0f), Size(2.dp.toPx(), size.height))
        }
        if (isFiner) PreciseHint(if (preview.isPrecise) 1f else preview.pull, preview.isPrecise)
    }
}

/** Says how to seek precisely, and fills up as the finger comes closer to that. */
@Composable
private fun PreciseHint(progress: Float, isPrecise: Boolean) {
    val text = t(if (isPrecise) "Video.Player.Precise seeking, drag down to exit" else "Video.Player.Pull up for precise seeking")
    val style = Otx.type.caption
    val shape = Otx.shapes.corner(10.dp)
    Box(Modifier.padding(8.dp, 6.dp).clip(shape).background(Color.Black.copy(alpha = 0.7f))) {
        Text(text, Modifier.padding(horizontal = 8.dp, vertical = 2.dp), Color.White, style = style, maxLines = 1)
        // A copy in the accent color rises from the bottom, so the text is readable on both sides of the line.
        ControlFillScope {
            Text(
                text,
                Modifier.drawWithContent { clipRect(top = size.height * (1 - progress)) { this@drawWithContent.drawContent() } }.background(Otx.colors.accent).padding(horizontal = 8.dp, vertical = 2.dp),
                Otx.colors.onAccent, style = style, maxLines = 1,
            )
        }
    }
}

internal fun DrawScope.drawFrame(frame: Storyboard.Frame, sheets: StoryboardSheets, topLeft: Offset, size: Size, filter: ColorFilter?) {
    val sheet = sheets.get(frame.sheet) ?: return
    if (frame.offset.x + frame.size.width > sheet.width || frame.offset.y + frame.size.height > sheet.height) return
    drawImage(sheet, frame.offset, frame.size, IntOffset(topLeft.x.roundToInt(), topLeft.y.roundToInt()), IntSize(size.width.roundToInt().coerceAtLeast(1), size.height.roundToInt()), colorFilter = filter)
}
