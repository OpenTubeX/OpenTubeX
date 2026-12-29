package org.opentubex.app.player

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlin.math.roundToInt
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.Otx
import org.opentubex.app.player.controls.PlayerView
import org.opentubex.app.player.controls.rememberPlayerState
import org.opentubex.app.player.overlays.RepeatStats
import org.opentubex.app.player.stage.AmbientHalo
import org.opentubex.app.player.stage.CastOverlay
import org.opentubex.app.player.stage.PageSlot
import org.opentubex.app.player.stage.PipWindow
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.pages.LocalPage

/**
 * The player on its page. The page decides about its place and size, usually
 * with [playerSize], and may scroll it away: the video then docks into the mini
 * player. Leaving the page, fullscreen and Picture-in-Picture take the picture
 * from here without interrupting it.
 *
 * Sheets of the page can cover the player, as it is a part of the page.
 *
 * @param isCovered whether the page hides all of it, so that nothing in there moves unseen
 */
@Composable
fun WatchPlayer(handle: WatchHandle, modifier: Modifier = Modifier, shape: Shape = RectangleShape, glows: Boolean = true, isCovered: Boolean = false) {
    val page = LocalPage.current ?: return
    val slot = remember(handle, page) { PageSlot(handle, page) }
    val density = LocalDensity.current
    DisposableEffect(slot, page.isPresented) {
        if (page.isPresented) {
            PlayerStage.present(slot)
            page.opacity = { PlayerStage.mini.pageOpacity(density) }
        }
        onDispose { PlayerStage.remove(slot) }
    }
    val place = PlayerStage.place
    val isCurrent = handle.model.isCurrent
    val isMoving = isCurrent && PlayerStage.mini.isMoving
    val isHere = isInline(handle)
    Box(
        modifier
            .onGloballyPositioned {
                val origin = it.positionInWindow()
                slot.bounds = Rect(origin, it.size.toSize())
                if (!isMoving && !slot.bounds.isEmpty) PlayerStage.mini.onShown(slot.bounds, isAtRest = page.offset() == 0f)
                val visible = it.boundsInWindow()
                val part = if (it.size.height == 0) 1f else visible.height / it.size.height
                // Two different limits, so that the player does not jump back and forth at one of them.
                // A swipe to the next Short or another tab moves the player away as well.
                slot.isScrolledAway = if (handle.model.isShorts) false else if (page.offset() != 0f) slot.isScrolledAway else if (slot.isScrolledAway) part < RETURNS_AT else part < DOCKS_BELOW
                if (isHere) PipWindow.moveTo(visible)
            }
            .graphicsLayer { alpha = if (isMoving) 0f else 1f },
    ) {
        if (glows && isHere) AmbientHalo(handle.model)
        // Fullscreen draws the same player over the whole window.
        if (!isCurrent || place == PlayerStage.Place.Inline || place == PlayerStage.Place.Mini) Box(Modifier.fillMaxSize().clip(shape)) {
            PlayerView(handle.model, isFullscreen = false, hasPicture = isHere, Modifier.fillMaxSize(), isCovered = isCovered)
            if (isCurrent) CastOverlay(handle.model, Modifier.fillMaxSize())
        }
    }
}

/** Whether the video plays on its page and is not on its way to the mini player. */
private fun isInline(handle: WatchHandle) = handle.model.isCurrent && PlayerStage.place == PlayerStage.Place.Inline && !PlayerStage.mini.isMoving

/** The light around a [WatchPlayer] that does not glow itself, for pages that have to draw it below their content. */
@Composable
fun PlayerGlow(handle: WatchHandle) = Box(Modifier.fillMaxSize()) { if (isInline(handle)) AmbientHalo(handle.model) }

/** What belongs right below the player, such as how often a video has repeated. */
@Composable
fun BelowPlayer(handle: WatchHandle, modifier: Modifier = Modifier) {
    val hides by rememberSetting("hideRepeatStats", false)
    val state = rememberPlayerState(handle.model)
    if (!hides && (state.isLooping || state.abRange.isEnabled) && !state.isLive) RepeatStats(handle.model, state.abRange, modifier)
}

/**
 * The shape of the player on its page, that of its video once that is known.
 * Without a picture, or with one that fills any shape, it stays wide.
 */
@Composable
fun rememberPlayerAspect(handle: WatchHandle): Float {
    val state = rememberPlayerState(handle.model)
    return state.video?.aspectRatio?.takeIf { !handle.model.showsArtwork(state) && !handle.model.isVr(state) } ?: WIDE
}

/** Leaves a part of the page in view below portrait videos, which get bars at the sides instead. */
@Composable
fun maxPlayerHeight(): Dp {
    val bars = WindowInsets.systemBars.asPaddingValues()
    // The window has no height for a moment while it opens or closes, but its bars do.
    return ((Otx.window.height - bars.calculateTopPadding() - bars.calculateBottomPadding()) * 0.8f).coerceAtLeast(0.dp)
}

/** As wide as there is room, and as high as the video needs. */
@Composable
fun Modifier.playerSize(handle: WatchHandle): Modifier {
    val aspect = rememberPlayerAspect(handle)
    val limit = maxPlayerHeight()
    return layout { measurable, constraints ->
        val width = constraints.maxWidth
        val height = (width / aspect).roundToInt().coerceAtMost(limit.roundToPx())
        val placeable = measurable.measure(Constraints.fixed(width, height))
        layout(width, height) { placeable.place(0, 0) }
    }
}

private const val WIDE = 16f / 9
private const val DOCKS_BELOW = 0.15f
private const val RETURNS_AT = 0.35f
