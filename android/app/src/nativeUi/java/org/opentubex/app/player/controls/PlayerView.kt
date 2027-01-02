package org.opentubex.app.player.controls

import androidx.activity.compose.LocalActivity
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.Player
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.design.Grayscale
import org.opentubex.app.design.LocalBackdrop
import org.opentubex.app.design.LocalWindowBackdrop
import org.opentubex.app.design.OtxBlurs
import org.opentubex.app.design.Otx
import org.opentubex.app.design.WithBackdrop
import org.opentubex.app.design.recordsBackdrop
import org.opentubex.app.design.rememberBackdrop
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.design.userText
import org.opentubex.app.design.usesKeys
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.captions.CaptionView
import org.opentubex.app.player.captions.Cue
import org.opentubex.app.player.captions.toCues
import org.opentubex.app.player.controls.NavigationKeys.takesNavigationKeys
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.PlayerState.Phase
import org.opentubex.app.player.menu.LocalControls
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.menu.PlayerMenu
import org.opentubex.app.player.model.ListVideo
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.overlays.Annotations
import org.opentubex.app.player.overlays.AutoplayCountdown
import org.opentubex.app.player.overlays.BufferSpinner
import org.opentubex.app.player.overlays.rememberShowsSpinner
import org.opentubex.app.player.overlays.END_SCREEN_BOTTOM
import org.opentubex.app.player.overlays.EndScreen
import org.opentubex.app.player.overlays.FillGlow
import org.opentubex.app.player.overlays.MusicSurface
import org.opentubex.app.player.overlays.PaidPromotion
import org.opentubex.app.player.overlays.Poster
import org.opentubex.app.player.overlays.SkipFeedback
import org.opentubex.app.player.overlays.SponsorBlockNotices
import org.opentubex.app.player.overlays.StatsOverlay
import org.opentubex.app.player.overlays.StreamNotices
import org.opentubex.app.player.overlays.TouchLock
import org.opentubex.app.player.overlays.WaitCountdown
import org.opentubex.app.player.sponsorblock.SegmentRules
import org.opentubex.app.player.stage.AmbientColors
import org.opentubex.app.player.stage.AmbientGlow
import org.opentubex.app.player.stage.PictureGeometry
import org.opentubex.app.player.stage.PictureLook
import org.opentubex.app.player.stage.PlayerPanels
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.stage.VideoPicture
import org.opentubex.app.player.stage.VideoSurface
import org.opentubex.app.player.stage.rememberHasCopies
import org.opentubex.app.player.stage.startsWith
import org.opentubex.app.player.stage.VrPicture
import org.opentubex.app.player.stage.above
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.pages.PageFocus
import org.opentubex.app.shell.tabs.TabStore

private val FADE = CubicBezierEasing(0.4f, 0f, 0.6f, 1f)
private const val FADE_IN_MS = 200
private const val FADE_OUT_MS = 600

/** How the picture of a video has to be drawn. A Short fills its place, except for the window, which can be far wider. */
@Composable
internal fun rememberLook(model: PlayerModel, state: PlayerState, gestures: PlayerGestures?, covers: Boolean = model.isShorts): PictureLook {
    val options = model.options
    val rotation = remember { Animatable(options.rotation.toFloat()) }
    LaunchedEffect(options.rotation) {
        // The shortest way, which can pass over 360 degrees.
        val turn = ((options.rotation - rotation.value) % 360 + 540) % 360 - 180
        rotation.animateTo(rotation.value + turn, tween(300))
        rotation.snapTo(options.rotation.toFloat())
    }
    val needsTexture = options.rotation != 0 || rotation.value % 360 != 0f || options.mirrored || Grayscale.coversApp || Grayscale.contentFilter(model.page.downloaded) != null
    val kind = when {
        model.isVr(state) -> VideoSurface.Kind.Sphere
        needsTexture -> VideoSurface.Kind.Texture
        else -> VideoSurface.Kind.Surface
    }
    val aspect = state.video?.aspectRatio ?: model.page.aspectRatio?.toFloat()?.takeIf { it > 0 } ?: if (model.isShorts) 9f / 16 else 16f / 9
    return PictureLook(
        aspect, covers, zoom = { gestures?.pinchedZoom ?: if (gestures == null || model.isShorts) 1f else options.zoom }, offset = { gestures?.offset ?: Offset.Zero },
        rotation = { rotation.value }, isMirrored = options.mirrored, kind = kind,
    )
}

@Composable
internal fun rememberPlayerState(model: PlayerModel): PlayerState {
    val state by model.controller.state.collectAsState()
    return if (!model.isCurrent) NOTHING else if (model.isBehind(state)) LOADING else state
}

/** Whether the end of the video shows, for a [state] of [rememberPlayerState]. */
internal fun hasEnded(model: PlayerModel, state: PlayerState): Boolean = state.phase == Phase.ENDED || model.endsHere && state !== LOADING

private val NOTHING = PlayerState()
private val LOADING = PlayerState(phase = Phase.LOADING, isPlaybackIntended = true)

/**
 * The player of a page or over the whole window: the picture, everything on it,
 * and its controls.
 *
 * @param hasPicture whether the video is here, and not on its way to the mini player
 * @param insets what the system covers at the edges
 * @param bottomRow the height at the bottom that the controls leave to something else
 */
@OptIn(UnstableApi::class)
@Composable
internal fun PlayerView(
    model: PlayerModel, isFullscreen: Boolean, hasPicture: Boolean, modifier: Modifier = Modifier, insets: PaddingValues = PaddingValues(), bottomRow: Dp = 0.dp, ambient: AmbientColors? = null, isTv: Boolean = false, isCovered: Boolean = false,
    /** Beside the row of buttons that shows what the page offers. */
    extras: @Composable BoxScope.(isShown: Boolean) -> Unit = {},
) = CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr, LocalControls provides model.controls) {
    val activity = LocalActivity.current ?: return@CompositionLocalProvider
    val state = rememberPlayerState(model)
    if (!model.isCurrent) {
        WaitingPlayer(model, isCovered, modifier)
        return@CompositionLocalProvider
    }
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val gestures = remember(model, isFullscreen) { PlayerGestures(activity, model, scope, haptics, isFullscreen) }
    // Only fullscreen has bars that need more to fill.
    if (!isFullscreen && model.options.zoom > PictureGeometry.MAX_ZOOM) SideEffect { model.setOption("zoom", PictureGeometry.MAX_ZOOM) }
    val controls = model.controls
    val actions = remember(model) { PlayerActions(model) }
    val isGlass by rememberSetting("useFrostedGlassPlayerUi", !isTv)
    val hasEnded = hasEnded(model, state)
    val countdown = model.page.countdown
    val showsArtwork = model.showsArtwork(state)
    val isHidden = model.options.hideVideo && !showsArtwork && !model.isVr(state)
    SideEffect { model.controller.setVideoHidden(isHidden || model.page.isMusicTrack) }
    // The mini player can have the video while the page still has this.
    val isSeen = hasPicture && !isCovered
    AutoHide(controls, state, hasEnded, model.seeking.isHoldingSpeed)
    FollowPosition(model, isSmooth = isSeen && (controls.isShown || controls.showsOnlySeekBar || model.isShorts), state.isPlaying)

    val look = rememberLook(model, state, gestures, covers = model.isShorts && !isFullscreen)
    var picture by remember { mutableStateOf(Rect.Zero) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val preview = remember(model) { SeekPreview() }
    val storyboard = rememberStoryboard(model.media.storyboard.takeUnless { state.isLive }, state.durationSeconds ?: model.page.duration)
    val sheets = rememberStoryboardSheets(storyboard)
    val density = LocalDensity.current

    BoxWithConstraints(
        modifier.clipToBounds().takesNavigationKeys(forPage = false).then(if (isTv) Modifier else Modifier.takesKeyFocus(controls.tv, isFullscreen)).onSizeChanged {
            size = it
            model.controller.setViewport(it.width, it.height)
        }.mouseInput(model).then(gestures.modifier)
            .semantics {
                contentDescription = t("Settings.Player Settings.Sections.Player Controls")
                onClick(t("Settings.Distraction Free Settings.Show Player Controls")) { controls.toggle(); true }
            },
    ) {
        val width = maxWidth
        val height = maxHeight
        val hasGlass = isGlass && !model.isVr(state)
        val hasFrame = state.hasFirstFrame && !showsArtwork
        // The video is behind the window, so glass has to wait until there is a copy of it.
        val hasCopies = rememberHasCopies(hasGlass && OtxBlurs.isSupported && hasFrame && hasPicture && !isHidden && look.kind == VideoSurface.Kind.Surface && (controls.isShown || controls.showsOnlySeekBar || model.isShorts))
        val showsFrame = startsWith(hasCopies, hasFrame)
        // The controls of a paused video only make room for the seek bar and the time while a finger seeks.
        val isTouchSeeking = model.seeking.tapped != null || model.seeking.showsSwipeTarget
        val areControlsShown = startsWith(hasCopies, controls.isShown && !isTouchSeeking && !controls.isLocked && !(controls.isIdle && !state.isPlaybackIntended && !hasEnded && !Settings.get("showPlayerControlsWhenPaused", true)))
        val showsBar = (areControlsShown || (controls.showsOnlySeekBar || isTouchSeeking) && !controls.isLocked) && !(controls.isMenuOpen && menuCoversBar(isTv))
        // The title and the actions of a paused video can go before the controls do.
        val showsTitle = areControlsShown && !(controls.isIdle && !state.isPlaybackIntended && !Settings.get("showVideoTitleWhenPaused", true))
        // What the glass of the controls blurs. The interface cannot see into a panorama.
        val backdrop = if (hasGlass) rememberBackdrop(Glass.Pill.blur, Color.Black) else null
        // The picture and what takes its place at the end of the video.
        val followsSwipe = Modifier.graphicsLayer {
            translationY = gestures.swipe.value * this.density
            val scale = 1 - gestures.swipe.value / 124f * 0.05f
            scaleX = scale
            scaleY = scale
        }
        CompositionLocalProvider(LocalWindowBackdrop provides (backdrop ?: LocalWindowBackdrop.current)) {
            // The controls are above this, so they keep the normal pointer.
            val pointer = when {
                gestures.isPanning -> android.view.PointerIcon.TYPE_GRABBING
                !controls.isShown && !model.isShorts -> android.view.PointerIcon.TYPE_NULL
                gestures.canPan || model.isVr(state) -> android.view.PointerIcon.TYPE_GRAB
                else -> null
            }
            Box(Modifier.fillMaxSize().then(if (pointer == null) Modifier else Modifier.pointerHoverIcon(PointerIcon(pointer))).recordsBackdrop(backdrop)) {
                if (isFullscreen && !showsArtwork) {
                    Box(Modifier.fillMaxSize().background(Color.Black))
                    if (ambient != null) AmbientGlow(ambient, 0.42f, 48.dp, model, Modifier.fillMaxSize())
                }
                Box(Modifier.fillMaxSize().then(followsSwipe)) {
                    if (model.isVr(state)) VrPicture(model, state.source?.vrProjection, hasPicture, Modifier.fillMaxSize())
                    else if (!showsArtwork) VideoPicture(
                        // Until the first frame, a surface has nothing to show. A texture only exists in its view, which that frame needs.
                        look, hasPicture && !isHidden && (state.hasFirstFrame || look.kind == VideoSurface.Kind.Texture), Modifier.fillMaxSize(), isCovered = !showsFrame, background = if (isFullscreen && ambient != null) Color.Transparent else Color.Black,
                        onPlaced = { picture = it; gestures.picture = it },
                    )
                    // The surface has to exist as well for its first frame to come.
                    if (!showsArtwork && !model.isVr(state) && !state.hasFirstFrame) SideEffect { VideoSurface.show(look.kind) }
                    if (!showsFrame && !showsArtwork || isHidden) Poster(model, Modifier.fillMaxSize(), if (model.isShorts && !isFullscreen) ContentScale.Crop else ContentScale.Fit)
                    if (showsArtwork) MusicSurface(model, state.isPlaying && isSeen)
                }
                FillGlow(gestures.fillProximity)
                if (model.isShorts) ShortsShade(!controls.isMenuOpen && !preview.isShown, minOf(height * look.aspectRatio, width).takeIf { isFullscreen }, isGlass)
                val streamCues = rememberStreamCues(model)
                val whole = with(density) { Rect(0f, 0f, width.toPx(), height.toPx()) }
                // Each eye reads them in its own half.
                val places = if (model.isVr(state) && model.isVrStereoscopic) listOf(whole.copy(right = whole.center.x), whole.copy(left = whole.center.x)) else listOf(picture.takeUnless { it.isEmpty } ?: whole)
                if (!hasEnded && isSeen) for (place in places) CaptionView(
                    model.captions, place,
                    position = { model.captionPosition }, state.isPlaying, stream = streamCues, lift = if (showsBar && !model.isShorts) 96.dp else 0.dp,
                )
                if (!hasEnded && !showsArtwork) Annotations(model, picture, onOpen = { route, title -> TabStore.open(route, PagePreview(title), tabId = model.handle.tabId) })
                val titleSpace by animateDpAsState(if (isFullscreen && showsTitle && !Settings.get("hideFullscreenVideoTitle", false)) 53.dp else 0.dp, tween(150), label = "title")
                PaidPromotion(model, state.isPlaying && !model.isShorts, Modifier.align(Alignment.TopStart).padding(insets).offset { IntOffset(0, titleSpace.roundToPx()) })

                val wait = state.wait
                if (wait == null) BufferSpinner(isSeen && state.isBuffering && !state.isWaitingForConnection && !hasEnded, Modifier.align(Alignment.Center))
                else if (isSeen) WaitCountdown(wait, Modifier.align(Alignment.Center))
                SkipFeedback(model.seeking.tapped)

                if (hasEnded && countdown == null && !model.isShorts) EndScreen(
                    model, top = insets.calculateTopPadding() + if (isFullscreen && !Settings.get("hideFullscreenVideoTitle", false)) 56.dp else 0.dp, bottom = insets.above(bottomRow).calculateBottomPadding() + END_SCREEN_BOTTOM, onOpen = { TabStore.open(it.route, PagePreview(it.title, it.thumbnail), tabId = model.handle.tabId) }, onReplay = actions::replay, modifier = followsSwipe, row = bottomRow,
                )
            }
        }

        CompositionLocalProvider(LocalBackdrop provides backdrop) {
            if (model.isShorts) {
                ShortsControls(model, state, isFullscreen, isTv, actions, preview, storyboard, sheets, width, height, insets)
                // They stay on a Short, like its other buttons.
                extras(!controls.isMenuOpen && !preview.isShown)
            } else {
                val isBarOnly = (controls.showsOnlySeekBar || isTouchSeeking) && !areControlsShown
                val showsActions = areControlsShown && !(controls.isIdle && !state.isPlaybackIntended && !Settings.get("showFullscreenActionsWhenPaused", true))
                Controls(model, state, actions, preview, storyboard, sheets, isFullscreen, isTv, areControlsShown, isBarOnly, showsTitle, hasEnded, width, height, insets.above(bottomRow))
                extras(showsActions && !controls.isMenuOpen && !preview.isShown && !model.seeking.showsSwipeTarget)
            }

            if (state !== LOADING) SponsorBlockNotices(
                model, rememberUpNext(model, state).takeIf { countdown == null && !hasEnded }, onPlayNext = { model.handle.action("playUpNext") }, onDismissNext = { controls.dismissedNext = nextKey(model) }, width,
                Modifier.align(Alignment.BottomEnd).padding(insets.above(bottomRow)).padding(end = width * 0.02f, bottom = maxOf(height * 0.15f, 46.dp + height * 0.055f, if (showsBar) 92.dp else 0.dp)),
            )
            if (countdown != null) AutoplayCountdown(countdown, onCancel = { model.handle.action("cancelCountdown") }, onPlay = { model.handle.action("playNextNow") }, followsSwipe)
            StreamNotices(model, state, Modifier.align(Alignment.TopEnd).padding(insets))
            ValuePopupView(model.popup, Modifier.align(Alignment.TopCenter).padding(insets).padding(top = if (isFullscreen) 56.dp else (height * 0.05f).coerceIn(16.dp, 32.dp)))
            if (model.showsStats) StatsOverlay(model, state, size, Modifier.align(Alignment.TopStart).padding(insets))
            PlayerMenu(model, state, storyboard, isFullscreen, covers = PlayerStage.isPhone, isGlass, insets)
            if (controls.isLocked) TouchLock(onUnlock = { controls.isLocked = false; controls.show() })
            // Fullscreen rings the play button instead of the whole window.
            if (controls.tv.isOnVideo && !isFullscreen && usesKeys()) Box(Modifier.fillMaxSize().border(3.dp, Otx.colors.primary))
        }
    }
}

/**
 * Lets keys go to the video itself, from which a gamepad plays and seeks. Its controls come and go, so they cannot keep
 * the focus. Keys start here, unless they are on something else of the page already.
 */
@Composable
private fun Modifier.takesKeyFocus(focus: TvFocus, isFullscreen: Boolean): Modifier {
    val usesKeys = usesKeys()
    FollowTvFocus(focus)
    if (usesKeys) LaunchedEffect(focus) { if (isFullscreen || PageFocus.isStart) focus.target = focus.video }
    return onFocusChanged(focus::follow).focusRequester(focus.video).focusProperties { canFocus = usesKeys }.focusable()
}

/** The next video of the queue or playlist, once the content of this one is over and until the viewer closes its prompt. */
@Composable
private fun rememberUpNext(model: PlayerModel, state: PlayerState): ListVideo? {
    val isEnabled by rememberSetting("showUpNextPrompt", false)
    val duration = state.durationSeconds
    if (!isEnabled || model.page.upNext == null || state.isLive || duration == null) return null
    val annotations = model.media.annotations
    val segments = model.sponsorBlock.playback.segments
    val isOver by remember(model, duration, annotations, segments) {
        val start = SegmentRules.upNextStart(duration, annotations.map { it.startTime }, segments)
        derivedStateOf { start != null && model.seeking.position >= start }
    }
    return model.page.upNext.takeIf { isOver && model.controls.dismissedNext != nextKey(model) }
}

/** Tells apart every place that offers a video, as the same one can come up again. */
private fun nextKey(model: PlayerModel): String? = model.page.upNext?.let { "${model.page.videoId} ${it.queueItemId ?: it.playlistItemId ?: it.videoId}" }

/** Hides the controls once nobody uses them. */
@Composable
private fun AutoHide(controls: ControlsState, state: PlayerState, hasEnded: Boolean, isHoldingSpeed: Boolean) {
    val playingDelay by rememberSetting("playingInterfaceHideDelay", 2.5f)
    val pausedDelay by rememberSetting("pausedInterfaceHideDelay", 2.5f)
    val isPlaying = state.isPlaybackIntended && !hasEnded
    LaunchedEffect(isPlaying, hasEnded) { if (!isPlaying || hasEnded) controls.show() }
    // A finger that speeds up the video is there to watch it, so the controls hide as usual.
    val isTouched = controls.isTouched && !isHoldingSpeed
    val isHeld = controls.isHeld || isTouched || controls.isMenuOpen || controls.tv.isOnControl && !NavigationKeys.isFocusPressed && usesKeys()
    LaunchedEffect(controls.activity, isPlaying, isHeld, state.isPlaying) {
        if (isHeld || hasEnded) return@LaunchedEffect
        val usage = { listOf(controls.activity, controls.isHeld, controls.isTouched, controls.isMenuOpen) }
        if (isPlaying) {
            // The picture has to be there before its controls go.
            if (!state.isPlaying) return@LaunchedEffect
            awaitUnchanged((playingDelay * 1000).toLong(), usage)
            controls.hide()
        } else {
            awaitUnchanged((pausedDelay * 1000).toLong(), usage)
            controls.isIdle = true
        }
    }
}

/** Captions that the player reads from the stream arrive with it, not on a timeline of their own. */
@OptIn(UnstableApi::class)
@Composable
internal fun rememberStreamCues(model: PlayerModel): List<Cue> {
    val player = model.controller.player
    var cues by remember { mutableStateOf<List<Cue>>(emptyList()) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onCues(cueGroup: CueGroup) { cues = cueGroup.toCues() }
        }
        cues = player.currentCues.toCues()
        player.addListener(listener)
        onDispose { player.removeListener(listener) }
    }
    return if (model.captions.selected?.streamId != null && !model.captions.usesMediaTime) cues else emptyList()
}

/** On tablets, the menu opens above the bar. */
private fun menuCoversBar(isTv: Boolean) = PlayerStage.isPhone || isTv

@Composable
private fun BoxScope.Controls(
    model: PlayerModel, state: PlayerState, actions: PlayerActions, preview: SeekPreview, storyboard: Storyboard?, sheets: StoryboardSheets, isFullscreen: Boolean, isTv: Boolean,
    isShown: Boolean, isBarOnly: Boolean, showsTitle: Boolean, hasEnded: Boolean, width: Dp, height: Dp, insets: PaddingValues,
) {
    val controls = model.controls
    val isGlass by rememberSetting("useFrostedGlassPlayerUi", !isTv)
    val showsSkips by rememberSetting("displayCenterSkipButtons", true)
    val showsSwipedFrame by rememberSetting("showMobileSeekPreview", true)
    val showsStrip = preview.isShown && storyboard != null && Settings.get("showSeekBarFilmstrip", true)
    val enter = fadeIn(tween(FADE_IN_MS, easing = FADE))
    val exit = fadeOut(tween(if (controls.isMenuOpen) 100 else FADE_OUT_MS, easing = FADE))

    if (!isGlass) AnimatedVisibility(isShown, Modifier.align(Alignment.BottomCenter), enter = enter, exit = exit) {
        Box(Modifier.fillMaxWidth().height(110.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.6f)))))
    }
    if (isFullscreen) FullscreenTitle(model, showsTitle && !controls.isMenuOpen, enter, exit, insets)

    FadingControls(isShown && !hasEnded && !showsStrip && !controls.isMenuOpen, Modifier.align(Alignment.Center).then(if (isTv) Modifier.padding(insets) else Modifier), enter, exit) {
        // The spinner takes the place of the button, also in a paused video. One that starts by itself never has the button.
        val isWaiting = rememberShowsSpinner(state.isBuffering && !state.isWaitingForConnection) || state.phase == Phase.LOADING && state.isPlaybackIntended
        CenterButtons(
            state.isPlaybackIntended, t(if (state.isPlaybackIntended) "Video.Player.Controls.Pause" else "Video.Player.Controls.Play"), showsPlay = !isWaiting && state.wait == null,
            isRinged = isFullscreen && controls.tv.isOnVideo && usesKeys(), hasPrevious = showsSkips && model.page.canSkipPrevious, hasNext = showsSkips && model.page.canSkipNext, previousLabel = t("Video.Previous"), nextLabel = t("Video.Next"),
            onPlay = actions::togglePlay, onSkip = { WatchSessions.skip(model.handle, it) },
        )
    }

    FadingControls((isShown || isBarOnly || preview.isShown) && !(controls.isMenuOpen && menuCoversBar(isTv)), Modifier.align(Alignment.BottomCenter), enter, exit) {
        Column(Modifier.padding(insets).padding(bottom = 3.dp).padding(horizontal = width * 0.01f)) {
            // Of the seeks away from the bar, only a swipe shows where it leads. The others show how far they go.
            SeekPreviewView(model, state, preview, storyboard, sheets, width * 0.98f, height, Modifier.padding(bottom = 4.dp).graphicsLayer { alpha = if (model.seeking.target != null && (preview.isShown || model.seeking.showsSwipeTarget && showsSwipedFrame)) 1f else 0f })
            if (state.isSeekable || state.phase == Phase.LOADING) SeekBar(model, state, preview, storyboard, Modifier.offset { IntOffset(0, 14.5.dp.roundToPx()) })
            Box(if (model.seeking.canSeek(state)) Modifier else Modifier.focusRequester(controls.tv.seekBar).focusGroup()) {
                ControlBar(model, state, isFullscreen, isLandscape = !PlayerStage.isPortrait, isTv, showsOnlyTime = isBarOnly)
            }
        }
    }
}

/** The title over a fullscreen video, which opens what the page says about it. */
@Composable
private fun BoxScope.FullscreenTitle(model: PlayerModel, isShown: Boolean, enter: EnterTransition, exit: ExitTransition, insets: PaddingValues) {
    val hides by rememberSetting("hideFullscreenVideoTitle", false)
    if (hides) return
    FadingControls(isShown, Modifier.align(Alignment.TopStart).padding(insets), enter, exit) {
        val opens = PlayerPanels["metadata"] != null
        PlayerSurface(model.page.title, { if (opens) PlayerStage.docks.toggle("metadata", PlayerStage.isPortrait); model.controls.touch() }, Modifier.padding(5.dp), corner = 12.dp, enabled = opens) {
            Text(
                model.page.title, Modifier.padding(horizontal = 12.dp, vertical = 8.dp), OnVideo,
                style = Otx.type.sheetTitle.copy(
                    fontSize = if (Otx.window.width > 1000.dp) 28.sp else 18.sp, lineHeight = if (Otx.window.width > 1000.dp) 36.sp else 24.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp,
                    shadow = Shadow(Color.Black.copy(alpha = 0.7f), Offset(0f, 1f), 6f),
                ).userText(),
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Another tab has the player, or the video waits for its streams. */
@Composable
private fun WaitingPlayer(model: PlayerModel, isCovered: Boolean, modifier: Modifier) = Box(modifier.background(Color.Black), Alignment.Center) {
    val isGlass by rememberSetting("useFrostedGlassPlayerUi", true)
    if (model.handle.isWaiting) WithBackdrop(if (isGlass) Glass.Pill.blur else 0.dp, picture = { Poster(model, Modifier.matchParentSize()) }) {
        PlayButton(isPlaying = false, t("Video.Player.Controls.Play"), { WatchSessions.takePlayer(model.handle) }, fill = Color.Black.copy(alpha = 0.4f))
        model.handle.saved?.let { saved ->
            Text(
                "${formatTime(saved.positionSeconds)} / ${formatTime(model.page.duration)}",
                Modifier.align(Alignment.BottomStart).padding(8.dp).glass(Glass.Pill, Otx.shapes.corner(20.dp)).padding(horizontal = 12.dp, vertical = 11.dp), OnVideo, style = Otx.type.supporting.copy(fontSize = 13.sp),
            )
        }
    } else {
        Poster(model, Modifier.fillMaxSize())
        BufferSpinner(isWaiting = !isCovered)
    }
}
