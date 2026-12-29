package org.opentubex.app.platforms

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.browse.HeaderCards
import org.opentubex.app.browse.sectionGap
import org.opentubex.app.browse.showsSectionCards
import org.opentubex.app.core.t
import org.opentubex.app.design.FieldAction
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTabs
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab
import org.opentubex.app.design.TabKeys
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.act
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.FailedSource
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlatformError
import org.opentubex.app.model.SearchPage
import org.opentubex.app.model.TwitchInput
import org.opentubex.app.model.TwitchPage
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class SearchTwitch(val page: String, val query: String)

private const val MAX_QUERY_LENGTH = 200

/** Twitch's categories and live streams, the channels the user follows there, and a search. */
@Composable
fun TwitchPage(page: PageState) {
    // Only its start depends on the address. Later changes go to the core first, and into the address for going back.
    val input = remember(page) { TwitchInput(page.coreId(), page.route.query["tab"], page.route.query["query"], page.route.filters, page.isIncognito) }
    val state = rememberPageSlice<TwitchInput, TwitchPage>("twitch.page", input)
    val search = state?.search
    val following = state?.following
    val list = rememberItemList(search?.list ?: state?.list)
    val live = rememberItemList(following?.live?.list)
    val offline = rememberItemList(following?.offline?.list)
    PlatformPageState(page, state?.platform?.name, null, isLoading = state == null || state.loading)
    val retry = { act("twitch.retry", PageInput(input.page)) }
    val scroll = rememberItemScroll("${state?.tab}:${state?.query}")
    val isSplit = showsSectionCards()
    HeaderCards(scroll) { top ->
        ItemGrid(page = ItemPage.Twitch, scroll = scroll, contentPadding = ItemGridDefaults.contentPadding(top)) {
            item("header") { Header(page, input.page, state, Modifier.padding(bottom = if (isSplit) 0.dp else 19.dp)) }
            val filters = state?.filters
            if (isSplit) sectionGap("content", start = if (filters == null) 10.dp else 0.dp)
            if (filters != null) item("filters") {
                PlatformFilterBar("twitch", filters, { change ->
                    act("twitch.setFilters", SetFilters(input.page, change))
                    page.navigator.replace(page.route.withFilters(filters, change))
                }, Modifier.padding(top = if (isSplit) 23.dp else 20.dp, bottom = 10.dp))
            }
            when {
                state == null -> skeletons(ItemKind.Categories)
                search != null -> searchResults(search, list, state.tab, retry)
                state.error != null -> item("error", "status") { ErrorMessage(state.error, retry) }
                following != null -> when {
                    state.loading -> skeletons()
                    following.empty != null -> item("empty", "status") { EmptyMessage(EmptyState("users", following.empty)) }
                    else -> {
                        following.live?.let { section ->
                            item("live") { SectionTitle(section.title) }
                            if (live == null || live.isEmpty) item("live:empty", "status") { FtStatusMessage(section.empty.orEmpty(), icon = "tower-broadcast", compact = true) }
                            else cards(live)
                        }
                        following.offline?.let { section ->
                            if (offline != null && !offline.isEmpty) {
                                item("offline") { SectionTitle(section.title) }
                                cards(offline)
                            }
                        }
                    }
                }
                else -> list(list, isLoading = state.loading, kind = if (state.tab == "categories") ItemKind.Categories else ItemKind.Videos) { EmptyMessage(EMPTY_TAB) }
            }
        }
    }
}

/** The results of a search of one platform, with their states. The search of the whole app uses it as well. */
internal fun ItemGridScope.searchResults(search: SearchPage, list: ItemList?, type: String, onRetry: () -> Unit) {
    val hasResults = list?.isEmpty == false
    for (failed in search.failedSources) item("failed:${failed.id}", "status") { ErrorMessage(failed.asError(), onRetry, compact = hasResults) }
    if (search.failedSources.isEmpty() || hasResults) {
        list(list, isLoading = search.loading, kind = if (type == "categories") ItemKind.Categories else ItemKind.of(list)) { search.empty?.let { SearchEnd(it) } }
    }
    if (hasResults && search.end != null) item("end") { SearchEnd(search.end) }
}

private fun FailedSource.asError() = PlatformError(message, icon, neutral, canVerify, action)

@Composable
private fun SearchEnd(text: String) =
    Text(text, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 32.dp), Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.body)

@Composable
private fun SectionTitle(title: String) =
    Text(title, Modifier.padding(start = 6.dp, top = 8.dp, bottom = 8.dp).semantics { heading() }, style = Otx.type.sectionTitle)

@Composable
private fun Header(page: PageState, core: String, state: TwitchPage?, modifier: Modifier) = Column(modifier.fillMaxWidth().padding(top = 3.dp)) {
    Row(Modifier.heightIn(min = 48.dp), Arrangement.spacedBy(12.6.dp), Alignment.CenterVertically) {
        ItemIcon(state?.platform?.icon ?: "fab:twitch", null, Modifier.padding(start = 0.6.dp).size(28.8.dp), Otx.colors.primary)
        Text(state?.platform?.name ?: "Twitch", Modifier.semantics { heading() }, style = Otx.type.pageTitle)
    }
    val focus = LocalFocusManager.current
    var text by rememberSaveable { mutableStateOf(page.route.query["query"].orEmpty()) }
    // Another tab can end the search.
    LaunchedEffect(state?.query) { if (state != null && state.query != text.trim()) text = state.query }
    fun search(query: String) {
        act("twitch.search", SearchTwitch(core, query))
        page.navigator.replace(page.route.withAll(mapOf("query" to listOf(query.trim()))))
    }
    FtTextField(
        text,
        {
            text = it.take(MAX_QUERY_LENGTH)
            if (it.isBlank() && state?.query?.isNotEmpty() == true) search("")
        },
        t("Twitch Page.Search"), Modifier.fillMaxWidth().padding(top = 6.dp),
        placeholder = t("Twitch Page.Search Placeholder"), icon = "magnifying-glass", clearable = true,
        action = FieldAction("magnifying-glass", t("Twitch Page.Search"), text.isNotEmpty()) { search(text) },
        onSubmit = {
            focus.clearFocus()
            search(text)
        },
    )
    val tabs = state?.tabs.orEmpty()
    if (tabs.isNotEmpty()) FtTabs(
        tabs.map { Tab(it.id, it.label, it.icon) }, state!!.tab,
        { tab ->
            act("twitch.selectTab", SelectTab(core, tab))
            page.navigator.replace(page.route.withAll(mapOf("tab" to listOf(tab)) + if (tab == "following") mapOf("query" to emptyList()) else emptyMap()))
        },
        Modifier.padding(top = 20.dp),
        bleed = ItemGridDefaults.side, keys = TabKeys.ChooseBeside,
    )
}
