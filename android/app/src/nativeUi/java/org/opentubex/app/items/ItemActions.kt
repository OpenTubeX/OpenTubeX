package org.opentubex.app.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.geometry.Rect
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.items.sheets.showChapters
import org.opentubex.app.items.sheets.showCollaborators
import org.opentubex.app.items.sheets.showStreamTogether
import org.opentubex.app.model.Effect
import org.opentubex.app.model.ItemTarget
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.Menu
import org.opentubex.app.model.MenuAction
import org.opentubex.app.model.RunMenu
import org.opentubex.app.model.SwipeAction
import org.opentubex.app.model.SwipeInput
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.keys.MouseMenu
import org.opentubex.app.shell.overlays.ShellOverlays

/** How many small buttons a menu for a mouse has, or none */
private const val FLOATING_MENU_BUTTONS = 4

/** A channel, for the menu that its name opens. */
@Serializable
data class ChannelTarget(val id: String, val name: String, val thumbnail: String? = null, val platform: String? = null, val url: String? = null)

/**
 * What a link leads to.
 *
 * @param url an address, or the route of a page
 * @param isTitle the text names the page that the link leads to
 * @param isTime it leads to a time of the video on the page
 */
@Serializable
internal class LinkTarget(val url: String, val text: String, val isTitle: Boolean = false, val avatar: String? = null, val isTime: Boolean = false)

/** A page of the app by its title. */
internal fun pageLink(route: String, title: String, avatar: String? = null) = LinkTarget(route, title, isTitle = true, avatar)

/** A row below the search field. [text] is what it shows instead of the [query], such as the title of a link. */
@Serializable
internal class SearchTarget(val query: String, val tabId: String, val entryId: String? = null, val text: String? = null)

/** Entries that only have the menu of the page that they lead to. */
private val LINK_TYPES = setOf("hashtag", "category")

@Serializable
private class VideoId(val videoId: String)

/**
 * What cards do when they are tapped, held or swiped. The core decides what
 * applies to an entry and does it, and [Effects] finishes the rest.
 *
 * @param onPick before an entry of a menu runs
 */
@Stable
class ItemActions internal constructor(val navigator: Navigator, private val scope: CoroutineScope, private val onPick: () -> Unit = {}) {
    private var isOpeningMenu = false

    fun run(effect: Effect?) = Effects.run(effect, navigator)

    /** Opens the page of an entry. */
    fun open(item: ListItem, list: String? = null) {
        val route = item.route ?: return
        // Also without a dot, which the New feed leaves out. The pages of videos and posts mark those themselves.
        if (item.type == "media" && list != null) act("item.opened", ItemTarget(list, item.key, navigator.isIncognito))
        navigator.open(Route(route), PagePreview(item.tabTitle ?: item.title, item.thumbnail, item.channel?.avatars?.firstOrNull()))
    }

    /** The finger went down on it, so its page can start loading. */
    fun prefetch(item: ListItem) {
        val route = item.route ?: return
        if (item.type == "video" || item.type == "short") navigator.prefetch(Route(route))
    }

    /** Opens the channel of an entry, or the list of its channels when it has several. */
    fun openChannel(item: ListItem) {
        val channel = item.channel ?: return
        val together = item.streamTogether
        when {
            together != null && together.channels.isNotEmpty() -> showStreamTogether(together, navigator)
            channel.collaboration -> showCollaborators(item.id, navigator)
            channel.route != null -> navigator.open(Route(channel.route), PagePreview(channel.name, avatar = channel.avatars.firstOrNull()))
        }
    }

    fun openRoute(route: String, title: String? = null, avatar: String? = null) = navigator.open(Route(route), PagePreview(title, avatar = avatar))

    /** Opens the page of the app that a link leads to. */
    internal fun openLink(link: LinkTarget) = openRoute(link.url, link.text.takeIf { link.isTitle }, link.avatar)

    /** What holding an entry does, null for one that leads nowhere. In no list, it has the menu of its page. */
    fun menuOf(item: ListItem, target: ItemTarget?): (() -> Unit)? {
        if (target != null && item.type !in LINK_TYPES) return { openMenu(target) }
        val route = item.route ?: return null
        return { openLinkMenu(pageLink(route, item.tabTitle ?: item.title, item.channel?.avatars?.firstOrNull())) }
    }

    /** The menu of a list entry. */
    fun openMenu(target: ItemTarget) = showMenu("menu.open", Core.json.encodeToJsonElement(ItemTarget.serializer(), target.copy(incognito = navigator.isIncognito)))

    /** The menu of a link. */
    internal fun openLinkMenu(link: LinkTarget) = showMenu("menu.link", Core.json.encodeToJsonElement(LinkTarget.serializer(), link))

    /** The menu of the page that a search opens. */
    internal fun openSearchMenu(search: SearchTarget) = showMenu("menu.search", Core.json.encodeToJsonElement(SearchTarget.serializer(), search))

    fun openChannelMenu(channel: ChannelTarget) = showMenu("menu.channel", Core.json.encodeToJsonElement(ChannelTarget.serializer(), channel))

    /** The menu that the name of an entry's channel opens. */
    fun openChannelMenu(item: ListItem) {
        val channel = item.channel ?: return
        // Of several channels the list opens instead.
        val route = channel.route ?: return
        // Pages of feeds are no channels.
        if (channel.id == null) openLinkMenu(pageLink(route, channel.name, channel.avatars.firstOrNull()))
        else openChannelMenu(ChannelTarget(channel.id, channel.name, channel.avatars.firstOrNull(), channel.platform?.id?.takeIf { it != "youtube" }))
    }

    private fun showMenu(method: String, input: JsonElement) {
        // The core takes a moment, in which a second press must not open a second menu.
        if (isOpeningMenu) return
        isOpeningMenu = true
        // Links have a sheet for a mouse as well, see handleMobileLinkContextMenu of src/renderer/App.vue.
        val anchor = MouseMenu.anchor.takeIf { method == "menu.open" }
        scope.launch {
            try {
                show(Core.json.decodeFromJsonElement(Menu.serializer(), Core.callRaw(method, input).also { if (it.isMissing()) return@launch }), anchor)
            } catch (error: CoreException) {
                Effects.report(error)
            } finally {
                isOpeningMenu = false
            }
        }
    }

    /**
     * Shows any menu of the core, such as that of a page's More button.
     *
     * @param anchor where a mouse or keyboard opened it, null for a sheet
     */
    fun show(menu: Menu, anchor: Rect? = null) {
        val entries = if (anchor == null) entriesOf(menu) else floatingEntriesOf(menu)
        val title = menu.title.ifEmpty { null }
        if (entries.isEmpty()) return
        if (anchor == null) ShellOverlays.menu(title, entries) else ShellOverlays.openFloatingMenu(title, entries, anchor)
    }

    /** Its small buttons fill a row only when there are four. The actions of the thumbnail are only in the sheet, see useCardContextMenu.js. */
    private fun floatingEntriesOf(menu: Menu): List<MenuEntry> {
        val buttons = menu.items.filter { it.quick }.takeIf { it.size == FLOATING_MENU_BUTTONS }.orEmpty()
        return buttons.map { entry(menu.id, it, quickGroup = 1) } + rows(menu.id, menu.items - buttons.toSet())
    }

    /** The entries of a menu, for pages that show some of them as buttons. */
    fun entriesOf(menu: Menu): List<MenuEntry> {
        val shortcuts = menu.items.filter { it.quick && !it.separator }.map { entry(menu.id, it, quickGroup = 1) }
        val actions = menu.actions.filterNot(MenuAction::separator)
        val labels = actions.mapTo(HashSet(), MenuAction::label)
        return shortcuts + actions.map { entry(menu.id, it, quickGroup = 2) } + rows(menu.id, menu.items.filterNot { it.quick || it.label in labels })
    }

    /** Runs an entry of a menu that the core built. */
    fun run(menu: String, action: MenuAction) {
        onPick()
        Effects.call("menu.run", RunMenu(menu, action.id), navigator)
    }

    private fun rows(menu: String, items: List<MenuAction>): List<MenuEntry> {
        var startsGroup = false
        return items.mapNotNull { item ->
            if (item.separator) {
                startsGroup = true
                null
            } else {
                entry(menu, item, startsGroup = startsGroup).also { startsGroup = false }
            }
        }
    }

    private fun entry(menu: String, action: MenuAction, quickGroup: Int = 0, startsGroup: Boolean = false) = MenuEntry(
        label = action.label,
        icon = action.icon?.takeUnless { it.startsWith("image:") }?.let(::registryName),
        image = action.icon?.takeIf { it.startsWith("image:") }?.removePrefix("image:"),
        destructive = action.destructive,
        enabled = !action.disabled,
        checked = if (action.isToggle) action.checked else null,
        submenu = action.submenu.takeIf { it.isNotEmpty() }?.let { rows(menu, it) },
        quickAction = quickGroup > 0,
        quickGroup = quickGroup,
        shortLabel = action.shortLabel,
        startsFocused = action.focus,
        startsGroup = startsGroup,
        runsItself = action.runs,
        onSelect = { run(menu, action) },
    )

    /** What a swipe over an entry does by the settings, null when nothing. [direction] is `left` or `right`. */
    suspend fun swipeAction(target: ItemTarget, direction: String): SwipeAction? = try {
        Core.call<SwipeInput, SwipeAction?>("menu.swipe", SwipeInput(target.list, target.key, direction))
    } catch (error: CoreException) {
        null
    }

    /** Marks a new entry as seen, or switches whether a video counts as watched. */
    fun mark(target: ItemTarget) = act("item.mark", target)

    /** Uncovers an entry that a block list matches, until the app closes. */
    fun reveal(target: ItemTarget) = act("item.reveal", target)

    /** Shows the creator's title and thumbnail instead of DeArrow's, or the other way round. */
    fun toggleDeArrow(videoId: String) = act("item.toggleDeArrow", VideoId(videoId))

    fun openChapters(item: ListItem) = showChapters(item, navigator)
}

/**
 * The actions of the cards on this page, or of the tab on screen for sheets and panels outside of pages.
 *
 * @param onPick before an entry of a menu runs, such as to close the sheet that what it opens would stay behind
 */
@Composable
fun rememberItemActions(navigator: Navigator = LocalNavigator.current, onPick: () -> Unit = {}): ItemActions {
    val scope = rememberCoroutineScope()
    val pick by rememberUpdatedState(onPick)
    return remember(navigator, scope) { ItemActions(navigator, scope) { pick() } }
}
