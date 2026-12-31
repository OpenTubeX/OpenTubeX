package org.opentubex.app.shell

import androidx.compose.runtime.staticCompositionLocalOf
import org.opentubex.app.items.ActiveTabNavigator

/** Starts the address of a file of this device, which no other device can open. See src/localFiles.js. */
const val LOCAL_FILE_PREFIX = "local:"

/**
 * A page, as the route string of the Vue app (`/watch/ID?timestamp=5`), because
 * saved tabs, synced tabs, notifications and widgets hold those.
 */
@JvmInline
value class Route(val fullPath: String) {
    val path get() = fullPath.substringBefore('?').substringBefore('#')
    val segments get() = path.split('/').filter(String::isNotEmpty).map(android.net.Uri::decode)
    val query: Map<String, String>
        get() = fullPath.substringAfter('?', "").substringBefore('#').split('&').filter(String::isNotEmpty)
            .associate { android.net.Uri.decode(it.substringBefore('=')) to android.net.Uri.decode(it.substringAfter('=', "").replace("+", " ")) }

    /** Whether the page plays a file of this device. */
    val isLocalFile get() = path == "/external-media" && query["url"]?.startsWith(LOCAL_FILE_PREFIX) == true

    /** The same page with another value for a query parameter, or without it. */
    fun with(name: String, value: String?): Route {
        // A search has a parameter for each of its features, all with the same name.
        val others = fullPath.substringAfter('?', "").substringBefore('#').split('&').filter { it.isNotEmpty() && android.net.Uri.decode(it.substringBefore('=')) != name }
        val pairs = if (value.isNullOrEmpty()) others else others + "${android.net.Uri.encode(name)}=${android.net.Uri.encode(value)}"
        return Route(path + if (pairs.isEmpty()) "" else pairs.joinToString("&", "?"))
    }

    companion object {
        /** [path] segments are encoded, empty query values are left out. */
        fun of(vararg path: String, query: Map<String, String?> = emptyMap()): Route {
            val pairs = query.filterValues { !it.isNullOrEmpty() }
                .map { (name, value) -> "${android.net.Uri.encode(name)}=${android.net.Uri.encode(value)}" }
            return Route(path.joinToString("/", prefix = "/", transform = android.net.Uri::encode) + if (pairs.isEmpty()) "" else pairs.joinToString("&", "?"))
        }
    }
}

/**
 * What a link already shows of the page it opens, which the page, its tab and
 * its confirmation show until the page has loaded.
 */
class PagePreview(val title: String? = null, val thumbnail: String? = null, val avatar: String? = null)

/** Moves through the pages of the tab it belongs to. */
interface Navigator {
    val current: Route
    /** What the user opens in the tab leaves no traces. */
    val isIncognito: Boolean get() = false
    fun open(route: Route)
    fun openInNewTab(route: Route, background: Boolean = true, incognito: Boolean = false)
    fun replace(route: Route)
    fun back()
    /** Any link, such as one of a description. The core decides whether the app opens it. */
    fun openLink(url: String)

    fun open(route: Route, preview: PagePreview) = open(route)
    fun openInNewTab(route: Route, preview: PagePreview, background: Boolean = true, incognito: Boolean = false) = openInNewTab(route, background, incognito)
    /** A finger went down on something that opens [route], so its video can start loading. */
    fun prefetch(route: Route) {}
}

/** The navigator of the page around, or of the tab that shows for what lies above the pages, such as panels over a fullscreen video. */
val LocalNavigator = staticCompositionLocalOf<Navigator> { ActiveTabNavigator }
