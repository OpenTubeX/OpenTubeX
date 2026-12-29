// @ts-check
// One Watch page of the native app: runs the shared page, passes what the
// native player and interface report on to it, and tells the app what it does.
import { computed, reactive, ref, shallowReactive, shallowRef } from 'vue'
import { routeLocationKey, routerKey } from 'vue-router'
import { tabIdKey, tabLifecycleKey, tabPresentedKey, watchNavigationKey } from '../../renderer/tabs/TabContext'
import { emit } from '../transport.js'
import { pageLayoutKey } from '../composables/usePhoneLayout.js'
import { mountHeadless } from './headless.js'
import { createWatchLists } from './lists.js'
import { createPageRouter, isWatchRoute, resolveRoute } from './router.js'
import { closeTab, setTabTitle, showInTab } from './tabs.js'
import { playbackSource } from './views/source.js'
import { createWatchPage } from './watchPage.js'

/**
 * @typedef {object} OpenInput
 * @property {string} tabId
 * @property {string} route such as `/watch/ID?playlistId=…`
 * @property {string | null} [title] what the page is called until it loads, such as the title of the card that opened it
 * @property {string | null} [previousRoute] the page before this one in the tab's history, which Previous can go back to
 * @property {boolean} [presented] whether the tab shows, by default yes
 * @property {boolean} [openedInBackground] whether the page waited in a hidden tab for the tab to show, see the setting `autoplayVideosOpenedInBackground`
 * @property {boolean} [detached] whether the tab shows another page, while this one plays on or starts in the mini player
 * @property {boolean} [incognito]
 * @property {'audio' | null} [background] `audio` starts it like Play in Background, with audio only
 */

/**
 * The window of the app, not of the core's own page. `wide` has room for theater mode,
 * and `columns` says how many columns of panels fit beside the video.
 * @typedef {{ phone: boolean, portrait: boolean, narrow: boolean, wide: boolean, columns: number, lightTheme: boolean }} PageLayout
 */

export class WatchSession {
  /** Not a number, which a core that restarted would give to another page. */
  id = `watch-${crypto.randomUUID()}`
  /** The page's controller, once it runs. */
  vm = shallowRef(/** @type {any} */ (null))
  player = shallowRef(/** @type {import('./player.js').NativePlayer | null} */ (null))
  /** The bindings of the mounted parts of the page, by name. */
  parts = shallowReactive(/** @type {Record<string, Record<string, any> | null>} */ ({}))
  layout = reactive(/** @type {PageLayout} */ ({ phone: true, portrait: true, narrow: true, wide: false, columns: 0, lightTheme: false }))
  cast = reactive({ casting: false })
  presented = ref(true)
  detached = ref(false)
  /** Whether the page itself is on screen, and not only its player. */
  shown = computed(() => this.presented.value && !this.detached.value)
  /** Where the player is, which the next player continues. */
  presentation = { outsideTab: false, pictureInPicture: false, muted: false }

  /** Set while the page ends. It stays open until it has saved, but must not show anything else. */
  closing = /** @type {Promise<void> | null} */ (null)

  /** The route the page shows, and the one before it in the tab's history. */
  shownRoute = ''
  previousRoute = /** @type {string | null} */ (null)

  #shownTitle = /** @type {{ title: string | null, resolved: boolean, path: string } | null} */ (null)
  #backgroundStart = /** @type {string | null} */ (null)
  #audioOnly = ref(false)
  /** @type {Map<string, () => unknown>} what the page does when its tab hides, shows or closes */
  #lifecycle = new Map()
  /** @type {(() => void) | null} */
  #unmount = null
  /** @type {(() => void) | null} */
  #removeLists = null

  /** @param {OpenInput} input */
  constructor({ tabId, route, title, previousRoute, presented = true, detached = false, incognito = false, background = null }) {
    this.tabId = tabId
    this.incognito = incognito
    this.presented.value = presented
    this.detached.value = detached
    const { fullPath } = resolveRoute(route)
    this.shownRoute = fullPath
    this.previousRoute = previousRoute ?? null
    showInTab({ id: tabId, fullPath, previousFullPath: this.previousRoute, title: title ?? null, isIncognito: incognito, detached })
    this.navigation = createPageRouter(fullPath, navigation => {
      if (navigation.samePage && navigation.route) {
        showInTab({
          id: tabId,
          fullPath: navigation.route,
          // A Short replaces the one before it, so Previous leaves the feed
          previousFullPath: navigation.kind === 'push' ? this.shownRoute : this.previousRoute,
          kind: navigation.kind === 'replace' ? 'replace' : 'push',
          title: navigation.title,
          detached: this.detached.value,
        })
        if (navigation.kind === 'push') this.previousRoute = this.shownRoute
        this.shownRoute = navigation.route
      }
      this.notify('navigate', { ...navigation })
    }, route => this.shows(route))
    this.#startInBackground(background)
  }

  /**
   * What a page of another kind does for the actions of the Watch page.
   * @type {Record<string, (session: any, input: any) => unknown> | null}
   */
  actions = null
  /** The slices `watch.*` of a page of another kind. @type {Record<'state' | 'video' | 'player' | 'media', () => unknown> | null} */
  views = null

  /** Whether this kind of page shows a route. @param {string} fullPath */
  shows(fullPath) { return isWatchRoute(fullPath) }

  /**
   * The component that runs the page.
   * @param {import('./watchPage.js').PageHost} host
   */
  createPage(host) { return createWatchPage(host) }

  /** Runs the page. */
  start() {
    const page = this.createPage({
      tabId: this.tabId,
      layout: this.layout,
      cast: this.cast,
      shown: this.shown,
      notify: (name, data) => this.notify(name, data),
      getSource: vm => playbackSource(vm),
      onPart: (name, bindings) => { this.parts[name] = bindings },
      player: {
        command: (playerId, name, data) => this.notify('player', { playerId, command: name, ...data }),
        getPresentation: () => ({ ...this.presentation }),
        onPlayer: player => { this.player.value = player },
      },
    })
    const { instance, unmount } = mountHeadless(page, new Map(/** @type {[any, unknown][]} */ ([
      [routeLocationKey, this.navigation.route],
      [routerKey, this.navigation.router],
      [tabIdKey, this.tabId],
      [tabPresentedKey, this.presented],
      [pageLayoutKey, this.layout],
      [tabLifecycleKey, {
        /**
         * @param {string} _tabId
         * @param {Record<string, () => unknown>} hooks
         */
        register: (_tabId, hooks) => {
          this.#lifecycle = new Map(Object.entries(hooks))
          return () => this.#lifecycle.clear()
        },
      }],
      // The page plays on its own, so its title and format are not those of a page behind it.
      [watchNavigationKey, {
        detached: ref(true),
        audioOnlySession: this.#audioOnly,
        takeBackgroundStart: (/** @type {string} */ fullPath) => {
          const start = this.#backgroundStart === fullPath ? { metadata: null } : null
          this.#backgroundStart = null
          return start
        },
        setTitle: (/** @type {string} */ title, /** @type {{ resolveHistoryEntry?: boolean }} */ options) => {
          const resolved = options?.resolveHistoryEntry === true
          setTabTitle(this.tabId, title, resolved)
          // Until then the route stands in for the title
          const shown = title === this.shownRoute ? null : title
          const { path } = resolveRoute(this.shownRoute)
          if (shown === this.#shownTitle?.title && resolved === this.#shownTitle?.resolved && path === this.#shownTitle?.path) return
          this.#shownTitle = { title: shown, resolved, path }
          this.#notifyTitle()
        },
      }],
    ])))
    this.vm.value = this.getController(instance)
    this.#unmount = unmount
    this.#removeLists = createWatchLists(this)
    return this
  }

  /** What the views and actions of the page work with. @param {any} instance of the mounted component @returns {any} */
  getController(instance) { return instance }

  /**
   * Tells the app about something the page did.
   * @param {string} name
   * @param {Record<string, unknown>} [data]
   */
  notify(name, data) {
    emit(`watch.${name}`, { sessionId: this.id, tabId: this.tabId, ...data })
  }

  /** With its page, as the tab may have gone on to another one by the time this arrives. */
  #notifyTitle() {
    this.notify('title', { title: this.#shownTitle?.title, resolved: this.#shownTitle?.resolved, route: this.shownRoute })
  }

  /** @param {string | null | undefined} background */
  #startInBackground(background) {
    this.#audioOnly.value = background === 'audio'
    this.#backgroundStart = background === 'audio' ? this.shownRoute : null
  }

  /**
   * Shows another route in the same page, as when the user opens a video from
   * the one that plays, or goes back. Play in Background can also ask for the route it has.
   * @param {Pick<OpenInput, 'route' | 'title' | 'previousRoute' | 'background' | 'detached'>} input
   */
  navigate({ route, title, previousRoute, background, detached = this.detached.value }) {
    const { fullPath, path } = resolveRoute(route)
    const isShown = fullPath === this.shownRoute
    this.shownRoute = fullPath
    // A tab that opens this video again, such as from the mini player, has a new entry for it without a title.
    if (this.#shownTitle?.resolved && path === this.#shownTitle.path) this.#notifyTitle()
    if (isShown && background === undefined) return
    this.previousRoute = previousRoute === undefined ? this.previousRoute : previousRoute
    if (background !== undefined) this.#startInBackground(background)
    showInTab({ id: this.tabId, fullPath, previousFullPath: this.previousRoute, title: title ?? null, detached })
    this.navigation.show(fullPath)
    if (isShown && background === 'audio') {
      // Nothing loads that would take it
      this.#backgroundStart = null
      this.vm.value?.resumeInBackground?.()
    }
  }

  /**
   * @param {boolean} presented
   * @param {boolean} [detached]
   */
  setPresented(presented, detached = false) {
    this.detached.value = detached
    if (this.presented.value === presented) return
    this.presented.value = presented
    this.#lifecycle.get(presented ? 'activate' : 'deactivate')?.()
  }

  /**
   * @param {{ playerId: number, name: string, data?: any, state?: Partial<import('./playerState.js').PlayerReport> }} event
   */
  handlePlayerEvent({ playerId, name, data, state }) {
    const player = this.player.value
    // Reports of a player that was replaced meanwhile would be taken for the new one's
    if (player && player.id !== playerId) return
    if (state) {
      for (const field of /** @type {const} */ (['outsideTab', 'pictureInPicture', 'muted'])) {
        if (state[field] !== undefined) this.presentation[field] = state[field]
      }
    }
    player?.handleEvent(name, data, state)
  }

  /** Saves the position and the watch time, and waits until they are written. */
  async flush() {
    const vm = this.vm.value
    await vm?.saveBeforeAppExit()
    await vm?.latestHistoryWrite
  }

  /** Ends the page. Resolves once its history is saved. */
  async close() {
    const vm = this.vm.value
    if (!vm) return
    try {
      await this.#lifecycle.get('beforeDispose')?.()
      await vm.latestHistoryWrite
    } finally {
      this.#removeLists?.()
      this.#unmount?.()
      this.#unmount = null
      this.vm.value = null
      this.player.value = null
      closeTab(this.tabId)
    }
  }
}
