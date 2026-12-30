package org.opentubex.app.player.stage

import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.registryName
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.controls.FadingControls
import org.opentubex.app.player.controls.Glass
import org.opentubex.app.player.controls.PlayerButton
import org.opentubex.app.player.controls.glass
import org.opentubex.app.player.menu.PlayerActions

private class DockAction(val id: String, val icon: String, val label: String, val isPanel: Boolean = false)

private val ACTIONS = listOf(
    DockAction("queue", "queue", "Video.Queue", isPanel = true),
    DockAction("playlist", "list", "Playlist.Playlist", isPanel = true),
    DockAction("liveChat", "message", "Video.Live Chat", isPanel = true),
    DockAction("comments", "comment", "Comments.Comments", isPanel = true),
    DockAction("sponsorBlock", "shield-halved", "Settings.SponsorBlock Settings.SponsorBlock Settings", isPanel = true),
    DockAction("transcript", "file-lines", "Video.Transcript.Title", isPanel = true),
    DockAction("share", "share-nodes", "Share.Share Video"),
    DockAction("addToPlaylist", "playlist-add", "User Playlists.Add to Playlist"),
    DockAction("quickBookmark", "bookmark", "Settings.Fullscreen Actions.Quick Bookmark"),
    DockAction("download", "download", "Downloads.Download"),
    DockAction("recommendations", "circle-play", "Settings.Fullscreen Actions.Recommended Videos", isPanel = true),
)
private val DEFAULT_ACTIONS = ACTIONS.map(DockAction::id) - "download" - "recommendations"

/** What the page offers for the video, beside a fullscreen one. The setting `fullscreenActions` picks and orders it. */
@Composable
internal fun BoxScope.FullscreenActions(handle: WatchHandle, isShown: Boolean, insets: PaddingValues) {
    val saved by rememberSetting("fullscreenActions", DEFAULT_ACTIONS)
    val model = handle.model
    val offers = model.offers
    val panels = offers.panels
    val actions = PlayerActions(model)
    val shown = saved.distinct().mapNotNull { id -> ACTIONS.find { it.id == id } }.filter { action ->
        (!action.isPanel || PlayerPanels[action.id] != null) && when (action.id) {
            "queue" -> panels.queue > 0
            "playlist" -> panels.playlist
            "liveChat" -> panels.chat
            "comments" -> panels.comments
            "sponsorBlock" -> panels.sponsorBlock
            "transcript" -> panels.transcript
            "quickBookmark" -> offers.quickBookmark != null
            "recommendations" -> !model.page.isExternal && !Settings.get("hideRecommendedVideos", false)
            "addToPlaylist" -> model.canAddToPlaylist
            else -> offers.action(action.id) != null
        }
    }
    if (shown.isEmpty()) return
    val docks = PlayerStage.docks
    FadingControls(isShown, Modifier.align(Alignment.BottomEnd).padding(insets).padding(start = 4.dp, end = 24.dp, bottom = 82.dp, top = 56.dp), fadeIn(tween(200)), fadeOut(tween(300))) {
        FlowRow(
            Modifier.focusRequester(model.controls.tv.actions).focusGroup().heightIn(max = 480.dp).glass(Glass.FullscreenActions, Otx.shapes.corner(24.dp)).padding(1.dp).clip(Otx.shapes.corner(24.dp)).scrollsWithBar(),
            Arrangement.spacedBy((-4).dp), Arrangement.spacedBy((-4).dp),
        ) {
            for (action in shown) {
                val bookmark = offers.quickBookmark.takeIf { action.id == "quickBookmark" }
                val isOpen = action.isPanel && docks.isOpen(action.id)
                PlayerButton(
                    // How these two look depends on the playlists the video is in.
                    (if (action.id == "addToPlaylist") offers.action(action.id)?.icon else bookmark?.icon)?.let(::registryName) ?: action.icon, bookmark?.label ?: t(action.label),
                    {
                        model.controls.touch()
                        when (action.id) {
                            "share" -> actions.share()
                            "addToPlaylist" -> actions.addToPlaylist()
                            "quickBookmark" -> actions.toggleQuickBookmark()
                            "download" -> actions.download()
                            else -> docks.toggle(action.id, PlayerStage.isPortrait)
                        }
                    },
                    iconSize = iconSizeFor(20.sp), fill = if (isOpen) Color.White.copy(alpha = 0.34f) else Color.Transparent, isOn = if (action.isPanel) isOpen else bookmark?.saved,
                )
            }
        }
    }
}
