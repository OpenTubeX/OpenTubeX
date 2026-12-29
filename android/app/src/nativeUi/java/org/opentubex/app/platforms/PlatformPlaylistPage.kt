package org.opentubex.app.platforms

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.FtLoadingPage
import org.opentubex.app.design.Otx
import org.opentubex.app.design.linkDecoration
import org.opentubex.app.design.userText
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlatformInput
import org.opentubex.app.model.PlatformName
import org.opentubex.app.model.PlatformPlaylist
import org.opentubex.app.model.PlatformPlaylistPage
import org.opentubex.app.shell.pages.PageState

/** A playlist or album of another site. */
@Composable
fun PlatformPlaylistPage(page: PageState) {
    val query = page.route.query
    val input = PlatformInput(page.coreId(), query["platform"].orEmpty(), query["id"].orEmpty(), incognito = page.isIncognito)
    val state = rememberPageSlice<PlatformInput, PlatformPlaylistPage>("platform.playlist", input)
    val playlist = state?.playlist
    val list = rememberItemList(state?.list)
    PlatformPageState(page, playlist?.title, null, isLoading = state == null || state.loading)
    if (playlist == null) return state?.error?.let { PlatformErrorPage(it) { act("platform.playlist.retry", PageInput(input.page)) } } ?: PageCard { FtLoadingPage() }
    PageCard {
        ItemGrid(page = ItemPage.Playlist) {
            item("header") { Header(playlist, state.platform, state.website) }
            list(list, isLoading = state.loading) { EmptyMessage(EMPTY_TAB) }
        }
    }
}

@Composable
private fun Header(playlist: PlatformPlaylist, platform: PlatformName?, website: String?) = Row(
    Modifier.fillMaxWidth().padding(top = 3.dp, bottom = 16.dp), Arrangement.spacedBy(16.dp),
) {
    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
        Text(playlist.title, Modifier.padding(top = 20.dp).semantics { heading() }, style = Otx.type.pageTitle.userText())
        PlatformFacts(platform, listOfNotNull(playlist.count)) {
            val author = playlist.author ?: return@PlatformFacts
            val route = playlist.channelRoute
            Text(
                author, if (route == null) Modifier else Modifier.pressLink(pageLink(route, author, playlist.avatar)),
                if (route == null) Otx.colors.textTertiary else Otx.colors.link, textDecoration = linkDecoration().takeIf { route != null }, style = Otx.type.plain.userText(),
            )
        }
    }
    WebsiteButton(website, playlist.url)
}
