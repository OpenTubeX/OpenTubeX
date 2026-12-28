package org.opentubex.app.browse

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.Otx
import org.opentubex.app.design.TabKeys
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.TrendingPage
import org.opentubex.app.shell.pages.PageState

@Serializable
internal data class BrowseInput(val page: String, val incognito: Boolean = false)

@Serializable
internal data class PageTab(val page: String, val tab: String)

/** What is popular on YouTube at the moment, by category. */
@Composable
fun TrendingPage(page: PageState) {
    val state = rememberPageSlice<BrowseInput, TrendingPage>("trending.page", BrowseInput(page.coreId(), page.isIncognito))
    val list = rememberItemList(state?.list)
    val scroll = rememberItemScroll(state?.tab.orEmpty())
    val refresh = PageInput(page.coreId())
    RefreshesPage(page, "trending.refresh")
    PageCard {
        HeaderPage(scroll, hides = false, header = { _ ->
            FeedPageHeader(t("Trending.Trending"), "fire", state, { act("trending.refresh", refresh) }) { modifier ->
                HeaderTabs(state?.tabs.orEmpty(), state?.tab, { act("trending.selectTab", PageTab(page.coreId(), it)) }, modifier, showsIcons = Otx.window.width > 480.dp, keys = TabKeys.Focus)
            }
        }) { start ->
            ItemGrid(page = ItemPage.Trending, scroll = scroll) {
                start()
                feedResults(list, state, "server") { act("trending.refresh", refresh) }
            }
        }
    }
}

/** What the users of an Invidious server watch the most. */
@Composable
fun PopularPage(page: PageState) {
    val state = rememberPageSlice<BrowseInput, TrendingPage>("popular.page", BrowseInput(page.coreId(), page.isIncognito))
    val list = rememberItemList(state?.list)
    val scroll = rememberItemScroll()
    val refresh = PageInput(page.coreId())
    RefreshesPage(page, "popular.refresh")
    PageCard {
        HeaderPage(scroll, hides = false, header = { _ -> FeedPageHeader(t("Most Popular"), "users", state, { act("popular.refresh", refresh) }) }) { start ->
            ItemGrid(page = ItemPage.Popular, scroll = scroll) {
                start()
                feedResults(list, state, "users") { act("popular.refresh", refresh) }
            }
        }
    }
}

/** Pulling the page down asks for its results again, and keeps the page. */
@Composable
private fun RefreshesPage(page: PageState, method: String) = DisposableEffect(page) {
    page.onRefresh = { callCore(method, PageInput(page.coreId())) }
    onDispose { page.onRefresh = null }
}

private fun ItemGridScope.feedResults(list: ItemList?, state: TrendingPage?, icon: String, onRetry: () -> Unit) {
    val error = state?.error
    if (error != null && !state.canRetry) item("unsupported", "status") { FtStatusMessage(error, icon = icon) }
    else list(list, isLoading = state == null || state.loading, error = error, onRetry = onRetry) { state?.empty?.let { EmptyMessage(EmptyState(icon, it)) } }
}

/** The title, tabs and state of a page whose feed loads as a whole. They share one line where that has room for them. */
@Composable
private fun FeedPageHeader(title: String, icon: String, state: TrendingPage?, onRefresh: () -> Unit, tabs: (@Composable (Modifier) -> Unit)? = null) {
    val refreshed = state?.refreshed
    val button = @Composable { if (state?.canRetry != false) RefreshButton(title, state?.loading == true, enabled = true, onRefresh, onCancel = null) }
    val status = @Composable { modifier: Modifier -> RefreshStatus(title, refreshed, modifier, style = Otx.type.supporting) }
    val statusWidth = if (refreshed == null) 0.dp else measureLabels(listOf(t("Feed.Feed Last Updated", "feedName" to title, "date" to refreshed)), Otx.type.supporting).first()
    val titleWidth = measureLabels(listOf(title), Otx.type.pageTitle).first() + 48.dp
    val tabsWidth = if (tabs == null) 0.dp else headerTabsWidth(state?.tabs.orEmpty()) + 20.dp
    BoxWithConstraints(Modifier.padding(start = 16.dp, top = TITLE_OFFSET, end = 16.dp, bottom = 10.dp)) {
        val isBesideTitle = refreshed == null || (!Otx.window.isNarrow && titleWidth + statusWidth + 60.dp <= maxWidth)
        val end = @Composable {
            if (refreshed != null) status(Modifier.width(statusWidth))
            button()
        }
        if (isBesideTitle && tabs != null && !Otx.window.isNarrow && titleWidth + tabsWidth + statusWidth + 60.dp <= maxWidth) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                PageTitle(title, icon, Modifier.width(titleWidth))
                tabs(Modifier.weight(1f))
                end()
            }
        } else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PageTitle(title, icon) { if (isBesideTitle) end() }
            tabs?.invoke(Modifier)
            if (!isBesideTitle) Row(Modifier.padding(top = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                status(Modifier.weight(1f))
                button()
            }
        }
    }
}
