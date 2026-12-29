package org.opentubex.app.browse

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.Effects
import org.opentubex.app.items.act
import org.opentubex.app.items.registryName
import org.opentubex.app.items.sheets.GroupInput
import org.opentubex.app.items.sheets.showGroupEditor
import org.opentubex.app.model.Effect
import org.opentubex.app.model.FeedInput
import org.opentubex.app.model.FeedsHeader
import org.opentubex.app.model.NextRefresh
import org.opentubex.app.model.Select
import org.opentubex.app.model.Tab
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

/** The actions need this much beside the tabs in wide windows, and more with the controls of some feeds. */
private val ACTIONS_WIDTH = 310.dp
private val WIDE_ACTIONS_WIDTH = 390.dp
/** What the state of a feed takes at least before it shortens. */
private val STATUS_WIDTH = 220.dp
private val SORT_WIDTH = 220.dp
private val COMPACT_SORT_WIDTH = 170.dp
private val FILTER_WIDTH = 190.dp
private val ACTION_GAP = 12.dp

@Serializable
private data class FeedView(val feed: String, val view: String)

@Serializable
private data class FeedFilter(val feed: String, val value: String)

@Serializable
internal data class ChoiceInput(val value: String)

@Serializable
internal data class SeenInput(val tab: String, val section: String? = null, val shownOnly: Boolean = false)

@Serializable
private data class GroupChoice(val kind: String, val id: String?)

@Serializable
private data class GroupPin(val id: String, val pinned: Boolean)

/** What the header shows of the feed in the shown tab. */
internal class FeedStatus(
    val isRefreshing: Boolean = false,
    val canRefresh: Boolean = false,
    /** Whether a refresh runs that the header can cancel, which includes those of the feeds that refresh together with this one. */
    val canCancel: Boolean = false,
    /** Whether anything fills this feed, which then can refresh. */
    val hasSources: Boolean = false,
    val lastRefresh: String? = null,
    val neverRefreshed: String? = null,
    val nextRefresh: NextRefresh? = null,
    val interval: Long? = null,
    /** Whether something in it can be marked as seen. */
    val canMarkSeen: Boolean = false,
    /** The shown one of the feed's own [sections], null where all of them show. */
    val section: String? = null,
    val sections: List<Tab> = emptyList(),
    val onSection: (String) -> Unit = {},
) {
    // A running refresh stays cancelable after switching to an empty group.
    val showsRefresh get() = hasSources || canCancel
}

/** The name of a tab's feed in the core. */
internal fun feedOf(tab: String) = if (tab == "community") "posts" else tab

/**
 * The header of the subscriptions: its tabs, the state of the shown feed, and
 * the groups of channels.
 *
 * @param anchor for the tabs, the first part that comes back when scrolling up
 */
@Composable
internal fun SubscriptionsHeader(header: FeedsHeader?, tab: String?, status: FeedStatus, anchor: Modifier, onTab: (String) -> Unit, onMarkSeen: () -> Unit) {
    val feed = tab?.let(::feedOf).orEmpty()
    val tabs = header?.tabs.orEmpty()
    val isNarrow = Otx.window.isNarrow
    val dots by rememberSetting("showNewSubscriptionFeedIndicators", false)
    val title = t("Subscriptions.Subscriptions")
    val name = tabs.find { it.id == tab }?.label.orEmpty()
    val refresh = @Composable { if (status.showsRefresh) RefreshButton(name, status.canCancel, status.canRefresh, { act("feeds.refresh", FeedInput(feed)) }, { act("feeds.cancelRefresh", FeedInput(feed)) }) }
    val updated = @Composable { modifier: Modifier ->
        if (status.showsRefresh) RefreshStatus(name, status.lastRefresh, modifier, status.neverRefreshed, status.nextRefresh, status.interval, if (isNarrow) Otx.type.caption else Otx.type.supporting) else Spacer(modifier)
    }
    // Feeds that are still empty keep the row of the actions, so that switching feeds doesn't move the tabs, unless nothing is followed yet.
    val followsAnything = header?.followsAnything == true
    val hasActions = followsAnything || status.canCancel
    val pageTabs = @Composable { modifier: Modifier -> HeaderTabs(tabs, tab, onTab, modifier, keys = TabKeys.ChooseBeside, dots = dots, onLongClick = { showFeedMenu(it, header) }) }

    Column(Modifier.padding(start = 16.dp, top = TITLE_OFFSET, end = 16.dp, bottom = if (isNarrow) 10.dp else 12.dp)) {
        BoxWithConstraints {
            val space = maxWidth
            val titleWidth = measureLabels(listOf(title), Otx.type.pageTitle).first() + 40.dp
            val markLabel = measureLabels(listOf(t("Subscriptions.Mark All as Seen")), Otx.type.label).first() + 50.dp
            if (isNarrow) Column {
                PageTitle(title, "subscriptions", Modifier) {
                    val hasControls = followsAnything && (tab == "feeds" || tab == "platforms")
                    if (hasControls) ViewControls(tab, header, status)
                    val controls = if (hasControls) 86.dp else 0.dp
                    MarkAllSeen(status, isCompact = titleWidth + controls + markLabel + 8.dp > space, onMarkSeen)
                }
                if (hasActions) Row(Modifier.padding(vertical = 8.dp).heightIn(min = 44.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    if (tab == "new") Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { if (followsAnything) ViewControls(tab, header, status, Modifier.weight(1f, fill = false)) }
                    else updated(Modifier.weight(1f))
                    refresh()
                }
                pageTabs(anchor)
            } else {
                val tabsWidth = headerTabsWidth(tabs)
                val besideTabs = space - titleWidth - tabsWidth - 40.dp
                // The same for each feed, so that switching feeds doesn't move the tabs.
                val isOneRow = besideTabs >= if (tabs.any { it.id == "feeds" || it.id == "platforms" }) WIDE_ACTIONS_WIDTH else ACTIONS_WIDTH
                val room = if (isOneRow) besideTabs else space - titleWidth - 20.dp
                val controlsWidth = (if (!followsAnything) 0.dp else if (tab == "new") SORT_WIDTH + 36.dp + ACTION_GAP * 2 else if (tab == "feeds" || tab == "platforms") FILTER_WIDTH + 36.dp + ACTION_GAP * 2 else 0.dp) +
                    (if (tab == "new") 0.dp else STATUS_WIDTH + ACTION_GAP) + 32.dp
                val markSeen = @Composable { MarkAllSeen(status, isCompact = controlsWidth + ACTION_GAP + markLabel > room, onMarkSeen) }
                val actions = @Composable { modifier: Modifier ->
                    Row(modifier, Arrangement.spacedBy(ACTION_GAP, Alignment.End), Alignment.CenterVertically) {
                        if (!isOneRow) markSeen()
                        if (tab != null && followsAnything) {
                            val isCompact = status.canMarkSeen && controlsWidth + ACTION_GAP + 36.dp > room
                            ViewControls(tab, header, status, Modifier.width(if (isCompact) COMPACT_SORT_WIDTH else SORT_WIDTH), showsSortName = !isCompact)
                        }
                        if (tab != "new") updated(Modifier.weight(1f, fill = false))
                        refresh()
                    }
                }
                if (isOneRow) {
                    Row(horizontalArrangement = Arrangement.spacedBy(ACTION_GAP), verticalAlignment = Alignment.CenterVertically) {
                        PageTitle(title, "subscriptions", Modifier.width(titleWidth + 8.dp))
                        pageTabs(anchor.width(tabsWidth))
                        markSeen()
                        actions(Modifier.weight(1f))
                    }
                } else Column(Modifier.padding(bottom = 4.dp), Arrangement.spacedBy(16.dp)) {
                    PageTitle(title, "subscriptions") { actions(Modifier.widthIn(max = room)) }
                    pageTabs(anchor)
                }
            }
        }
        if (status.sections.isNotEmpty() && status.section != null) {
            Spacer(Modifier.padding(top = if (isNarrow) 10.dp else 12.dp, bottom = 8.dp).fullBleed(16.dp).fillMaxWidth().height(lineWidth()).background(Otx.colors.token("primary-shadow-color", Otx.colors.divider)))
            HeaderTabs(status.sections, status.section, status.onSection, isInner = true, dots = dots, onLongClick = { showFeedMenu(it, header, section = tab) })
        }
        if (header != null && header.groups.size > 1 && !status.isOfOtherSites(tab)) {
            GroupBar(header.groups, header.groupId, header.pinnedGroupIds, SUBSCRIPTION_GROUPS, Modifier.padding(top = 10.dp))
        }
    }
}

/** Channels of other sites and RSS feeds are in no groups. */
private fun FeedStatus.isOfOtherSites(tab: String?) = tab == "feeds" || tab == "platforms" || section == "feeds" || section == "platforms"

private val SUBSCRIPTION_GROUPS = GroupActions(
    onSelect = { act("groups.select", GroupChoice("subscription", it)) },
    onEdit = { showGroupEditor(GroupInput("subscription", it)) },
    onPin = { id, pinned -> act("feeds.pinGroup", GroupPin(id, pinned)) },
)

/**
 * How the mixed feeds show, in which order, and what of them.
 *
 * @param showsSortName whether the field for the order says what it is
 */
@Composable
private fun ViewControls(tab: String, header: FeedsHeader?, status: FeedStatus, sort: Modifier = Modifier, showsSortName: Boolean = false) {
    val feed = when (tab) {
        "new" -> header?.newFeed
        "platforms" -> header?.platforms
        else -> null
    }
    if (feed != null) {
        val isTabbed = feed.view == "tabbed"
        Tight(36.dp) { FtIconButton(
            if (isTabbed) "layer-group" else "horizontal-tabs", t(if (isTabbed) "Subscriptions.Show Combined View" else "Subscriptions.Show Tabbed View"),
            { act("feeds.setView", FeedView(tab, if (isTabbed) "combined" else "tabbed")) }, size = 36.dp, iconSize = 24.dp, variant = if (isTabbed) IconButtonVariant.Primary else IconButtonVariant.Plain,
        ) }
    }
    if (tab == "feeds" || (tab == "new" && status.section == "feeds")) {
        Tight(36.dp) { FtIconButton("pen-to-square", t("Settings.Subscription Settings.Manage RSS Feeds"), ::openRssManager, size = 36.dp, iconSize = 24.dp) }
    }
    feed?.sortBy?.let { HeaderSelect(t("Global.Sort By"), it, { value -> act("feeds.sortNew", ChoiceInput(value)) }, sort, hasCaption = showsSortName) }
    val filter = feed?.filter ?: header?.rssFilter?.takeIf { tab == "feeds" }
    if (filter != null) FilterControl(t(if (tab == "feeds") "Subscriptions.RSS Feeds.Feed" else "Subscriptions.Platforms.Platform"), filter) { act("feeds.setFilter", FeedFilter(tab, it)) }
}

@Composable
private fun FilterControl(label: String, filter: Select, onSelect: (String) -> Unit) {
    if (Otx.window.isNarrow) ChoiceButton(label, filter, onSelect)
    else HeaderSelect(label, filter, onSelect, Modifier.width(FILTER_WIDTH))
}

internal fun openRssManager() = Effects.run(Effect.Settings("subscriptions", "rss-feeds"))

/** Leaves with what it marks, instead of waiting until that is saved. */
@Composable
private fun MarkAllSeen(status: FeedStatus, isCompact: Boolean, onClick: () -> Unit) = AnimatedVisibility(status.canMarkSeen, enter = EnterTransition.None, exit = fadeOut(tween(200))) {
    val label = t("Subscriptions.Mark All as Seen")
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(
        Color.Transparent, colors.primary.copy(alpha = 0.08f), colors.primary.copy(alpha = 0.12f), 18.dp * roundness, 12.dp * roundness,
        border = colors.border, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    val enabled = !status.isRefreshing
    Row(
        Modifier
            .alpha(if (enabled) 1f else 0.4f)
            .then(if (isCompact) Modifier.size(36.dp) else Modifier.height(36.dp))
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .padding(horizontal = if (isCompact) 0.dp else 12.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        Alignment.CenterVertically,
    ) {
        FtIcon("check-double", null, Modifier.size(18.dp), colors.primary)
        if (!isCompact) Text(label, color = colors.primary, maxLines = 1, style = Otx.type.label)
    }
}

/**
 * What a long press on the tab of a feed offers.
 *
 * @param section the tab whose own tabs [tab] is one of
 */
private fun showFeedMenu(tab: Tab, header: FeedsHeader?, section: String? = null) {
    // The kinds of one site's feed refresh together.
    val feed = if (section == "platforms") "platforms" else feedOf(tab.id)
    val isRefreshing = if (feed == "new") header?.refreshing == true || header?.tabs?.any(Tab::refreshing) == true else tab.refreshing || header?.tabs?.any { feedOf(it.id) == feed && it.refreshing } == true
    val reload = when (feed) {
        "videos" -> t("Context Menu.Reload Videos")
        "shorts" -> t("Context Menu.Reload Shorts")
        "live" -> t("Context Menu.Reload Live")
        "posts" -> t("Context Menu.Reload Posts")
        "platforms" -> t("Context Menu.Reload Platforms")
        "feeds" -> t("Context Menu.Reload RSS Feeds")
        else -> t("Context Menu.Reload All Feeds")
    }
    ShellOverlays.menu(
        tab.label,
        listOfNotNull(
            if (isRefreshing) MenuEntry(t("Context Menu.Cancel Refresh"), "xmark") { act("feeds.cancelRefresh", FeedInput(feed)) }
            else MenuEntry(reload, "arrows-rotate") { act("feeds.refresh", FeedInput(feed)) },
            MenuEntry(t("Subscriptions.Mark All as Seen"), "check") { act("feeds.markAllSeen", if (section == null) SeenInput(tab.id) else SeenInput(section, tab.id)) }.takeIf { tab.hasNew },
        ),
    )
}
