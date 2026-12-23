import { Capacitor } from '@capacitor/core'
import { registerPluginOnce } from '../helpers/capacitorPlugins.js'
import { computed, shallowReactive, watch } from 'vue'
import { isAppHidden } from '../helpers/appVisibility.js'
import { getCapacitorTabPreviewRegion } from '../helpers/capacitorTabPreviewRegion.js'
import { isRendered } from '../helpers/rendered.js'
import { canCaptureCapacitorTab, createCapacitorPreviewCache } from './capacitorPreviewCache.js'
import { clearCapacitorTabAvatars } from './capacitorTabAvatars.js'
import { tabPreviewFilter } from './tabPreviewFilter.js'
import {
  clearStoredTabImages,
  readStoredTabImages,
  removeStoredTabImage,
  removeStoredTabImages,
  writeStoredTabImage
} from './capacitorTabImageStorage.js'

const Screenshot = registerPluginOnce('Screenshot')
const PREVIEW_PREFIX = 'preview-'
const cache = createCapacitorPreviewCache(capturePage, shallowReactive(new Map()), 24, {
  write: (id, entry) => writeStoredTabImage(PREVIEW_PREFIX + id, entry),
  remove: id => removeStoredTabImage(PREVIEW_PREFIX + id),
}, () => tabPreviewFilter.value)
let timer
// Whether `timer` will capture the presented tab.
let capturePending = false
// Bumped whenever previews are discarded, so a slow disk read cannot bring them back.
let discardRevision = 0

function discardPreviews() {
  discardRevision += 1
  cache.clear()
}

/** Clear the stored previews and channel avatars from Storage settings. */
export async function clearCapacitorTabImages() {
  discardPreviews()
  clearCapacitorTabAvatars()
  await clearStoredTabImages()
}

export function getCapacitorTabPreview(tab) {
  return cache.get(tab)
}

export function prepareForTabOrganizer() {
  // Open from the last-seen preview without a native capture on the input path.
  // Discard pending captures before the overlay or live-page animation can paint.
  clearTimeout(timer)
  capturePending = false
  cache.invalidate()
}

export function initializeCapacitorTabPreviews(store, pageSwipe, tabsReady = Promise.resolve(), isTabLoading = () => false, getHiddenTabs = () => []) {
  if (!process.env.IS_CAPACITOR || !Capacitor.isPluginAvailable('Screenshot')) return () => {}
  let disposed = false
  const getOpenTabs = () => [...store.getters.getTabs, ...getHiddenTabs()]
  const canCapture = () => !pageSwipe.value && canCaptureCapacitorTab(store.getters, !isAppHidden()) && !hasVisibleOverlay()
  const captureCurrent = async () => {
    clearTimeout(timer)
    capturePending = false
    if (!canCapture()) return
    // Page loaders do not mark mobile tabs as loading. Keep the last-seen
    // preview until the spinner is gone instead of capturing a blank page.
    if (isTabLoading(store.getters.getPresentedTabId)) {
      capturePending = true
      timer = setTimeout(captureCurrent, 600)
      return
    }
    await cache.capture(store.getters.getPresentedTab)
  }
  const schedule = () => {
    cache.invalidate()
    clearTimeout(timer)
    capturePending = true
    timer = setTimeout(captureCurrent, 600)
  }
  // Invalidate before the pages move, including a swipe cancelled on the same tab.
  const stopSwipe = watch(() => !!pageSwipe.value, schedule, { flush: 'sync' })
  const stopEnabled = watch(() => store.getters.getShowTabPreviews, () => {
    if (store.getters.getShowTabPreviews) return
    discardPreviews()
    removeStoredTabImages(PREVIEW_PREFIX).catch(() => {})
  }, { immediate: true, flush: 'sync' })
  const stop = watch(() => [
    store.getters.getShowTabPreviews,
    store.getters.isAnyPromptOpen,
    store.getters.getSettingsWindowOpen,
    store.getters.getSettingsWindowMorphing,
    store.getters.getActiveTabId,
    store.getters.getPresentedTabId,
    ...store.getters.getTabs.map(tab => `${tab.id}:${tab.route.fullPath}:${tab.isLoading}:${tab.refreshKey}:${tab.loadState}`)
  ], () => {
    cache.prune(getOpenTabs())
    schedule()
  }, { immediate: true, flush: 'sync' })
  const restoreRevision = discardRevision
  Promise.all([readStoredTabImages(PREVIEW_PREFIX), tabsReady]).then(([stored]) => {
    if (disposed || restoreRevision !== discardRevision || !store.getters.getShowTabPreviews) return
    cache.restore(new Map([...stored].map(([name, entry]) => [name.slice(PREVIEW_PREFIX.length), entry])), getOpenTabs())
  }).catch(error => console.warn('Failed to restore mobile tab previews:', error))
  // Images and video can become ready after the route's initial screenshot.
  // Keep the last-seen image current without capturing when the organizer opens.
  const contentEvents = ['scroll', 'load', 'loadeddata', 'playing', 'seeked']
  // Many thumbnails load at once, such as while a feed renders at startup, and
  // measuring each one would lay out the page every time. While a capture is
  // pending anyway, only postpone it. Otherwise measure them together in the
  // next frame, which lays out the page anyway.
  const loadedTargets = new Set()
  let loadedFrame = 0
  const scheduleForContent = event => {
    if (capturePending || event.type === 'scroll' || !(event.target instanceof Element)) {
      schedule()
      return
    }
    loadedTargets.add(event.target)
    loadedFrame ||= requestAnimationFrame(() => {
      loadedFrame = 0
      const targets = [...loadedTargets]
      loadedTargets.clear()
      if (targets.some(isInViewport)) schedule()
    })
  }
  for (const event of contentEvents) document.addEventListener(event, scheduleForContent, true)
  document.addEventListener('visibilitychange', schedule)
  window.addEventListener('resize', schedule)
  return () => {
    disposed = true
    stop()
    stopEnabled()
    stopSwipe()
    clearTimeout(timer)
    capturePending = false
    if (loadedFrame) cancelAnimationFrame(loadedFrame)
    loadedTargets.clear()
    cache.clear()
    for (const event of contentEvents) document.removeEventListener(event, scheduleForContent, true)
    document.removeEventListener('visibilitychange', schedule)
    window.removeEventListener('resize', schedule)
  }
}

/**
 * Starts the previews of the app's tabs, which pause while the header's page
 * swipe or the tab organizer pull runs or prewarms, and skip loading tabs.
 * @param {import('vuex').Store} store
 * @param {object} gestures
 * @param {import('vue').Ref<object | null>} gestures.pageSwipe
 * @param {import('vue').Ref<boolean>} gestures.organizerSwipeActive
 * @param {import('vue').Ref<boolean>} gestures.organizerPrewarming
 * @param {Promise<void>} tabsReady
 * @param {{ isTabLoading: (tabId: string) => boolean }} navigation
 * @param {() => object[]} [getHiddenTabs] tabs that turning tabs off hid, which keep their previews
 * @returns {() => void} stops the previews
 */
export function initializeAppTabPreviews(store, { pageSwipe, organizerSwipeActive, organizerPrewarming }, tabsReady, navigation, getHiddenTabs) {
  return initializeCapacitorTabPreviews(
    store,
    computed(() => pageSwipe.value || organizerSwipeActive.value || organizerPrewarming.value),
    tabsReady,
    tabId => navigation.isTabLoading(tabId),
    getHiddenTabs
  )
}

/**
 * Images and videos outside the viewport, including those of background tabs
 * and lazy loading below the fold, cannot change the screenshot.
 * @param {Element} target
 */
function isInViewport(target) {
  if (!target.isConnected || !isRendered(target)) return false
  const rect = target.getBoundingClientRect()
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
}

function hasVisibleOverlay() {
  return [...document.querySelectorAll('[role="dialog"], [role="menu"], .settingsWindow')]
    // Overlays left open in a background tab keep their layout, so their size alone doesn't tell.
    .some(element => isRendered(element) && element.getBoundingClientRect().width > 0 && getComputedStyle(element).visibility !== 'hidden')
}

async function capturePage() {
  const { width, top, height } = getCapacitorTabPreviewRegion()
  if (height <= 0 || width <= 0) return null
  const targetWidth = Math.min(640, Math.round(width))
  const cropHeight = Math.min(height, width * 9 / 16)
  const { dataUrl } = await Screenshot.take({
    width: targetWidth,
    height: Math.max(1, Math.round(targetWidth * cropHeight / width)),
    top: top / window.innerHeight,
    cropHeight: cropHeight / window.innerHeight,
  })
  return hasVisibleOverlay() ? null : dataUrl
}
