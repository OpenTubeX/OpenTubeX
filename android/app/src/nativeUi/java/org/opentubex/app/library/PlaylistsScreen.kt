package org.opentubex.app.library

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.t
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtCheckbox
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.ItemReorder
import org.opentubex.app.items.OwnSearch
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.items.sheets.GroupInput
import org.opentubex.app.items.sheets.showCreatePlaylist
import org.opentubex.app.items.sheets.showGroupEditor
import org.opentubex.app.model.PlaylistName
import org.opentubex.app.model.PlaylistsPage
import org.opentubex.app.model.RepairPreview
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class OverviewInput(val page: String, val query: String? = null)

@Serializable
private data class OverviewSearch(val page: String, val query: String? = null, val matchVideos: Boolean? = null)

@Serializable
private data class MovePlaylist(val id: String, val index: Int)

@Serializable
private data class PlaylistIds(val playlistIds: List<String>)

/** The user's playlists, and those of YouTube that they saved. */
@Composable
internal fun PlaylistsScreen(page: PageState) {
    val id = page.coreId()
    val state = rememberPageSlice<OverviewInput, PlaylistsPage>("playlists.overview", OverviewInput(id, page.route.query["searchQueryText"]), key = id)
    val list = rememberItemList(state?.list)
    var repairs by rememberSaveable { mutableStateOf(false) }

    // Without saved playlists there is nothing to refresh, and the page loads again.
    DisposableEffect(page, state?.canRefresh) {
        page.onRefresh = if (state?.canRefresh == true) ({ ask<NoInput, JsonElement>("playlists.refreshSaved", NoInput()) }) else null
        onDispose { page.onRefresh = null }
    }
    val scroll = rememberItemScroll()
    OwnSearch(scroll, isOffered = (state?.total ?: 0) > 1)
    PageCard {
        ItemGrid(page = ItemPage.Playlists, scroll = scroll) {
            item("header") {
                LibraryHeader(
                    "far:bookmark", t("Playlists"),
                    search = if ((state?.total ?: 0) > 1 || !state?.query.isNullOrEmpty()) LibrarySearch(
                        t("User Playlists.Search bar placeholder"), state?.query.orEmpty(), { act("playlists.search", OverviewSearch(id, query = it)) },
                    ) {
                        FtSwitch(t("User Playlists.Playlists with Matching Videos"), state?.matchVideos == true, { act("playlists.search", OverviewSearch(id, matchVideos = it)) })
                    } else null,
                    sort = state?.sort?.takeIf { state.total > 1 },
                    onSort = { act("playlists.sortBy", OrderInput(it)) },
                    place = ActionsPlace.WithControls,
                    actions = { if (state != null) PlaylistsActions(state, isWide = !Otx.window.isNarrow) { repairs = true } },
                )
            }
            if (state != null && state.groups.isNotEmpty()) item("groups") { GroupBar("playlist", state.groups, state.groupId, Modifier.padding(top = 16.dp)) }
            state?.repair?.let { repair -> item("repair") { RepairCard("playlists", repair, Modifier.padding(top = 16.dp)) } }
            item("gap") { Spacer(Modifier.height(20.dp * Otx.density)) }
            list(
                list, isLoading = state == null || state.loading || state.searching, moreLabel = t("User Playlists.Load More Playlists"),
                reorder = if (state?.canReorder == true) ItemReorder { key, index, _ -> act("playlists.move", MovePlaylist(key, index)) } else null,
            ) { state?.empty?.let { EmptyMessage(it) } }
        }
    }
    if (repairs) RepairPlaylists { repairs = false }
}

/** Icons only on phones. They share a row of their own. */
@Composable
private fun RowScope.PlaylistsActions(state: PlaylistsPage, isWide: Boolean, onRepair: () -> Unit) {
    val refresh = if (state.refreshing) t("Feed.Cancel Refresh") else t("User Playlists.Refresh Saved Playlists")
    val button = if (Otx.window.pageWidth > WIDE_HEADER) Modifier else Modifier.weight(1f)
    if (state.canRepair || state.repair?.running == true) {
        val repair = t("User Playlists.Repair Playlists")
        if (isWide) FtButton(repair, onRepair, icon = "wrench", enabled = !state.repairBusy) else HeaderButton("wrench", repair, button, enabled = !state.repairBusy, onClick = onRepair)
    }
    if (state.canRefresh) HeaderButton(if (state.refreshing) "xmark" else "arrows-rotate", refresh, button) { act("playlists.refreshSaved", NoInput()) }
    // The bar of groups offers this once there is one.
    if (state.total > 0 && state.groups.isEmpty()) HeaderButton("layer-group", t("Subscription Groups.New Group"), button) { showGroupEditor(GroupInput("playlist")) }
    HeaderButton("plus", t("User Playlists.Create New Playlist"), button) { showCreatePlaylist() }
}

/** Offers the user's own playlists, as YouTube keeps the details of the others. */
@Composable
private fun RepairPlaylists(onClosed: () -> Unit) {
    val playlists = rememberSlice<List<PlaylistName>>("playlists.names", emptyList())
    var chosen by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val preview by produceState<RepairPreview?>(null, chosen) { value = ask("playlists.repairPreview", PlaylistIds(chosen)) }
    RepairDialog(t("User Playlists.Repair Playlists"), t("User Playlists.Repair Description"), preview, chosen, onClosed) {
        val state = if (chosen.isEmpty()) ToggleableState.Off else if (chosen.size == playlists.size) ToggleableState.On else ToggleableState.Indeterminate
        Column(Modifier.padding(horizontal = 16.dp)) {
            FtCheckbox(t("Select all"), state, { chosen = if (state == ToggleableState.On) emptyList() else playlists.map(PlaylistName::id) })
            for (playlist in playlists) FtCheckbox(playlist.name, playlist.id in chosen, { chosen = if (it) chosen + playlist.id else chosen - playlist.id })
        }
    }
}
