package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.LastPage

/**
 * A list that the core holds. Its entries cross in parts: see [listItems].
 * While [hasMore], `list.more` loads the next page, also after [error].
 */
@Immutable
@Serializable
data class ListInfo(
    val id: String,
    val count: Int = 0,
    val hasMore: Boolean = false,
    val loadingMore: Boolean = false,
    val error: String? = null,
)

/** The most entries that cross at once. */
const val LIST_PAGE_SIZE = 100

@Immutable
@Serializable
data class ListPage(val list: String, val offset: Int = 0, val count: Int = 0, val items: List<ListItem> = emptyList())

@Serializable
data class ListPart(
    val list: String,
    val offset: Int = 0,
    val limit: Int = LIST_PAGE_SIZE,
    /** The tab whose page shows the list, null outside of pages */
    val tab: String? = null,
)

/** An entry of a list, which most actions are for. */
@Serializable
data class ItemTarget(
    val list: String,
    val key: String,
    /** Its tab leaves no traces. Lists that all tabs share, such as the feeds, do not know that. */
    val incognito: Boolean = false,
)

@Serializable
data class ListInput(val list: String)

/**
 * The entries on screen, which then load what other services know about them.
 *
 * @param incognito whether their tab leaves no traces, see [ItemTarget]
 */
@Serializable
data class VisibleItems(val list: String, val keys: List<String>, val incognito: Boolean)

/** A live part of a list, by the entry it starts with. */
fun listItems(list: String, offset: Int, tab: String?, isIncognito: () -> Boolean): Flow<ListPage> =
    Core.decode(LastPage.slice("list.items", Core.json.encodeToJsonElement(ListPart(list, offset, tab = tab)), isIncognito))

suspend fun loadMore(list: String): Unit = Core.call<ListInput, Unit?>("list.more", ListInput(list)).let {}

/** Names a page, which keeps its state in the core until it is closed. */
@Serializable
data class PageInput(val page: String)

@Serializable
data class PagesInput(val pages: List<String>)

@Immutable
@Serializable
data class Choice(
    val value: String,
    val label: String,
    val icon: String? = null,
    /** The address of an image shown instead of the icon. */
    val image: String? = null,
    val detail: String? = null,
    val size: String? = null,
    val route: String? = null,
)

@Immutable
@Serializable
data class Select(val value: String = "", val icon: String? = null, val options: List<Choice> = emptyList())

@Immutable
@Serializable
data class Tab(
    val id: String,
    val label: String,
    val icon: String? = null,
    val refreshing: Boolean = false,
    val hasNew: Boolean = false,
)

/** Why a page or list shows nothing. [action] is what its button does, such as `import`, `manage` or `turnOn`. */
@Immutable
@Serializable
data class EmptyState(val icon: String, val text: String, val description: String? = null, val action: String? = null)

/** A group of subscriptions or playlists. The one without an ID lists everything. */
@Immutable
@Serializable
data class GroupTab(val id: String? = null, val name: String, val icon: String? = null)

/** What a failed request of another site shows. */
@Immutable
@Serializable
data class PlatformError(
    val message: String,
    val icon: String? = null,
    val neutral: Boolean = false,
    /** Whether the user can pass the site's browser check, which retrying then opens. */
    val canVerify: Boolean = false,
    /** The label of the button that tries again, null without one. */
    val action: String? = null,
)
