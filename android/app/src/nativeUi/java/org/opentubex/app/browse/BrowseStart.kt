package org.opentubex.app.browse

import org.opentubex.app.items.HostedSheet
import org.opentubex.app.shell.HostedOverlays
import org.opentubex.app.shell.pages.PageRegistry
import org.opentubex.app.shell.tabs.TabStore

/** Registers the pages of YouTube's content and the filters of searches. Runs once per process. */
internal fun startBrowse() {
    PageRegistry.register("/home") { HomePage(it) }
    PageRegistry.register("/subscriptions") { SubscriptionsPage(it) }
    PageRegistry.register("/trending") { TrendingPage(it) }
    PageRegistry.register("/popular") { PopularPage(it) }
    PageRegistry.register("/search/:query") { SearchPage(it) }
    PageRegistry.register("/channel/:id/:currentTab?") { ChannelPage(it) }
    PageRegistry.register("/hashtag/:hashtag") { HashtagPage(it) }
    PageRegistry.register("/post/:id") { PostPage(it) }
    HostedOverlays.register("searchFilters") { close -> HostedSheet { showSearchFilters(TabStore.active?.id.orEmpty(), close) } }
}
