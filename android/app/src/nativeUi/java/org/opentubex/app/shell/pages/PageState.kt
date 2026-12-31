package org.opentubex.app.shell.pages

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.tabs.TabStore

/**
 * A page of a tab's history while its tab is loaded. It owns the page's view
 * models and lifecycle: resumed while the page shows, created while it is only
 * kept to return to, so that hidden pages do no work.
 */
@Stable
class PageState internal constructor(tabId: String, val key: String, route: Route) : ViewModelStoreOwner, LifecycleOwner {
    override val viewModelStore = ViewModelStore()
    private val registry = LifecycleRegistry(this)
    override val lifecycle: Lifecycle get() = registry

    /** Changes when its tab does, such as one that closes and reopens before the page has gone. */
    var tabId: String by mutableStateOf(tabId)
        internal set

    /** Changes when the page replaces its own route, such as for another tab or filter of it. */
    var route: Route by mutableStateOf(route)
        internal set

    /** The page is on screen, and not only drawn for a gesture that leads to it. */
    var isPresented: Boolean by mutableStateOf(false)
        internal set

    /** A control of the page has the focus of keys and remotes. */
    internal var hasFocus by mutableStateOf(false)
    /** One had it before, which gets it back when the page shows again. */
    internal var hadFocus = false

    val isIncognito: Boolean get() = TabStore.session?.tab(tabId)?.isIncognito == true

    /** What the page does when it is pulled down. Without this, the tab reloads. The indicator shows until it returns. */
    var onRefresh: (suspend () -> Unit)? by mutableStateOf(null)

    /** Whether the boxes to write in have text that the user has not sent yet. See [KeepDraft]. */
    internal val drafts = HashMap<String, () -> Boolean>()

    /**
     * Focuses the page's own search, which finds more than the text in view, for
     * Ctrl+F and the command palette. Pages without one get the find bar.
     */
    var onFind: (() -> Unit)? by mutableStateOf(null)

    /** Counts how often [onFind] asked for the search, whose field follows it. */
    internal var findRequests: Int by mutableIntStateOf(0)

    /** Counts what [requestRefresh] asked for, which the page's refresh indicator follows. */
    internal var refreshRequests: Int by mutableIntStateOf(0)
        private set

    /** Refreshes the page like pulling it down does, if it refreshes by itself. Returns whether it does. */
    fun requestRefresh(): Boolean {
        if (onRefresh == null) return false
        refreshRequests++
        return true
    }

    /** Set to false while something in the page needs the gesture, such as a Short that swipes replace. */
    var allowsPullToRefresh: Boolean by mutableStateOf(true)

    /** Shows the page before this one behind it, for pages that slide or shrink away by themselves. */
    var revealsPageBelow: Boolean by mutableStateOf(false)

    /** How much of the page is left, for pages that fade away while [revealsPageBelow]. Read while drawing. */
    var opacity: () -> Float = { 1f }

    /** How far a gesture has moved the page sideways. */
    var offset: () -> Float = { 0f }
        internal set

    val navigator: Navigator = PageNavigator(this)

    /** The title of the tab, once the page knows it. Pages with a fixed name need none. */
    fun setTitle(title: String) {
        TabStore.setTitle(tabId, key, title)
    }

    /** Shows the tab as loading while the page's main content loads. */
    fun setLoading(loading: Boolean) {
        TabStore.setLoading(tabId, key, loading)
    }

    internal fun moveTo(state: Lifecycle.State) {
        if (registry.currentState != Lifecycle.State.DESTROYED) registry.currentState = state
    }

    internal fun destroy() {
        // A page that never showed was not even created.
        if (registry.currentState != Lifecycle.State.INITIALIZED) registry.currentState = Lifecycle.State.DESTROYED
        viewModelStore.clear()
    }
}

/** The page that a composable belongs to, or null in the settings, which have lists of their own. */
val LocalPage = staticCompositionLocalOf<PageState?> { null }

/**
 * Keeps the tab loaded when memory runs short while the user has not sent what they wrote, also after the box has gone.
 *
 * @param key names the box. The latest one with the same name counts
 */
@Composable
internal fun KeepDraft(key: String, hasDraft: () -> Boolean) {
    // A panel beside a video in fullscreen is on no page itself, and belongs to the one below.
    val page = LocalPage.current ?: TabStore.active?.let { PageStates.get(it.id, it.entry) } ?: return
    SideEffect { page.drafts[key] = hasDraft }
}

private class PageNavigator(private val page: PageState) : Navigator {
    override val current: Route get() = page.route
    override val isIncognito: Boolean get() = page.isIncognito

    override fun open(route: Route) {
        TabStore.open(route.fullPath, tabId = page.tabId)
    }

    override fun open(route: Route, preview: PagePreview) {
        TabStore.open(route.fullPath, preview, tabId = page.tabId)
    }

    override fun openInNewTab(route: Route, background: Boolean, incognito: Boolean) = openInNewTab(route, PagePreview(), background, incognito)

    override fun openInNewTab(route: Route, preview: PagePreview, background: Boolean, incognito: Boolean) =
        ShellActions.openInNewTab(route, preview, background, incognito)

    override fun replace(route: Route) {
        TabStore.replace(page.tabId, route.fullPath, replacesPath = page.route.path)
    }

    override fun back() {
        TabStore.go(page.tabId, -1)
    }

    override fun openLink(url: String) = ShellActions.openLink(url, page.tabId)

    override fun prefetch(route: Route) = TabStore.prefetch(route.fullPath)
}
