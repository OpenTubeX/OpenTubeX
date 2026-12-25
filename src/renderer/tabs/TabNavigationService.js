import { computed, nextTick } from 'vue'
import { START_LOCATION } from 'vue-router'

import { translateWindowTitle } from '../helpers/strings'
import { getRouteDerivedTitle } from '../../internalRoutes.js'
import { isAppHidden } from '../helpers/appVisibility'
import { getClickedLink, getLinkTabAvatar, getLinkTabTitle } from '../helpers/linkTabDetails'
import { holdPageGesture } from '../helpers/pageGestures'
import {
  cancelPendingViewTransition,
  getViewTransitionRequestId,
  hasPendingViewTransition,
  loadMorphDestination,
  runPendingViewTransition,
  takePendingViewTransition
} from '../helpers/viewTransitions'
import { cloneRoute, normalizeRoute } from './routes'
import { rememberOpenedTabAvatar } from './openedTabAvatars'
import { tabLifecycleService } from './TabLifecycleService'
import { tabMediaCoordinator } from './TabMediaCoordinator'
import { tabRuntimeRegistry } from './TabRuntimeRegistry'

const TAB_ROUTE_LOADING_MIN_MS = 450
const TAB_ROUTE_LOADING_SOURCE = 'route'
const TAB_VIEW_TRANSITION_MAX_AGE_MS = 10_000
const MAX_LOGICAL_HISTORY_ENTRIES = 100
// Long enough for a frame from a busy renderer to paint the new page first.
const NAVIGATION_FRAME_TIMEOUT_MS = 1000
// How long a restored scroll offset waits for a slowly rendering page to grow.
const PENDING_SCROLL_RESTORE_MAX_MS = 10_000
// Input that scrolls the page or moves focus ends a pending scroll restore.
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown']

/**
 * Whether the page reached a restored offset. Scrolling clamps it to the
 * page's current scroll range, and fractional UI scales round it.
 * @param {{ left: number, top: number }} scroll
 */
function isScrollRestored(scroll) {
  // window.scrollY/X are always >= 0, so a top-left origin target is already
  // satisfied without forcing a synchronous layout read on startup/navigation.
  if (scroll.top <= 0 && scroll.left <= 0) return true
  return window.scrollY > scroll.top - 1 && window.scrollX > scroll.left - 1
}

let service = null

/**
 * @param {import('vue-router').Router} router
 * @param {object} store
 * @param {{ preloadRoute?: (route: import('vue-router').RouteLocationResolved) => Promise<unknown> }} [options]
 */
export function initializeTabNavigationService(router, store, options) {
  service = new TabNavigationService(router, store, options)
  return service
}

export function getTabNavigationService() {
  if (!service) {
    throw new Error('Tab navigation service has not been initialized')
  }
  return service
}

export class TabNavigationService {
  constructor(router, store, { preloadRoute = () => Promise.resolve() } = {}) {
    this.router = router
    this.store = store
    this.preloadRoute = preloadRoute
    this.latestTransitionRequestId = 0
    this.transitionQueue = Promise.resolve()
    this.pendingPresentation = null
    this.routeProjection = null
    this.staleTransitionResolvers = new Map()
    this.loadingSourcesByTabId = new Map()
    this.navigationQueuesByTabId = new Map()
    this.routeLoadingStateByTabId = new Map()
    this.beforeEachHooksByTabId = new Map()
    this.afterEachHooksByTabId = new Map()
    /** @type {{ tabId: string, scroll: { left: number, top: number }, cancel: () => void } | null} */
    this.pendingScrollRestore = null
  }

  requestPresentation(tabId, revision) {
    if (!tabId || !Number.isInteger(revision)) {
      return Promise.resolve(false)
    }

    if (
      this.pendingPresentation?.tabId === tabId &&
      this.pendingPresentation.revision === revision
    ) {
      // Reusing the in-flight presentation keeps a duplicate request from
      // cancelling its morph, but it must not swallow the request either: the
      // one in flight can still give up (it starts before the tab has mounted,
      // so a mount failure resolves it as unmounted), and the duplicate is
      // usually the mount-ready retry that has to finish the job. Only then
      // does a fresh request go out, otherwise the tab stays hidden and its
      // route is never projected.
      return this.pendingPresentation.promise.then(presented => {
        if (presented || this.store.getters.getPresentedTabId === tabId) {
          return presented
        }
        // Another tab may have been selected while we waited. Retrying then
        // would present the old one and make the newer request stale.
        if (this.isTransitionStale(tabId, revision, this.latestTransitionRequestId)) {
          return false
        }
        return this.requestPresentation(tabId, revision)
      })
    }

    const requestId = ++this.latestTransitionRequestId
    for (const [olderRequestId, resolve] of this.staleTransitionResolvers) {
      if (olderRequestId < requestId) {
        this.staleTransitionResolvers.delete(olderRequestId)
        resolve(false)
      }
    }

    this.transitionQueue = this.transitionQueue
      .catch(error => console.error('Logical tab transition failed:', error))
      .then(() => this.presentTab(tabId, revision, requestId))

    const promise = this.transitionQueue
    this.pendingPresentation = { tabId, revision, promise }
    const clearPendingPresentation = () => {
      if (this.pendingPresentation?.promise === promise) {
        this.pendingPresentation = null
      }
    }
    promise.then(clearPendingPresentation, clearPendingPresentation)

    return promise
  }

  async presentTab(tabId, revision, requestId) {
    if (this.isTransitionStale(tabId, revision, requestId)) {
      return false
    }

    this.store.commit('setTabTransition', { revision, tabId })
    let targetTab = this.store.getters.getTabById(tabId)
    if (!targetTab) {
      return false
    }

    // The locale can change while a tab is in the background
    const resolvedTargetRoute = this.resolve(targetTab.route)
    const staticTitle = hasStaticTitle(resolvedTargetRoute)
      ? translateWindowTitle(resolvedTargetRoute.meta.title)
      : null
    if (staticTitle !== null) {
      this.setTitle(tabId, staticTitle)
    }

    if (targetTab.loadState === 'mounting') {
      const mounted = await Promise.race([
        tabRuntimeRegistry.waitForMount(tabId, targetTab.mountRevision),
        new Promise(resolve => this.staleTransitionResolvers.set(requestId, resolve))
      ])
      this.staleTransitionResolvers.delete(requestId)

      if (!mounted || this.isTransitionStale(tabId, revision, requestId)) {
        return false
      }
    }

    const outgoingTabId = this.store.getters.getPresentedTabId
    if (outgoingTabId && outgoingTabId !== tabId) {
      this.saveScroll(outgoingTabId)
    }

    // Pause background refreshes and feed publishing while switching tabs so
    // the outgoing/incoming tab presentation and first paint never stall.
    const releasePageGesture = outgoingTabId && outgoingTabId !== tabId
      ? holdPageGesture()
      : null

    try {
      // The tab's route can change while we await mounting (a same-tab navigation
      // keeps activeTabId/selectionRevision, so isTransitionStale won't catch it).
      // Re-read the snapshot so projectRoute projects the current route rather than
      // the one captured before waiting.
      const refreshedTargetTab = this.store.getters.getTabById(tabId)
      if (!refreshedTargetTab) {
        return false
      }
      targetTab = refreshedTargetTab

      if (
        targetTab.route.path.startsWith('/watch/') &&
        hasPendingViewTransition(TAB_VIEW_TRANSITION_MAX_AGE_MS)
      ) {
        await waitForTabElement(tabId, '.videoPlayer')
        if (this.isTransitionStale(tabId, revision, requestId)) {
          takePendingViewTransition(TAB_VIEW_TRANSITION_MAX_AGE_MS).cancel()
          return false
        }
      }

      // Mount readiness can enqueue a duplicate presentation request. Consume
      // the morph only after that race has settled so the latest request can use
      // it instead of the stale one cancelling it.
      const runTransition = takePendingViewTransition(TAB_VIEW_TRANSITION_MAX_AGE_MS)
      try {
        await this.projectRoute(targetTab.route, { tabPresentation: outgoingTabId !== tabId })
        if (this.isTransitionStale(tabId, revision, requestId)) {
          return false
        }

        if (outgoingTabId && outgoingTabId !== tabId) {
          await tabLifecycleService.run(outgoingTabId, 'deactivate', { toTabId: tabId })
        }

        if (this.isTransitionStale(tabId, revision, requestId)) {
          return false
        }

        await runTransition(async () => {
          this.store.commit('setPresentedTab', tabId)
          tabMediaCoordinator.setPresented(tabId)
          this.projectTitle(tabId)
          await nextTick()
          // Restore before painting the revealed tab so a new scroll cannot be overwritten.
          this.restoreScroll(tabId)
        })
        await nextAnimationFrame()

        await tabLifecycleService.run(tabId, 'activate', { fromTabId: outgoingTabId })
        if (this.isTransitionStale(tabId, revision, requestId)) {
          return false
        }

        window.ftElectron?.tabs?.presented?.(tabId, revision)
        return true
      } finally {
        runTransition.cancel()
      }
    } finally {
      releasePageGesture?.()
    }
  }

  isTransitionStale(tabId, revision, requestId) {
    return requestId !== this.latestTransitionRequestId ||
      revision !== this.store.state.tabs.selectionRevision ||
      tabId !== this.store.state.tabs.activeTabId
  }

  getPresentedTabId() {
    return this.store.getters.getPresentedTabId ?? this.store.getters.getActiveTabId
  }

  async push(tabId, location) {
    return await this.navigate(tabId, location, 'push')
  }

  /**
   * @param {any} location
   * @param {string | null} [sourceTabId] the tab that opens the location instead of the
   *   presented one, such as the one it was requested in. A closed one opens nothing.
   */
  async pushPresented(location, sourceTabId = null) {
    const tabId = sourceTabId ?? this.getPresentedTabId()
    if (tabId) {
      return await this.push(tabId, location)
    }
  }

  async replace(tabId, location) {
    return await this.navigate(tabId, location, 'replace')
  }

  prepareReload(tabId, location) {
    const tab = this.store.getters.getTabById(tabId)
    if (!tab) {
      return
    }

    const route = serializeResolvedRoute(this.resolve(location, this.resolve(tab.route)))
    this.saveScroll(tabId)
    this.store.commit('prepareTabReloadRoute', { tabId, route })
    this.publishRoute(tabId, route)
  }

  async go(tabId, offset) {
    const tab = this.store.getters.getTabById(tabId)
    if (!tab || !Number.isInteger(offset) || offset === 0) {
      return
    }

    const historyIndex = tab.historyIndex + offset
    if (historyIndex < 0 || historyIndex >= tab.history.length) {
      return
    }

    this.saveScroll(tabId)
    const targetEntry = tab.history[historyIndex]
    // Pass the offset, not a snapshot: an earlier queued push/replace may change
    // the live history before this navigation runs, so _performNavigate re-derives
    // the target from the live history inside the queue.
    await this.navigate(tabId, targetEntry.route, 'history', { offset })
  }

  back(tabId) {
    return this.go(tabId, -1)
  }

  forward(tabId) {
    return this.go(tabId, 1)
  }

  async navigate(tabId, location, mode, historyState = null) {
    // Serialise navigations per tab so concurrent callers (e.g. a component
    // mounting and a lifecycle hook both pushing) don't read the same history
    // snapshot and clobber each other's setTabNavigation commit.
    const previous = this.navigationQueuesByTabId.get(tabId) ?? Promise.resolve()
    // A click requests its thumbnail morph right before navigating the tab it
    // was in. Navigations of other tabs must not cancel that request.
    const morphRequestId = tabId === this.getPresentedTabId() ? getViewTransitionRequestId() : null
    const run = previous
      .catch(() => {})
      .then(() => this._performNavigate(tabId, location, mode, historyState, morphRequestId))
    this.navigationQueuesByTabId.set(tabId, run)

    try {
      return await run
    } finally {
      if (this.navigationQueuesByTabId.get(tabId) === run) {
        this.navigationQueuesByTabId.delete(tabId)
      }
    }
  }

  async _performNavigate(tabId, location, mode, historyState = null, morphRequestId = null) {
    const tab = this.store.getters.getTabById(tabId)
    if (!tab) {
      return
    }

    // Re-derive history navigation from the live tab inside the queue: the
    // snapshot go() captured may be stale if an earlier queued push/replace
    // already changed the history and index.
    let historyTargetIndex
    if (mode === 'history') {
      historyTargetIndex = tab.historyIndex + historyState.offset
      if (historyTargetIndex < 0 || historyTargetIndex >= tab.history.length) {
        return
      }
      location = tab.history[historyTargetIndex].route
    }

    const from = this.resolve(tab.route)
    // A page that replaces itself after an earlier queued navigation, such as
    // Back, left it must not overwrite the page that took its place.
    const replacesPath = location?.state?.replacesPath
    if (mode === 'replace' && typeof replacesPath === 'string' && from.path !== replacesPath) {
      cancelPendingViewTransition(morphRequestId)
      return
    }
    const to = this.resolve(location, from)
    const route = serializeResolvedRoute(to)
    const initialTitle = typeof location?.state?.tabTitle === 'string'
      ? location.state.tabTitle
      : null
    // Persisted main-process routes and Vue Router encode query strings
    // differently. Compare resolved routes so reopening the same URL does not
    // clear its title without triggering a new content load.
    const sameRoute = route.fullPath === from.fullPath
    const componentChanged = getDeepestRouteComponent(from) !== getDeepestRouteComponent(to)
    // A page that replaces its own route, for example to switch its tab or
    // filter, stays open. It keeps its title and shows its own loading state.
    // Another video replacing a Watch page, such as the next Short in a feed,
    // is a new page in the same history entry.
    const updatesPage = mode === 'replace' && !componentChanged &&
      !(to.path !== from.path && to.path.startsWith('/watch/'))
    const resetsTitle = !sameRoute && !updatesPage
    const preserveScroll = location?.state?.preserveScroll === true
    const titlePending = initialTitle === null && route.path.startsWith('/watch/')
    const discardCurrentEntry = !sameRoute && isUnresolvedWatchEntry(tab, from)

    if (mode === 'push' && sameRoute) {
      // The click's thumbnail morph would otherwise attach to a later tab switch.
      cancelPendingViewTransition(morphRequestId)
      return
    }

    // Start loading the Watch chunk and video streams the instant navigation
    // begins, overlapping them with beforeNavigate hooks, view transitions,
    // route projection, and outgoing player teardown.
    const watchMatch = /^\/watch\/([\w-]{11})$/.exec(route.path)
    if (watchMatch) {
      this.preloadRoute(to).catch(() => {})
      if (process.env.SUPPORTS_LOCAL_API && to.query?.short !== 'true') {
        const watchVideoId = watchMatch[1]
        const rawTimestamp = Number(to.query?.timestamp)
        const startTime = Number.isFinite(rawTimestamp) && rawTimestamp > 2 ? rawTimestamp : undefined
        import('../helpers/api/local')
          .then(({ prefetchLocalVideoStreams }) => prefetchLocalVideoStreams(watchVideoId, { startTime }))
          .catch(() => {})
      }
    }

    const previousTitle = tab.contentTitle || tab.title || ''
    if (resetsTitle) {
      // Clear the previous page's title as soon as navigation starts. Dynamic
      // pages replace the route placeholder once their content has loaded, and
      // links that know the destination's title show it right away.
      // historyIndex still points at the outgoing entry here, so don't let the
      // placeholder overwrite that entry's title.
      // Back and forward know the destination entry's title already.
      const knownTitle = initialTitle || (mode === 'history' ? tab.history[historyTargetIndex].title : '')
      this.setTitle(tabId, knownTitle || routeTitle(to), { skipHistoryEntry: true })
    }

    this.saveScroll(tabId)
    const loadingToken = updatesPage || hasStaticTitle(to)
      ? null
      : this.startRouteLoading(tabId)
    let navigationCommitted = false

    try {
      if (componentChanged) {
        await tabLifecycleService.run(tabId, 'beforeNavigate', { to, from })
      }

      for (const hook of this.beforeEachHooksByTabId.get(tabId) ?? []) {
        const result = await hook(to, from)
        if (result === false) {
          cancelPendingViewTransition(morphRequestId)
          return
        }
      }

      let history
      let historyIndex
      if (mode === 'history') {
        history = tab.history.map(cloneHistoryEntry)
        historyIndex = historyTargetIndex
        if (discardCurrentEntry) {
          history.splice(tab.historyIndex, 1)
          if (historyIndex > tab.historyIndex) {
            historyIndex--
          }
        }
      } else if (mode === 'replace') {
        history = tab.history.map(cloneHistoryEntry)
        historyIndex = tab.historyIndex
        const current = history[historyIndex]
        history[historyIndex] = {
          route: cloneRoute(route),
          title: (updatesPage && current?.title) || initialTitle || routeTitle(to),
          titlePending: updatesPage ? current?.titlePending === true : titlePending,
          scroll: sameRoute || preserveScroll
            ? { ...current?.scroll }
            : { left: 0, top: 0 }
        }
      } else {
        const historyEnd = discardCurrentEntry ? tab.historyIndex : tab.historyIndex + 1
        history = tab.history.slice(0, historyEnd).map(cloneHistoryEntry)
        history.push({
          route: cloneRoute(route),
          title: initialTitle || routeTitle(to),
          titlePending,
          scroll: { left: 0, top: 0 }
        })
        if (history.length > MAX_LOGICAL_HISTORY_ENTRIES) {
          history = history.slice(-MAX_LOGICAL_HISTORY_ENTRIES)
        }
        historyIndex = history.length - 1
      }

      if (componentChanged && hasPendingViewTransition() &&
        this.store.getters.getPresentedTabId === tabId) {
        await loadMorphDestination(() => this.preloadRoute(to))
      }

      const isPresented = this.store.getters.getPresentedTabId === tabId
      const applyNavigation = async () => {
        this.store.commit('setTabNavigation', { tabId, route, history, historyIndex })
        navigationCommitted = true
        if (mode === 'history') {
          // Cached views may not publish their title again when returning.
          // Restore the destination entry without resolving pending metadata.
          this.setTitle(tabId, history[historyIndex].title || routeTitle(to), { resolveHistoryEntry: false })
        } else if (initialTitle) {
          this.setTitle(tabId, initialTitle)
        } else if (hasStaticTitle(to)) {
          this.setTitle(tabId, routeTitle(to), { resolveHistoryEntry: false })
        }
        this.publishRoute(tabId, route)

        if (isPresented) {
          await this.projectRoute(route)
        }
      }

      if (isPresented) {
        // The previous page's offset doesn't apply to the page replacing it.
        if (!preserveScroll && this.pendingScrollRestore?.tabId === tabId) {
          this.cancelPendingScrollRestore()
        }
        // A click made while this navigation waited would morph a thumbnail
        // that this navigation hides, so that click opens without a morph.
        if (morphRequestId !== null && morphRequestId !== getViewTransitionRequestId()) {
          cancelPendingViewTransition(getViewTransitionRequestId())
          await applyNavigation()
        } else {
          await runPendingViewTransition(applyNavigation)
        }
        await nextTick()
        await nextAnimationFrame()
        if (!preserveScroll) {
          this.restoreScroll(tabId)
        }
        this.projectTitle(tabId)
      } else {
        await applyNavigation()
      }

      for (const hook of this.afterEachHooksByTabId.get(tabId) ?? []) {
        await hook(to, from)
      }

      await tabLifecycleService.run(tabId, 'afterNavigate', { to, from })
    } finally {
      if (!navigationCommitted && resetsTitle) {
        this.setTitle(tabId, previousTitle, { skipHistoryEntry: true })
      }
      if (loadingToken !== null) {
        this.finishRouteLoading(tabId, loadingToken)
      }
    }
  }

  resolve(location, currentRoute = START_LOCATION) {
    const target = typeof location?.fullPath === 'string' && typeof location.path === 'string'
      ? { path: location.path, query: withoutNullQueryValues(location.query), hash: location.hash }
      : typeof location === 'object' && location?.query
        ? { ...location, query: withoutNullQueryValues(location.query) }
        : location
    const resolved = this.router.resolve(target, currentRoute)
    // Tabs render matched components themselves, so they follow the redirects
    // that router navigation would apply.
    const redirect = resolved.matched.at(-1)?.redirect
    return redirect ? this.resolve(typeof redirect === 'function' ? redirect(resolved) : redirect) : resolved
  }

  createPresentedRouterFacade() {
    const facade = Object.create(this.router)
    Object.defineProperties(facade, {
      currentRoute: { value: this.router.currentRoute },
      push: { value: location => this.pushPresented(this.withClickedLinkDetails(location, this.router.currentRoute.value)) },
      replace: {
        value: location => {
          const tabId = this.store.getters.getPresentedTabId ?? this.store.getters.getActiveTabId
          return tabId ? this.replace(tabId, location) : Promise.resolve()
        }
      },
      go: {
        value: offset => {
          const tabId = this.store.getters.getPresentedTabId ?? this.store.getters.getActiveTabId
          return tabId ? this.go(tabId, offset) : Promise.resolve()
        }
      },
      back: { value: () => facade.go(-1) },
      forward: { value: () => facade.go(1) }
    })
    return facade
  }

  createRouterFacade(tabId) {
    const currentRoute = computed(() => {
      const tab = this.store.getters.getTabById(tabId)
      return this.resolve(tab?.route ?? '/')
    })
    const facade = Object.create(this.router)

    Object.defineProperties(facade, {
      currentRoute: { value: currentRoute },
      push: { value: location => this.push(tabId, this.withClickedLinkDetails(location, currentRoute.value)) },
      replace: { value: location => this.replace(tabId, location) },
      go: { value: offset => this.go(tabId, offset) },
      back: { value: () => this.back(tabId) },
      forward: { value: () => this.forward(tabId) },
      resolve: { value: location => this.resolve(location, currentRoute.value) },
      beforeEach: { value: hook => this.registerRouterHook(this.beforeEachHooksByTabId, tabId, hook) },
      afterEach: { value: hook => this.registerRouterHook(this.afterEachHooksByTabId, tabId, hook) }
    })

    return facade
  }

  /**
   * RouterLinks navigate from their click without the title and avatar their
   * link shows, so the page would show its route until it loads. Adds them
   * when the navigation comes from the clicked link.
   * @param {import('vue-router').RouteLocationRaw} location
   * @param {import('vue-router').RouteLocationNormalized} [currentRoute]
   */
  withClickedLinkDetails(location, currentRoute) {
    const link = getClickedLink()
    if (!link || typeof location?.state?.tabTitle === 'string') return location

    const to = this.resolve(location, currentRoute)
    if (this.resolve(link.getAttribute('href').slice(1)).fullPath !== to.fullPath) return location

    rememberOpenedTabAvatar(to.path, to.query, getLinkTabAvatar(link))
    const title = getLinkTabTitle(link)?.trim()
    // Pages with a fixed title show it, in the current language
    if (!title || hasStaticTitle(to)) return location
    const target = typeof location === 'string' ? { path: to.path, query: to.query, hash: to.hash } : location
    return { ...target, state: { ...target.state, tabTitle: title } }
  }

  registerRouterHook(registry, tabId, hook) {
    let hooks = registry.get(tabId)
    if (!hooks) {
      hooks = new Set()
      registry.set(tabId, hooks)
    }
    hooks.add(hook)

    return () => {
      hooks.delete(hook)
      if (hooks.size === 0) {
        registry.delete(tabId)
      }
    }
  }

  saveScroll(tabId) {
    if (this.store.getters.getPresentedTabId !== tabId) {
      return
    }

    const tab = this.store.getters.getTabById(tabId)
    if (!tab) {
      return
    }

    // A restore still waiting for the page to grow keeps the offset it restores.
    // History navigations save twice, so the restore continues until the page changes.
    const pendingScroll = this.pendingScrollRestore?.tabId === tabId ? this.pendingScrollRestore.scroll : null
    this.store.commit('setHistoryEntryScroll', {
      tabId,
      historyIndex: tab.historyIndex,
      scroll: pendingScroll ?? { left: window.scrollX, top: window.scrollY }
    })
  }

  restoreScroll(tabId) {
    this.cancelPendingScrollRestore()
    const tab = this.store.getters.getTabById(tabId)
    const scroll = tab?.history[tab.historyIndex]?.scroll ?? { left: 0, top: 0 }
    window.scrollTo({ left: scroll.left, top: scroll.top, behavior: 'instant' })
    if (!isScrollRestored(scroll)) {
      this.restoreScrollAsPageGrows(tabId, scroll)
    }
  }

  /**
   * The page can still be rendering its content when a tab is presented, for
   * example on startup or on a busy machine, which clamps the restored offset.
   * Apply it again as the page grows until it fits, the user or the page
   * scrolls elsewhere, another restore or navigation replaces it, or the page
   * took too long to grow.
   * @param {string} tabId
   * @param {{ left: number, top: number }} scroll
   */
  restoreScrollAsPageGrows(tabId, scroll) {
    const pending = { tabId, scroll, cancel: null }
    let applied = { left: window.scrollX, top: window.scrollY }
    const observer = new ResizeObserver(() => {
      // A page that set its own offset, such as a feed switching to another
      // feed while hidden, keeps it.
      if (Math.abs(window.scrollX - applied.left) > 1 || Math.abs(window.scrollY - applied.top) > 1) {
        this.cancelPendingScrollRestore()
        return
      }
      window.scrollTo({ left: scroll.left, top: scroll.top, behavior: 'instant' })
      applied = { left: window.scrollX, top: window.scrollY }
      if (isScrollRestored(scroll)) {
        this.cancelPendingScrollRestore()
      }
    })
    const cancel = () => this.cancelPendingScrollRestore()
    const timeout = setTimeout(cancel, PENDING_SCROLL_RESTORE_MAX_MS)
    pending.cancel = () => {
      observer.disconnect()
      clearTimeout(timeout)
      for (const type of USER_SCROLL_EVENTS) {
        window.removeEventListener(type, cancel, { capture: true })
      }
    }
    for (const type of USER_SCROLL_EVENTS) {
      window.addEventListener(type, cancel, { capture: true, passive: true })
    }
    observer.observe(document.body)
    this.pendingScrollRestore = pending
  }

  cancelPendingScrollRestore() {
    const pending = this.pendingScrollRestore
    this.pendingScrollRestore = null
    pending?.cancel()
  }

  resetScroll(tabId) {
    const tab = this.store.getters.getTabById(tabId)
    if (!tab) {
      return
    }
    if (this.pendingScrollRestore?.tabId === tabId) {
      this.cancelPendingScrollRestore()
    }

    this.store.commit('setHistoryEntryScroll', {
      tabId,
      historyIndex: tab.historyIndex,
      scroll: { left: 0, top: 0 }
    })
    this.publishHistory(tabId)

    if (this.store.getters.getPresentedTabId === tabId) {
      window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
    }
  }

  setTitle(tabId, title, { skipHistoryEntry = false, resolveHistoryEntry = true } = {}) {
    if (typeof title !== 'string') {
      return
    }

    const tab = this.store.getters.getTabById(tabId)
    const entry = tab?.history[tab.historyIndex]
    // Watch publishes its URL while metadata is unresolved. Keep a title that
    // the opener already supplied (or that an earlier response resolved),
    // especially when a background request ends in an IP-block error.
    if (
      tab?.route.path.startsWith('/watch/') &&
      title === tab.route.fullPath &&
      entry?.titlePending !== true &&
      typeof tab.contentTitle === 'string' &&
      tab.contentTitle.length > 0 &&
      tab.contentTitle !== title
    ) {
      return
    }
    const resolvedPendingEntry = !skipHistoryEntry &&
      resolveHistoryEntry &&
      entry?.titlePending === true
    this.store.commit('setTabContentTitle', {
      tabId,
      title,
      skipHistoryEntry,
      resolveHistoryEntry
    })
    window.ftElectron?.tabs?.updateTitle?.(title, tabId)
    if (resolvedPendingEntry) {
      this.publishHistory(tabId)
    }

    if (this.store.getters.getPresentedTabId === tabId) {
      this.store.commit('setAppTitle', title)
    }
  }

  /**
   * Updates the history entry of a Watch page that keeps playing behind
   * browsing pages, so going back or returning opens the video it now plays.
   *
   * @param {string} tabId
   * @param {number} historyIndex the entry the Watch page was left from
   * @param {string} fullPath the route the retained Watch page plays
   * @param {{ route?: import('vue-router').RouteLocationNormalized, title?: string, updatesPage?: boolean }} update
   * `updatesPage` keeps the title of a video that replaced its own route
   */
  updateRetainedWatchEntry(tabId, historyIndex, fullPath, { route, title, updatesPage = false }) {
    const tab = this.store.getters.getTabById(tabId)
    const entry = tab?.history[historyIndex]
    // Later navigation can drop the entry, for example browsing on after Back.
    if (!entry || historyIndex === tab.historyIndex || this.resolve(entry.route).fullPath !== fullPath) return
    const history = tab.history.map(cloneHistoryEntry)
    if (updatesPage) {
      history[historyIndex].route = serializeResolvedRoute(route)
    } else if (route) {
      history[historyIndex] = { route: serializeResolvedRoute(route), title: route.fullPath, titlePending: true, scroll: { left: 0, top: 0 } }
    }
    if (typeof title === 'string' && title.length > 0) {
      history[historyIndex].title = title
      history[historyIndex].titlePending = false
    }
    this.store.commit('setTabNavigation', { tabId, route: tab.route, history, historyIndex: tab.historyIndex })
    this.publishHistory(tabId)
  }

  projectTitle(tabId) {
    const tab = this.store.getters.getTabById(tabId)
    if (tab) {
      this.store.commit('setAppTitle', tab.contentTitle || tab.title || '')
    }
  }

  publishRoute(tabId, route) {
    window.ftElectron?.tabs?.updateRoute?.({
      tabId,
      route: cloneRoute(route),
      url: urlFromRoute(route)
    })
    this.publishHistory(tabId)
    window.ftElectron?.tabs?.requestPreviewRefresh?.({ tabId })
  }

  /**
   * Sync a tab's back/forward history to the main process for closed-tab
   * restoration, and mark whether it should also persist across restarts.
   */
  publishHistory(tabId, enabled = this.store.getters.getRememberTabNavigationHistory === true) {
    const tab = this.store.getters.getTabById(tabId)
    if (!tab) {
      return
    }

    // Clone into plain objects: reactive store objects break IPC transfer.
    window.ftElectron?.tabs?.updateNavigationHistory?.({
      tabId,
      history: tab.history.map(cloneHistoryEntry),
      historyIndex: tab.historyIndex,
      persistHistory: enabled
    })
  }

  publishAllHistories(enabled) {
    for (const tab of this.store.getters.getTabs) {
      this.publishHistory(tab.id, enabled)
    }
  }

  isPresentingRoute(fullPath) {
    return this.routeProjection?.tabPresentation === true && this.routeProjection.fullPath === fullPath
  }

  async projectRoute(route, { tabPresentation = false } = {}) {
    // A restored tab can mount before Vue Router finishes reading the initial
    // hash. Projecting during that startup navigation leaves the logical route
    // updated while the browser URL is later reset to the initial `#/`.
    await this.router.isReady()

    const resolved = this.resolve(route)
    if (this.router.currentRoute.value.fullPath !== resolved.fullPath) {
      const projection = { fullPath: resolved.fullPath, tabPresentation }
      this.routeProjection = projection
      try {
        await this.router.replace({
          path: resolved.path,
          query: resolved.query,
          hash: resolved.hash
        })
      } finally {
        if (this.routeProjection === projection) this.routeProjection = null
      }
    }
  }

  isTabLoading(tabId) {
    return this.loadingSourcesByTabId.has(tabId)
  }

  setLoadingSource(tabId, source, isLoading) {
    let sources = this.loadingSourcesByTabId.get(tabId)
    const wasLoading = (sources?.size ?? 0) > 0
    if (!sources) {
      sources = new Set()
      this.loadingSourcesByTabId.set(tabId, sources)
    }

    if (isLoading) {
      sources.add(source)
    } else {
      sources.delete(source)
    }

    if (sources.size === 0) {
      this.loadingSourcesByTabId.delete(tabId)
    }
    if (wasLoading !== (sources.size > 0)) {
      window.ftElectron?.tabs?.setLoading?.(sources.size > 0, tabId)
    }
  }

  startRouteLoading(tabId) {
    const previous = this.routeLoadingStateByTabId.get(tabId)
    if (previous?.timeoutId != null) {
      window.clearTimeout(previous.timeoutId)
    }

    const token = (previous?.token ?? 0) + 1
    this.routeLoadingStateByTabId.set(tabId, {
      token,
      startedAt: Date.now(),
      timeoutId: null
    })
    this.setLoadingSource(tabId, TAB_ROUTE_LOADING_SOURCE, true)
    return token
  }

  finishRouteLoading(tabId, token) {
    const state = this.routeLoadingStateByTabId.get(tabId)
    if (!state || state.token !== token) {
      return
    }

    const delay = Math.max(0, TAB_ROUTE_LOADING_MIN_MS - (Date.now() - state.startedAt))
    state.timeoutId = window.setTimeout(() => {
      const current = this.routeLoadingStateByTabId.get(tabId)
      if (current?.token === token) {
        this.routeLoadingStateByTabId.delete(tabId)
        this.setLoadingSource(tabId, TAB_ROUTE_LOADING_SOURCE, false)
      }
    }, delay)
  }

  disposeTab(tabId) {
    this.loadingSourcesByTabId.delete(tabId)
    this.navigationQueuesByTabId.delete(tabId)
    const routeLoadingState = this.routeLoadingStateByTabId.get(tabId)
    if (routeLoadingState?.timeoutId != null) {
      window.clearTimeout(routeLoadingState.timeoutId)
    }
    this.routeLoadingStateByTabId.delete(tabId)
    this.beforeEachHooksByTabId.delete(tabId)
    this.afterEachHooksByTabId.delete(tabId)
    tabRuntimeRegistry.dispose(tabId)
    tabLifecycleService.clear(tabId)
    tabMediaCoordinator.unregister(tabId)
    window.ftElectron?.tabs?.setLoading?.(false, tabId)
  }
}

/**
 * Vue Router writes a null query value as a bare key, such as `a` in `?a`,
 * which tab routes leave out of their query but kept in their URL. Restored
 * tabs then read the key as an empty value.
 * @param {Record<string, unknown> | undefined} query
 */
function withoutNullQueryValues(query) {
  if (!query) return query
  return Object.fromEntries(Object.entries(query)
    .filter(([, value]) => value != null)
    .map(([key, value]) => [key, Array.isArray(value) ? value.filter(item => item != null) : value]))
}

function serializeResolvedRoute(route) {
  return normalizeRoute({
    name: typeof route.name === 'string' ? route.name : null,
    path: route.path,
    params: route.params,
    query: route.query,
    hash: route.hash,
    fullPath: route.fullPath
  })
}

function cloneHistoryEntry(entry) {
  return {
    route: cloneRoute(entry.route),
    title: entry.title,
    titlePending: entry.titlePending === true,
    scroll: { ...entry.scroll }
  }
}

/**
 * Pages without a static title publish their own once they have loaded.
 * @param {import('vue-router').RouteLocationNormalized} route
 */
function hasStaticTitle(route) {
  return typeof route.meta?.title === 'string'
}

/**
 * The static title of the page, or its URL until the page publishes a title.
 * @param {import('vue-router').RouteLocationNormalized} route
 */
function routeTitle(route) {
  return hasStaticTitle(route)
    ? translateWindowTitle(route.meta.title) ?? route.meta.title
    : getRouteDerivedTitle(route.path) ?? route.fullPath
}

function isUnresolvedWatchEntry(tab, route) {
  return route.path.startsWith('/watch/') &&
    tab.history[tab.historyIndex]?.titlePending === true
}

function getDeepestRouteComponent(route) {
  return route.matched.at(-1)?.components?.default ?? null
}

function urlFromRoute(route) {
  return `${window.location.origin}${window.location.pathname}#${route.fullPath}`
}

function nextAnimationFrame() {
  // Hidden WebViews stop rendering frames. Do not leave later queue items
  // waiting behind the completed navigation while background audio plays.
  if (isAppHidden()) return Promise.resolve()
  return new Promise(resolve => {
    const finish = () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timeout)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      resolve()
    }
    const onVisibilityChange = () => {
      if (isAppHidden()) finish()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    const frame = window.requestAnimationFrame(finish)
    // Electron keeps the document visible while background throttling is
    // disabled, so a minimized window whose compositor stops producing frames
    // (for example while the screen is locked) never reports itself hidden.
    const timeout = window.setTimeout(finish, NAVIGATION_FRAME_TIMEOUT_MS)
  })
}

function waitForTabElement(tabId, selector, timeout = 3000) {
  const root = tabRuntimeRegistry.getRoot(tabId)
  if (!root || root.querySelector(selector)) {
    return Promise.resolve()
  }

  return new Promise(resolve => {
    const finish = () => {
      window.clearTimeout(timeoutId)
      observer.disconnect()
      resolve()
    }
    const observer = new MutationObserver(() => {
      if (root.querySelector(selector)) {
        finish()
      }
    })
    const timeoutId = window.setTimeout(finish, timeout)
    observer.observe(root, { childList: true, subtree: true })
    if (root.querySelector(selector)) {
      finish()
    }
  })
}

export default TabNavigationService
