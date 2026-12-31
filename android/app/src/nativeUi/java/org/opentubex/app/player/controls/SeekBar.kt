package org.opentubex.app.player.controls

import android.view.KeyEvent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.positionChangeIgnoreConsumed
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.Otx
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.player.captions.cssColor
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.model.NoteMark
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.model.PopularityMarker
import org.opentubex.app.player.sponsorblock.Segment

/** What a finger on the seek bar shows above it. */
@Stable
class SeekPreview {
    /** The place of the finger or of the thumb, in pixels of the bar. */
    var x: Float by mutableFloatStateOf(0f)
    var isShown: Boolean by mutableStateOf(false)
    /** The finger moves along the frames instead of the bar. */
    var isPrecise: Boolean by mutableStateOf(false)
    /** From 0 to 1, how close the finger is to that. */
    var pull: Float by mutableFloatStateOf(0f)
    /** Set by the filmstrip while it shows, null without frames. */
    var pixelsPerSecond: Float? by mutableStateOf(null)
    var stripHeight: Float by mutableFloatStateOf(0f)
}

private const val TRACK = 5
private const val THUMB = 12
/** The finger rests, so the picture shows where it is. */
private const val REST_MS = 125L

/** Where a moment is on the bar, whose thumb never leaves it. */
internal fun DrawScope.barX(part: Float) = THUMB.dp.toPx() / 2 + part.coerceIn(0f, 1f) * (size.width - THUMB.dp.toPx())

@Composable
internal fun SeekBar(model: PlayerModel, state: PlayerState, preview: SeekPreview, storyboard: Storyboard?, modifier: Modifier = Modifier, height: Dp = 40.dp, isThin: Boolean = false) {
    val seeking = model.seeking
    val range = seeking.range(state)
    val span = range.endInclusive - range.start
    val canSeek = seeking.canSeek(state)
    val currentRange by rememberUpdatedState(range)
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val interactions = remember { MutableInteractionSource() }
    val isFocused by interactions.collectIsFocusedAsState()
    val thumb by animateFloatAsState(if (preview.isShown || isFocused) 1f else 0f, Otx.motion.fastEffects(), label = "thumb")
    val colors = SeekBarColors(Otx.colors.played, Otx.colors.accent)
    val segments = model.sponsorBlock.playback.segments.filter { it.behavior != Segment.Behavior.DoNothing }
    val popularity by rememberSetting("hidePopularityGraph", false)
    val graph = remember { Animatable(0f) }
    val showsGraph = (preview.isShown || seeking.showsSwipeTarget) && !popularity && !state.isLive && model.media.popularity.isNotEmpty()
    LaunchedEffect(showsGraph) { graph.animateTo(if (showsGraph) 1f else 0f, tween(180)) }

    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(height)
            .focusRequester(model.controls.tv.seekBar)
            .onKeyEvent { event ->
                val key = event.nativeKeyEvent.keyCode
                if (canSeek && (key == KeyEvent.KEYCODE_DPAD_LEFT || key == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                    TvKeys.skip(model, event.nativeKeyEvent, forward = key == KeyEvent.KEYCODE_DPAD_RIGHT)
                    true
                } else false
            }
            .focusable(canSeek, interactions)
            .semantics {
                contentDescription = model.page.title
                stateDescription = "${formatTime(seeking.shownSecond)} / ${formatTime(range.endInclusive)}"
                if (span > 0) {
                    progressBarRangeInfo = ProgressBarRangeInfo(seeking.shownSecond.toFloat(), range.start.toFloat()..range.endInclusive.toFloat())
                    if (canSeek) setProgress { seeking.seekTo(it.toDouble()); true }
                }
            }
            .pointerInput(canSeek, storyboard) {
                if (!canSeek) return@pointerInput
                val margin = THUMB.dp.toPx() / 2
                fun timeAt(x: Float) = currentRange.start + ((x - margin) / (size.width - 2 * margin)).coerceIn(0f, 1f) * (currentRange.endInclusive - currentRange.start)
                fun xOf(time: Double) = margin + ((time - currentRange.start) / (currentRange.endInclusive - currentRange.start)).toFloat() * (size.width - 2 * margin)
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    model.controls.isHeld = true
                    val origin = model.controller.position
                    var isDragging = false
                    var rest: Job? = null
                    var x = down.position.x
                    var preciseX = 0f
                    var preciseTime = 0.0
                    preview.x = xOf(timeAt(x))
                    try {
                        while (true) {
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed) {
                                rest?.cancel()
                                change.consume()
                                if (isDragging) seeking.endDrag(commits = true, origin) else seeking.jumpTo(timeAt(change.position.x))
                                isDragging = false
                                break
                            }
                            if (!isDragging && abs(change.position.x - down.position.x) < 4.dp.toPx()) continue
                            if (!isDragging) {
                                isDragging = true
                                seeking.startDrag()
                                preview.isShown = true
                            }
                            val moved = change.positionChange()
                            change.consume()
                            x = change.position.x
                            // Pulling the finger up to the frames makes them the scale.
                            val scale = preview.pixelsPerSecond
                            val above = -change.position.y
                            val barScale = (size.width - 2 * margin) / (currentRange.endInclusive - currentRange.start)
                            if (scale != null && scale >= barScale * MIN_GAIN) {
                                val strip = preview.stripHeight
                                // The strip stands right above the bar.
                                val middle = strip / 2
                                preview.pull = (above / middle).coerceIn(0f, 1f)
                                if (!preview.isPrecise && above >= middle) {
                                    preview.isPrecise = true
                                    preciseX = x
                                    preciseTime = seeking.target ?: timeAt(x)
                                    haptics.tap()
                                } else if (preview.isPrecise && above < 0f) {
                                    preview.isPrecise = false
                                    haptics.tap()
                                }
                            } else preview.isPrecise = false
                            val time = if (preview.isPrecise) preciseTime + (x - preciseX) / (scale ?: barScale.toFloat()) else timeAt(x)
                            seeking.dragTo(time)
                            if (!preview.isPrecise) preview.x = xOf(seeking.target ?: time)
                            if (moved != Offset.Zero) {
                                rest?.cancel()
                                rest = scope.launch {
                                    delay(REST_MS)
                                    seeking.showTarget()
                                }
                            }
                        }
                    } finally {
                        rest?.cancel()
                        if (isDragging) seeking.endDrag(commits = false, origin)
                        preview.isShown = false
                        preview.isPrecise = false
                        preview.pull = 0f
                        model.controls.isHeld = false
                        model.controls.touch()
                    }
                }
            },
        Alignment.Center,
    ) {
        val barWidth = maxWidth
        Canvas(Modifier.fillMaxWidth().height(height)) {
            if (graph.value > 0f) drawPopularity(model.media.popularity, range, graph.value)
            drawTrack(range, seeking.barPosition, seeking.buffered, colors, isThin)
            for (chapter in model.chapters) if (chapter.startSeconds > range.start) drawMark(chapter.startSeconds, range)
            for (segment in segments) drawSegment(segment, range)
            for (draft in model.sponsorBlockSubmission.drafts) if (!draft.isFullVideo) drawDraft(draft.startTime, draft.endTime, range)
            if (state.abRange.start != null || state.abRange.end != null) drawRepeat(state.abRange, range, colors.played)
            val part = if (span > 0) ((seeking.barPosition - range.start) / span).toFloat() else 0f
            val radius = THUMB.dp.toPx() / 2 * if (isThin) thumb else 1f + 0.25f * thumb
            if (canSeek && radius > 0f) {
                // The thumb stays within the line at both ends.
                val center = Offset(barX(part) + THUMB.dp.toPx() / 2 * (1 - 2 * part.coerceIn(0f, 1f)), size.height / 2)
                drawCircle(Color.Black.copy(alpha = 0.35f), radius + 1.dp.toPx(), center.copy(y = center.y + 0.5.dp.toPx()))
                drawCircle(if (isThin) colors.played else Color.White, radius, center)
                if (isFocused) drawCircle(Color.White, radius + 3.dp.toPx(), center, style = Stroke(2.dp.toPx()))
            }
        }
        if (span > 0) {
            if (model.notes.isNotEmpty()) ExactTouchTarget { for (note in model.notes) NoteDot(note, ((note.seconds - range.start) / span).toFloat(), barWidth) { seeking.seekTo(note.seconds) } }
            if (!Settings.get("disableAbRepeat", false) && !state.isLive) RepeatHandles(model, state.abRange, range, barWidth)
        }
    }
}

/** Where something stands whose parent centers it, as [barX] places what is drawn. */
private fun barOffset(part: Float, width: Dp): Dp = (width - THUMB.dp) * (part.coerceIn(0f, 1f) - 0.5f)

/** The strip has to be this much finer than the bar for precise seeking to help. */
private const val MIN_GAIN = 2

private class SeekBarColors(val played: Color, val accent: Color)

private fun DrawScope.partOf(time: Double, range: ClosedFloatingPointRange<Double>): Float {
    val span = range.endInclusive - range.start
    return if (span <= 0) 0f else ((time - range.start) / span).toFloat().coerceIn(0f, 1f)
}

private fun DrawScope.drawTrack(range: ClosedFloatingPointRange<Double>, position: Double, buffered: Double, colors: SeekBarColors, isThin: Boolean) {
    val height = (if (isThin) 3 else TRACK).dp.toPx()
    val top = (size.height - height) / 2
    val radius = CornerRadius(height / 2)
    val start = barX(0f)
    val end = barX(1f)
    drawRoundRect(Color(0xFF181818), Offset(start, top), Size(end - start, height), radius)
    drawRoundRect(Color.White.copy(alpha = 0.3f), Offset(start, top), Size(end - start, height), radius)
    val loaded = barX(partOf(buffered, range))
    if (loaded > start) drawRoundRect(Color.White.copy(alpha = 0.24f), Offset(start, top), Size(loaded - start, height), radius)
    val played = barX(partOf(position, range))
    if (played > start) drawRoundRect(colors.played, Offset(start, top), Size(played - start, height), radius)
}

private fun DrawScope.drawMark(time: Double, range: ClosedFloatingPointRange<Double>) {
    val height = TRACK.dp.toPx()
    drawRect(Color.Black.copy(alpha = 0.6f), Offset(barX(partOf(time, range)) - 1.dp.toPx(), (size.height - height) / 2), Size(2.dp.toPx(), height))
}

private fun DrawScope.drawSegment(segment: Segment, range: ClosedFloatingPointRange<Double>) {
    val height = TRACK.dp.toPx()
    val color = cssColor(segment.color, Color(0xFF39BE70))
    val start = barX(partOf(segment.startTime, range))
    val end = if (segment.isPoint) start + 3.dp.toPx() else maxOf(barX(partOf(segment.endTime, range)), start + 2.dp.toPx())
    drawRect(color, Offset(start, (size.height - height) / 2), Size(end - start, height))
}

private fun DrawScope.drawDraft(start: Double, end: Double?, range: ClosedFloatingPointRange<Double>) {
    val height = TRACK.dp.toPx() + 2.dp.toPx()
    val from = barX(partOf(start, range))
    val to = if (end == null) from + 3.dp.toPx() else maxOf(barX(partOf(end, range)), from + 3.dp.toPx())
    val top = (size.height - height) / 2
    drawRect(Color.Black, Offset(from - 1.dp.toPx(), top - 1.dp.toPx()), Size(to - from + 2.dp.toPx(), height + 2.dp.toPx()))
    drawRect(Color.White, Offset(from, top), Size(to - from, height))
}

private fun DrawScope.drawRepeat(repeat: AbRange, range: ClosedFloatingPointRange<Double>, color: Color) {
    val start = barX(partOf(repeat.start ?: range.start, range))
    val end = barX(partOf(repeat.end ?: range.endInclusive, range))
    if (repeat.start == null || repeat.end == null || end <= start) return
    val height = 12.dp.toPx()
    val alpha = if (repeat.isEnabled) 1f else 0.55f
    val topLeft = Offset(start, (size.height - height) / 2)
    drawRect(color.copy(alpha = 0.32f * alpha), topLeft, Size(end - start, height))
    drawRect(color.copy(alpha = alpha), topLeft, Size(end - start, height), style = Stroke(1.dp.toPx()))
}

/** How often viewers play each part again, see createPopularityPath in helpers/player/videoPopularity.js. */
private fun DrawScope.drawPopularity(markers: List<PopularityMarker>, range: ClosedFloatingPointRange<Double>, shown: Float) {
    val visible = markers.filter { it.endSeconds > range.start && it.startSeconds < range.endInclusive }
    if (visible.none { it.intensity > 0 }) return
    val height = 40.dp.toPx()
    val bottom = (size.height - TRACK.dp.toPx()) / 2
    fun y(intensity: Double) = bottom - height * 0.9f * intensity.toFloat() * shown
    val points = visible.map { Offset(barX(partOf((it.startSeconds + it.endSeconds) / 2, range)), y(it.intensity)) }
    val path = Path().apply {
        moveTo(barX(partOf(visible.first().startSeconds, range)), bottom)
        lineTo(points.first().x, points.first().y)
        for (index in 0 until points.lastIndex) {
            val next = points[index + 1]
            quadraticTo(points[index].x, points[index].y, (points[index].x + next.x) / 2, (points[index].y + next.y) / 2)
        }
        val end = barX(partOf(visible.last().endSeconds, range))
        quadraticTo(points.last().x, points.last().y, end, points.last().y)
        lineTo(end, bottom)
        close()
    }
    drawPath(path, Color.White.copy(alpha = 0.4f))
}

@Composable
private fun NoteDot(note: NoteMark, part: Float, barWidth: Dp, onClick: () -> Unit) {
    val color = Otx.colors.primary
    val label = if (note.isMarker) t("Timestamp Notes.Marker at {time}", "time" to note.time) else "${note.time} · ${note.text}"
    PlayerSurface(label, onClick, Modifier.offset(x = barOffset(part, barWidth)).requiredSize(24.dp)) {
        Canvas(Modifier.size(10.dp)) {
            drawCircle(Color.White)
            drawCircle(if (note.isMarker) Color.Black else color, size.minDimension / 2 - 1.5.dp.toPx())
        }
    }
}

/** The ends of the part that repeats, to drag. */
@Composable
private fun RepeatHandles(model: PlayerModel, repeat: AbRange, range: ClosedFloatingPointRange<Double>, barWidth: Dp) {
    val span = range.endInclusive - range.start
    if (span <= 0) return
    for ((name, time) in listOf("A" to repeat.start, "B" to repeat.end)) {
        if (time == null) continue
        val part = ((time - range.start) / span).toFloat().coerceIn(0f, 1f)
        val current by rememberUpdatedState(repeat)
        // The bar can get narrower, for example when a panel opens beside the video.
        val length by rememberUpdatedState(barWidth - THUMB.dp)
        val label = t("Video.Player.A-B Repeat.Adjust Point", "point" to name, "timestamp" to formatExactTime(time))
        Box(
            Modifier
                .offset(x = barOffset(part, barWidth))
                .requiredSize(44.dp)
                .semantics { contentDescription = label }
                .pointerInput(name, range) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        down.consume()
                        var time = (if (name == "A") current.start else current.end) ?: return@awaitEachGesture
                        model.controls.isHeld = true
                        try {
                            while (true) {
                                val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                                change.consume()
                                if (!change.pressed) break
                                time += change.positionChangeIgnoreConsumed().x / length.toPx() * span
                                model.setAbRange(if (name == "A") current.withStart(time, range) else current.withEnd(time, range))
                                model.popup.showAbPoint(name == "A", time.coerceIn(range))
                            }
                        } finally {
                            model.controls.isHeld = false
                        }
                    }
                },
            Alignment.TopCenter,
        ) {
            ControlFillScope {
                Box(Modifier.size(18.dp).graphicsLayer { alpha = if (repeat.isEnabled) 1f else 0.55f }, Alignment.Center) {
                    val color = Otx.colors.primary
                    Canvas(Modifier.fillMaxSize()) { drawRoundRect(color, cornerRadius = CornerRadius(4.dp.toPx())) }
                    Text(name, color = Otx.colors.onPrimary, style = Otx.type.captionStrong)
                }
            }
        }
    }
}
