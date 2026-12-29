package org.opentubex.app.shell.tabs

import org.opentubex.app.core.t
import org.opentubex.app.shell.Route

/** The titles of pages that always show the same one, as in src/internalRoutes.js. Saved and synced tabs hold them in English. */
private val FIXED_TITLES = mapOf(
    "/home" to "Home",
    "/subscriptions" to "Subscriptions",
    "/subscribedchannels" to "Channel List",
    "/trending" to "Trending",
    "/popular" to "Most Popular",
    "/userplaylists" to "Playlists",
    "/history" to "History",
    "/stats" to "Stats",
    "/notes" to "Notes",
    "/twitch" to "Twitch",
)

private val FIXED_TITLE_KEYS = mapOf(
    "/home" to "Home Page.Home",
    "/subscriptions" to "Subscriptions.Subscriptions",
    "/subscribedchannels" to "Channels.Title",
    "/trending" to "Trending.Trending",
    "/popular" to "Most Popular",
    "/userplaylists" to "Playlists",
    "/history" to "History.History",
    "/stats" to "Stats.Stats",
    "/notes" to "Timestamp Notes.Notes",
    "/twitch" to "Twitch Page.Twitch",
)

private val DERIVED_TITLE = Regex("^/(search|hashtag)/([^/]+)$")

/** The title a route's page will show when the route alone determines it, such as a search. */
fun routeDerivedTitle(path: String): String? {
    val (kind, encoded) = DERIVED_TITLE.find(path)?.destructured ?: return null
    val value = decodePath(encoded)?.trim()?.ifEmpty { null } ?: return null
    // The hashtag page decodes its parameter once more, since YouTube links
    // reach it encoded twice. Its pages only exist in lowercase.
    return if (kind == "hashtag") decodePath(value)?.let { "#${it.lowercase()}" } else value
}

/** Like JavaScript's decodeURIComponent, null for malformed text. */
internal fun decodePath(text: String): String? = runCatching { java.net.URLDecoder.decode(text.replace("+", "%2B"), "UTF-8") }.getOrNull()

/** The title a tab shows before its page sets one. */
fun defaultTabTitle(route: String): String {
    val path = Route(route).path
    return FIXED_TITLES[path] ?: routeDerivedTitle(path) ?: route
}

/** The page has shown no title yet, so the tab has its address in place of one, or the address that led to it. */
internal val Tab.isUntitled: Boolean get() = title.isEmpty() || title.startsWith("/")

/** The title in the interface's language where it is known, and the saved one otherwise. */
fun Tab.shownTitle(): String = shownTitle(entry.route, title)

fun HistoryEntry.shownTitle(): String = shownTitle(route, title)

private fun shownTitle(route: String, title: String): String =
    FIXED_TITLE_KEYS[Route(route).path]?.let { t(it) } ?: title.ifEmpty { route }

private const val LEGACY_APP_NAME = "OpenTubeX"

/** Released versions saved tab titles as window titles: with the app name appended, or the bare app name. */
fun normalizeLegacyTitle(title: String?): String =
    if (title == null || title == LEGACY_APP_NAME) "" else title.removeSuffix(" - $LEGACY_APP_NAME")
