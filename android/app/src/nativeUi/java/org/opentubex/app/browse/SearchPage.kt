package org.opentubex.app.browse

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtRemovableChip
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.linkStyles
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.LinkedText
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.ActiveFilter
import org.opentubex.app.model.FailedSource
import org.opentubex.app.model.PlatformError
import org.opentubex.app.model.SearchCorrection
import org.opentubex.app.model.SearchInput
import org.opentubex.app.model.SearchNotice
import org.opentubex.app.model.SearchPage
import org.opentubex.app.model.SearchRetry
import org.opentubex.app.model.Select
import org.opentubex.app.shell.HostedOverlays
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class PlatformInput(val platform: String)

@Serializable
private data class RetryInput(val page: String, val source: String? = null)

@Serializable
private data class RetryWithInput(val page: String, val method: String)

/** The results of a search on YouTube, on another platform, or everywhere. */
@Composable
fun SearchPage(page: PageState) {
    val input = SearchInput(page.coreId(), page.route.fullPath, page.tabId, page.isIncognito)
    val state = rememberPageSlice<SearchInput, SearchPage>("search.page", input)
    val list = rememberItemList(state?.list)
    val retry = { act("search.retry", RetryInput(page.coreId())) }
    ReportsLoading(page, state == null || state.loading)
    PageCard {
        // Other filters bring other results, which start at their top.
        ItemGrid(page = ItemPage.Search, scroll = rememberItemScroll(page.route.fullPath)) {
            item("header") { SearchHeader(state, Modifier.padding(top = TITLE_OFFSET, bottom = 16.dp)) }
            state?.activeFilters?.ifEmpty { null }?.let { filters -> item("filters") { ActiveFilters(filters) } }
            state?.correction?.let { correction -> item("correction") { Correction(correction, isAlone = list?.isEmpty != false) } }
            state?.notice?.let { notice -> item("notice") { Notice(notice, state, page.coreId()) } }
            state?.retryError?.let { message -> item("retry-error") { FtStatusMessage(message, Modifier.padding(bottom = 16.dp), isError = true, compact = true) } }
            for (source in state?.failedSources.orEmpty()) item("failed:${source.id}", "failed") { FailedSourceMessage(source, compact = state?.platform == "all" || list?.isEmpty == false) { act("search.retry", RetryInput(page.coreId(), source.id)) } }
            list(
                list,
                isLoading = state == null || state.loading,
                error = if (state?.failed == true) t("Platforms.Load Error", "platform" to "YouTube") else null,
                onRetry = retry,
            ) {
                val empty = state?.empty
                if (empty != null) FtStatusMessage(empty, icon = "magnifying-glass", description = state.retryHint, actions = if (state.retries.isEmpty()) null else ({ RetryButtons(state.retries, page.coreId(), isFilled = true) }))
            }
            if (state != null) {
                state.pending?.let { pending -> item("pending") { Pending(pending) } }
                endOfResults(list, state.end)
                if (state.notice == null && state.empty == null && (state.retryHint != null || state.retries.isNotEmpty())) {
                    item("retries") {
                        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
                            state.retryHint?.let { Text(it, color = Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.body) }
                            RetryButtons(state.retries, page.coreId())
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchHeader(state: SearchPage?, modifier: Modifier) {
    val navigator = LocalNavigator.current
    val hidesSearchBar by rememberSetting("hideSearchBar", false)
    val label = t("Subscriptions.Platforms.Platform")
    val platforms = Select(state?.platform.orEmpty(), options = state?.platforms.orEmpty())
    val choose = { platform: String ->
        act("search.rememberPlatform", PlatformInput(platform))
        state?.platforms?.find { it.value == platform }?.route?.let { navigator.replace(Route(it)) }
        Unit
    }
    PageTitle(t("Search Filters.Search Results"), "magnifying-glass", modifier) {
        if (platforms.options.isNotEmpty()) {
            if (Otx.window.width <= 552.dp) ChoiceButton(label, platforms, choose, size = 48.dp) else FtSelect(label, platforms.choices(), platforms.value, choose, Modifier.width(220.dp), icon = "globe")
        }
        if (Otx.window.isNarrow || hidesSearchBar || LocalShellLayout.current.isTv) {
            FtIconButton(
                "filter", t("Search Filters.Search Filters"), { HostedOverlays.show("searchFilters", isOpen = true) }, variant = IconButtonVariant.Accent, size = 48.dp,
                tint = if (state?.hasFilters == true) Otx.colors.primary else androidx.compose.ui.graphics.Color.Unspecified,
            )
        }
    }
}

/** The filters of the search, each of which a tap removes. Back returns to the search with it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ActiveFilters(filters: List<ActiveFilter>) {
    val navigator = LocalNavigator.current
    val remove = t("Search Bar.Remove")
    FlowRow(
        Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, bottom = 16.dp), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp),
    ) {
        for (filter in filters) FtRemovableChip(filter.label, "$remove ${filter.label}", { navigator.open(Route(filter.route)) })
    }
}

/** What YouTube searched for instead, and the way back to what the user wrote. */
@Composable
private fun Correction(correction: SearchCorrection, isAlone: Boolean) {
    val navigator = LocalNavigator.current
    val links = linkStyles()
    fun link(route: String?) = LinkAnnotation.Clickable(route.orEmpty(), links) { if (route != null) navigator.open(Route(route)) }
    val style = Otx.type.body.copy(textAlign = if (isAlone) TextAlign.Center else TextAlign.Start)
    val isLink = correction.kind == "didYouMean"
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(4.dp)) {
        LinkedText(
            sentence(correction.label) {
                val bold = SpanStyle(fontWeight = FontWeight.Bold)
                if (isLink) withLink(link(correction.route)) { withStyle(bold) { append(correction.query) } }
                else withStyle(bold) { append(correction.query) }
            },
            style, Modifier.fillMaxWidth(),
        )
        val original = correction.originalQuery
        val label = correction.originalLabel
        if (original != null && label != null) {
            LinkedText(sentence(label) { withLink(link(correction.originalRoute)) { append(original) } }, style, Modifier.fillMaxWidth())
        }
    }
}

/** A message whose `{query}` is more than text. */
private fun sentence(message: String, query: androidx.compose.ui.text.AnnotatedString.Builder.() -> Unit) = buildAnnotatedString {
    append(message.substringBefore("{query}"))
    query()
    append(message.substringAfter("{query}", ""))
}

@Composable
private fun Notice(notice: SearchNotice, state: SearchPage, page: String) = Column(
    Modifier.fillMaxWidth().padding(top = 32.dp, bottom = 16.dp).semantics { liveRegion = LiveRegionMode.Polite },
    Arrangement.spacedBy(16.dp),
    Alignment.CenterHorizontally,
) {
    notice.title?.let { Text(it, Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = Otx.type.statusTitle.copy(fontWeight = FontWeight.Bold)) }
    notice.body?.let { Text(it, color = Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.body) }
    state.retryHint?.let { Text(it, color = Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.body) }
    RetryButtons(state.retries, page)
}

/** Searching again as a user that is signed in. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RetryButtons(retries: List<SearchRetry>, page: String, isFilled: Boolean = false) {
    if (retries.isEmpty()) return
    val isRunning = retries.any(SearchRetry::loading)
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            retries.forEachIndexed { index, retry ->
                FtButton(
                    retry.label, { act("search.retryWith", RetryWithInput(page, retry.id)) }, icon = retry.icon, enabled = !isRunning,
                    variant = if (isFilled && index == 0) ButtonVariant.Filled else ButtonVariant.Tonal, tone = if (isFilled && index == 0) Tone.Primary else Tone.Accent,
                )
            }
        }
        if (isRunning) FtLoader(label = t("Search Filters.Fetching results. Please wait"))
    }
}

/** A platform that fails leaves the results of the others, and the ones that it gave before. */
@Composable
private fun FailedSourceMessage(source: FailedSource, compact: Boolean, onRetry: () -> Unit) = ErrorMessage(
    PlatformError(source.message, source.icon ?: source.sourceIcon, source.neutral, source.canVerify, source.action), onRetry, Modifier.padding(bottom = 16.dp), compact,
)

/** The platforms that still search, whose results follow. */
@Composable
private fun Pending(message: String) = Row(
    Modifier.fillMaxWidth().padding(vertical = 16.dp).semantics { liveRegion = LiveRegionMode.Polite },
    Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
    Alignment.CenterVertically,
) {
    FtLoader(LoaderSize.Compact)
    Text(message, Modifier.weight(1f, fill = false), Otx.colors.textTertiary, textAlign = TextAlign.Center, style = Otx.type.body)
}
