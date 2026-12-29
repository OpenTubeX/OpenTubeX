package org.opentubex.app.player.controls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.Fullscreen
import org.opentubex.app.player.stage.PlayerPanels
import org.opentubex.app.player.stage.PlayerStage

/** What the title of a Short has at least beside a video that fills the window. */
private val ABOUT_WIDTH = 220.dp

/**
 * Behind the buttons at the top of a Short, whose glass blurs it as well.
 *
 * @param fullscreenWidth of a video that fills the window, which gets it as a whole, but only with glass
 */
@Composable
internal fun BoxScope.ShortsShade(isShown: Boolean, fullscreenWidth: Dp?, isGlass: Boolean) = AnimatedVisibility(isShown && (fullscreenWidth == null || isGlass), Modifier.align(Alignment.TopCenter), enter = fadeIn(), exit = fadeOut()) {
    val place = if (fullscreenWidth == null) Modifier.fillMaxWidth().height(78.dp) else Modifier.width(fullscreenWidth).fillMaxHeight()
    Box(place.background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.38f), Color.Transparent))))
}

/** The buttons on a Short, which always show on phones, and a thin seek bar at its edge. */
@Composable
internal fun BoxScope.ShortsControls(
    model: PlayerModel, state: PlayerState, isFullscreen: Boolean, isTv: Boolean, actions: PlayerActions, preview: SeekPreview, storyboard: Storyboard?, sheets: StoryboardSheets,
    width: Dp, height: Dp, insets: PaddingValues,
) {
    val controls = model.controls
    val isGlass by rememberSetting("useFrostedGlassPlayerUi", true)
    val showsSpeeds by rememberSetting("useQuickPlaybackSpeedBar", false)
    val hasEnded = state.phase == PlayerState.Phase.ENDED
    // A Short that fills the window leaves its sides to what it tells about itself and to the actions.
    val aspect = (state.video?.aspectRatio ?: model.page.aspectRatio?.toFloat())?.takeIf { it > 0 } ?: (9f / 16)
    // A panel leaves a phone held upright too narrow for both, and has it as well. Beside one, the seek bar stays below the video.
    val hasPanel = PlayerStage.docks.open.isNotEmpty()
    val about = if (Otx.window.isNarrow && hasPanel) 0.dp else minOf(ABOUT_WIDTH, width / if (hasPanel) 4 else 3)
    val barWidth = if (isFullscreen) minOf(height * aspect, width - about) else width
    val barStart = if (isFullscreen) maxOf((width - barWidth) / 2, about) else 0.dp
    if (isFullscreen && about > 0.dp) PlayerPanels.aboutShort(model.handle, Modifier.align(Alignment.BottomStart).width(barStart).padding(insets).padding(start = 16.dp, end = 16.dp, bottom = 24.dp).widthIn(max = 560.dp))
    AnimatedVisibility(!controls.isMenuOpen && !preview.isShown, Modifier.align(Alignment.TopCenter), enter = fadeIn(), exit = fadeOut()) {
        val isLow = Otx.window.isLowLandscape && !isFullscreen
        // Each button takes touches a little around it, where there is room.
        val size = if (isLow) 42.dp else 48.dp
        val shape = if (isLow) 42.dp else 46.dp
        // Low windows leave a Short too narrow for one row. In fullscreen, the row can reach over its sides.
        FlowRow(
            (if (isFullscreen) Modifier.widthIn(min = minOf(height * aspect, width)) else Modifier.width(width)).padding(top = if (isFullscreen) insets.calculateTopPadding() else 0.dp).padding(if (isLow) 4.dp else 15.dp),
            Arrangement.SpaceBetween,
        ) {
            val fill = if (isGlass) Color.Transparent else Color.Black.copy(alpha = 0.32f)
            val glass = if (isGlass) Modifier.glass(Glass.ShortsButton, VisiblePart(shape, shape / 2, shape)) else Modifier
            val icon = if (hasEnded) "arrow-rotate-left" else if (state.isPlaybackIntended) "pause" else "play"
            val label = t(if (hasEnded) "Video.Player.Controls.Replay" else if (state.isPlaybackIntended) "Video.Player.Controls.Pause" else "Video.Player.Controls.Play")
            PlayerButton(icon, label, actions::togglePlay, glass, size = size, shape = shape, iconSize = 21.dp, fill = fill)
            Row(horizontalArrangement = Arrangement.spacedBy(if (isLow) 2.dp else 6.dp)) {
                if (model.captions.choices.isNotEmpty() && (!isLow || width >= 180.dp)) {
                    val isOn = model.captions.selected != null
                    PlayerButton(if (isOn) "player:captions" else "player:captionsOutlined", t("Settings.Player Settings.Caption Appearance.Captions"), { model.captions.toggle() }, glass, size = size, shape = shape, iconSize = 28.dp, fill = fill, isOn = isOn, isCrossedOut = !isOn)
                }
                PlayerButton("ellipsis-vertical", t("Video.More Options"), { controls.openMenu() }, glass, size = size, shape = shape, iconSize = 21.dp, fill = fill)
                // A Short already fills a phone held upright. One that is still in the fullscreen it entered on its side keeps the button to leave it.
                if (!isTv && (isFullscreen || !PlayerStage.isPhone || !PlayerStage.isPortrait)) {
                    PlayerButton(
                        if (isFullscreen) "compress" else "expand", t("Settings.Interface Customizer.Fullscreen"), { PlayerStage.fullscreen.toggle(Fullscreen.Origin.Button) },
                        glass, size = size, shape = shape, iconSize = 21.dp, fill = fill, isOn = isFullscreen,
                    )
                }
            }
        }
    }
    Column(Modifier.align(Alignment.BottomStart).padding(start = barStart).width(barWidth)) {
        if (model.seeking.target != null) SeekPreviewView(model, state, preview, storyboard, sheets, width, height, Modifier.padding(bottom = 4.dp))
        if (state.isSeekable) SeekBar(model, state, preview, storyboard, Modifier.padding(horizontal = if (isFullscreen) 0.dp else 6.dp).offset(y = 14.dp), height = 32.dp, isThin = true)
    }
    if (showsSpeeds && !controls.isMenuOpen && !preview.isShown) QuickSpeedBar(
        model, state, isGlass, Modifier.align(Alignment.BottomStart).padding(start = barStart).width(barWidth).wrapContentWidth().padding(bottom = 14.dp, start = 14.dp, end = if (isFullscreen || !PlayerStage.isPhone || !PlayerStage.isPortrait) 14.dp else 58.dp),
    )
}
