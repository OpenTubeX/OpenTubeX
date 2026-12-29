package org.opentubex.app.browse

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTabs
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab as TabOption
import org.opentubex.app.design.Tone
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.RetryButton
import org.opentubex.app.items.act
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.Effect
import org.opentubex.app.model.FeedMessage
import org.opentubex.app.model.HomeEmpty
import org.opentubex.app.model.HomeInput
import org.opentubex.app.model.HomePage
import org.opentubex.app.model.HomeSection
import org.opentubex.app.model.HomeSectionOption
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.Recommendations
import org.opentubex.app.model.YouTubeRecommendations
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.shell.search.SearchState

@Serializable
private data class OpenedItem(val page: String, val section: String, val key: String)

@Serializable
internal data class SectionChange(val page: String, val id: String, val visible: Boolean? = null, val full: Boolean? = null)

@Serializable
internal data class RecommendationChoice<Value>(val page: String, val option: String, val value: Value)

private const val OVERVIEW = "overview"

/** What the sections of Home need of their page. */
internal class HomeActions(val page: String, val navigator: Navigator) {
    fun setSection(id: String, visible: Boolean? = null, full: Boolean? = null) = act("home.setSection", SectionChange(page, id, visible, full))

    /** Opens an entry, and does what goes with it, such as removing it from the queue. */
    fun open(section: String, item: ListItem): Boolean {
        Effects.call("home.open", OpenedItem(page, section, item.key), navigator)
        return true
    }

    fun tabRoute(id: String) = Route("/home").with("tab", id.takeIf { it != OVERVIEW })

    fun showTab(id: String) = navigator.replace(tabRoute(id))
}

/** What the user can continue with, and recommendations. */
@Composable
fun HomePage(page: PageState) {
    val id = page.coreId()
    val state = rememberPageSlice<HomeInput, HomePage>("home.page", HomeInput(id, page.route.query["tab"], page.isIncognito), key = "home")
    var isCustomizing by rememberSaveable { mutableStateOf(false) }
    val actions = remember(page) { HomeActions(id, page.navigator) }
    val tab = state?.tab ?: OVERVIEW
    val sections = state?.sections.orEmpty().map { section ->
        val list = rememberItemList(section.recommendations?.list ?: section.youTube?.list ?: section.list)
        list?.loadsAtEnd = section.loadsMore && section.recommendations?.paused != true && section.youTube?.message == null
        section to list
    }
    val scroll = rememberItemScroll(tab)
    val hasCards = showsSectionCards()
    val isBlank = state?.blank == true && !isCustomizing
    HeaderCards(scroll, isBlank) { top ->
        ItemGrid(page = ItemPage.Home, scroll = scroll, contentPadding = ItemGridDefaults.contentPadding(top = top)) {
            item("header") {
                HomeTitle(isBlank) { hasRoom ->
                    val showsLabel = hasRoom && !isBlank
                    val label = t(if (isCustomizing) "Home Page.Done" else "Home Page.Customize")
                    FtButton(
                        {
                            isCustomizing = !isCustomizing
                            // The overview shows what changes.
                            if (isCustomizing && tab != OVERVIEW) actions.showTab(OVERVIEW)
                        },
                        if (showsLabel) Modifier else Modifier.width(48.dp).semantics { contentDescription = label },
                        variant = if (isBlank) ButtonVariant.Text else ButtonVariant.Tonal,
                        tone = if (isCustomizing) Tone.Accent else Tone.Primary,
                        size = if (Otx.window.pageWidth <= 374.dp) ButtonSize.Snug else ButtonSize.Small,
                        color = if (isCustomizing) null else if (isBlank) ButtonColor(Color.Transparent, Otx.colors.textSecondary) else ButtonColor(Otx.colors.text.copy(alpha = 0.08f).compositeOver(Otx.colors.card), Otx.colors.text),
                    ) {
                        FtButtonIcon(if (isCustomizing) "check" else "sliders")
                        if (showsLabel) Text(label, maxLines = 1)
                    }
                }
            }
            if (state == null) return@ItemGrid item("loading") { Loading() }
            if (isCustomizing) item("customizer") { HomeCustomizer(state.customize, id, actions) }
            if (state.tabs.size > 1) {
                item("tabs") { FtTabs(state.tabs.map { TabOption(it.id, it.label, it.icon) }, tab, actions::showTab, Modifier.padding(top = 16.dp), stacks = true) }
            }
            state.empty?.let { empty ->
                if (hasCards) sectionGap("empty")
                item("empty") { NothingHere(empty) }
            }
            for ((section, list) in sections) {
                if (hasCards) sectionGap(section.id)
                section(section, list, state.customize.find { it.id == section.id }, actions)
            }
        }
    }
}

/** @param isBlank leaves the title to screen readers */
@Composable
private fun HomeTitle(isBlank: Boolean, button: @Composable (hasRoom: Boolean) -> Unit) {
    val title = t("Home Page.Home")
    HeadingRow(
        Modifier.fillMaxWidth().padding(top = TITLE_OFFSET), gap = 8.dp, wraps = false,
        title = {
            if (isBlank) Spacer(Modifier.size(48.dp).semantics { heading(); contentDescription = title })
            else PageTitle(title, "house")
        },
        actions = button,
    )
}

@Composable
private fun Loading() = Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), Alignment.Center) { FtLoader() }

@Composable
private fun NothingHere(empty: HomeEmpty) = FtStatusMessage(
    empty.message, icon = empty.icon, description = empty.description,
    actions = if (!empty.canSearch && !empty.canImport) null else ({
        if (empty.canSearch) FtButton(t("Search Bar.Search"), { SearchState.open() }, icon = "magnifying-glass", tone = Tone.Primary)
        if (empty.canImport) FtButton(t("Settings.Data Settings.Import Subscriptions"), { Effects.run(Effect.Settings("data")) }, icon = "import")
    }),
)

private fun ItemGridScope.section(section: HomeSection, list: ItemList?, option: HomeSectionOption?, actions: HomeActions) {
    val recommendations = section.recommendations
    val youTube = section.youTube
    when {
        recommendations != null -> recommendations(section, recommendations, list, option, actions)
        youTube != null -> youTubeRecommendations(section, youTube, list, option, actions)
        else -> {
            // On narrow pages, its label ends where the section does.
            heading(section) { ViewAll(section, actions, it, if (Otx.window.pageWidth <= 520.dp) Modifier.offset(x = 8.dp) else Modifier) }
            item("shelf:${section.id}", "shelf") { if (section.stats != null) WatchStats(section.stats) else if (list != null) HomeShelf(section, list, actions) }
        }
    }
}

private fun ItemGridScope.heading(section: HomeSection, info: String? = null, trailing: @Composable (showsLabels: Boolean) -> Unit) =
    item("heading:${section.id}", "heading") { SectionHeading(section.label, section.icon, info, trailing) }

private fun ItemGridScope.recommendations(section: HomeSection, state: Recommendations, list: ItemList?, option: HomeSectionOption?, actions: HomeActions) {
    val refresh = { act("home.refreshRecommendations", PageInput(actions.page)) }
    heading(section, state.info.takeIf { state.enabled }) { showsLabels ->
        if (state.enabled) {
            if (section.hasTab && !section.full && !Otx.window.isPhone) ViewAll(section, actions, showsLabels)
            if (!state.needsHistory) RefreshFeedButton(state.loading, refresh)
            RecommendationOptionsButton(section.label) { RecommendationOptions(state.options, option, actions) }
        }
    }
    if (!state.enabled) return item("introduction") { Introduction(actions) }
    val message = state.message
    when {
        message != null -> item("message:${section.id}", "status") { FeedProblem(message, refresh) }
        list == null || list.isEmpty -> item("loading:${section.id}", "loading") { Loading() }
        section.full -> {
            cards(list, onOpen = { actions.open(section.id, it) }, wrap = { item, card -> RecommendationCard(item, actions.page, card) })
            feedEnd(section, list, state.paused)
        }
        else -> shelfWithTab(section, list, actions, countsViews = true, state.version)
    }
}

private fun ItemGridScope.youTubeRecommendations(section: HomeSection, state: YouTubeRecommendations, list: ItemList?, option: HomeSectionOption?, actions: HomeActions) {
    heading(section) { showsLabels ->
        if (!section.full && !Otx.window.isPhone) ViewAll(section, actions, showsLabels)
        RecommendationOptionsButton(section.label) { YouTubeRecommendationOptions(state.options, option, actions) }
    }
    val message = state.message
    when {
        message != null -> {
            item("message:${section.id}", "status") { FeedProblem(message, { act("home.refreshYouTube", PageInput(actions.page)) }) }
            // Later pages can have videos that are not hidden.
            if (!state.failed && list?.info?.hasMore == true) feedEnd(section, list, isPaused = true)
        }
        list == null || list.isEmpty -> item("loading:${section.id}", "loading") { Loading() }
        section.full -> {
            cards(list)
            feedEnd(section, list, isPaused = false)
        }
        else -> shelfWithTab(section, list, actions, countsViews = false)
    }
}

/** A feed that has more sections below it only loads on when asked, as those would stay out of reach. */
private fun ItemGridScope.feedEnd(section: HomeSection, list: ItemList, isPaused: Boolean) {
    if (section.loadsMore && !isPaused) return more(list, t("Subscriptions.Load More Videos"))
    if (list.info.hasMore || list.info.loadingMore || list.info.error != null) item("more:${list.id}", "more") { MoreButton(list) }
}

/** @param version of the feed. Another one starts at its first page. */
private fun ItemGridScope.shelfWithTab(section: HomeSection, list: ItemList, actions: HomeActions, countsViews: Boolean, version: Int = 0) = item("shelf:${section.id}", "shelf") {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        key(version) { HomeShelf(section, list, actions, countsViews) }
        // Crowded headings leave the link to a row of its own.
        if (section.hasTab && Otx.window.isPhone) Box(Modifier.padding(top = 8.dp)) { ViewAll(section, actions) }
    }
}

@Composable
private fun FeedProblem(message: FeedMessage, onRetry: () -> Unit) =
    FtStatusMessage(message.text, icon = message.icon, isError = message.canRetry, actions = if (message.canRetry) ({ RetryButton(onRetry) }) else null)

/** Asks before the watch history shapes recommendations. */
@Composable
private fun Introduction(actions: HomeActions) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
    // Lines of about 60 letters, as wider ones are hard to read.
    val width = Modifier.widthIn(max = 600.dp)
    Text(t("Home Page.Recommendations description"), width, textAlign = TextAlign.Center, style = Otx.type.plain)
    Text(t("Home Page.Related discovery privacy"), width.padding(bottom = 12.dp), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plainSmall)
    val icon = Modifier.size(24.dp)
    FtButtonGroup(margin = 0.dp) {
        FtButton({ act("home.setRecommendations", RecommendationChoice(actions.page, "enabled", true)) }, tone = Tone.Primary) {
            FtIcon("power-off", null, icon)
            Text(t("Home Page.Enable recommendations"), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        FtButton({ actions.setSection("recommendations", visible = false) }, variant = ButtonVariant.Text) {
            FtIcon("eye-slash", null, icon)
            Text(t("Home Page.Keep disabled and hide this section"), textAlign = TextAlign.Center)
        }
    }
}
