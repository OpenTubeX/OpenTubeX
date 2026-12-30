import { execFile, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { freemem, loadavg, tmpdir, totalmem } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync } from 'node:zlib'

import { test as base, expect, _electron as electron } from '@playwright/test'
import { THEME_BG_COLOR, THEME_TEXT_COLOR } from '../../src/constants.js'
import { partsFromRows, snapshotJson } from '../../src/datastores/syncSnapshotStore.js'
import { resolveSettingsSection } from '../../src/renderer/helpers/settingsCategories.js'

import { egressBlockerEnv, takeBlockedRequests } from './egressBlocker.mjs'
import { youtubeProxyEnv } from './youtubeProxy.mjs'

// Shared fixtures also run from the base checkout against candidate builds.
export const INTERNET_CHECK_URL = 'https://connectivitycheck.grapheneos.network/generate_204'

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Settings that keep tests deterministic and stop the app from phoning home
// for things unrelated to the functionality under test.
const BASE_SETTINGS = {
  backendPreference: 'local',
  backendFallback: false,
  checkForUpdates: false,
  checkForBlogPosts: false,
  externalLinkHandling: 'doNothing',
  confirmCloseApp: false,
  confirmCloseWindowWithMultipleTabs: false,
  confirmQuitWithRunningDownloads: false,
  useAITranslationCompletions: false,
  // Settings that a later version adds would otherwise get a dot in every test.
  showNewSettingIndicators: false,
  // Desktop-sized window so the responsive layout doesn't collapse into
  // its mobile variant (which hides the search bar, among other things).
  bounds: { x: 0, y: 0, width: 1600, height: 900, maximized: false }
}

/** Blocks unmocked services while keeping the fixture's internet check reachable. */
export function abortUnmockedRequest(route) {
  const url = route.request().url()
  if (url === INTERNET_CHECK_URL) return route.fulfill({ status: 204 })
  // Every watch page asks oEmbed for a title. An abort would count as a lost
  // connection and hold the mocked YouTube API behind network recovery.
  if (url.startsWith('https://www.youtube.com/oembed?')) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
  return route.abort()
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Host patterns that `--host-resolver-rules` maps to local test servers.
 * @param {string[]} launchArgs
 */
function loopbackMappedHosts(launchArgs) {
  return launchArgs
    .flatMap(arg => arg.startsWith('--host-resolver-rules=') ? arg.split('=')[1].split(',') : [])
    .map(rule => rule.trim().split(/\s+/))
    .filter(([type, , target]) => type === 'MAP' && LOOPBACK_HOSTS.has(target))
    .map(([, pattern]) => pattern)
}

/**
 * Lets local test servers through, including hosts that `--host-resolver-rules`
 * maps to them, and blocks every other unmocked host.
 * @param {string[]} launchArgs
 */
function unmockedHostBlocker(launchArgs) {
  const mappedHosts = loopbackMappedHosts(launchArgs)
    .map(pattern => new RegExp(`^${pattern.replaceAll('.', '\\.').replaceAll('*', '.*')}$`))
  return async route => {
    const { hostname } = new URL(route.request().url())
    if (LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost') || mappedHosts.some(host => host.test(hostname))) {
      return route.fallback()
    }
    try {
      // An abort would mark the YouTube origin unavailable and hold later
      // mocked requests to it in the network-recovery backoff.
      if (hostname === 'www.youtube.com') await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
      // Every launch fetches the instance list. An empty one keeps the bundled list without logging an error.
      else if (hostname === 'api.invidious.io') await route.fulfill({ json: [] })
      // A seeded Twitch account is checked on launch, which must neither hold
      // mocked requests to Twitch in the backoff nor end the sign-in.
      else if (hostname === 'api.twitch.tv' || hostname === 'id.twitch.tv') await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
      else await abortUnmockedRequest(route)
    } catch {
      // Like Playwright's own last-resort continue: a request can already be
      // settled when it falls through, e.g. after a test's page.unrouteAll().
    }
  }
}

const NO_URL = /^opentubex-e2e-no-url:/
const fallBack = route => route.fallback()

/**
 * Playwright only applies a new context route to pages that have finished
 * initializing. A window that opens while one is being added, such as the
 * first window of a quick launch, sends its requests past every context
 * route. Adding a page route makes Playwright apply them again.
 * @param {import('@playwright/test').Page} page
 */
async function applyContextRoutes(page) {
  await page.route(NO_URL, fallBack)
  await page.unroute(NO_URL, fallBack)
}

/** Offline projects set `blockUnmockedHosts`, so that also covers apps a test launches itself. */
function projectBlocksUnmockedHosts() {
  try {
    return base.info().project.use.blockUnmockedHosts === true
  } catch {
    // Called outside a test, such as by the performance comparison scripts.
    return false
  }
}

/**
 * Exposes the renderer's Vuex store and router to `page.evaluate` callbacks as
 * `window.$store` and `window.$router`, and its mounted Vue components through
 * `window.$component(target)`, where the target is a component's name or its
 * root element. Helpers shared with the Android CDP tests in tests/android
 * cannot rely on these accessors.
 */
function installRendererAccessors() {
  for (const name of ['$store', '$router']) {
    Object.defineProperty(window, name, {
      configurable: true,
      get: () => document.querySelector('#app').__vue_app__.config.globalProperties[name]
    })
  }
  const find = (vnode, target) => {
    const component = vnode?.component
    if (component && [component.type.name, component.type.__name, component.subTree?.el].includes(target)) return component
    for (const child of [component?.subTree, ...(Array.isArray(vnode?.children) ? vnode.children : [])]) {
      const match = child && find(child, target)
      if (match) return match
    }
  }
  window.$component = target => find(document.querySelector('#app')._vnode, target)
}

/**
 * Reads the documents of a desktop datastore. Before the app opens a store,
 * these come from its seeded legacy file.
 * @param {string} userDataDir
 * @param {string} name e.g. 'settings' or 'search-history'
 */
export function readDatastore(userDataDir, name) {
  const file = path.join(userDataDir, `${name}.sqlite`)
  if (!existsSync(file)) {
    const legacyFile = path.join(userDataDir, `${name}.db`)
    if (!existsSync(legacyFile)) return []
    return readFileSync(legacyFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  }
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const members = db.prepare('SELECT data FROM children WHERE parent = ? ORDER BY pos')
    return db.prepare('SELECT id, data, has_children FROM docs').all().map(row => {
      const doc = JSON.parse(row.data)
      if (row.has_children === 1) doc.videos = members.all(row.id).map(member => JSON.parse(member.data))
      return doc
    })
  } finally {
    db.close()
  }
}

/** Makes the page believe that the connection was lost or came back. */
export async function setOnline(page, online) {
  await page.evaluate(online => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  }, online)
}

/** Settings value of a signed-in YouTube account. */
export const YOUTUBE_ACCOUNT = {
  credentials: {
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    // Far enough ahead that the sign-in is never refreshed.
    expiry_date: '2999-01-01T00:00:00.000Z',
    client: { client_id: 'test-client-id', client_secret: 'test-client-secret' }
  },
  profiles: [{ name: 'Test Channel', handle: '@testchannel', thumbnail: null, pageId: null }],
  pageId: null,
  channelId: 'UCtestchannel000000000000',
  signInId: 'test-sign-in'
}

/** The main profile, which holds every subscription, for `seed.profiles`. */
export function mainProfile(subscriptions) {
  return { _id: 'allChannels', name: 'All Channels', bgColor: '#000000', textColor: '#FFFFFF', subscriptions }
}

/**
 * Serializes documents in the newline-delimited JSON format used by nedb.
 *
 * @param {object[]} docs
 */
function toNedbFile(docs) {
  return docs.map((doc) => JSON.stringify(doc)).join('\n') + '\n'
}

/** The settings a desktop profile saved, by ID. */
export function readSettings(userDataDir) {
  return Object.fromEntries(readDatastore(userDataDir, 'settings').map(({ _id, value }) => [_id, value]))
}

/**
 * The sync server snapshot a desktop profile saved. Seeded and earlier
 * versions' snapshots are a setting until the sync first reads them, which
 * moves them to a datastore of their own.
 * @param {string} userDataDir
 * @returns {string | undefined}
 */
export function readSyncSnapshot(userDataDir) {
  const setting = readSettings(userDataDir).syncServerSnapshot
  const file = path.join(userDataDir, 'sync-snapshot.sqlite')
  if (setting !== undefined || !existsSync(file)) return setting
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare('SELECT id, data FROM docs').all().map(row => [String(row.id), String(row.data)])
    return snapshotJson(partsFromRows(rows))
  } finally {
    db.close()
  }
}

/**
 * Opens an FtSelect and returns its list of options.
 * @param {import('@playwright/test').Locator} select the FtSelect's combobox
 */
export async function openSelect(select) {
  await select.click()
  return select.page().locator(`[id="${await select.getAttribute('aria-controls')}"]`)
}

/**
 * Picks an FtSelect option by value through its combobox, as a user would.
 * @param {import('@playwright/test').Locator} select the FtSelect's combobox
 * @param {string} value
 */
export async function chooseSelectOption(select, value) {
  await (await openSelect(select)).locator(`[data-value="${value}"]`).click()
}

/**
 * Picks an FtSelect option by value without scrolling the page to the select.
 * @param {import('@playwright/test').Locator} select the FtSelect's combobox
 * @param {string} value
 */
export async function chooseSelectOptionInPlace(select, value) {
  const listId = await select.evaluate(button => {
    button.focus = () => {}
    button.click()
    return button.getAttribute('aria-controls')
  })
  await select.page().locator(`[id="${listId}"] [data-value="${value}"]`).evaluate(option => option.click())
}

/**
 * Clicks a control in a prompt or menu open inside the player's fullscreen
 * element. The prompt makes the main view around the player inert, and
 * Chromium exempts the fullscreen element from that, but Playwright only looks
 * for an inert ancestor. Check instead that the control has stopped moving and
 * receives the pointer.
 * @param {import('@playwright/test').Locator} control
 */
export async function clickInFullscreen(control) {
  // Each check takes several DevTools round trips and an animation frame. On a
  // starved Android emulator, whose scripts otherwise poll for Playwright's
  // default 5 s, one check took 3.4 s, so allow the E2E tests' 15 s there too.
  await expect.poll(() => control.evaluate(async element => {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const before = element.getBoundingClientRect()
    await new Promise(resolve => requestAnimationFrame(resolve))
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return {
      stable: ['x', 'y', 'width', 'height'].every(key => rect[key] === before[key]),
      inFullscreen: !!document.fullscreenElement?.contains(element),
      receivesPointer: element.contains(hit),
    }
  }).catch(String), { timeout: 15_000 }).toEqual({ stable: true, inFullscreen: true, receivesPointer: true })
  await control.click({ force: true })
}

export async function updateInputWithoutScrolling(input, value) {
  await input.evaluate((element, nextValue) => {
    element.value = nextValue
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

/** Clicks Chromium's themed cancel control, which has no DOM locator. */
export async function clickSearchCancel(input) {
  const position = await input.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      x: style.direction === 'rtl'
        ? Number.parseFloat(style.paddingLeft) + 12
        : rect.width - Number.parseFloat(style.paddingRight) - 12,
      y: rect.height / 2
    }
  })
  await input.click({ position })
}

export async function expectScrollAtRenderedEnd(scroller) {
  await expect.poll(() => scroller.evaluate((element) => {
    const content = Array.from(element.children).findLast(child => !child.classList.contains('os-scrollbar'))
    const style = getComputedStyle(element)
    const contentEnd = content.getBoundingClientRect().bottom +
      Number.parseFloat(getComputedStyle(content).marginBottom) +
      Number.parseFloat(style.paddingBottom)
    const viewportEnd = element.getBoundingClientRect().bottom -
      Number.parseFloat(style.borderBottomWidth)
    // Keep every measurement fractional at non-100% UI scales. Chromium can
    // quantize the scroll offset to a physical pixel at the rendered boundary.
    // At fractional zoom, the content and viewport edges can each round by a
    // pixel, so allow their combined difference.
    const remaining = Math.max(-element.scrollTop, contentEnd - viewportEnd)
    return Math.abs(remaining) * devicePixelRatio
  })).toBeLessThanOrEqual(2)
}

export async function scrollPageToEnd(page) {
  await expect.poll(() => page.evaluate(() => {
    document.activeElement?.blur()
    // Layout can settle after the first scroll. Retry the action and measure
    // the rendered end instead of mixing rounded dimensions at fractional zoom.
    window.scrollTo(0, document.documentElement.scrollHeight)
    const content = document.querySelector('.app > .routerView')
    const marginBottom = Math.max(0, Number.parseFloat(getComputedStyle(content).marginBottom) || 0)
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight
    const remaining = Math.max(-window.scrollY, content.getBoundingClientRect().bottom + marginBottom - viewportHeight)
    return Math.abs(remaining) * window.devicePixelRatio
  })).toBeLessThanOrEqual(1)
}

export async function expectPageScrollWithinRenderedRange(page) {
  await expect.poll(() => page.evaluate(() => {
    const content = document.querySelector('.app > .routerView')
    const contentBox = content.getBoundingClientRect()
    // Negative margins do not shorten the element's scrollable overflow box.
    const contentMarginBottom = Math.max(0, Number.parseFloat(getComputedStyle(content).marginBottom) || 0)
    // At fractional zoom, innerHeight and scrollHeight each round to whole CSS
    // pixels. Measure the rendered end against the fractional viewport, so the
    // comparison below carries only the document's rounding.
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight
    const renderedMaximumScrollY = Math.max(
      0,
      contentBox.bottom + window.scrollY + contentMarginBottom - viewportHeight
    )
    const documentMaximumScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    const scrollbar = document.querySelector('body > .os-scrollbar-vertical')
    const track = scrollbar?.querySelector('.os-scrollbar-track')
    const handle = scrollbar?.querySelector('.os-scrollbar-handle')
    let scrollbarMatchesOverflow = scrollbar?.classList.contains('os-scrollbar-unusable') === true

    if (documentMaximumScrollY > 1 && track && handle) {
      const trackBox = track.getBoundingClientRect()
      const handleBox = handle.getBoundingClientRect()
      const trackRange = trackBox.height - handleBox.height
      const expectedHandleOffset = window.scrollY / documentMaximumScrollY * trackRange
      const handleOffset = handleBox.top - trackBox.top
      scrollbarMatchesOverflow =
        scrollbar.classList.contains('os-scrollbar-visible') &&
        !scrollbar.classList.contains('os-scrollbar-unusable') &&
        Math.abs(handleOffset - expectedHandleOffset) <= 1
    }

    return {
      documentRangeMatchesContent: Math.abs(documentMaximumScrollY - renderedMaximumScrollY) <= 1,
      scrollWithinRenderedRange: window.scrollY <= renderedMaximumScrollY + 1,
      scrollbarMatchesOverflow
    }
  })).toEqual({
    documentRangeMatchesContent: true,
    scrollWithinRenderedRange: true,
    scrollbarMatchesOverflow: true
  })
}

/**
 * Checks, after the scroll range of an overlay scrollbar container changed,
 * that its offset stays within the rendered content, that it leaves no empty
 * space past the content, and that its scrollbar matches the new range.
 *
 * @param {import('@playwright/test').Locator} scroller
 * @param {string} [contentSelector] the element that ends the content, unless it is the last visible child
 */
export async function expectOverlayScrollRange(scroller, contentSelector) {
  await expect.poll(() => scroller.evaluate((element, contentSelector) => {
    const content = contentSelector
      ? element.querySelector(contentSelector)
      : Array.from(element.children).findLast(child => !child.classList.contains('os-scrollbar') && child.checkVisibility())
    const contentEnd = content.getBoundingClientRect().bottom - element.getBoundingClientRect().top +
      element.scrollTop + Number.parseFloat(getComputedStyle(content).marginBottom) +
      Number.parseFloat(getComputedStyle(element).paddingBottom)
    const realMaximum = Math.max(0, contentEnd - element.clientHeight)
    const scrollbar = element.querySelector(':scope > .os-scrollbar-vertical')
    const handle = scrollbar?.querySelector('.os-scrollbar-handle')
    const thumb = handle?.getBoundingClientRect()
    const track = scrollbar?.querySelector('.os-scrollbar-track')?.getBoundingClientRect()
    const unusable = scrollbar?.classList.contains('os-scrollbar-unusable')
    let scrollbarMatches
    if (realMaximum <= 1) scrollbarMatches = unusable
    else if (thumb && track && !unusable) {
      const thumbOffset = element.scrollTop >= realMaximum - 2
        ? thumb.bottom - track.bottom
        : thumb.top - track.top - element.scrollTop / realMaximum * (track.height - thumb.height)
      const thumbRatio = Math.max(element.clientHeight / element.scrollHeight,
        (Number.parseFloat(getComputedStyle(handle).minHeight) || 0) / track.height)
      scrollbarMatches = Math.abs(thumbOffset) <= 2 && Math.abs(thumb.height / track.height - thumbRatio) < 0.02
    }
    return {
      validOffset: element.scrollTop <= realMaximum + 2,
      noEmptySpace: element.scrollHeight - element.clientHeight <= realMaximum + 2,
      scrollbarMatches: Boolean(scrollbarMatches)
    }
  }, contentSelector)).toEqual({ validOffset: true, noEmptySpace: true, scrollbarMatches: true })
}

/**
 * Creates an isolated userData directory, optionally seeded with
 * settings and datastore documents.
 *
 * @param {object} [seed]
 * @param {boolean} [seed.freshProfile] leave the settings datastore absent for first-run tests
 * @param {Record<string, unknown>} [seed.settings] additional settings.db entries ({ settingId: value })
 * @param {object[]} [seed.history] history.db documents
 * @param {object[]} [seed.playlists] playlists.db documents
 * @param {object[]} [seed.profiles] profiles.db documents, in the app's default profile colors unless they set their own
 * @param {object[]} [seed.searchHistory] search-history.db documents
 * @param {object[]} [seed.subscriptionCache] subscription-cache.db documents
 * @param {object[]} [seed.tabSessions] tab-session.db documents
 * @param {object[]} [seed.watchStats] watch-stats.db documents
 * @param {object[]} [seed.downloads] persisted downloads
 * @param {object[]} [seed.notificationHistory] the bell's entries
 */
export async function createUserDataDir(seed = {}) {
  const userDataDir = await mkdtemp(path.join(tmpdir(), 'opentubex-e2e-'))

  if (!seed.freshProfile) {
    const settings = { ...BASE_SETTINGS, ...seed.settings }
    const settingsDocs = Object.entries(settings).map(([_id, value]) => ({ _id, value }))
    await writeFile(path.join(userDataDir, 'settings.db'), toNedbFile(settingsDocs))
  }

  const seededStores = {
    history: seed.history,
    playlists: seed.playlists,
    // Without a color, the profile button shows the browser's gray, which no real profile does.
    profiles: seed.profiles?.map(profile => ({ bgColor: THEME_BG_COLOR, textColor: THEME_TEXT_COLOR, ...profile })),
    'search-history': seed.searchHistory,
    'subscription-cache': seed.subscriptionCache,
    'tab-session': seed.tabSessions,
    'watch-stats': seed.watchStats
  }
  for (const [store, docs] of Object.entries(seededStores)) {
    if (docs?.length) {
      await writeFile(path.join(userDataDir, `${store}.db`), toNedbFile(docs))
    }
  }
  if (seed.downloads?.length) {
    await writeFile(path.join(userDataDir, 'downloads.json'), JSON.stringify(seed.downloads))
  }
  if (seed.notificationHistory?.length) {
    await writeFile(path.join(userDataDir, 'notification-history.json'), JSON.stringify(seed.notificationHistory))
  }

  return userDataDir
}

/**
 * Launches the packed app (dist/main.js) against the given userData directory.
 *
 * @param {string} userDataDir
 * @param {string[]} [extraArgs]
 * @param {object} [options]
 * @param {string} [options.appRoot] repository root containing dist-e2e
 * @param {string} [options.executablePath] Electron executable to launch
 * @param {Record<string, string>} [options.env] additional environment variables
 * @param {(message: import('@playwright/test').ConsoleMessage) => void} [options.onConsole] receives every console message, from the connection on
 * @param {(phase: 'electronConnected'|'windowCreated'|'routeCommitted'|'interactive', page?: import('@playwright/test').Page, electronApp?: import('@playwright/test').ElectronApplication) => void|Promise<void>} [options.onPhase]
 * @param {(page: import('@playwright/test').Page) => void|Promise<void>} [options.onStartupFailure] runs before a window that never became ready is closed
 * @param {boolean} [options.restoreUserDataOnRetry] puts userData back as it was before the launch when a
 *   stalled startup is retried, for tests of one-time startup work such as migrations: the stalled
 *   process may already have done that work, which leaves the retry nothing to do
 * @param {string} [options.userDataSnapshot] internal copy of userData for restoreUserDataOnRetry
 * @param {number} [windowRetry] internal first-window retry count
 */
export async function launchApp(userDataDir, extraArgs = [], options = {}, windowRetry = 0) {
  if (options.restoreUserDataOnRetry && windowRetry === 0) {
    const userDataSnapshot = await mkdtemp(path.join(tmpdir(), 'opentubex-e2e-snapshot-'))
    try {
      await cp(userDataDir, userDataSnapshot, { recursive: true, verbatimSymlinks: true })
      return await launchApp(userDataDir, extraArgs, { ...options, restoreUserDataOnRetry: false, userDataSnapshot }, windowRetry)
    } finally {
      await rm(userDataSnapshot, { recursive: true, force: true })
    }
  }
  const appRoot = options.appRoot ?? repoRoot
  // Force X11 so the app renders on the xvfb display instead of escaping
  // to the user's real Wayland session.
  const env = {
    ...process.env,
    OPENTUBEX_E2E_USER_DATA_DIR: userDataDir,
    ...(crashDumpsDir() ? { OPENTUBEX_E2E_CRASH_DUMPS_DIR: crashDumpsDir() } : {}),
    ELECTRON_OZONE_PLATFORM_HINT: 'x11',
    // Tests expect en-GB strings, which CI's bare "en" system locale resolves
    // to. Pin it so the default locale setting does not follow the host.
    LANG: 'en_GB.UTF-8',
    LANGUAGE: 'en_GB',
    LC_ALL: 'en_GB.UTF-8',
    ...(projectBlocksUnmockedHosts() ? await egressBlockerEnv(loopbackMappedHosts(extraArgs)) : await youtubeProxyEnv()),
    ...options.env,
  }
  delete env.WAYLAND_DISPLAY
  // On Plasma, the app loads KWin scripts into the user's session, which does
  // not manage the test's private display.
  for (const name of ['KDE_FULL_SESSION', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'DESKTOP_SESSION']) {
    delete env[name]
  }
  // Cursor/agent shells may set this, which makes Electron act as Node and
  // reject Chromium launch flags used by Playwright.
  delete env.ELECTRON_RUN_AS_NODE

  // The E2E build lives in its own directory so a running `pnpm dev`
  // (which rebuilds dist/ in development mode) can't clobber it.
  const launchOptions = {
    args: [
      path.join(appRoot, 'dist-e2e', 'main.js'),
      ...extraArgs,
      '--ozone-platform=x11',
      '--mute-audio',
      // Xvfb has no hardware GL, so the app renders in software either way.
      // Trying hardware GL first can hang the GPU process on CI, and then the
      // window never paints. This also keeps geometry independent of the host GPU.
      '--disable-gpu'
    ],
    cwd: appRoot,
    env
  }
  if (options.executablePath) {
    launchOptions.executablePath = options.executablePath
  }

  let electronApp
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      electronApp = await electron.launch(launchOptions)
      break
    } catch (error) {
      // Concurrent Linux launches can transiently fail with ETXTBSY, a
      // startup SIGTRAP, or no diagnostic beyond the launch failure.
      const message = String(error.message)
      const isTransient = ['ETXTBSY', 'SIGTRAP', 'Process failed to launch']
        .some(value => message.includes(value))
      if (!isTransient || attempt === 2) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1000))
    }
  }
  // Listen before waiting for the first window or renderer readiness so startup
  // exceptions cannot disappear before a test gets access to its page fixture.
  const electronProcess = electronApp.process()
  mainProcessIds.set(electronApp, electronProcess.pid)
  const context = electronApp.context()
  const startupErrors = []
  // Keep the stack: a bare message such as a JSON syntax error cannot be traced.
  // Thrown values other than errors, such as events, have an empty stack.
  const recordStartupError = error => startupErrors.push(error.error().stack || error.error().message)
  context.on('weberror', recordStartupError)
  if (options.onConsole) context.on('console', options.onConsole)

  const notifyPhase = async (phase, page) => {
    try {
      await options.onPhase?.(phase, page, electronApp)
    } catch (error) {
      await electronApp.close().catch(() => {})
      throw error
    }
  }
  // Requests sent before a test sets up its mocks, such as automatic refreshes
  // during launch, must not reach the real network. Later routes take precedence.
  if (projectBlocksUnmockedHosts()) await context.route(/^https?:\/\//, unmockedHostBlocker(extraArgs))
  // Tests control WAN reachability independently of the host running them.
  // Page routes can override these replies to exercise real offline recovery.
  await context.route(INTERNET_CHECK_URL, route => route.fulfill({ status: 204 }))
  context.on('page', page => applyContextRoutes(page).catch(() => {}))
  // Covers reloads and later windows. The first document may already exist.
  await context.addInitScript(installRendererAccessors)
  await notifyPhase('electronConnected')

  let page
  try {
    page = await electronApp.firstWindow()
  } catch (error) {
    context.off('weberror', recordStartupError)
    const exited = electronProcess.exitCode !== null || electronProcess.signalCode !== null
      ? Promise.resolve()
      : new Promise(resolve => electronProcess.once('exit', resolve))
    await electronApp.close().catch(() => {})
    await exited
    // A stalled Linux startup can connect without creating a window. Close
    // that process before retrying; persistent failures still fail the test.
    if (error.name !== 'TimeoutError' || windowRetry === 2) throw error
    expect(startupErrors, 'Renderer errors during startup').toEqual([])
    if (options.userDataSnapshot) {
      await rm(userDataDir, { recursive: true, force: true })
      await cp(options.userDataSnapshot, userDataDir, { recursive: true, verbatimSymlinks: true })
    }
    return launchApp(userDataDir, extraArgs, options, windowRetry + 1)
  }
  // Slows the renderer down like a busy CI runner, to reproduce timing flakes
  // locally: E2E_CPU_THROTTLE=4 runs it at a quarter of its speed.
  const cpuThrottleRate = Number(process.env.E2E_CPU_THROTTLE)
  if (cpuThrottleRate > 1) {
    const session = await context.newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottleRate })
  }
  await notifyPhase('windowCreated', page)

  // Fail fast if dist-e2e contains a development build (it would load the
  // dev server on localhost instead of the bundled files). A transient
  // chrome-error page can appear under heavy parallel load - reload once.
  // waitUntil: 'commit' — under heavy parallel load reaching the full 'load'
  // state can take longer than the timeout even though the right URL is
  // already committed; waitForAppReady below covers actual usability.
  try {
    await page.waitForURL(/^app:\/\/bundle/, { timeout: 15_000, waitUntil: 'commit' })
  } catch {
    if (page.url().startsWith('chrome-error://')) {
      await page.reload().catch(() => {})
    }
    try {
      await page.waitForURL(/^app:\/\/bundle/, { timeout: 15_000, waitUntil: 'commit' })
    } catch {
      const url = page.url()
      await electronApp.close().catch(() => {})
      throw new Error(
        `Unexpected app URL ${url}. ${path.join(appRoot, 'dist-e2e')} must contain a production build`
      )
    }
  }
  await notifyPhase('routeCommitted', page)

  // Safety guard: if the userData override ever stops working, abort
  // instead of silently running tests against the user's real profile.
  const actualUserData = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  if (actualUserData !== userDataDir) {
    await electronApp.close().catch(() => {})
    throw new Error(
      `E2E userData isolation failed: expected ${userDataDir}, got ${actualUserData}. ` +
      'Did you run "pnpm run test:e2e:pack" after changing src/main?'
    )
  }

  try {
    await waitForAppReady(page)
    await page.evaluate(installRendererAccessors)
    // Init scripts can miss a reloaded document on CI, so the main process
    // also installs the accessors whenever a document is ready. This is only
    // a fallback, so it must not fail the launch.
    await electronApp.evaluate(({ app, BrowserWindow }, source) => {
      const install = contents => contents.on('dom-ready', () => contents.executeJavaScript(source).catch(() => {}))
      app.on('web-contents-created', (_, contents) => install(contents))
      for (const browserWindow of BrowserWindow.getAllWindows()) install(browserWindow.webContents)
    }, `(${installRendererAccessors})()`).catch(() => {})
    await notifyPhase('interactive', page)
    expect(startupErrors, 'Renderer errors during startup').toEqual([])
  } catch (error) {
    await options.onStartupFailure?.(page)
    await electronApp.close().catch(() => {})
    expect(startupErrors, 'Renderer errors during startup').toEqual([])
    throw error
  } finally {
    context.off('weberror', recordStartupError)
  }

  return { electronApp, page }
}

/**
 * Waits until the renderer has booted far enough to interact with.
 */
export async function waitForAppReady(page) {
  // The top nav, or the TV layout's rail, is rendered once Vue has mounted and the locale has loaded.
  const chrome = page.locator('.topNav, .tvNavRail').filter({ visible: true }).first()
  await expect(chrome).toBeVisible({ timeout: 30_000 })
  if (!await chrome.evaluate(element => element.matches('.tvNavRail'))) {
    await expect(page.locator('.tabBar')).toBeVisible()
  }
  await expect(page.locator('#startup-splash')).toHaveCount(0)
}

/** Opens a new app window through the tab bar's empty-space context menu. */
export async function openNewWindowFromTabBar(app, page) {
  const newWindowPromise = app.electronApp.waitForEvent('window')
  await page.locator(sel.newTabButton).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^New [Ww]indow$/ }).click()
  return newWindowPromise
}

/**
 * Attaches a screenshot of a failure to the HTML report. Never throws: a
 * screenshot that can't be taken (e.g. the window is already closing) is
 * not worth losing the result over.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {import('@playwright/test').Page} page
 * @param {string} name shown as the attachment's title in the report
 */
async function attachScreenshot(testInfo, page, name) {
  try {
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
  } catch {
    // ignored on purpose, see above
  }
}

/**
 * Sets paths that only the main process's native pickers may write (see
 * src/main/settingWriteGuard.js) by answering the next picker.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {import('@playwright/test').Page} page
 * @param {Partial<Record<'externalPlayerExecutable' | 'videoIpBlockScriptPath' | 'ytDlpDownloadFolderPath' | 'ytDlpFfmpegPath' | 'ytDlpPath' | 'ytDlpPlaybackCookiesBrowserProfile' | 'ytDlpPlaybackCookiesPath', string>>} paths
 */
export async function choosePickerPaths({ electronApp }, page, paths) {
  for (const [settingId, filePath] of Object.entries(paths)) {
    await electronApp.evaluate(({ dialog }, filePath) => {
      const showOpenDialog = dialog.showOpenDialog
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = showOpenDialog
        return { canceled: false, filePaths: [filePath] }
      }
    }, filePath)
    const chosen = await page.evaluate(settingId => {
      const pickers = {
        videoIpBlockScriptPath: window.ftElectron.chooseIpBlockRecoveryScript,
        ytDlpDownloadFolderPath: window.ftElectron.ytDlpChooseDownloadFolder,
        ytDlpPlaybackCookiesBrowserProfile: window.ftElectron.ytDlpChooseBrowserProfile,
        ytDlpPlaybackCookiesPath: window.ftElectron.ytDlpChooseCookies,
      }
      return pickers[settingId]?.() ?? window.ftElectron.chooseExecutable(settingId)
    }, settingId)
    expect(chosen).toBe(filePath)
  }
}

/**
 * Answers the next native message box, such as the external player argument
 * confirmation, with the given button index.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {number} response
 */
export async function answerNextMessageBox({ electronApp }, response) {
  await electronApp.evaluate(({ dialog }, response) => {
    const showMessageBox = dialog.showMessageBox
    dialog.showMessageBox = async () => {
      dialog.showMessageBox = showMessageBox
      return { response, checkboxChecked: false }
    }
  }, response)
}

/** The renderer's current viewport size. */
export function getViewport(page) {
  return page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: window.innerHeight
  }))
}

/**
 * Waits until the open bottom sheet, which phones show menus in, has slid in.
 * Its rows move with it, so a click aimed at one while it slides can land on
 * another or between them.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function waitForBottomSheet(page) {
  await settleAnimations(page.locator('[data-bottom-sheet]'))
}

/**
 * Waits until an element's running animations and transitions end.
 *
 * @param {import('@playwright/test').Locator} locator
 * @param {GetAnimationsOptions} [options]
 */
export async function settleAnimations(locator, options) {
  await locator.evaluate((element, options) => Promise.all(element.getAnimations(options)
    .map(animation => animation.finished.catch(() => {}))), options)
}

/**
 * Waits for a subscription popover's opening transition, which scales and moves
 * it. Placing the popover above its toggle retargets that transition, which
 * rejects `finished`, so this waits for Vue's enter classes and the running
 * transitions to end. A click that retries while the popover moves aligns its
 * target with `scrollIntoView`, which scrolls the page and moves the anchored
 * popover only in the next frame, after the click aimed at it.
 * @param {import('@playwright/test').Locator} dropdown
 */
export async function expectProfileDropdownSettled(dropdown) {
  await expect.poll(() => dropdown.evaluate(element =>
    !/\bprofile-dropdown-enter/.test(element.className) && element.getAnimations().length === 0)).toBe(true)
}

/**
 * Resizes the window and waits until the renderer has laid out at the new
 * size, then returns the resulting viewport. Leave out a side to keep it.
 *
 * @param {import('@playwright/test').ElectronApplication} electronApp
 * @param {import('@playwright/test').Page} page
 * @param {{ width?: number, height?: number }} size
 * @param {number} [uiScale] Takes the size in CSS pixels at this UI Scale
 *   instead of in window pixels, and allows sizes below the app's minimum
 */
export async function setWindowSize({ electronApp }, page, size, uiScale) {
  const before = await getViewport(page)
  // Chromium rounds the CSS size to the nearest pixel when zoomed in, else down.
  const round = uiScale > 100 ? Math.round : Math.ceil
  const bounds = uiScale
    ? Object.fromEntries(Object.entries(size).map(([side, value]) => [side, round(value * uiScale / 100)]))
    : size

  const changed = await electronApp.evaluate(({ BrowserWindow }, { bounds, liftMinimum }) => {
    const browserWindow = BrowserWindow.getAllWindows()[0]
    if (liftMinimum) browserWindow.setMinimumSize(1, 1)
    const before = browserWindow.getBounds()
    browserWindow.setBounds({ ...before, ...bounds })
    return ['width', 'height'].filter(side => bounds[side] !== undefined && bounds[side] !== before[side])
  }, { bounds, liftMinimum: Boolean(uiScale) })

  if (uiScale) {
    await expect.poll(() => getViewport(page)).toMatchObject(size)
  } else {
    await expect.poll(async () => {
      const viewport = await getViewport(page)
      return changed.every(side => viewport[side] !== before[side])
    }).toBe(true)
  }
  // The viewport size changes before the resize event is dispatched on a later frame.
  // Wait for it so its listeners cannot undo state the caller sets up next.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

  return await getViewport(page)
}

/**
 * Toggles player fullscreen and waits for the Fullscreen API state.
 *
 * @param {import('@playwright/test').Page} page
 * @param {boolean} fullscreen
 */
export async function setPlayerFullscreen(page, fullscreen) {
  const player = page.locator('.ftVideoPlayer')
  const isFullscreen = await player.evaluate((element) => document.fullscreenElement === element)

  // Under load, the window can fail to change its fullscreen state, which
  // Chromium reports as a fullscreenerror. Only then is pressing again safe.
  for (let attempt = 0; attempt < (isFullscreen === fullscreen ? 0 : 3); attempt++) {
    await page.evaluate(() => {
      window.__e2eFullscreenResult = null
      const record = (event) => {
        document.removeEventListener('fullscreenchange', record)
        document.removeEventListener('fullscreenerror', record)
        window.__e2eFullscreenResult = event.type
      }
      document.addEventListener('fullscreenchange', record)
      document.addEventListener('fullscreenerror', record)
      document.activeElement?.blur()
    })
    await page.keyboard.press('f')

    let result = null
    await expect.poll(async () => {
      result = await page.evaluate(() => window.__e2eFullscreenResult)
      return result
    }).not.toBeNull()
    if (result === 'fullscreenchange') break
  }

  await expect.poll(
    async () => player.evaluate((element) => document.fullscreenElement === element)
  ).toBe(fullscreen)
}

/**
 * Attaches the events a test pushed to `window.__e2eEvents`. Flaky tests use
 * this to record how the app got into a state their failure trace only shows
 * at the end. Like attachScreenshot, it never fails the test.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {import('@playwright/test').Page} page
 */
async function attachRecordedEvents(testInfo, page) {
  try {
    const events = await withTimeout(page.evaluate(() => window.__e2eEvents), 5000)
    if (events?.length) {
      await testInfo.attach('recorded events', { body: JSON.stringify(events, null, 2), contentType: 'application/json' })
    }
  } catch {
    // ignored on purpose, see above
  }
}

/** @type {WeakMap<import('@playwright/test').TestInfo, { attach: (testInfo: import('@playwright/test').TestInfo) => Promise<void>, needsRenderer: boolean }[]>} */
const failureAttachments = new WeakMap()

/**
 * Runs `attach` when the current test fails, while its app is still open.
 * Helpers use it for state only a failure needs, such as what their mocks
 * served. Like attachScreenshot, it never fails the test.
 *
 * @param {(testInfo: import('@playwright/test').TestInfo) => Promise<void>} attach
 * @param {{ needsRenderer?: boolean }} [options] without `needsRenderer`, it
 * also runs after the renderer crashed or stopped responding
 */
export function attachOnFailure(attach, { needsRenderer = true } = {}) {
  let testInfo
  try {
    testInfo = base.info()
  } catch {
    // The Android WebView scripts in tests/android reuse these helpers under
    // node:test, outside a Playwright test.
    return
  }
  failureAttachments.set(testInfo, [...failureAttachments.get(testInfo) ?? [], { attach, needsRenderer }])
}

/**
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {boolean} rendererResponsive
 */
async function runFailureAttachments(testInfo, rendererResponsive) {
  for (const { attach, needsRenderer } of failureAttachments.get(testInfo) ?? []) {
    if (needsRenderer && !rendererResponsive) continue
    try {
      await withTimeout(attach(testInfo), 10_000)
    } catch {
      // ignored on purpose, see above
    }
  }
}

/**
 * Rejects when the promise has not settled within the timeout.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeout
 * @returns {Promise<T>}
 */
function withTimeout(promise, timeout) {
  let timer
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`Timed out after ${timeout}ms`)), timeout) })
  ]).finally(() => clearTimeout(timer))
}

/**
 * Whether the renderer still runs JavaScript, so a failed test's teardown can
 * collect its screenshot and recorded events.
 * @param {import('@playwright/test').Page} page
 */
async function isRendererResponsive(page) {
  try {
    await withTimeout(page.evaluate(() => true), 5000)
    return true
  } catch {
    return false
  }
}

/**
 * Main process IDs by app, read at launch: ElectronApplication.process() can
 * throw once the main process stops answering.
 * @type {WeakMap<import('@playwright/test').ElectronApplication, number | undefined>}
 */
const mainProcessIds = new WeakMap()

/**
 * Lists a process and its descendants with the process types
 * app.getAppMetrics() reports, for when the main process cannot answer.
 * @param {number | undefined} rootPid
 * @returns {{ pid: number, type: string }[]}
 */
function listProcessTree(rootPid) {
  if (process.platform !== 'linux' || rootPid == null) return []
  const children = new Map()
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const parent = Number(readFileSync(`/proc/${entry}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')[1])
      children.set(parent, [...children.get(parent) ?? [], Number(entry)])
    } catch {
      // The process exited while the list was read.
    }
  }
  const types = { renderer: 'Tab', 'gpu-process': 'GPU', utility: 'Utility', zygote: 'Zygote' }
  const processes = []
  const visit = pid => {
    let type = 'Browser'
    try {
      // Chromium rewrites its child processes' command lines with spaces instead of NULs.
      const processType = readFileSync(`/proc/${pid}/cmdline`, 'utf8').match(/--type=([\w-]+)/)?.[1]
      if (processType) type = types[processType] ?? processType
    } catch {
      return
    }
    processes.push({ pid, type })
    for (const child of children.get(pid) ?? []) visit(child)
  }
  visit(rootPid)
  return processes
}

/**
 * Attaches what a renderer that stopped answering is doing. A busy JavaScript
 * loop, a native wait (GPU, media, IPC), a paused debugger and a crash each
 * leave different traces here, which a timed-out action alone does not show.
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {{ electronApp: import('@playwright/test').ElectronApplication, page: import('@playwright/test').Page }} appHandle
 */
async function attachUnresponsiveRendererReport(testInfo, { electronApp, page }) {
  const sections = []
  const settle = async (title, promise, timeout = 3000) => {
    try {
      sections.push(`${title}:\n${JSON.stringify(await withTimeout(promise, timeout), null, 2)}`)
    } catch (error) {
      sections.push(`${title}: ${error.message}`)
    }
  }
  const main = await withTimeout(electronApp.evaluate(({ app, BrowserWindow, webContents }) => ({
    // Their first CPU sample is always 0, so the threads below show CPU time instead.
    metrics: app.getAppMetrics().map(({ pid, type }) => ({ pid, type })),
    webContents: webContents.getAllWebContents().map(contents => ({
      id: contents.id,
      type: contents.getType(),
      url: contents.getURL().slice(0, 200),
      pid: contents.getOSProcessId(),
      crashed: contents.isCrashed(),
      loading: contents.isLoading(),
      waitingForResponse: contents.isWaitingForResponse(),
      devToolsOpened: contents.isDevToolsOpened(),
    })),
    // A hidden or minimized window draws no frames, so animation frames never come.
    windows: BrowserWindow.getAllWindows().map(window => ({
      id: window.id,
      visible: window.isVisible(),
      minimized: window.isMinimized(),
      focused: window.isFocused(),
      bounds: window.getBounds(),
    })),
  })), 3000).catch(error => ({ error: `The main process did not answer: ${error.message}` }))
  sections.push(`Main process view:\n${JSON.stringify(main, null, 2)}`)

  // Per-thread state and CPU time tell a busy main thread from one waiting in
  // the kernel, and which other thread (compositor, media, IO) it waits for.
  // A renderer blocked on another process, such as the GPU process drawing its
  // frames or the browser answering a synchronous call, leaves that process's
  // threads busy or waiting too, so every process is sampled twice to show what
  // runs during the hang rather than since startup.
  if (process.platform === 'linux') {
    const tick = 100
    const sampleDelay = 500
    const read = file => {
      try {
        return readFileSync(file, 'utf8').trim()
      } catch {
        return '?'
      }
    }
    const sample = async pid => {
      const threads = new Map()
      for (const tid of await readdir(`/proc/${pid}/task`)) {
        // Fields after the parenthesized name: state is the first, utime and stime the 12th and 13th.
        const stat = read(`/proc/${pid}/task/${tid}/stat`).replace(/^.*\) /, '').split(' ')
        threads.set(tid, { state: stat[0], cpu: (Number(stat[11]) + Number(stat[12])) / tick })
      }
      return threads
    }
    // A main process that does not answer cannot list its processes, so they
    // come from /proc instead: the main process and every process below it.
    const processes = main.metrics ?? listProcessTree(mainProcessIds.get(electronApp))
    const before = await Promise.all(processes.map(({ pid }) => sample(pid).catch(error => error)))
    await new Promise(resolve => setTimeout(resolve, sampleDelay))
    for (const [index, { pid, type }] of processes.entries()) {
      let after
      try {
        if (before[index] instanceof Error) throw before[index]
        after = await sample(pid)
      } catch (error) {
        sections.push(`${type} ${pid} threads: ${error.message}`)
        continue
      }
      const lines = []
      for (const [tid, { state, cpu }] of after) {
        const delta = cpu - (before[index].get(tid)?.cpu ?? cpu)
        // Renderers list every thread, other processes their main thread and the ones that ran.
        if (type !== 'Tab' && tid !== String(pid) && delta === 0 && state === 'S') continue
        lines.push(`${tid.padStart(7)} ${read(`/proc/${pid}/task/${tid}/comm`).padEnd(16)} ${state} cpu ${cpu.toFixed(2)}s +${delta.toFixed(2)}s wchan ${read(`/proc/${pid}/task/${tid}/wchan`)}`)
      }
      sections.push(`${type} ${pid} threads (state, CPU time, CPU time in the next ${sampleDelay} ms, kernel wait):\n${lines.join('\n')}`)
    }
    sections.push(`Load average: ${loadavg().map(load => load.toFixed(2)).join(' ')}, free memory: ${Math.round(freemem() / 1024 / 1024)} of ${Math.round(totalmem() / 1024 / 1024)} MB`)
  }

  // A renderer paused in the debugger or by a JavaScript dialog reports that to a new session.
  let session
  try {
    session = await withTimeout(page.context().newCDPSession(page), 3000)
    const events = []
    session.on('Debugger.paused', ({ reason, callFrames }) => events.push({
      event: 'Debugger.paused',
      reason,
      stack: callFrames.slice(0, 20).map(frame => `${frame.functionName || '(anonymous)'} ${frame.url}:${frame.location.lineNumber + 1}:${frame.location.columnNumber + 1}`),
    }))
    session.on('Page.javascriptDialogOpening', ({ type, message }) => events.push({ event: 'Page.javascriptDialogOpening', type, message }))
    await settle('Page.enable', session.send('Page.enable').then(() => 'answered'))
    await settle('Debugger.enable', session.send('Debugger.enable').then(() => 'answered'))
    sections.push(`Renderer events after enabling:\n${JSON.stringify(events, null, 2)}`)
  } catch (error) {
    sections.push(`CDP session: ${error.message}`)
  } finally {
    session?.detach().catch(() => {})
  }

  // A minidump holds the native stack of every renderer thread, which names
  // what a main thread waiting in the kernel waits for. Crashpad writes one
  // when the renderer aborts, which attachCrashDumps then attaches.
  // A main process that does not answer gets one too, after the renderers,
  // which exit with it.
  const directory = crashDumpsDir()
  if (process.platform !== 'win32' && directory) {
    const dumpTargets = [
      ...(main.metrics ?? listProcessTree(mainProcessIds.get(electronApp))).filter(({ type }) => type === 'Tab'),
      ...(main.metrics || mainProcessIds.get(electronApp) == null ? [] : [{ pid: mainProcessIds.get(electronApp), type: 'Browser' }]),
    ]
    for (const { pid, type } of dumpTargets) {
      const label = type === 'Tab' ? 'Renderer' : 'Main process'
      const dumps = async () => new Set((await readdir(directory, { recursive: true }).catch(() => []))
        .filter(entry => entry.endsWith('.dmp')))
      const existing = await dumps()
      try {
        process.kill(pid, 'SIGABRT')
      } catch (error) {
        sections.push(`${label} ${pid} minidump: ${error.message}`)
        continue
      }
      let written = []
      for (const deadline = performance.now() + 10_000; written.length === 0 && performance.now() < deadline;) {
        await new Promise(resolve => setTimeout(resolve, 100))
        written = [...await dumps()].filter(entry => !existing.has(entry))
      }
      sections.push(`${label} ${pid} minidump: ${written.length > 0
        ? `aborted it to write ${written.map(entry => path.basename(entry)).join(', ')}, attached as a crash dump`
        : 'aborted it, but crashpad wrote no minidump within 10 s'}`)
    }
  }

  await testInfo.attach('unresponsive renderer', { body: sections.join('\n\n'), contentType: 'text/plain' })
}

/**
 * Base test with an `app` fixture that provides a freshly launched,
 * isolated app instance per test.
 *
 * Customize seeding per test file with:
 *   test.use({ seed: { settings: { ... }, history: [ ... ] } })
 * Use `localeOverrides` to replace packaged locale messages without changing
 * the shared dist-e2e output.
 *
 * `uiScale` is set per project: tests tagged `@scale` also run at 95% and
 * 125%. Read the fixture instead of seeding `settings.uiScale` in those tests.
 */
/**
 * Workers that share an X server can move each other's cursor, steal focus and
 * interrupt drags. On Linux, each worker gets its own Xvfb whenever it is
 * installed; `E2E_XVFB=0` keeps the current display, `E2E_XVFB=1` requires Xvfb.
 */
function usesPrivateDisplay() {
  if (process.env.E2E_XVFB) return process.env.E2E_XVFB !== '0'
  return process.platform === 'linux' &&
    (process.env.PATH ?? '').split(path.delimiter).some(directory => directory && existsSync(path.join(directory, 'Xvfb')))
}

/**
 * Points `DISPLAY` at a new private Xvfb when `usesPrivateDisplay()` allows it,
 * so app windows stay off the user's desktop and get a 1920x1080 screen.
 *
 * @returns {Promise<() => Promise<void>>} stops the X server again
 */
export async function usePrivateDisplay() {
  if (!usesPrivateDisplay()) return async () => {}
  // Newer Xvfb versions give their RandR output 1280x1024 instead of the screen's size, and
  // Chromium sizes its screen, and with it the largest window, from that output.
  // Older versions reject the option that sets the output's size.
  const crtcArgs = spawnSync('Xvfb', ['-help'], { encoding: 'utf8' }).stderr.includes('-crtcs') ? ['-crtcs', '1@1920x1080'] : []
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1920x1080x24', ...crtcArgs, '-nolisten', 'tcp'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe']
  })
  const [display] = await Promise.race([
    once(xvfb.stdio[3], 'data'),
    once(xvfb, 'exit').then(([code]) => { throw new Error(`Xvfb exited with code ${code}`) })
  ])
  process.env.DISPLAY = `:${String(display).trim()}`
  return async () => {
    // The startup race may already have consumed an early exit event.
    if (xvfb.exitCode === null && xvfb.signalCode === null) {
      const exited = once(xvfb, 'exit')
      xvfb.kill()
      await exited
    }
  }
}

/**
 * Playwright's test trace only records API calls for Electron. This records
 * the app's own trace (DOM snapshots, console and network) and the main
 * process output, and attaches them to failed tests. A screencast would slow
 * the tests down by more than half.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {boolean} recordTrace
 */
function recordAppDiagnostics(testInfo, recordTrace) {
  /** @type {import('@playwright/test').ElectronApplication | undefined} */
  let electronApp
  /** @type {string[]} */
  const tracePaths = []
  /** @type {Buffer[]} */
  const output = []

  const stopTracing = async (tracePath) => {
    if (!recordTrace || !electronApp) return
    const app = electronApp
    electronApp = undefined
    try {
      await app.context().tracing.stop(tracePath ? { path: tracePath } : {})
      if (tracePath) tracePaths.push(tracePath)
    } catch {
      // The app may already have exited.
    }
  }

  return {
    /** @param {import('@playwright/test').ElectronApplication} app */
    async start(app) {
      electronApp = app
      const child = app.process()
      for (const stream of [child.stdout, child.stderr]) {
        stream?.on('data', chunk => output.push(chunk))
      }
      if (recordTrace) {
        await app.context().tracing.start({ snapshots: true, screenshots: false, title: testInfo.title })
      }
    },
    /** The main process output so far. */
    output() {
      return Buffer.concat(output).toString()
    },
    /** Keeps the trace of an app that is about to be relaunched. */
    save() {
      return stopTracing(testInfo.outputPath(`app-trace-${tracePaths.length + 1}.zip`))
    },
    /** @param {boolean} failed */
    async finish(failed) {
      await stopTracing(failed ? testInfo.outputPath(`app-trace-${tracePaths.length + 1}.zip`) : undefined)
      if (!failed) {
        await Promise.all(tracePaths.map(tracePath => rm(tracePath, { force: true })))
        return
      }
      // The HTML report opens attachments named "trace" in the trace viewer.
      for (const tracePath of tracePaths) {
        // An app that exits while stopping its trace may not write it.
        if (!existsSync(tracePath)) continue
        // Attaching copies the file into the report's attachments.
        await testInfo.attach('trace', { path: tracePath, contentType: 'application/zip' })
        await rm(tracePath, { force: true })
      }
      if (output.length > 0) {
        await testInfo.attach('main process output', { body: Buffer.concat(output), contentType: 'text/plain' })
      }
    }
  }
}

/**
 * Where every app the current test launches keeps the minidumps of its crashed
 * processes, including apps a test launches with a profile it deletes itself.
 * The test's output directory is uploaded with the results, so the dumps of a
 * test without the `app` fixture are kept too.
 */
export function crashDumpsDir() {
  try {
    return base.info().outputPath('crash-dumps')
  } catch {
    // Called outside a test, such as by the performance comparison scripts.
    return undefined
  }
}

/**
 * Attaches the minidumps of processes that crashed during a failed test, such
 * as a renderer that exited with code 133, or one that stopped responding and
 * attachUnresponsiveRendererReport aborted. The E2E app never uploads them.
 * Symbolize one with the symbols of the Electron version in its name, for
 * example with `minidump_stackwalk`.
 * @param {import('@playwright/test').TestInfo} testInfo
 */
async function attachCrashDumps(testInfo) {
  const directory = testInfo.outputPath('crash-dumps')
  const dumps = (await readdir(directory, { recursive: true }).catch(() => [])).filter(entry => entry.endsWith('.dmp'))
  if (dumps.length === 0) return
  const { version } = JSON.parse(readFileSync(path.join(repoRoot, 'node_modules', 'electron', 'package.json'), 'utf8'))
  for (const dump of dumps) {
    await testInfo.attach(`crash dump (Electron ${version}) ${path.basename(dump)}`, {
      path: path.join(directory, dump),
      contentType: 'application/octet-stream'
    })
  }
}

const STALL_REPORT_DELAY = 20_000

/**
 * Runs a step that normally takes a few seconds, such as launching or closing
 * the app, and attaches what the machine was doing if it takes much longer.
 * On CI, both have stalled for longer than the test timeout, which then cut
 * them off without leaving any trace of the cause.
 * @template T
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} step
 * @param {() => Promise<T>} action
 * @param {() => string} [output] the main process output so far
 * @returns {Promise<T>}
 */
async function reportStall(testInfo, step, action, output) {
  const startedAt = performance.now()
  const timer = setTimeout(() => {
    attachStallReport(testInfo, step, performance.now() - startedAt, output?.() ?? '').catch(() => {})
  }, STALL_REPORT_DELAY)
  try {
    return await action()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} step
 * @param {number} elapsed
 * @param {string} output
 */
async function attachStallReport(testInfo, step, elapsed, output) {
  const run = (command, args) => new Promise(resolve => {
    execFile(command, args, { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(stdout || String(error))
    })
  })
  const read = file => {
    try {
      return readFileSync(file, 'utf8')
    } catch (error) {
      return String(error)
    }
  }
  const megabytes = bytes => `${Math.round(bytes / 1024 / 1024)} MB`
  const sections = [
    // A timer that fires much later than it should means the test worker
    // itself was paused, so the whole machine stalled rather than the app.
    `${step} was still running after ${Math.round(elapsed)} ms. This report was due after ${STALL_REPORT_DELAY} ms.`,
    `Load average: ${loadavg().map(load => load.toFixed(2)).join(' ')}`,
    `Free memory: ${megabytes(freemem())} of ${megabytes(totalmem())}`,
  ]
  if (process.platform === 'linux') {
    for (const resource of ['cpu', 'memory', 'io']) {
      sections.push(`Pressure stall (${resource}):\n${read(`/proc/pressure/${resource}`)}`)
    }
  }
  sections.push(`Main process output:\n${output || '(none yet)'}`)
  // Attach these before listing processes: during a disk stall, `ps` blocks
  // reading the command line of a process stuck on I/O, past its own timeout
  // and the test's, which once left no report at all.
  await testInfo.attach(`stall report (${step})`, { body: sections.join('\n\n'), contentType: 'text/plain' })

  let processes = ''
  if (process.platform === 'linux') {
    // The state and kernel wait channel tell a process blocked on disk or a
    // lock apart from one that is busy or stopped. Kernel threads are left out.
    processes = await run('ps', ['--ppid', '2', '-p', '2', '-N', '-o', 'pid,ppid,stat,etimes,pcpu,rss,wchan:32,args', '--forest'])
  } else if (process.platform !== 'win32') {
    processes = await run('ps', ['-axo', 'pid,ppid,stat,etime,pcpu,rss,command'])
  }
  if (processes) {
    await testInfo.attach(`stall report processes (${step})`, { body: processes, contentType: 'text/plain' })
  }
}

const UNPOSITIONED_VIEWPORT_ERROR = 'Overlay scrollbars need a positioned scroll container'
const UNMAPPED_ICON_ERROR = '[icon-pack] no mapping for'
// Chromium logs every script and eval() it blocks.
const CSP_VIOLATION = /Content Security Policy/
const INLINE_HANDLER_VIOLATION = 'Executing inline event handler'

/**
 * Chromium reports an inline handler as a violation even when the renderer only
 * parses it into an inert document, so tests that feed handler markup on purpose
 * drop those reports and check directly that the handler stays inert.
 * @param {{ cspViolations: string[] }} app
 */
export function dropInlineHandlerViolations(app) {
  const others = app.cspViolations.filter(message => !message.startsWith(INLINE_HANDLER_VIOLATION))
  app.cspViolations.splice(0, Infinity, ...others)
}

export const test = base.extend({
  // Each worker's private X server picks a free display.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a fixture object
  xvfbDisplay: [async ({}, use) => {
    const stopDisplay = await usePrivateDisplay()
    try {
      await use(process.env.DISPLAY)
    } finally {
      await stopDisplay()
    }
  }, { scope: 'worker', auto: true }],
  seed: [{}, { option: true }],
  uiScale: [100, { option: true }],
  launchArgs: [[], { option: true }],
  showTutorial: [false, { option: true }],
  /** POSIX locale such as `en_US` for captures that must not use the tests' pinned en-GB strings. */
  systemLocale: [undefined, { option: true }],
  localeOverrides: [{}, { option: true }],
  /** Runs at each startup phase, e.g. to mock requests the app sends while starting. */
  onPhase: [undefined, { option: true }],

  app: async ({ seed, uiScale, launchArgs, showTutorial, systemLocale, localeOverrides, onPhase: testOnPhase, trace }, use, testInfo) => {
    const userDataDir = await createUserDataDir(uiScale === 100
      ? seed
      : { ...seed, settings: { uiScale, ...seed.settings } })
    const hasLocaleOverrides = Object.keys(localeOverrides).length > 0
    const diagnostics = recordAppDiagnostics(testInfo, (typeof trace === 'string' ? trace : trace.mode) !== 'off')
    /** @type {typeof testOnPhase} */
    const onPhase = async (phase, page, electronApp) => {
      if (phase === 'electronConnected') await diagnostics.start(electronApp)
      await testOnPhase?.(phase, page, electronApp)
    }
    let appRoot
    let appHandle
    let settingUp = true
    try {
      appRoot = hasLocaleOverrides
        ? await mkdtemp(path.join(tmpdir(), 'opentubex-e2e-app-'))
        : repoRoot

      if (hasLocaleOverrides) {
        await cp(path.join(repoRoot, 'dist-e2e'), path.join(appRoot, 'dist-e2e'), {
          recursive: true
        })
        await cp(path.join(repoRoot, '_icons'), path.join(appRoot, '_icons'), {
          recursive: true
        })
        for (const [localePath, messages] of Object.entries(localeOverrides)) {
          const outputPath = path.join(
            appRoot,
            'dist-e2e',
            'static',
            'locales',
            `${localePath}.json.br`
          )
          await writeFile(outputPath, brotliCompressSync(JSON.stringify(messages)))
        }
      }

      // Static scroll containers misplace their overlay scrollbars, which
      // overlayScrollbars.js reports once, also while mounting, without
      // breaking any assertion.
      const scrollbarErrors = []
      // An icon missing from the icon map renders as nothing.
      const unmappedIcons = []
      // The renderer may only run its own scripts. A violation means a script
      // the app needs is blocked, or untrusted markup tried to run one.
      const cspViolations = []
      const launchOptions = {
        appRoot,
        onPhase,
        ...(systemLocale ? { env: { LANG: `${systemLocale}.UTF-8`, LANGUAGE: systemLocale, LC_ALL: `${systemLocale}.UTF-8` } } : {}),
        // Keep the trace and a screenshot of a window that never became ready.
        onStartupFailure: async page => {
          await attachScreenshot(testInfo, page, 'startup failure')
          await diagnostics.save()
        },
        onConsole: message => {
          if (message.type() !== 'error') return
          if (message.text().startsWith(UNPOSITIONED_VIEWPORT_ERROR)) {
            scrollbarErrors.push(message.text())
          } else if (message.text().startsWith(UNMAPPED_ICON_ERROR)) {
            unmappedIcons.push(message.text())
          } else if (CSP_VIOLATION.test(message.text())) {
            cspViolations.push(message.text())
          }
        }
      }

      // Drops requests from an earlier test's app that was still closing.
      takeBlockedRequests()
      const { electronApp, page } = await reportStall(testInfo, 'launching the app', () => launchApp(userDataDir, launchArgs, launchOptions), diagnostics.output)

      /** Runs an optional checkpoint with the exited process before launching again. */
      const relaunch = async (beforeLaunch) => {
        // Wait until the old process has fully exited, otherwise it still owns
        // the single-instance lock for this userData dir and the new instance
        // immediately exits again.
        const oldProcess = appHandle.electronApp.process()
        const exited = new Promise((resolve) => oldProcess.once('exit', resolve))
        await diagnostics.save()
        await reportStall(testInfo, 'closing the app', () => appHandle.electronApp.close(), diagnostics.output)
        await exited
        await beforeLaunch?.(oldProcess)
        const next = await reportStall(testInfo, 'launching the app', () => launchApp(userDataDir, launchArgs, launchOptions), diagnostics.output)
        appHandle.electronApp = next.electronApp
        appHandle.page = next.page
        return next
      }

      // Tests that provoke violations on purpose remove them from this list.
      appHandle = { electronApp, page, userDataDir, relaunch, cspViolations }

      if (!showTutorial && seed.freshProfile) {
        const tutorial = page.locator('.tutorialOverlay')
        await expect(tutorial).toBeVisible()
        await tutorial.getByRole('button', { name: 'Skip', exact: true }).click()
        await expect(tutorial).toBeHidden()
      }

      settingUp = false
      await use(appHandle)
      expect.soft(scrollbarErrors, 'Overlay scrollbar containers must not be static').toEqual([])
      expect.soft(unmappedIcons, 'Every icon the app shows must be in the icon map').toEqual([])
      expect.soft(cspViolations, 'The renderer must not violate its Content-Security-Policy').toEqual([])
    } finally {
      // A failed launch has not set the test's status yet.
      const failed = settingUp || testInfo.status !== testInfo.expectedStatus
      // A hung renderer never answers a screenshot or evaluate, which would
      // use up the test timeout before the trace and main process output
      // below are attached.
      if (appHandle && failed && await isRendererResponsive(appHandle.page)) {
        await attachScreenshot(testInfo, appHandle.page, 'failure')
        await attachRecordedEvents(testInfo, appHandle.page)
        await runFailureAttachments(testInfo, true)
      } else if (appHandle && failed) {
        testInfo.annotations.push({ type: 'warning', description: 'The renderer stopped responding or crashed, so no failure screenshot was taken' })
        await attachUnresponsiveRendererReport(testInfo, appHandle).catch(() => {})
        await runFailureAttachments(testInfo, false)
      }
      await diagnostics.finish(failed)
      if (appHandle) {
        await reportStall(testInfo, 'closing the app', () => appHandle.electronApp.close().catch(() => {}), diagnostics.output)
      }
      if (failed) await attachCrashDumps(testInfo)
      const blockedRequests = [...new Set(takeBlockedRequests())]
      // Requests from the main process and its child processes, which
      // Playwright cannot mock. They fail instead of reaching real hosts.
      if (blockedRequests.length > 0) {
        testInfo.annotations.push({ type: 'warning', description: `Blocked unmocked requests: ${blockedRequests.join(', ')}` })
      }
      await rm(userDataDir, { recursive: true, force: true })
      if (hasLocaleOverrides && appRoot) {
        await rm(appRoot, { recursive: true, force: true })
      }
    }
  },

  // Convenience: `page` resolves to the app's window.
  page: async ({ app }, use) => {
    await use(app.page)
  }
})

export { expect }

/**
 * Adds classes that stand in for a platform layout, such as `capacitorPhoneLayout`,
 * to `.app`, and keeps them when Vue replaces its classes, for example when
 * keyboard navigation starts.
 * @param {import('@playwright/test').Page} page
 * @param {...string} classNames
 */
export async function keepAppClasses(page, ...classNames) {
  await page.evaluate((classNames) => {
    const app = document.querySelector('.app')
    // Adding a class rewrites the attribute even when it is already there.
    const restore = () => classNames.every(name => app.classList.contains(name)) || app.classList.add(...classNames)
    restore()
    new MutationObserver(restore).observe(app, { attributeFilter: ['class'] })
  }, classNames)
}

/** Waits until a window opened from its header button has finished morphing out of it. */
async function expectSettingsWindowSettled(page) {
  // The Android tests share this helper, so it can't use window.$store.
  await expect.poll(() => page.evaluate(() => (
    document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getSettingsWindowMorphing
  ))).toBe(false)
}

async function openQuickSettings(page) {
  await page.locator('.profileTrigger').click()
  const menu = page.locator('.quickSettingsMenu')
  await expect(menu).toBeVisible()
  if (await menu.locator('.profileList').isVisible()) {
    await menu.press('Escape')
  }
}

/**
 * Clicks an element unless it is hidden or removed before the click.
 * @param {import('@playwright/test').Locator} locator
 * @returns {Promise<boolean>} whether it was clicked
 */
async function clickIfPresent(locator) {
  const [element] = await locator.filter({ visible: true }).elementHandles()
  if (!element) return false
  try {
    // Unlike a locator, a handle fails as soon as its element is removed.
    await element.click()
    return true
  } catch (error) {
    if (await element.evaluate(element => element.isConnected)) throw error
    return false
  }
}

/**
 * Clicks a shortcut in the header, or its Quick Settings entry where the header
 * has no room for it. The header measures its room a few frames after a resize,
 * so the shortcut can still move from one to the other meanwhile.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} headerButton
 * @param {import('@playwright/test').Locator} menuEntry
 */
async function clickHeaderShortcut(page, headerButton, menuEntry) {
  if (await clickIfPresent(headerButton)) return
  await openQuickSettings(page)
  const visibleHeaderButton = headerButton.filter({ visible: true })
  await expect(menuEntry.or(visibleHeaderButton).first()).toBeVisible()
  if (await clickIfPresent(menuEntry)) return
  const menu = page.locator('.quickSettingsMenu')
  await menu.press('Escape')
  await expect(menu).toBeHidden()
  await visibleHeaderButton.click()
}

/**
 * Navigates via the side nav. Some routes appear twice in the side nav
 * (regular entry + "more options" flyout), so this clicks the first one.
 */
export async function goTo(page, route) {
  if (route === 'downloads') {
    await clickHeaderShortcut(
      page,
      page.locator('.topNav .downloadsButton'),
      page.getByRole('dialog', { name: 'Quick settings', exact: true }).getByRole('button', { name: 'Downloads', exact: true })
    )
    await expect(page.getByRole('dialog', { name: 'Downloads', exact: true })).toBeVisible()
    await expectSettingsWindowSettled(page)
    return
  }

  if (route === 'settings') {
    // The TV layout's rail replaces the header's Settings button.
    await clickHeaderShortcut(
      page,
      page.locator('.topNav .settingsButton, .tvNavRail [data-settings-window-icon="settings"]'),
      page.locator('.allSettingsShortcut')
    )
    await expect(page.locator('.settingsWindow')).toBeVisible()
    await expect(page.locator('.quickSettingsMenu')).toBeHidden()
    await expectSettingsWindowSettled(page)
    return
  }

  // The TV layout's rail lists every page.
  const railLink = page.locator(`.tvNavRail a[href="#/${route}"]`)
  if (await railLink.isVisible()) {
    await railLink.click()
    await expect(page).toHaveURL(new RegExp(`#/${route}`))
    if (route === 'home') await expect(page.locator('.homePage')).toHaveAttribute('aria-busy', 'false')
    return
  }

  // Mobile navigation slides offscreen while scrolling down. Scrolling to the
  // top reveals it before either a route link or the More button is clicked.
  if (await page.locator('.sideNav').evaluate(nav =>
    getComputedStyle(nav).getPropertyValue('--hide-on-scroll').trim() === '1'
  )) {
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.locator('.sideNav')).not.toHaveClass(/scrollHidden/)
  }
  const visibleLink = () => page.locator(sel.sideNavLink(route)).first()
  const moreButton = page.locator('.sideNav .moreOptionNav')
  // Entry lives in the "More" flyout in the collapsed mobile side nav. A desktop
  // nav that was just expanded renders its links a moment later, so wait for
  // the link instead of clicking its hidden More button.
  if (await visibleLink().count() === 0 && await moreButton.isVisible()) {
    await moreButton.click()
    // More opens a bottom sheet, whose links move while it slides in.
    await waitForBottomSheet(page)
  }
  await visibleLink().click()
  await expect(page).toHaveURL(new RegExp(`#/${route}`))
  if (route === 'home') {
    // Home mounts its sections over several frames, then inserts its empty
    // state above them. A click in between can press a control and release
    // over the empty state.
    await expect(page.locator('.homePage')).toHaveAttribute('aria-busy', 'false')
  }
}

/**
 * Opens the More menu of the visible playlist header.
 * @param {import('@playwright/test').Page} page
 * @param {string} name matched case-insensitively, as tests run in both en-US and en-GB
 * @returns {Promise<import('@playwright/test').Locator>} the menu item with this name
 */
export async function openPlaylistMenuItem(page, name) {
  await page.locator('.playlistOptions').filter({ visible: true }).getByRole('button', { name: 'More', exact: true }).click()
  return page.getByRole('menu').getByRole('menuitem', { name })
}

/** Opens Settings and selects one category in the two-column modal layout. */
export async function goToSettingsSection(page, section) {
  // A window still playing its leave animation is visible but about to be
  // removed, so it must be reopened rather than reused. Closing into the
  // header button morphs it out with JavaScript hooks, without the leave class.
  const reusable = await page.locator('.settingsWindow:not(.settings-window-leave-active)').isVisible() &&
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getSettingsWindowOpen)
  if (!reusable) {
    await expect(page.locator('.settingsWindow')).toBeHidden()
    await goTo(page, 'settings')
  }
  const { category, tab } = resolveSettingsSection(section)
  await page.locator(`.settingsMenu [data-section="${category}"]`).click()
  const content = page.locator(`.settingsContent > [data-section="${category}"]`)
  // Where its tab bar's labels don't fit, a category lists its tabs instead.
  const tabList = page.locator('.settingsSectionTabList')
  await expect(content.or(tabList)).toBeVisible()
  // A category that mounts hidden, as on phones, learns whether its labels fit once it shows.
  const tabBar = page.locator('.settingsWindow .settingsSectionTabs')
  if (await tabBar.count() > 0) await expect(tabBar).toHaveAttribute('data-labels-fit', /^(true|false)$/)
  if (await tabList.isVisible()) {
    await (tab ? tabList.locator(`[data-settings-subsection="${tab}"]`) : tabList.locator('[data-settings-subsection]').first()).click()
    await expect(content).toBeVisible()
    return content
  }
  // A category opens on its first tab, not the one it showed last.
  const tabButton = tab
    ? page.locator(`.settingsWindow [data-settings-tab="${tab}"]`)
    : page.locator('.settingsWindow [data-settings-tab]').first()
  if (tab || await tabButton.count() > 0) {
    await tabButton.click()
    await expect(tabButton).toHaveAttribute('aria-selected', 'true')
  }
  return content
}

/**
 * Turns an indicator on or off in the menu of the Settings header.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
export async function toggleSettingsIndicator(page, name) {
  const button = page.locator('.settingsHeaderActions').getByRole('button', { name: 'Indicators', exact: true })
  await button.click()
  const toggle = page.locator('.optionSwitches').getByRole('checkbox', { name, exact: true })
  const checked = await toggle.isChecked()
  // The switch's label covers its checkbox.
  await page.locator('.optionSwitches .switch-label').filter({ hasText: name }).first().click()
  await expect(toggle).toBeChecked({ checked: !checked })
  await toggle.press('Escape')
  await expect(toggle).toHaveCount(0)
  await expect(button).toBeFocused()
}

/**
 * Opens the closed Advanced options disclosures in a part of Settings.
 * @param {import('@playwright/test').Locator} scope
 */
export async function openAdvancedSettings(scope) {
  const closed = scope.locator('details[data-settings-advanced]:not([open]) > summary')
  while (await closed.count() > 0) {
    await closed.first().click()
  }
}

/**
 * Matches the body class of the theme that the default System Default mode
 * shows for a color scheme: Tally Dark or Tally Light.
 * @param {'dark' | 'light'} colorScheme
 */
export function defaultThemeClass(colorScheme) {
  return new RegExp(`\\b${colorScheme === 'dark' ? 'openTubeXDark' : 'openTubeXLight'}\\b`)
}

/** The Appearance settings button that opens the theme gallery. */
export function themeGalleryButton(page) {
  return page.locator('.settingsWindow:visible .themePickerButton')
}

/**
 * Opens the theme gallery from the Appearance settings and returns it.
 * @param {import('@playwright/test').Page} page
 */
export async function openThemeGallery(page) {
  const gallery = page.locator('.themeGallery')
  // Closing theme discovery or the theme editor returns to an open gallery.
  await expect(page.locator('.themeGallery:visible, .settingsWindow:visible .themePickerButton:visible').first()).toBeVisible()
  if (!await gallery.isVisible()) await themeGalleryButton(page).click()
  await expect(gallery).toBeVisible()
  return gallery
}

/**
 * Opens the custom theme editor from the theme gallery, for the named custom
 * theme or for a new one.
 * @param {import('@playwright/test').Page} page
 * @param {string | null} [themeName]
 */
export async function openCustomThemeEditor(page, themeName = null) {
  const gallery = await openThemeGallery(page)
  if (themeName === null) {
    await gallery.getByRole('button', { name: 'Create custom theme', exact: true }).click()
  } else {
    const card = gallery.locator('.themeCard').filter({ has: page.locator('.optionName').getByText(themeName, { exact: true }) })
    // The theme is in the light or the dark list.
    for (const tab of await gallery.getByRole('tab').all()) {
      if (await card.count() > 0) break
      await tab.click()
    }
    await card.getByRole('button', { name: 'Edit custom theme', exact: true }).click()
  }
  await expect(page.locator('.customThemeEditor')).toBeVisible()
}

/** @param {import('@playwright/test').Page} page */
export async function openThemeDiscovery(page) {
  const gallery = await openThemeGallery(page)
  await gallery.getByRole('button', { name: 'Discover themes', exact: true }).click()
  await expect(page.locator('.themeDiscovery')).toBeVisible()
}

/**
 * Shows the light or dark theme list of the theme gallery and returns it.
 * @param {import('@playwright/test').Locator} gallery
 * @param {'Light theme' | 'Dark theme'} list
 */
export async function showThemeList(gallery, list) {
  await gallery.getByRole('tab', { name: new RegExp(`^${list}`) }).click()
  const panel = gallery.getByRole('tabpanel', { name: list, exact: true })
  await expect(panel).toBeVisible()
  return panel
}

/**
 * Picks a theme mode and the light or dark theme in the theme gallery, then
 * returns to the Appearance settings.
 * @param {import('@playwright/test').Page} page
 * @param {{ mode?: 'System default' | 'Light' | 'Dark', light?: string, dark?: string }} choice
 */
export async function chooseTheme(page, { mode, light, dark }) {
  const gallery = await openThemeGallery(page)
  if (mode) {
    await gallery.getByRole('radiogroup', { name: 'Base Theme' }).getByRole('radio', { name: mode, exact: true }).check()
  }
  for (const [list, theme] of [['Light theme', light], ['Dark theme', dark]]) {
    if (theme) await (await showThemeList(gallery, list)).getByRole('radio', { name: theme, exact: true }).check()
  }
  await page.locator('.settingsBackButton').click()
  await expect(gallery).toBeHidden()
}

// Each editor opens from the settings it belongs with, and the player's
// editors share one customizer with a tab for each.
const INTERFACE_CUSTOMIZERS = {
  navigation: { section: 'appearance-navigation', launcher: 'Customize navigation' },
  'quick settings': { section: 'appearance-navigation', launcher: 'Customize quick settings' },
  'subscription tabs': { section: 'subscriptions', launcher: 'Customize subscription tabs' },
  'watch page': { section: 'layout', launcher: 'Customize watch page' },
  'control bar': { section: 'player', launcher: 'Customize player', tab: 'controlBar' },
  'fullscreen actions': { section: 'player', launcher: 'Customize player', tab: 'fullscreenActions' },
  'mini player': { section: 'player', launcher: 'Customize player', tab: 'miniPlayer' }
}

/**
 * Opens the customizer of one of the interface editors from its settings, and
 * selects the editor's tab when the customizer has several.
 * @param {import('@playwright/test').Page} page
 * @param {keyof typeof INTERFACE_CUSTOMIZERS} editor
 */
export async function openInterfaceCustomizer(page, editor) {
  const { section, launcher, tab } = INTERFACE_CUSTOMIZERS[editor]
  const content = await goToSettingsSection(page, section)
  await content.getByRole('button', { name: launcher, exact: true }).click()
  const customizer = page.locator('.interfaceCustomizer')
  await expect(customizer).toBeVisible()
  if (tab) {
    const tabButton = customizer.locator(`[data-settings-subpage-tab="${tab}"]`)
    await expect(customizer.locator('.customizerTabs')).toHaveAttribute('data-labels-fit', /^(true|false)$/)
    // Where its tab bar's labels don't fit, the customizer lists its tabs instead.
    if (await tabButton.isHidden()) {
      await customizer.locator(`[data-settings-subpage$="-${tab}"]`).click()
      return customizer.filter({ visible: true })
    }
    await tabButton.click()
    await expect(tabButton).toHaveAttribute('aria-selected', 'true')
  }
  return customizer
}

/**
 * Presses a mouse side button over the center of the locator, as Chromium
 * reports it for real mice.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} locator
 * @param {'back' | 'forward'} button
 */
export async function pressMouseSideButton(page, locator, button) {
  const box = await locator.boundingBox()
  expect(box, 'Side button target is not visible').not.toBeNull()
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', ...point, button, buttons: button === 'back' ? 8 : 16, clickCount: 1
    })
    await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button, buttons: 0, clickCount: 1 })
  } finally {
    await session.detach()
  }
}

/**
 * Starts collecting the CSS animations that play from here on. The classes that
 * trigger them are cleared once they have run, so waiting on the class instead
 * would be a race.
 *
 * @param {import('@playwright/test').Page} page
 */
export function recordAnimations(page) {
  return page.evaluate(() => {
    window.__playedAnimations = []
    document.addEventListener('animationstart', (event) => {
      window.__playedAnimations.push(event.animationName)
    }, true)
  })
}

/**
 * Waits for an animation recorded by `recordAnimations` to have played. Scoped
 * styles suffix the keyframes name with a hash, hence the prefix match.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
export function expectAnimation(page, name) {
  return expect.poll(() => page.evaluate(
    (animationName) => (window.__playedAnimations ?? []).some(played => played.startsWith(animationName)),
    name
  )).toBe(true)
}

const ANCHORED_POPUPS_PREFIX = '[e2e anchored popups]'

/**
 * Records the elements that use CSS anchor positioning, the changes of their
 * inline styles and of their ancestors', and every animation and transition,
 * and attaches the last 1000 lines as `anchored popups` when the test fails.
 * The record leaves the page in console messages, so it survives a renderer
 * crash, such as Chromium's CHECK on stale anchor position dependencies in
 * cc::TransformTree::UpdateAllTransforms. It reads only inline styles and
 * events, never layout or computed styles, so it doesn't change when the page
 * renders.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function recordAnchoredPopups(page) {
  /** @type {string[]} */
  const records = []
  page.on('console', (message) => {
    const text = message.text()
    if (!text.startsWith(ANCHORED_POPUPS_PREFIX)) return
    records.push(text.slice(ANCHORED_POPUPS_PREFIX.length + 1))
    // The state before a failure matters most
    if (records.length > 1000) records.shift()
  })
  attachOnFailure(async (testInfo) => {
    if (records.length > 0) {
      await testInfo.attach('anchored popups', { body: records.join('\n'), contentType: 'text/plain' })
    }
  }, { needsRenderer: false })
  await page.evaluate((prefix) => {
    const anchoredSelector = '[style*="anchor-name"], [style*="position-anchor"]'
    /** @param {Element} element */
    const describe = (element) => {
      const id = element.id ? `#${element.id}` : ''
      const classes = typeof element.className === 'string' && element.className.trim() !== ''
        ? `.${element.className.trim().split(/\s+/).join('.')}`
        : ''
      return `${element.tagName.toLowerCase()}${id}${classes}`
    }
    /** @param {Element} element */
    const inlineGeometry = (element) => {
      const style = /** @type {HTMLElement} */ (element).style
      if (!style) return ''
      return ['anchorName', 'positionAnchor', 'translate', 'transform', 'scale', 'left', 'top', 'bottom']
        .filter(name => style[name])
        .map(name => `${name}: ${style[name]}`)
        .join('; ')
    }
    const anchored = () => [...document.querySelectorAll(anchoredSelector)]
    /** @param {string} line */
    const log = line => console.debug(`${prefix} ${Math.round(performance.now())}ms ${line}`)
    const logAnchored = () => {
      const elements = anchored()
      log(`  ${elements.length} anchored: ${elements.map(element => `${describe(element)} {${inlineGeometry(element)}}`).join(' | ') || 'none'}`)
    }
    /** Whether the element is an anchored element or contains one */
    const isRelevant = element => element instanceof Element &&
      (element.matches(anchoredSelector) || anchored().some(other => element.contains(other)))

    new MutationObserver((mutations) => {
      let changed = false
      // Several changes of one element in a batch end in the same style
      const styled = new Set()
      for (const mutation of mutations) {
        if (mutation.type === 'attributes') {
          const element = /** @type {Element} */ (mutation.target)
          const value = element.getAttribute('style') ?? ''
          if (styled.has(element) || !/anchor|translate|transform|scale/.test(`${mutation.oldValue ?? ''} ${value}`) || !isRelevant(element)) continue
          styled.add(element)
          log(`style ${describe(element)} {${inlineGeometry(element)}}`)
          changed = true
        } else {
          for (const node of [...mutation.addedNodes, ...mutation.removedNodes]) {
            if (!(node instanceof Element)) continue
            const matches = [...(node.matches(anchoredSelector) ? [node] : []), ...node.querySelectorAll(anchoredSelector)]
            if (matches.length === 0) continue
            log(`${mutation.addedNodes.length > 0 && [...mutation.addedNodes].includes(node) ? 'added' : 'removed'} ${matches.map(describe).join(', ')}`)
            changed = true
          }
        }
      }
      if (changed) logAnchored()
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true })

    for (const type of ['animationstart', 'animationend', 'animationcancel', 'transitionstart', 'transitionend', 'transitioncancel']) {
      // Also those that start before an anchor exists, such as the settings window opening
      document.addEventListener(type, (event) => {
        const name = 'animationName' in event ? event.animationName : /** @type {TransitionEvent} */ (event).propertyName
        log(`${type} ${name} on ${describe(/** @type {Element} */ (event.target))}`)
      }, { capture: true, passive: true })
    }
    logAnchored()
  }, ANCHORED_POPUPS_PREFIX)
}

/** Common locators, kept in one place so selector changes only hit here. */
/** Searches for text, or opens a link, from the header's search box. */
export async function submitSearch(page, text) {
  await page.locator(sel.searchInput).fill(text)
  await page.locator(sel.searchInput).press('Enter')
}

export const sel = {
  searchInput: '.topNav .searchInput input.ft-input',
  sideNavLink: (route) => `:is(.sideNav, .moreOptionContainer) a[href="#/${route}"]:visible`,
  // Watch pages hide the closed side bar, whose links scripts can still click
  sideNavRouteLink: (route) => `:is(.sideNav, .moreOptionContainer) a[href="#/${route}"]`,
  tabs: '.tabBar .tab',
  activeTab: '.tabBar .tab.active',
  newTabButton: '.tabBar .newTabButton',
  tabOrganizerButton: '.tabBar .tabOrganizerButton',
  // Keyboard accelerators (Alt+Arrow) are handled by the Electron menu and
  // don't fire from synthesized input, so tests click these buttons instead.
  backButton: '.topNav button[title^="Back"]',
  forwardButton: '.topNav button[title^="Forward"]',
  video: 'video'
}
