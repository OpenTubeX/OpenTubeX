package org.opentubex.app.platforms

import org.opentubex.app.platforms.media.MediaPage
import org.opentubex.app.shell.pages.PageRegistry

/** Adds the pages of other sites to the app. Runs once per process, before the first page shows. */
fun startPlatforms() {
    PageRegistry.register("/external-channel") { PlatformChannelPage(it) }
    PageRegistry.register("/external-playlist") { PlatformPlaylistPage(it) }
    PageRegistry.register("/external-category") { PlatformCategoryPage(it) }
    PageRegistry.register("/twitch") { TwitchPage(it) }
    PageRegistry.register("/external-media") { MediaPage(it) }
}
