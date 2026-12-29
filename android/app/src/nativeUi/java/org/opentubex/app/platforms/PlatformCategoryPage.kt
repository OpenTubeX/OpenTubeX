package org.opentubex.app.platforms

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.browse.HeaderCards
import org.opentubex.app.browse.sectionGap
import org.opentubex.app.browse.showsSectionCards
import org.opentubex.app.core.t
import org.opentubex.app.design.FtLoadingPage
import org.opentubex.app.design.FtTabs
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.userText
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.ChosenFilters
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlatformCategory
import org.opentubex.app.model.PlatformCategoryPage
import org.opentubex.app.model.PlatformInput
import org.opentubex.app.model.PlatformName
import org.opentubex.app.model.RichText
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.pages.PageState

@Serializable
internal data class SetFilters(val page: String, val filters: ChosenFilters)

/** A game or topic that people stream: its live streams, videos and clips. */
@Composable
fun PlatformCategoryPage(page: PageState) {
    val query = page.route.query
    val platform = query["platform"].orEmpty()
    val id = query["id"].orEmpty()
    // Only its start depends on the address. Later changes go to the core first, and into the address for going back.
    val input = remember(page, platform, id) { PlatformInput(page.coreId(), platform, id, query["tab"], page.route.filters, page.isIncognito) }
    val state = rememberPageSlice<PlatformInput, PlatformCategoryPage>("platform.category", input, key = "$platform:$id")
    val category = state?.category
    val list = rememberItemList(state?.list)
    PlatformPageState(page, category?.name, null, isLoading = state == null || state.loading)
    val retry = { act("platform.category.retry", PageInput(input.page)) }
    if (category == null) return state?.error?.let { PlatformErrorPage(it, retry) } ?: PageCard { FtLoadingPage() }
    val scroll = rememberItemScroll(state.tab)
    val isSplit = showsSectionCards()
    HeaderCards(scroll) { top ->
        ItemGrid(page = ItemPage.Twitch, scroll = scroll, contentPadding = ItemGridDefaults.contentPadding(top)) {
            item("header") {
                Column(Modifier.fillMaxWidth().padding(top = 19.dp, bottom = if (isSplit) 0.dp else 19.dp)) {
                    Header(category, state.platform, state.website)
                    if (state.tabs.isNotEmpty()) FtTabs(
                        state.tabs.map { Tab(it.id, it.label, it.icon) }, state.tab,
                        { tab ->
                            act("platform.category.selectTab", SelectTab(input.page, tab))
                            // The languages apply to every tab, the other filters only to their own.
                            page.navigator.replace(page.route.withAll(mapOf("tab" to listOf(tab), "sort" to emptyList(), "type" to emptyList(), "tag" to emptyList())))
                        },
                        Modifier.padding(top = 16.dp),
                        bleed = ItemGridDefaults.side, keys = TabKeys.ChooseBeside,
                    )
                }
            }
            if (isSplit) sectionGap("content", start = if (state.filters == null) 10.dp else 0.dp)
            state.filters?.let { filters ->
                item("filters") {
                    PlatformFilterBar(platform, filters, { change ->
                        act("platform.category.setFilters", SetFilters(input.page, change))
                        page.navigator.replace(page.route.withFilters(filters, change))
                    }, Modifier.padding(top = if (isSplit) 23.dp else 20.dp, bottom = 10.dp))
                }
            }
            val error = state.error
            if (error != null) item("error", "status") { ErrorMessage(error, retry, compact = list?.isEmpty == false) }
            else list(list, isLoading = state.loading) { EmptyMessage(EMPTY_TAB) }
        }
    }
}

@Composable
private fun Header(category: PlatformCategory, platform: PlatformName?, website: String?) = Column(Modifier.fillMaxWidth()) {
    val navigator = LocalNavigator.current
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
        ItemImage(category.thumbnail, Modifier.width(72.dp).aspectRatio(3f / 4f).clip(Otx.shapes.small), fallbackIcon = "gamepad")
        Column(Modifier.weight(1f).align(Alignment.CenterVertically), Arrangement.spacedBy(4.dp)) {
            Text(category.name, Modifier.semantics { heading() }, style = Otx.type.pageTitle.userText())
            PlatformFacts(platform, category.details)
            if (category.tags.isNotEmpty()) {
                val label = t("Platforms.Category Tags")
                WrapRow(6.dp, Modifier.padding(top = 4.dp).semantics { contentDescription = label }, rowGap = 6.dp) {
                    for (tag in category.tags) Text(
                        tag,
                        Modifier.background(Otx.colors.searchBar, Otx.shapes.full).padding(horizontal = 10.dp, vertical = 2.dp),
                        style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 20.sp),
                    )
                }
            }
        }
        WebsiteButton(website, category.url)
    }
    category.description?.let { ClampedText(RichText(it), navigator::openLink, Modifier.padding(top = 12.dp)) }
}
