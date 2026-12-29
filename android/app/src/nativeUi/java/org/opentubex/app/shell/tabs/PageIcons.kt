package org.opentubex.app.shell.tabs

import org.opentubex.app.shell.Route

private val PAGE_ICONS = mapOf(
    "home" to "house",
    "" to "subscriptions",
    "subscriptions" to "subscriptions",
    "subscribedchannels" to "user-check",
    "trending" to "fire",
    "popular" to "users",
    "userplaylists" to "far:bookmark",
    "playlist" to "far:bookmark",
    "history" to "clock-rotate-left",
    "stats" to "chart-line",
    "notes" to "note-sticky",
    "search" to "magnifying-glass",
    "channel" to "circle-user",
    "external-channel" to "circle-user",
    "external-playlist" to "far:bookmark",
    "external-category" to "gamepad",
    "external-media" to "globe",
    "twitch" to "fab:twitch",
    "hashtag" to "hashtag",
    "post" to "comment",
    "watch" to "clapperboard",
)

/** The icon that stands for a page, as in src/renderer/tabs/tabPageIcon.js. The core knows the ones of other sites. */
fun pageIcon(route: String): String? = PAGE_ICONS[Route(route).path.trimStart('/').substringBefore('/')]
