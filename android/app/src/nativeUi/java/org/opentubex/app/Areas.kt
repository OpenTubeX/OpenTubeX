package org.opentubex.app

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.opentubex.app.browse.PostCommentList
import org.opentubex.app.browse.startBrowse
import org.opentubex.app.core.Core
import org.opentubex.app.design.FtLogo
import org.opentubex.app.items.AnyIcon
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.pageTopGap
import org.opentubex.app.items.startItems
import org.opentubex.app.library.DownloadsScreen
import org.opentubex.app.library.ProfilesScreen
import org.opentubex.app.library.startLibrary
import org.opentubex.app.platforms.chat.DockedTwitchChat
import org.opentubex.app.platforms.chat.TwitchChatSettingsButton
import org.opentubex.app.platforms.media.MediaPlayer
import org.opentubex.app.platforms.startPlatforms
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchPlayer
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.stage.PlayerPanels
import org.opentubex.app.player.stage.showCastMenu
import org.opentubex.app.settings.SettingsActions
import org.opentubex.app.settings.SettingsHost
import org.opentubex.app.settings.SettingsRequest
import org.opentubex.app.settings.SettingsScreen
import org.opentubex.app.settings.resumeBackupImport
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.UrlInput
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.pages.PageRegistry
import org.opentubex.app.shell.panels.Tutorial
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellDesign
import org.opentubex.app.watch.CommentList
import org.opentubex.app.watch.FullscreenShortAbout
import org.opentubex.app.watch.PostCommentsInput
import org.opentubex.app.watch.RunDockedPanel
import org.opentubex.app.watch.WatchDock
import org.opentubex.app.watch.WatchPage
import org.opentubex.app.watch.WatchPanel
import org.opentubex.app.watch.rememberPostComments

/** Connects the parts of the interface that do not know each other. Runs once per process, before anything shows. */
internal fun connectAreas(context: Context) {
    WatchSessions.start(context)
    PageRegistry.register("/watch/:id") { WatchPage(it) }
    startBrowse()
    connectPlayer()
    connectComments()
    startItems(context)
    startPlatforms()
    startLibrary()
    SettingsActions { ShellOverlays.toast(it, "circle-exclamation") }.resumeBackupImport(context)
    ShellDesign.icon = { name, tint, modifier -> AnyIcon(name, null, modifier, tint) }
    ShellDesign.logo = { showsName -> FtLogo(showsName = showsName) }
    SettingsWindow.content = { target ->
        // A new request navigates, so it stays the same while the target does.
        val request = remember(target) {
            SettingsRequest(target.view, target.section, target.subpage, target.match, target.returnsToSettings)
        }
        SettingsScreen(request, WindowHost)
    }
}

/** Gives the player its panels, and the player to everything that plays. */
private fun connectPlayer() {
    for (panel in WatchPanel.entries) {
        val dock = panel.dock ?: continue
        // The chat of a Twitch stream is another one than that of YouTube. Other sites have none.
        fun isTwitchChat(handle: WatchHandle) = panel == WatchPanel.Chat && handle.model.page.isExternal
        PlayerPanels.register(dock, PlayerPanels.Panel({ panel.title() }, { if (isTwitchChat(it)) TwitchChatSettingsButton(it) }) { handle, close ->
            RunDockedPanel(handle, panel)
            if (isTwitchChat(handle)) DockedTwitchChat(handle) else WatchDock(handle, panel, close)
        })
    }
    PlayerPanels.aboutShort = { handle, modifier -> FullscreenShortAbout(handle, modifier) }
    MediaPlayer.content = { page, modifier -> WatchSessions.handle(page.tabId)?.let { WatchPlayer(it, modifier) } }
    EffectSheets.register("cast") { input, _, onClosed ->
        val tabId = (input as? JsonObject)?.get("tabId")?.jsonPrimitive?.content
        tabId?.let(WatchSessions::handle)?.let(::showCastMenu)
        onClosed()
    }
}

/** Community posts show their comments with the list of the watch page. */
private fun connectComments() {
    PostCommentList.content = { page, comments, isCard, post ->
        val session = rememberPostComments(
            PostCommentsInput(
                page.tabId, comments.postId, comments.authorId.orEmpty(), comments.channelName, comments.channelThumbnail.orEmpty(),
                comments.count?.toInt(), comments.highlightedCommentId,
            ),
        )
        // The gap above the cards scrolls with them.
        val padding = PaddingValues(top = if (isCard) pageTopGap() else 0.dp, bottom = ItemGridDefaults.contentPadding().calculateBottomPadding())
        if (session == null) Column(Modifier.verticalScroll(rememberScrollState()).padding(padding)) { post() }
        else CommentList(session, contentPadding = padding, isCard = isCard, header = { item("post") { post() } })
    }
}

internal object WindowHost : SettingsHost {
    override fun close() = SettingsWindow.close()
    override fun openLink(url: String) = ShellActions.openLink(url)
    override fun openInBrowser(url: String) = Core.launch("shell.openExternalLink", UrlInput(url))
    override fun open(route: Route) {
        SettingsWindow.close()
        TabStore.open(route.fullPath)
    }
    override fun showTutorial() = Tutorial.open()
    override fun showsSection(section: String?) = SettingsWindow.showsSection(section)

    @Composable override fun Downloads() = DownloadsScreen()
    @Composable override fun Profiles() = ProfilesScreen()
}
