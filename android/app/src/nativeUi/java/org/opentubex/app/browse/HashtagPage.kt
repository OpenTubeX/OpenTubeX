package org.opentubex.app.browse

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTabs
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab as TabOption
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.userText
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.HashtagInput
import org.opentubex.app.model.HashtagPage
import org.opentubex.app.model.PageInput
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.shell.tabs.routeDerivedTitle

/** The videos with a hashtag. */
@Composable
fun HashtagPage(page: PageState) {
    // As it is in the address, which the core decodes.
    val hashtag = page.route.path.substringAfterLast('/')
    val state = rememberPageSlice<HashtagInput, HashtagPage>("hashtag.page", HashtagInput(page.coreId(), hashtag, page.isIncognito))
    val list = rememberItemList(state?.list)
    val title = state?.title?.ifEmpty { null } ?: routeDerivedTitle(page.route.path).orEmpty()
    ReportsLoading(page, state == null || state.loading)
    PageCard {
        ItemGrid(scroll = rememberItemScroll(state?.tab.orEmpty())) {
            item("header") {
                val hasDetails = !state?.details.isNullOrEmpty()
                Column(Modifier.padding(top = 23.dp, bottom = 16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        FtIcon("hashtag", null, Modifier.width(30.dp).height(28.8.dp), Otx.colors.primary)
                        Text(title.removePrefix("#"), Modifier.semantics { heading() }, style = Otx.type.pageTitle.userText())
                    }
                    if (hasDetails) Text(state?.details.orEmpty(), Modifier.padding(top = 12.dp), Otx.colors.textTertiary, style = Otx.type.plain)
                    if (!state?.tabs.isNullOrEmpty()) {
                        FtTabs(state!!.tabs.map { TabOption(it.id, it.label, it.icon) }, state.tab, { act("hashtag.selectTab", PageTab(page.coreId(), it)) }, Modifier.padding(top = if (hasDetails) 16.dp else 20.dp), bleed = ItemGridDefaults.side, keys = TabKeys.Focus)
                    }
                }
            }
            val error = state?.error
            if (error != null && !state.canRetry) {
                item("unsupported", "status") { FtStatusMessage(error, icon = "server") }
            } else {
                list(
                    list, isLoading = state == null || state.loading, error = error, onRetry = { act("hashtag.retry", PageInput(page.coreId())) },
                    kind = if (state?.tab == "shorts") ItemKind.Shorts else ItemKind.Videos,
                ) { EmptyMessage(EmptyState("video", state?.empty.orEmpty())) }
                if (list?.isEmpty == false) endOfResults(list, t("Search Filters.There are no more results for this search"))
            }
        }
    }
}

/** The page's tab spins while its main content loads. */
@Composable
internal fun ReportsLoading(page: PageState, isLoading: Boolean) = LaunchedEffect(page, isLoading) { page.setLoading(isLoading) }

/** What shows below the last of the results. */
internal fun ItemGridScope.endOfResults(list: ItemList?, message: String?) {
    if (list == null || message == null || list.info.hasMore || list.info.loadingMore || list.info.error != null) return
    item("end:${list.id}", "end") {
        Text(message, Modifier.fillMaxWidth().padding(top = 32.dp, bottom = 16.dp), Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.body)
    }
}
