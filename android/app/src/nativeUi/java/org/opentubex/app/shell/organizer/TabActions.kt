package org.opentubex.app.shell.organizer

import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.shell.BulkAction
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.RoutesInput
import org.opentubex.app.shell.SendTabInput
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.SyncDevice
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabLoad
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.shownTitle

private val Tab.isYouTube: Boolean get() = route.path.startsWith("/watch/") || route.path.startsWith("/channel/") || route.path.startsWith("/playlist/")

private fun canUnload(tab: Tab, count: Int) = count > 1 && tab.load == TabLoad.Loaded

/** What can be done with a tab, for the menu that holding it opens. */
internal fun tabMenu(tab: Tab, details: TabDetails?, devices: List<SyncDevice>?, onSelect: () -> Unit, onHistory: (() -> Unit)?): List<MenuEntry> {
    val tabs = TabStore.session?.tabs.orEmpty()
    val index = tabs.indexOfFirst { it.id == tab.id }
    // Pinned tabs only close by themselves.
    val before = tabs.take(index.coerceAtLeast(0)).filterNot(Tab::isPinned)
    val after = tabs.drop(index + 1).filterNot(Tab::isPinned)
    return buildList {
        add(MenuEntry(t("Context Menu.Select Tab"), "check", onSelect = onSelect))
        if (details?.hasLink == true) {
            add(MenuEntry(if (tab.isYouTube) t("Context Menu.Copy YouTube Link") else t("Context Menu.Copy Link"), if (tab.isYouTube) "fab:youtube" else "link") { copyLinks(listOf(tab)) })
        }
        if (devices != null && details?.playsVideo == true) add(
            MenuEntry(
                t("Settings.Sync Settings.Open On Device"), "devices",
                enabled = devices.isNotEmpty(),
                submenu = devices.map { device -> MenuEntry(device.name, device.icon) { Core.launch("shell.sendTab", SendTabInput(tab.id, device.id)) } },
            ),
        )
        add(MenuEntry(if (tab.isPinned) t("Context Menu.Unpin Tab") else t("Context Menu.Pin Tab"), if (tab.isPinned) "thumbtack-slash" else "thumbtack") { TabStore.setPinned(tab.id, !tab.isPinned) })
        add(MenuEntry(t("Context Menu.Duplicate Tab"), "clone") {
            TabStore.duplicate(tab.id)
            Organizer.close()
        })
        add(MenuEntry(t("Context Menu.Reload Tab"), "arrows-rotate") { TabStore.reload(tab.id) })
        if (onHistory != null && tab.history.size > 1) add(MenuEntry(t("Tab Organizer.Tab History"), "clock-rotate-left", onSelect = onHistory))
        add(
            if (tab.isUnloaded) MenuEntry(t("Context Menu.Load Tab"), "download") { TabStore.load(tab.id) }
            else MenuEntry(t("Context Menu.Unload Tab"), "right-from-bracket", enabled = canUnload(tab, tabs.size)) { TabStore.unload(tab.id) },
        )
        add(
            MenuEntry(
                t("Context Menu.Close Tabs"), "rectangle-xmark",
                submenu = listOf(
                    MenuEntry(t("Context Menu.Close Tabs Before"), "arrow-left", enabled = before.isNotEmpty()) { closeTabs(before) },
                    MenuEntry(t("Context Menu.Close Tabs After"), "arrow-right", enabled = after.isNotEmpty()) { closeTabs(after) },
                    MenuEntry(t("Context Menu.Close Other Tabs"), "xmark", enabled = before.isNotEmpty() || after.isNotEmpty()) { closeTabs(before + after) },
                ),
            ),
        )
        add(MenuEntry(t("Close Tab"), "xmark", destructive = true) { ShellActions.closeTab(tab) })
    }
}

internal fun closeTabs(tabs: List<Tab>, onClosed: () -> Unit = {}) {
    if (tabs.isEmpty()) return
    ShellActions.confirmBulk(BulkAction.Close, tabs.size) {
        // In their order, which is also that of the recently closed tabs.
        val ids = tabs.mapTo(LinkedHashSet(), Tab::id)
        // A landing tab stays, so that every chosen tab can be reopened.
        if (TabStore.session?.tabs?.all { it.id in ids } == true) TabStore.create()
        for (id in ids) TabStore.close(id)
        onClosed()
    }
}

private fun copyLinks(tabs: List<Tab>) = Core.launch("shell.copyTabLinks", RoutesInput(tabs.map { it.entry.route }))

/** An action on the chosen tabs, or null when none of them needs it. */
internal class SelectionAction(val label: String, val shortLabel: String, val icon: String, val run: () -> Unit)

/** The most used actions first. The bar shows as many as fit, and its menu the rest. */
internal fun selectionActions(selected: List<Tab>, details: Map<String, TabDetails>, onDone: () -> Unit): Pair<List<SelectionAction>, List<MenuEntry>> {
    val count = TabStore.session?.tabs?.size ?: 0
    val unloadable = selected.filter { canUnload(it, count) }
    val unloaded = selected.filter(Tab::isUnloaded)
    val main = buildList {
        if (selected.any { !it.isPinned }) add(SelectionAction(t("Context Menu.Pin Tabs"), t("Tab Organizer.Pin"), "thumbtack") { selected.forEach { TabStore.setPinned(it.id, true) } })
        if (selected.any(Tab::isPinned)) add(SelectionAction(t("Context Menu.Unpin Tabs"), t("Tab Organizer.Unpin"), "thumbtack-slash") { selected.forEach { TabStore.setPinned(it.id, false) } })
        if (unloaded.isNotEmpty()) add(SelectionAction(t("Context Menu.Load Tabs"), t("Tab Organizer.Load"), "download") {
            ShellActions.confirmBulk(BulkAction.Load, unloaded.size) { unloaded.forEach { TabStore.load(it.id) } }
        })
        if (unloadable.isNotEmpty()) add(SelectionAction(t("Context Menu.Unload Tabs"), t("Tab Organizer.Unload"), "right-from-bracket") {
            ShellActions.confirmBulk(BulkAction.Unload, unloadable.size) { unloadTabs(selected, unloadable) }
        })
        add(SelectionAction(t("Context Menu.Reload Tabs"), t("Tab Organizer.Reload"), "arrows-rotate") { selected.forEach { TabStore.reload(it.id) } })
    }
    val more = buildList {
        add(MenuEntry(if (selected.size == 1) t("Context Menu.Duplicate Tab") else tCount("Context Menu.Duplicate Multiple Tabs", selected.size.toLong()), "clone") {
            // Copies open in the background, so the selection stays in view.
            selected.forEach { TabStore.duplicate(it.id, makeActive = false) }
            onDone()
        })
        if (selected.isNotEmpty() && selected.all { details[it.id]?.hasLink == true }) {
            val isYouTube = selected.all(Tab::isYouTube)
            val ending = if (selected.size == 1) "Link" else "Links"
            add(MenuEntry(if (isYouTube) t("Context Menu.Copy YouTube $ending") else t("Context Menu.Copy $ending"), if (isYouTube) "fab:youtube" else "link") { copyLinks(selected) })
        }
    }
    return main to more
}

private fun unloadTabs(selected: List<Tab>, unloadable: List<Tab>) {
    val ids = selected.mapTo(HashSet(), Tab::id)
    val session = TabStore.session ?: return
    // The shown tab needs another one to go to that stays loaded.
    val isReady = when {
        session.tabs.all { it.id in ids } -> TabStore.create() != null
        session.activeTabId !in ids -> true
        else -> TabStore.replacement(session.activeTabId, ids)?.let { TabStore.activate(it) } ?: false
    }
    if (!isReady) {
        ShellOverlays.toast(t("Context Menu.Unload Tabs Failed"), "circle-exclamation")
        return
    }
    unloadable.forEach { TabStore.unload(it.id) }
}

/** The tab as TalkBack reads it. */
internal fun Tab.description(): String = listOfNotNull(
    shownTitle(),
    t("Tab Organizer.Pinned").takeIf { isPinned },
    t("Incognito Tab").takeIf { isIncognito },
    t("Tab Organizer.Playing").takeIf { isPlaying },
    when {
        !isUnloaded -> null
        automaticallyUnloaded -> t("Automatically unloaded to free memory")
        else -> t("Tab Organizer.Unloaded")
    },
).joinToString(", ")
