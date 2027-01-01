package org.opentubex.app.player.stage

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.toSize
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.InterfaceMotion
import org.opentubex.app.design.Otx
import org.opentubex.app.design.awaitEventOf
import org.opentubex.app.design.elevation
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.inert
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.userText
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.controls.ExactTouchTarget
import org.opentubex.app.player.controls.FollowPosition
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.controls.hasEnded
import org.opentubex.app.player.controls.rememberLook
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.overlays.Artwork
import org.opentubex.app.player.overlays.AutoplayCountdown
import org.opentubex.app.player.overlays.END_SCREEN_BOTTOM
import org.opentubex.app.player.overlays.EndScreen
import org.opentubex.app.player.overlays.Poster
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.keys.entersPageAbove

private val DEFAULT_CONTROLS = listOf("title", "previous", "rewind", "playPause", "forward", "next")
private const val SKIP_SECONDS = 10.0

/** What the setting `phoneMiniPlayerControls` shows, and how high the bar is with it. */
private class BarLook(saved: List<String>) {
    private val controls = saved.filter { it in DEFAULT_CONTROLS }.distinct().let { if ("playPause" in it) it else it + "playPause" }
    val hasTitle = "title" in controls
    val locksSeekBar = "lockSeekBar" in saved
    val buttons = controls - "title"
    /** Few buttons fit beside the title, and without it they take its place. */
    val isSingleRow = !hasTitle || buttons.size <= 2
    val height = if (isSingleRow) 64.dp else 108.dp
    val pictureOffset = if (isSingleRow) Offset(8f, 14f) else Offset(10f, 7.5f)
    val pictureWidth = if (isSingleRow) 64.dp else 80.dp
    val pictureHeight = if (isSingleRow) 36.dp else 45.dp
}

/** The bar above the navigation, and the picture on its way between the page and the bar. */
@Composable
internal fun BoxScope.MiniPlayer(handle: WatchHandle, state: PlayerState) = CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
    val place = PlayerStage.place
    val motion = PlayerStage.mini
    val model = handle.model
    val saved by rememberSetting("phoneMiniPlayerControls", DEFAULT_CONTROLS)
    val look = remember(saved) { BarLook(saved) }
    val edge = PlayerSlot.bottomEdge
    val isDocked = place == PlayerStage.Place.Mini
    SideEffect { PlayerSlot.dockedHeight = if (isDocked) look.height + if (edge.isFloating) FLOAT_GAP else 0.dp else 0.dp }

    // The bar is measured before it is needed, as the way to it depends on its place.
    val density = LocalDensity.current
    val isShown = isDocked || motion.isMoving
    val dismiss = remember { Animatable(0f) }
    val skip = remember { Animatable(0f) }
    // The bar can leave while a finger moves these two.
    val scope = rememberCoroutineScope()
    var width by remember { mutableStateOf(0f) }
    Box(
        Modifier
            .align(Alignment.BottomCenter)
            .padding(start = edge.start)
            .graphicsLayer { translationY = edge.hidden() * edge.height.toPx() }
            .padding(bottom = edge.height + edge.above + if (edge.isFloating) FLOAT_GAP else 0.dp)
            .then(if (edge.isFloating) Modifier.padding(horizontal = FLOAT_INSET) else Modifier)
            .fillMaxWidth()
            .widthIn(min = 320.dp)
            .height(look.height)
            .onGloballyPositioned {
                motion.barBounds = Rect(it.positionInWindow(), it.size.toSize())
                width = it.size.width.toFloat()
                with(density) {
                    val offset = Offset(look.pictureOffset.x.dp.toPx(), look.pictureOffset.y.dp.toPx())
                    motion.pictureInBar = Rect(offset, Size(look.pictureWidth.toPx(), look.pictureHeight.toPx()))
                }
            }
            .graphicsLayer {
                alpha = if (isShown) motion.barOpacity() else 0f
            },
    ) {
        if (isShown) Bar(handle, state, look, isResting = isDocked && (!motion.isMoving || motion.onlyFadesIn), edge.isFloating, dismiss, skip, scope, width)
    }
    if (motion.isMoving && !motion.onlyFadesIn) MovingPicture(model, state)
}

private val FLOAT_GAP = 8.dp
private val FLOAT_INSET = 12.dp

/** The picture above the pages, between its place on the page and the bar. */
@Composable
private fun MovingPicture(model: PlayerModel, state: PlayerState) {
    var origin by remember { mutableStateOf(Offset.Zero) }
    Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInWindow() }) {
        Box(
            // Laid out anew for each step, as its shape changes as well.
            Modifier.layout { measurable, constraints ->
                val bounds = PlayerStage.mini.currentBounds().translate(-origin.x, -origin.y)
                val placeable = measurable.measure(Constraints.fixed(max(1, bounds.width.roundToInt()), max(1, bounds.height.roundToInt())))
                layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(bounds.left.roundToInt(), bounds.top.roundToInt()) }
            },
        ) {
            Picture(model, state, isActive = true, covers = PlayerStage.mini.progress > 0.02f)
            MovingEnd(model, state)
        }
    }
}

/** What the page shows over the picture at the end of the video, which leaves with it. The bar has no room for it. */
@Composable
private fun MovingEnd(model: PlayerModel, state: PlayerState) {
    val countdown = model.page.countdown
    if (countdown == null && (model.isShorts || !hasEnded(model, state))) return
    Box(Modifier.fillMaxSize().clipToBounds().graphicsLayer { alpha = ((1 - PlayerStage.mini.progress) / END_FADE).coerceIn(0f, 1f) }) {
        Box(
            // Keeps the layout that it has on the page, and only gets smaller.
            Modifier.layout { measurable, constraints ->
                val page = PlayerStage.mini.pageBounds
                val placeable = measurable.measure(Constraints.fixed(max(1, page.width.roundToInt()), max(1, page.height.roundToInt())))
                layout(constraints.maxWidth, constraints.maxHeight) {
                    val scale = max(constraints.maxWidth / placeable.width.toFloat(), constraints.maxHeight / placeable.height.toFloat())
                    placeable.placeWithLayer((constraints.maxWidth - placeable.width) / 2, (constraints.maxHeight - placeable.height) / 2) {
                        scaleX = scale
                        scaleY = scale
                    }
                }
            }.inert(),
        ) {
            if (countdown != null) AutoplayCountdown(countdown, onCancel = {}, onPlay = {})
            else EndScreen(model, top = 0.dp, bottom = END_SCREEN_BOTTOM, onOpen = {}, onReplay = {})
        }
    }
}

/** The part of the way at the bar in which the end screen gives way to the picture. */
private const val END_FADE = 0.4f

@Composable
private fun Picture(model: PlayerModel, state: PlayerState, isActive: Boolean, covers: Boolean) {
    if (model.showsArtwork(state)) return Artwork(model, Modifier.fillMaxSize())
    val isHidden = model.isVr(state) || model.options.hideVideo
    val look = rememberLook(model, state, null, covers || model.isShorts)
    // A texture only exists in its view, so that has to be there for the first frame to come. The surface has to exist as well.
    if (!isHidden) if (state.hasFirstFrame || look.kind == VideoSurface.Kind.Texture) VideoPicture(look, isActive, Modifier.fillMaxSize()) else SideEffect { VideoSurface.show(look.kind) }
    if (isHidden || !state.hasFirstFrame) Poster(model, Modifier.fillMaxSize(), ContentScale.Crop)
}

private enum class Way { Undecided, Restore, Dismiss, Skip, None }

@Composable
private fun Bar(
    handle: WatchHandle, state: PlayerState, look: BarLook, isResting: Boolean, isFloating: Boolean, dismiss: Animatable<Float, *>, skip: Animatable<Float, *>, scope: CoroutineScope, width: Float,
) {
    val model = handle.model
    val page by rememberUpdatedState(model.page)
    val haptics = rememberHaptics()
    val actions = remember(model) { PlayerActions(model) }
    val shape = if (isFloating) Otx.shapes.large else RectangleShape
    val resting by rememberUpdatedState(isResting)
    val barWidth by rememberUpdatedState(width)
    val returns = t("Video.Player.Scroll Mini Player.Return to Video Tab")
    FollowPosition(model, isSmooth = false, state.isPlaying)
    fun close() = scope.launch(InterfaceMotion) {
        dismiss.animateTo(DISMISS_DISTANCE, tween(140))
        WatchSessions.dismiss(handle)
        dismiss.snapTo(0f)
    }
    fun undo(way: Way) {
        when (way) {
            Way.Restore -> PlayerStage.mini.end(commits = false, velocity = 0f, handle, haptics::tap)
            Way.Dismiss -> scope.launch { dismiss.animateTo(0f, tween(140)) }
            Way.Skip -> scope.launch { skip.animateTo(0f, tween(140)) }
            else -> {}
        }
    }
    Box(
        Modifier.fillMaxSize()
            .pointerInput(handle) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    if (!resting) return@awaitEachGesture
                    val onButton = down.isConsumed
                    val velocity = VelocityTracker().apply { addPointerInputChange(down) }
                    var way = Way.Undecided
                    var moved = Offset.Zero
                    var isPast = false
                    try {
                        while (true) {
                            val event = awaitEventOf(down.id) ?: return@awaitEachGesture undo(way)
                            val change = event.changes.firstOrNull { it.id == down.id } ?: break
                            velocity.addPointerInputChange(change)
                            moved = change.position - down.position
                            if (!change.pressed) {
                                val elapsed = max(1L, change.uptimeMillis - down.uptimeMillis)
                                fun commits(distance: Float, limit: Float = COMMIT.toPx()) = distance >= limit || distance >= 28.dp.toPx() && distance / density / elapsed >= 0.55f
                                when (way) {
                                    Way.Restore -> PlayerStage.mini.end(commits(-moved.y, minOf(COMMIT.toPx(), PlayerStage.mini.distance / 2)), -velocity.calculateVelocity().y, handle, haptics::tap)
                                    Way.Dismiss -> if (commits(moved.y)) close() else undo(way)
                                    Way.Skip -> {
                                        val next = moved.x < 0
                                        val canSkip = if (next) page.canSkipNext else page.canSkipPrevious
                                        if (commits(abs(moved.x)) && canSkip) scope.launch(InterfaceMotion) {
                                            skip.animateTo(if (next) -barWidth else barWidth, tween(140))
                                            WatchSessions.skip(handle, next)
                                            skip.snapTo(if (next) barWidth else -barWidth)
                                            skip.animateTo(0f, tween(180))
                                        } else undo(way)
                                    }
                                    Way.Undecided -> if (!onButton) PlayerStage.mini.restore(handle, haptics::tap)
                                    Way.None -> {}
                                }
                                if (way != Way.Undecided) change.consume()
                                break
                            }
                            if (change.isConsumed && way == Way.Undecided) way = Way.None
                            val x = abs(moved.x)
                            val y = abs(moved.y)
                            if (way == Way.Undecided) {
                                if (x >= 12.dp.toPx() && x > y * 1.5f) way = Way.Skip
                                else if (moved.y >= 8.dp.toPx() && y > x) way = Way.Dismiss
                                else if (moved.y <= -8.dp.toPx() && y > x) way = if (PlayerStage.mini.begin(fromPage = false)) Way.Restore else Way.None
                                else continue
                            }
                            change.consume()
                            val part = when (way) {
                                Way.Restore -> -moved.y
                                Way.Dismiss -> moved.y
                                else -> x
                            }
                            if (way != Way.Restore && (part >= COMMIT.toPx()) != isPast) {
                                isPast = !isPast
                                haptics.tap()
                            }
                            when (way) {
                                Way.Restore -> PlayerStage.mini.drag(max(0f, part))
                                Way.Dismiss -> scope.launch { dismiss.snapTo(max(0f, moved.y)) }
                                Way.Skip -> {
                                    val canSkip = if (moved.x < 0) page.canSkipNext else page.canSkipPrevious
                                    scope.launch { skip.snapTo(if (canSkip) moved.x else moved.x / 4) }
                                }
                                else -> {}
                            }
                        }
                    } catch (gone: CancellationException) {
                        // The bar has left under the finger, such as when its video closed.
                        undo(way)
                        throw gone
                    }
                }
            }
            // Inside of what follows the finger, which must not move with the bar.
            .graphicsLayer { translationY = dismiss.value }
            .elevation(if (isFloating) Elevation.FloatingBar else Elevation.Bar, shape).background(Otx.colors.card, shape).entersPageAbove()
            .semantics { contentDescription = returns },
    ) {
        Box(Modifier.fillMaxSize().clipToBounds()) {
            Box(
                Modifier.absoluteOffset(look.pictureOffset.x.dp, look.pictureOffset.y.dp).size(look.pictureWidth, look.pictureHeight).graphicsLayer { translationX = skip.value }
                    .clip(Otx.shapes.extraSmall).graphicsLayer { alpha = if (isResting) 1f else 0f },
            ) { if (isResting) Picture(model, state, isActive = true, covers = true) }
            Content(handle, state, look, actions, skip, ::close)
        }
        ExactTouchTarget { Progress(model, state, isFloating, look.locksSeekBar) }
    }
}

private val COMMIT = 64.dp
private const val DISMISS_DISTANCE = 600f

@Composable
private fun BoxScope.Content(handle: WatchHandle, state: PlayerState, look: BarLook, actions: PlayerActions, skip: Animatable<Float, *>, onClose: () -> Unit) {
    val model = handle.model
    val buttons = @Composable {
        // A button without a video to skip to leaves its place to the others.
        for (id in look.buttons) when (id) {
            "previous" -> if (model.page.canSkipPrevious) BarButton("backward-step", t("Video.Previous")) { WatchSessions.skip(handle, toNext = false) }
            "next" -> if (model.page.canSkipNext) BarButton("forward-step", t("Video.Next")) { WatchSessions.skip(handle, toNext = true) }
            "rewind" -> BarButton("rewind-10", t("Video.Player.Scroll Mini Player.Rewind 10 seconds"), state.isSeekable) { model.seeking.skip(-SKIP_SECONDS) }
            "forward" -> BarButton("forward-10", t("Video.Player.Scroll Mini Player.Forward 10 seconds"), state.isSeekable) { model.seeking.skip(SKIP_SECONDS) }
            "playPause" -> {
                val hasEnded = state.phase == PlayerState.Phase.ENDED
                val isPlaying = state.isPlaybackIntended && !hasEnded
                BarButton(
                    if (hasEnded) "arrow-rotate-left" else if (isPlaying) "pause" else "play",
                    if (hasEnded) t("Video.Player.Controls.Replay") else t(if (isPlaying) "Video.Player.Scroll Mini Player.Pause" else "Video.Player.Scroll Mini Player.Play"), isMain = true, onClick = actions::togglePlay,
                )
            }
        }
    }
    val title = @Composable { modifier: Modifier ->
        Column(modifier.graphicsLayer { translationX = skip.value }, Arrangement.spacedBy(2.dp)) {
            Text(model.page.title, color = Otx.colors.text, style = Otx.type.plainSmall.copy(fontWeight = FontWeight.SemiBold).userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(model.page.channelName, color = Otx.colors.textSecondary, style = Otx.type.caption.userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    val close = @Composable { BarButton("xmark", t("Video.Player.Scroll Mini Player.Hide"), onClick = onClose) }
    // Centered buttons would leave the title too little space here, so they follow it.
    if (look.isSingleRow && look.hasTitle) Row(Modifier.fillMaxSize().padding(start = 80.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        title(Modifier.weight(1f).padding(end = 8.dp))
        buttons()
        close()
    } else if (look.isSingleRow) {
        CenteredBarButtons(Modifier.align(Alignment.Center), start = 72.dp, end = 52.dp, content = buttons)
        Box(Modifier.align(Alignment.CenterEnd).padding(end = 4.dp)) { close() }
    } else {
        Row(Modifier.fillMaxWidth().height(60.dp).padding(start = 100.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            title(Modifier.weight(1f).padding(end = 8.dp))
            close()
        }
        CenteredBarButtons(Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp), gap = 8.dp, content = buttons)
    }
}

/**
 * The buttons of the bar between [start] and [end], with play/pause in the middle of the bar whatever is beside it.
 * Where the others do not fit around it, they get narrower first, and play/pause gives way when that is not enough.
 */
@Composable
internal fun CenteredBarButtons(modifier: Modifier, start: Dp = 0.dp, end: Dp = 0.dp, gap: Dp = 0.dp, content: @Composable () -> Unit) = Layout(content, modifier.fillMaxWidth()) { buttons, constraints ->
    val width = constraints.maxWidth
    val main = 48.dp.roundToPx()
    val from = start.roundToPx()
    val to = width - end.roundToPx()
    val space = gap.roundToPx()
    val before = buttons.indexOfFirst { it.layoutId == MAIN_BUTTON }
    val after = buttons.size - before - 1
    val centered = (width - main) / 2
    val fitsCentered = min((centered - from) / max(1, before), (to - centered - main) / max(1, after)) - space
    val fits = (to - from - main) / max(1, before + after) - space
    val other = minOf(main, fits, max(40.dp.roundToPx(), fitsCentered)).coerceAtLeast(0)
    val left = max(from, min(centered, to - main - after * (other + space)) - before * (other + space))
    val placeables = buttons.mapIndexed { index, button -> button.measure(Constraints.fixed(if (index == before) main else other, main)) }
    layout(width, main) {
        var x = left
        for (button in placeables) {
            button.place(x, 0)
            x += button.width + space
        }
    }
}

/** The layout id of play/pause in [CenteredBarButtons]. */
internal const val MAIN_BUTTON = "playPause"

@Composable
private fun BarButton(icon: String, label: String, enabled: Boolean = true, isMain: Boolean = false, onClick: () -> Unit) = Box(
    Modifier.then(if (isMain) Modifier.layoutId(MAIN_BUTTON) else Modifier).size(48.dp).then(if (isMain) Modifier.background(Otx.colors.text.copy(alpha = 0.08f), Otx.shapes.corner(24.dp)) else Modifier), Alignment.Center,
) { FtIconButton(icon, label, onClick, size = 48.dp, iconSize = iconSizeFor(24.sp), enabled = enabled) }

/** A line along the top edge, which a finger can take to seek, and which ignores it when [isLocked]. */
@Composable
private fun BoxScope.Progress(model: PlayerModel, state: PlayerState, isFloating: Boolean, isLocked: Boolean) {
    val seeking = model.seeking
    val range by rememberUpdatedState(seeking.range(state))
    val canSeek = seeking.canSeek(state) && !state.isLive
    val color = Otx.colors.primary
    val track = Otx.colors.text.copy(alpha = 0.2f)
    val inset = if (isFloating) 16.dp else 0.dp
    val label = model.page.title
    Box(
        Modifier.align(Alignment.TopCenter).fillMaxWidth().offset(y = (-8).dp).height(16.dp).padding(horizontal = inset)
            .semantics { contentDescription = "$label, ${formatTime(seeking.shownSecond)}" }
            .pointerInput(model, canSeek, isLocked) {
                // Takes the touches all the same, as a swipe meant for something else would skip the video instead.
                if (isLocked) return@pointerInput awaitEachGesture {
                    do {
                        val event = awaitPointerEvent()
                        event.changes.forEach { it.consume() }
                    } while (event.changes.any { it.pressed })
                }
                if (!canSeek) return@pointerInput
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val origin = model.controller.position
                    down.consume()
                    fun timeAt(x: Float) = range.start + (x / size.width).coerceIn(0f, 1f) * (range.endInclusive - range.start)
                    var isDragging = false
                    try {
                        while (true) {
                            val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                            change.consume()
                            if (!change.pressed) {
                                if (isDragging) seeking.endDrag(commits = true, origin) else seeking.jumpTo(timeAt(change.position.x))
                                isDragging = false
                                break
                            }
                            if (!isDragging && abs(change.position.x - down.position.x) < 4.dp.toPx()) continue
                            if (!isDragging) seeking.startDrag()
                            isDragging = true
                            seeking.dragTo(timeAt(change.position.x))
                        }
                    } finally {
                        if (isDragging) seeking.endDrag(commits = false, origin)
                    }
                }
            }
            .drawBehind {
                val isHeld = seeking.isDraggingBar
                val height = (if (isHeld) 6 else 2).dp.toPx()
                val top = size.height / 2 - height / 2
                drawRect(track, Offset(0f, top), Size(size.width, height))
                val span = range.endInclusive - range.start
                if (span <= 0 || state.isLive) return@drawBehind
                val end = ((seeking.barPosition - range.start) / span).toFloat().coerceIn(0f, 1f) * size.width
                drawRect(color, Offset(0f, top), Size(end, height))
                if (isHeld) drawCircle(color, 8.dp.toPx(), Offset(end, size.height / 2))
            },
    )
}
