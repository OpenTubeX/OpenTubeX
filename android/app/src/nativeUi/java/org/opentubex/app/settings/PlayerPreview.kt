package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.WithBackdrop
import org.opentubex.app.player.controls.Glass
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.QuickChip
import org.opentubex.app.player.controls.crossedOut
import org.opentubex.app.player.controls.glass
import org.opentubex.app.player.controls.quickSpeedLabel
import org.opentubex.app.player.controls.rememberQuickSpeeds
import org.opentubex.app.player.menu.LocalMenuLook
import org.opentubex.app.player.menu.MenuItem
import org.opentubex.app.player.menu.MenuLook
import org.opentubex.app.player.menu.MenuTile
import org.opentubex.app.player.menu.TileGrid

/** What the player shows: its bar, with the open menu, or the actions in full screen. */
internal enum class PlayerScene { Playing, Menu, Fullscreen }

/** An entry of the menu in the preview, with the value of an example video. */
@Immutable
@Serializable
internal class PreviewEntry(val id: String, val label: String, val icon: String? = null, val value: String? = null, /** A button of the bar, which only the menu of a phone lists too. */ val phoneOnly: Boolean = false)

/** The width that the measures here are for, and the one of a phone, whose menu covers the video. */
private const val WIDTH = 800
private const val PHONE_WIDTH = 360

private val SUBMENUS = setOf("audioTracks", "captions", "playbackRate", "quality", "sleepTimer", "seekHistory", "videoZoom", "rotateVideo", "volumeBoost")

/** The player with the chosen controls, laid out for a common size and scaled to its place, so that everything keeps its proportions. */
@Composable
internal fun PlayerPreview(bar: List<OrderedItem>, menu: List<PreviewEntry>, actions: List<OrderedItem>, scene: PlayerScene, modifier: Modifier) =
    BoxWithConstraints(modifier.clearAndSetSemantics { }, Alignment.Center) {
        val isFullscreen = scene == PlayerScene.Fullscreen
        val ratio = if (isFullscreen) 16f / 10 else 16f / 9
        val width = minOf(maxWidth, maxHeight * ratio)
        val hidesTitle by rememberSetting("hideFullscreenVideoTitle", false)
        val isPhone = !Otx.window.isTablet
        Box(Modifier.size(width, width / ratio).clip(if (isFullscreen) RectangleShape else Otx.shapes.medium).background(Color.Black)) {
            Scaled(width / WIDTH.dp) {
                // Blurs have the same strength at any size.
                val blur = 1f / (width / WIDTH.dp)
                WithBackdrop(Glass.Pill.blur, picture = {
                    Box(Modifier.matchParentSize().exampleVideo())
                    if (isFullscreen) Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(64.dp).background(Color.Black))
                    if (isFullscreen && !hidesTitle) Text(
                        t("Settings.Interface Customizer.Example Video Title"), Modifier.fillMaxWidth().height(62.5.dp).background(Color.Black).padding(horizontal = 18.dp, vertical = 12.dp),
                        OnVideo, style = Otx.type.label.copy(fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold), maxLines = 1,
                    )
                    Box(Modifier.align(Alignment.Center).size(80.dp).background(Color.Black.copy(alpha = 0.2f), CircleShape), Alignment.Center) { FtIcon("pause", null, Modifier.size(60.dp), OnVideo) }
                }) {
                    if (isFullscreen && actions.isNotEmpty()) FlowRow(
                        Modifier.align(Alignment.BottomEnd).padding(start = 24.dp, end = 24.dp, bottom = 82.dp).glass(Glass.FullscreenActions.blurredBy(blur), Otx.shapes.corner(24.dp)).padding(4.dp),
                        Arrangement.spacedBy(4.dp), Arrangement.spacedBy(4.dp),
                    ) { for (action in actions) PreviewButton(action.icon, height = 40.dp, iconSize = 20.dp) }
                    if (scene == PlayerScene.Menu && !isPhone) Box(
                        Modifier.align(Alignment.BottomEnd).padding(end = 140.dp, bottom = 62.dp).width(400.dp).heightIn(max = 340.dp).glass(Glass.Menu.blurredBy(blur), Otx.shapes.corner(16.dp)).padding(6.dp),
                    ) { PreviewMenu(menu.filterNot { it.phoneOnly }, MenuLook.popup(isGrid = true)) }
                    Controls(bar, blur)
                }
            }
            if (scene == PlayerScene.Menu && isPhone) Scaled(width / PHONE_WIDTH.dp) {
                WithBackdrop(Glass.CoveringMenu.blur, picture = { Box(Modifier.matchParentSize().exampleVideo()) }) {
                    Box(Modifier.matchParentSize().glass(Glass.CoveringMenu, RectangleShape).padding(top = 48.dp, bottom = 8.dp)) {
                        // The chapters stay beside the time.
                        PreviewMenu(menu.filterNot { it.phoneOnly && it.id == "chapters" }, MenuLook.inline(isGrid = true).copy(tileWidth = 70.dp, gap = 3.dp), Modifier.align(Alignment.Center), padding = 8.dp)
                    }
                    Box(Modifier.align(Alignment.TopEnd).size(48.dp), Alignment.Center) { FtIcon("xmark", null, Modifier.size(24.dp), OnVideo) }
                }
            }
        }
    }

@Composable
private fun Scaled(by: Float, content: @Composable BoxScope.() -> Unit) =
    CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density * by, 1f)) { Box(Modifier.fillMaxSize(), content = content) }

@Composable
private fun PreviewMenu(items: List<PreviewEntry>, look: MenuLook, modifier: Modifier = Modifier, padding: Dp = 0.dp) {
    val usesGrid by rememberSetting("usePlayerMenuGrid", true)
    val tiles = @Composable {
        for (item in items) MenuTile(MenuItem(item.id, item.icon.orEmpty(), item.label, item.value, opensSubmenu = item.id in SUBMENUS), isCrossedOut = item.id == "captions") {}
    }
    CompositionLocalProvider(LocalMenuLook provides look.copy(isGrid = usesGrid)) {
        Box(modifier.verticalScroll(rememberScrollState()).padding(padding).focusProperties { canFocus = false }) { if (usesGrid) TileGrid(look.tileWidth, look.gap, content = tiles) else Column(Modifier.fillMaxWidth()) { tiles() } }
    }
}

@Composable
private fun BoxScope.Controls(bar: List<OrderedItem>, blur: Float) = Column(
    Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 18.dp, end = 18.dp, bottom = 8.dp),
    Arrangement.spacedBy(8.dp),
) {
    BoxWithConstraints(Modifier.fillMaxWidth().height(4.dp), Alignment.CenterStart) {
        val position = maxWidth * 0.22f
        Box(Modifier.fillMaxSize().background(OnVideo.copy(alpha = 0.4f), CircleShape))
        Box(Modifier.size(position, 4.dp).background(Otx.colors.primary, CircleShape))
        Box(Modifier.offset(x = position - 6.dp).requiredSize(12.dp).background(OnVideo, CircleShape))
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
        val pill = Otx.shapes.corner(17.dp)
        val text = Otx.type.label.copy(fontSize = 13.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium)
        for (label in listOfNotNull("0:42 / 3:14", if (bar.any { it.id == "chapters" }) t("Chapters.Chapters") + " \u203A" else null)) Box(
            Modifier.height(34.dp).glass(Glass.Pill.blurredBy(blur), pill).padding(horizontal = 12.dp), Alignment.Center,
        ) { Text(label, color = OnVideo, style = text, maxLines = 1) }
        val showsSpeeds by rememberSetting("useQuickPlaybackSpeedBar", false)
        Box(Modifier.weight(1f), Alignment.CenterEnd) {
            if (showsSpeeds) Row(
                Modifier.height(34.dp).glass(Glass.Speeds.blurredBy(blur), pill).padding(horizontal = 6.dp).horizontalScroll(rememberScrollState(), enabled = false),
                Arrangement.spacedBy(3.dp), Alignment.CenterVertically,
            ) { for (option in rememberQuickSpeeds()) QuickChip(quickSpeedLabel(option), isPicked = option.speed == 1f) }
        }
        Row(Modifier.height(34.dp).glass(Glass.Buttons.blurredBy(blur), pill).padding(horizontal = 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            for (button in bar) if (button.id != "chapters") PreviewButton(button.icon, height = 30.dp, iconSize = 22.dp, isCrossedOut = button.id == "captions")
        }
    }
}

@Composable
private fun PreviewButton(icon: String?, height: Dp, iconSize: Dp, isCrossedOut: Boolean = false) = Box(Modifier.size(40.dp, height), Alignment.Center) {
    if (icon != null) FtIcon(icon, null, Modifier.size(iconSize).then(if (isCrossedOut) Modifier.crossedOut() else Modifier), OnVideo)
}
