package org.opentubex.app.player.stage

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsIgnoringVisibility
import androidx.compose.foundation.layout.union
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlinx.coroutines.delay
import org.opentubex.app.MainActivity
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.trapsKeyFocus
import org.opentubex.app.design.usesKeys
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.captions.CaptionView
import org.opentubex.app.player.controls.FollowTvFocus
import org.opentubex.app.player.controls.PlayerView
import org.opentubex.app.player.controls.Shortcuts
import org.opentubex.app.player.controls.rememberLook
import org.opentubex.app.player.controls.rememberPlayerState
import org.opentubex.app.player.controls.rememberStreamCues
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.overlays.Poster
import org.opentubex.app.player.overlays.TV_UP_NEXT_HEIGHT
import org.opentubex.app.player.overlays.TvUpNext
import org.opentubex.app.player.overlays.rememberTvUpNext
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.overlays.ShellOverlays

/** Everything of the player that is not on its page: the mini player, fullscreen and the Picture-in-Picture window. */
@Composable
internal fun BoxScope.PlayerOverlay() {
    val activity = LocalActivity.current ?: return
    DisposableEffect(activity) {
        VideoSurface.attach(activity)
        onDispose { VideoSurface.detach(activity) }
    }
    PipWindow.Follow(activity)
    CopiesPicture(WatchSessions.player.player)
    val layout = LocalShellLayout.current
    val place = PlayerStage.place
    if (place != PlayerStage.Place.PictureInPicture) SideEffect {
        PlayerStage.isPhone = layout.isPhone
        PlayerStage.isPortrait = layout.height >= layout.width
    }
    DisposableEffect(layout.isTv) {
        PlayerSlot.onKey = { event -> Shortcuts.onKey(activity, event, layout.isTv) }
        onDispose { PlayerSlot.onKey = { false } }
    }
    val handle = WatchSessions.current
    if (handle == null) {
        FullscreenEffects(activity, PlayerStage.fullscreen, isWide = false, canEnter = false, showsBars = false, isLocked = false, layout.isTv)
        SideEffect {
            PlayerSlot.dockedHeight = 0.dp
            PlayerSlot.coversBars = false
        }
        return
    }
    val model = handle.model
    val state = rememberPlayerState(model)
    val controls = model.controls
    // The next video keeps the display as it is until its own shape is known.
    var wasWide by remember { mutableStateOf(false) }
    val isWide = if (!PlayerStage.isOnPage || model.showsArtwork(state)) false else state.video?.let { it.aspectRatio > 1 } ?: wasWide
    SideEffect { wasWide = isWide }
    FullscreenEffects(
        activity, PlayerStage.fullscreen, isWide,
        canEnter = place == PlayerStage.Place.Inline && !SettingsWindow.isOpen && !ShellOverlays.isModalOpen &&
            state.hasFirstFrame && !model.showsArtwork(state) && !model.isShorts,
        showsBars = controls.isShown || controls.isMenuOpen,
        isLocked = controls.isLocked, layout.isTv,
    )
    StartsInFullscreen(handle, state, layout.isTv)
    KeepsScreenOn(place, state, model.isAudioOnly(state))
    IdleRefreshRate(activity, place, state, model.showsArtwork(state) || model.options.hideVideo && !model.isVr(state))
    TellsActivity(handle, controls.activity)
    Ambient.Follow(model, state, place)

    when (place) {
        PlayerStage.Place.Fullscreen -> FullscreenPlayer(handle, state, layout.isTv)
        PlayerStage.Place.PictureInPicture -> PictureOnly(handle, state)
        else -> MiniPlayer(handle, state)
    }
    val lightsOff = model.options.lightsOff && Settings.get("showLightsOffToggle", false) && place != PlayerStage.Place.PictureInPicture && place != PlayerStage.Place.Hidden
    SideEffect { PlayerSlot.coversBars = place == PlayerStage.Place.Fullscreen || lightsOff }
    LightsOff(lightsOff)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoxScope.FullscreenPlayer(handle: WatchHandle, state: PlayerState, isTv: Boolean) {
    val model = handle.model
    val focus = model.controls.tv
    if (isTv) {
        FollowTvFocus(focus)
        LaunchedEffect(focus) { focus.target = focus.video }
        // Controls that a remote is on stay.
        val isOnControl = focus.isOnControl
        SideEffect { model.controls.isHeld = isOnControl }
    }
    val upNext = if (isTv && !model.isShorts) rememberTvUpNext(handle) else emptyList()
    BackHandler {
        val docks = PlayerStage.docks
        when {
            model.controls.isMenuOpen -> model.controls.closeSubmenu()
            isTv && docks.open.isNotEmpty() -> {
                docks.open.clear()
                focus.target = focus.video
            }
            docks.open.isNotEmpty() -> docks.open.removeAt(docks.open.lastIndex)
            // A television plays only in fullscreen. Back shows the controls and what plays next, and then leaves the video.
            isTv && !focus.isOverlayRequested && !focus.isOnUpNext -> {
                focus.isOverlayRequested = true
                model.controls.show()
                if (!focus.isOnControl) focus.target = focus.video
            }
            isTv -> WatchSessions.leave(handle)
            else -> PlayerStage.fullscreen.exit()
        }
    }
    // What had the focus can leave, such as the menu or a panel, and the next key must not act on the page behind.
    var hasFocus by remember { mutableStateOf(false) }
    if (!isTv && usesKeys() && !hasFocus && !model.controls.isMenuOpen && !ShellOverlays.isModalOpen) LaunchedEffect(Unit) { focus.target = focus.video }
    val ambient = Ambient.colors
    val insets = WindowInsets.displayCutout.union(WindowInsets.statusBarsIgnoringVisibility).asPaddingValues()
    val cutout = WindowInsets.displayCutout.asPaddingValues()
    // The page is still there behind the video.
    Box(Modifier.fillMaxSize().background(Color.Black).onFocusChanged { hasFocus = it.hasFocus }.trapsKeyFocus()) {
        if (ambient != null && PlayerStage.docks.open.isNotEmpty()) AmbientGlow(ambient, 0.42f, 48.dp, model, Modifier.fillMaxSize())
        DockedLayout(handle, isTv) { hasDocks ->
            val showsUpNext = upNext.isNotEmpty() && !hasDocks
            val bottom = if (showsUpNext) TV_UP_NEXT_HEIGHT else 0.dp
            val margin = LocalShellLayout.current.tvMargin
            Box(
                Modifier.fillMaxSize().onGloballyPositioned { PipWindow.moveTo(Rect(it.positionInWindow(), it.size.toSize())) }
                    .then(if (isTv) Modifier.focusRequester(focus.video).onFocusChanged(focus::follow).focusable() else Modifier),
            ) {
                val player = @Composable {
                    PlayerView(
                        model, isFullscreen = true, hasPicture = true, Modifier.fillMaxSize(), insets = if (isTv) margin else if (PlayerStage.isPortrait) insets else withoutTop(cutout, insets), bottomRow = bottom, ambient = ambient, isTv = isTv,
                    ) { isShown -> FullscreenActions(handle, isShown, (if (isTv) margin else if (PlayerStage.isPortrait) insets else cutout).above(bottom)) }
                }
                if (model.isShorts && model.offers.shorts != null) ShortsFeedView(model, isFullscreen = true, Modifier.fillMaxSize().shortsSwipe(model.shortsFeed, isSwipeable = !hasDocks)) { player() } else player()
                CastOverlay(model, Modifier.fillMaxSize())
                if (showsUpNext) TvUpNext(handle, upNext, model.controls.isShown && !model.controls.isMenuOpen || focus.isOnUpNext || focus.isOverlayRequested || state.phase == PlayerState.Phase.ENDED, margin)
            }
        }
    }
}

internal fun PaddingValues.above(height: Dp): PaddingValues {
    val direction = LayoutDirection.Ltr
    return PaddingValues(calculateLeftPadding(direction), calculateTopPadding(), calculateRightPadding(direction), calculateBottomPadding() + height)
}

/** In landscape, the status bar shows with the controls and is over nothing but the title. */
private fun withoutTop(cutout: PaddingValues, insets: PaddingValues): PaddingValues {
    val direction = LayoutDirection.Ltr
    return PaddingValues(
        start = cutout.calculateLeftPadding(direction), end = cutout.calculateRightPadding(direction), top = insets.calculateTopPadding(), bottom = cutout.calculateBottomPadding(),
    )
}

/** Only the video and its captions, as the window is small and the system draws its buttons. */
@Composable
private fun PictureOnly(handle: WatchHandle, state: PlayerState) {
    val model = handle.model
    var picture by remember { mutableStateOf(Rect.Zero) }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        if (model.showsArtwork(state)) Poster(model, Modifier.fillMaxSize())
        else if (model.isVr(state)) VrPicture(model, state.source?.vrProjection, isActive = true, Modifier.fillMaxSize())
        else VideoPicture(rememberLook(model, state, null), isActive = true, Modifier.fillMaxSize(), onPlaced = { picture = it })
        CaptionView(model.captions, picture, { model.captionPosition }, state.isPlaying, rememberStreamCues(model), lift = 0.dp)
    }
}

// Around the player

/** The setting that opens videos in fullscreen: the first one, or every one. */
@Composable
private fun StartsInFullscreen(handle: WatchHandle, state: PlayerState, isTv: Boolean) {
    val mode by rememberSetting("defaultViewingMode", "default")
    var last by remember(handle) { mutableStateOf<String?>(null) }
    val place = PlayerStage.place
    LaunchedEffect(state.videoId, place, isTv) {
        val videoId = state.videoId ?: return@LaunchedEffect
        // One that starts in fullscreen, after another one, must not open it again once the viewer leaves it.
        if (place == PlayerStage.Place.Fullscreen) last = videoId
        if (place != PlayerStage.Place.Inline) return@LaunchedEffect
        if (isTv) return@LaunchedEffect PlayerStage.fullscreen.enter(Fullscreen.Origin.Start)
        if (last == videoId) return@LaunchedEffect
        val isFirst = last == null
        last = videoId
        if (mode == "fullscreen_always_on" || mode == "fullscreen" && isFirst) PlayerStage.fullscreen.enter(Fullscreen.Origin.Start)
    }
}

@Composable
private fun KeepsScreenOn(place: PlayerStage.Place, state: PlayerState, isAudioOnly: Boolean) {
    val view = LocalView.current
    val keeps = state.isPlaybackIntended && state.phase != PlayerState.Phase.ENDED && state.phase != PlayerState.Phase.FAILED && !isAudioOnly && place != PlayerStage.Place.Hidden
    DisposableEffect(view, keeps) {
        view.keepScreenOn = keeps
        onDispose { view.keepScreenOn = false }
    }
}

/** Fast displays may slow down while the video is all that moves. One that is sped up to more than 60 fps moves smoothly enough at 60 Hz. */
@Composable
private fun IdleRefreshRate(activity: Activity, place: PlayerStage.Place, state: PlayerState, hasNoPicture: Boolean) {
    val rate = (state.quality.current?.frameRate ?: state.quality.legacyFormat?.fps?.toFloat() ?: 0f) * state.speed
    val fits = !state.isPlaying || hasNoPicture || rate > 0 && maxOf(60 / rate, rate / 60).let { kotlin.math.abs(it - kotlin.math.round(it)) < 0.02f }
    val isEnabled = fits && (place == PlayerStage.Place.Inline || place == PlayerStage.Place.Fullscreen)
    DisposableEffect(activity, isEnabled) {
        (activity as? MainActivity)?.setIdleRefreshRateEnabled(isEnabled)
        onDispose { (activity as? MainActivity)?.setIdleRefreshRateEnabled(false) }
    }
}

/** Autoplay goes on for as long as somebody uses the app. */
@Composable
private fun TellsActivity(handle: WatchHandle, activity: Int) {
    LaunchedEffect(handle, activity) {
        delay(ACTIVITY_DELAY_MS)
        handle.action("activity")
    }
}

private const val ACTIVITY_DELAY_MS = 1_000L

/** Dims everything but the video. */
@Composable
private fun LightsOff(isOn: Boolean) {
    val dim by animateFloatAsState(if (isOn) 1f else 0f, tween(if (isOn) 300 else 200), label = "lights")
    if (dim <= 0f) return
    var origin by remember { mutableStateOf(Offset.Zero) }
    Box(
        Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInWindow() }
            // Layers of its own, so that the hole only goes through the shade.
            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen; alpha = dim }
            .drawBehind {
                drawRect(Color.Black.copy(alpha = 0.8f))
                val bounds = when {
                    PlayerStage.place == PlayerStage.Place.Fullscreen -> Rect(Offset.Zero, size)
                    PlayerStage.mini.isMoving -> PlayerStage.mini.currentBounds()
                    PlayerStage.place == PlayerStage.Place.Inline -> PlayerStage.slot?.bounds ?: Rect.Zero
                    else -> PlayerStage.mini.barBounds
                }.translate(-origin.x, -origin.y)
                if (bounds.width > 0) drawRect(Color.Black, bounds.topLeft, Size(bounds.width, bounds.height), blendMode = BlendMode.Clear)
            },
    )
}
