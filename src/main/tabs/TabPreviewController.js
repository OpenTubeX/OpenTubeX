import { nativeImage } from 'electron'
import { getTabAvatarPath } from '../../tabAvatarRoute.js'
import { tabPreviewStorage } from './TabPreviewStorage.js'
import {
  normalizeTabPreviewFileName,
  normalizeTabPreviewFilter,
  TAB_PREVIEW_JPEG_QUALITY,
  tabPreviewBufferToDataUrl
} from './tabPreviewCache.js'
import {
  cropTabPreviewToContent,
  getTabPreviewTargetSize,
  measureTabPreviewContentBounds
} from './tabPreviewGeometry.js'

const TAB_PREVIEW_REFRESH_DELAY_MS = 700
const TAB_PREVIEW_CAPTURE_STYLE_ID = 'opentubex-tab-preview-capture-style'
const TAB_PREVIEW_CAPTURE_CLASS = 'opentubex-tab-preview-capturing'
const MAX_TAB_AVATAR_DOWNLOAD_BYTES = 2 * 1024 * 1024
const MAX_TAB_AVATAR_SOURCE_PIXELS = 4096 * 4096
const TAB_AVATAR_SIZE = 64
// Recently made avatars by the image they came from, about 3 KB each. Pages
// report their avatar on every load, and tabs of one channel share it, so most
// reports reuse one of these instead of downloading and decoding it again.
const RECENT_AVATAR_LIMIT = 200
const MAX_TAB_AVATAR_SOURCE_URL_LENGTH = 4096
/** @type {Map<string, string>} source URL to avatar data URL, oldest first */
const recentAvatars = new Map()
// Previews saved to disk are kept in memory only for the recently shown tabs.
// Each is a base64 JPEG of up to about a megapixel, and every tab had one.
const MEMORY_CACHED_PREVIEW_LIMIT = 16

/**
 * Read the dimensions of the formats nativeImage decodes from buffers (PNG and
 * JPEG) from their headers, so oversized remote images are rejected before a
 * full bitmap is allocated for them.
 * @param {Buffer} buffer
 * @returns {{width: number, height: number} | null}
 */
function getImageSize(buffer) {
  if (buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.toString('latin1', 12, 16) === 'IHDR') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 <= buffer.length && buffer[offset] === 0xff) {
    const marker = buffer[offset + 1]
    if (marker === 0xff) {
      offset++
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      // Start of frame; C4, C8 and CC are other segments in that range.
      return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) }
    } else {
      offset += 2 + buffer.readUInt16BE(offset + 2)
    }
  }
  return null
}

/**
 * @param {unknown} url
 * @returns {string | null}
 */
function normalizeAvatarSourceUrl(url) {
  return typeof url === 'string' && /^https?:\/\//.test(url) && url.length <= MAX_TAB_AVATAR_SOURCE_URL_LENGTH
    ? url
    : null
}

/** @typedef {import('./TabManager.js').TabManager} TabManager */
/** @typedef {import('./TabManager.js').TabInfo} TabInfo */

/**
 * Captures and caches the switcher previews and channel avatars of one
 * window's tabs. Tab ownership, presentation, and persistence stay in
 * TabManager.
 */
export class TabPreviewController {
  /**
   * @param {TabManager} manager
   * @param {() => Iterable<TabManager>} getManagers the managers of every
   *   window, since tabs in different windows can share an avatar file
   */
  constructor(manager, getManagers) {
    this.manager = manager
    this._getManagers = getManagers
    // Serializes preview captures across every tab in this window. Captures share
    // the window's single renderer, so running two at once would screenshot each
    // other's content and toggle capture mode out from under one another.
    /** @type {Promise<void>} */
    this._captureLock = Promise.resolve()
    this._capturePaused = false
    this._captureRevision = 0
    this.previewsEnabled = true
    /** The grayscale filter the renderer paints with, see setPreviewFilter. */
    this.previewFilter = ''
    this._transitionId = 0
    this.avatarsEnabled = true
    /** Tabs whose saved preview stays in memory, least recently used first. */
    this._memoryCachedTabIds = new Set()
    /** Tabs whose newest preview is not on disk yet, so it must stay in memory. */
    this._writingPreviewTabIds = new Set()
    /** @type {WeakMap<TabInfo, number>} Counts each tab's captures, so reads can tell theirs is stale. */
    this._captureRevisions = new WeakMap()
  }

  /**
   * Keeps a preview in memory, and releases the least recently used ones that
   * can be read from disk again.
   * @param {TabInfo} tab
   * @param {string} dataUrl
   */
  _rememberDataUrl(tab, dataUrl) {
    tab.previewDataUrl = dataUrl
    this._memoryCachedTabIds.delete(tab.id)
    this._memoryCachedTabIds.add(tab.id)
    for (const tabId of this._memoryCachedTabIds) {
      if (this._memoryCachedTabIds.size <= MEMORY_CACHED_PREVIEW_LIMIT) break
      this._memoryCachedTabIds.delete(tabId)
      const cached = this.manager.tabs.get(tabId)
      // Incognito previews are never written to disk.
      if (cached && !cached.isIncognito && cached.previewFileName != null && !this._writingPreviewTabIds.has(tabId)) {
        cached.previewDataUrl = null
      }
    }
  }

  /**
   * Whether the window shows this tab and keeps showing it. The renderer shows
   * a newly activated tab before it reports the tab as presented, so a capture
   * that finishes in between would save the new tab's page as this tab's.
   * @param {TabInfo} tab
   */
  _showsTab(tab) {
    return tab.id === this.manager.presentedTabId && tab.id === this.manager.activeTabId
  }

  /** @param {string} tabId */
  forget(tabId) {
    this._memoryCachedTabIds.delete(tabId)
  }

  /**
   * @param {TabInfo} tab
   * @param {number} [delay]
   */
  scheduleRefresh(tab, delay = TAB_PREVIEW_REFRESH_DELAY_MS) {
    this.clearRefresh(tab)
    if (!this.previewsEnabled || this._capturePaused || !this._showsTab(tab)) {
      return
    }

    tab.previewCaptureTimeoutId = setTimeout(() => {
      tab.previewCaptureTimeoutId = null
      if (!this._showsTab(tab)) {
        return
      }
      if (this.manager._getTabLoadingState(tab)) {
        this.scheduleRefresh(tab, delay)
        return
      }
      this.refresh(tab).catch(error => {
        console.error('Failed to refresh tab preview:', error)
      })
    }, delay)
  }

  /**
   * @param {TabInfo} tab
   */
  clearRefresh(tab) {
    if (tab.previewCaptureTimeoutId != null) {
      clearTimeout(tab.previewCaptureTimeoutId)
      tab.previewCaptureTimeoutId = null
    }
  }

  /**
   * @param {TabInfo} tab
   * @returns {Promise<string | null>}
   */
  async _getCachedDataUrl(tab) {
    while (true) {
      // A capture shows the page with the filter it had then, so one taken with
      // another filter no longer matches the page.
      if (tab.previewFilter !== this.previewFilter) return null
      if (typeof tab.previewDataUrl === 'string' && tab.previewDataUrl.length > 0) {
        this._rememberDataUrl(tab, tab.previewDataUrl)
        return tab.previewDataUrl
      }

      const revision = this._captureRevisions.get(tab) ?? 0
      const dataUrl = await tabPreviewStorage.read(tab.previewFileName)
      // A capture during the read made the file's previous contents stale,
      // even if its preview has left memory again since. A filter change
      // during the read makes them unusable, which the next pass returns.
      if (revision !== (this._captureRevisions.get(tab) ?? 0) || tab.previewFilter !== this.previewFilter) continue
      if (dataUrl != null) {
        this._rememberDataUrl(tab, dataUrl)
      }
      return dataUrl
    }
  }

  /**
   * @param {string} tabId
   * @returns {Promise<string | null>}
   */
  async capture(tabId) {
    if (!this.previewsEnabled) {
      return null
    }

    const tab = this.manager.tabs.get(tabId)
    if (!tab) {
      return null
    }

    if (
      this._showsTab(tab) &&
      !this.manager.browserWindow.webContents.isDestroyed() &&
      !this.manager._getTabLoadingState(tab)
    ) {
      await this.refresh(tab)
    }
    // Read after the refresh, since the filter can change while the page is
    // captured. A new capture is still in memory, so this does not hit the disk.
    // The renderer shows a video tab's thumbnail instead, from the user's backend
    return await this._getCachedDataUrl(tab)
  }

  /**
   * @param {string[]} tabIds
   * @returns {Promise<Record<string, string | null>>}
   */
  async getCached(tabIds) {
    if (!this.previewsEnabled) {
      return Object.fromEntries(tabIds.map(tabId => [tabId, null]))
    }

    const previews = await Promise.all(tabIds.map(async tabId => {
      const tab = this.manager.tabs.get(tabId)
      const preview = tab == null
        ? null
        : await this._getCachedDataUrl(tab)
      return [tabId, preview]
    }))
    return Object.fromEntries(previews)
  }

  /**
   * @param {boolean} paused
   */
  setCapturePaused(paused) {
    if (this._capturePaused === paused) {
      return
    }

    this._capturePaused = paused
    if (paused) {
      // Invalidate captures even if the switcher closes before their IPC
      // round-trip returns. Their screenshot may already contain the overlay.
      this._captureRevision++
      for (const tab of this.manager.tabs.values()) {
        this.clearRefresh(tab)
      }
      return
    }

    const presentedTab = this.manager.presentedTabId == null ? null : this.manager.tabs.get(this.manager.presentedTabId)
    if (presentedTab != null && !this.manager._getTabLoadingState(presentedTab)) {
      this.scheduleRefresh(presentedTab)
    }
  }

  /**
   * Captures keep their filter, so previews taken with this filter show again
   * once it returns, such as at the next bedtime.
   * @param {unknown} filter the grayscale scope the renderer paints with, or ''
   */
  setPreviewFilter(filter) {
    const normalized = normalizeTabPreviewFilter(filter)
    if (normalized === this.previewFilter) return
    this.previewFilter = normalized
    const presentedTab = this.manager.presentedTabId == null ? null : this.manager.tabs.get(this.manager.presentedTabId)
    if (presentedTab != null && !this.manager._getTabLoadingState(presentedTab)) {
      this.scheduleRefresh(presentedTab)
      // A capture still running keeps the previous filter, and a refresh
      // during it would only wait for that capture, so start another after it.
      presentedTab.previewCapturePromise?.finally(() => this.scheduleRefresh(presentedTab)).catch(() => {})
    }
  }

  /**
   * @param {boolean} enabled
   * @returns {Promise<void>}
   */
  async setPreviewsEnabled(enabled) {
    if (this.previewsEnabled === enabled) return

    const transitionId = ++this._transitionId
    this.previewsEnabled = enabled
    if (enabled) {
      const presentedTab = this.manager.presentedTabId == null ? null : this.manager.tabs.get(this.manager.presentedTabId)
      if (presentedTab != null && !this.manager._getTabLoadingState(presentedTab)) {
        this.scheduleRefresh(presentedTab)
      }
      return
    }

    for (const tab of this.manager.tabs.values()) {
      this.clearRefresh(tab)
    }
    await Promise.allSettled(Array.from(this.manager.tabs.values(), tab => tab.previewCapturePromise).filter(Boolean))
    if (transitionId !== this._transitionId || this.previewsEnabled) {
      return
    }

    // Also the tabs that turning tabs off hid
    const fileNames = Array.from(this.manager._tabsWithHidden(), tab => {
      tab.previewDataUrl = null
      tab.previewCapturedAt = 0
      const fileName = tab.previewFileName
      tab.previewFileName = null
      return fileName
    })
    await Promise.all(fileNames.map(fileName => tabPreviewStorage.remove(fileName)))
    if (transitionId !== this._transitionId || this.previewsEnabled) {
      return
    }
    this.manager._broadcastStateUpdate()
    this.manager._scheduleSessionSave()
  }

  /**
   * @param {TabInfo} tab
   * @returns {Promise<string | null>}
   */
  async refresh(tab) {
    if (!this.previewsEnabled) {
      return null
    }

    if (
      !this._showsTab(tab) ||
      this.manager.browserWindow.webContents.isDestroyed() ||
      this.manager._getTabLoadingState(tab)
    ) {
      return await this._getCachedDataUrl(tab)
    }

    if (tab.previewCapturePromise != null) {
      return tab.previewCapturePromise
    }

    tab.previewCapturePromise = this._captureSerialized(tab)

    try {
      return await tab.previewCapturePromise
    } finally {
      tab.previewCapturePromise = null
    }
  }

  /**
   * Runs a single preview capture, serialized against every other capture in
   * this window via {@link _captureLock}. Only the lock owner toggles
   * capture mode, and presentation is revalidated across every async hop so a
   * screenshot of a different tab is never persisted as this tab's preview.
   * @param {TabInfo} tab
   * @returns {Promise<string | null>}
   */
  async _captureSerialized(tab) {
    const captureRevision = this._captureRevision
    const previousCapture = this._captureLock
    /** @type {() => void} */
    let releaseLock = () => {}
    this._captureLock = new Promise(resolve => {
      releaseLock = resolve
    })
    await Promise.all([
      previousCapture.catch(() => {}),
      tabPreviewStorage.maintenance,
    ])

    try {
      // Presentation and window state may have changed while waiting for the lock.
      if (
        !this.previewsEnabled ||
        this._capturePaused ||
        captureRevision !== this._captureRevision ||
        !this._showsTab(tab) ||
        this.manager.browserWindow.webContents.isDestroyed() ||
        this.manager._getTabLoadingState(tab)
      ) {
        return await this._getCachedDataUrl(tab)
      }

      // A switch away and back, such as A→B→A, makes the tab shown again, but
      // the screenshot may have caught the other tab in between.
      const selectionRevision = this.manager.selectionRevision
      const showsTabSinceStart = () => this._showsTab(tab) && selectionRevision === this.manager.selectionRevision

      try {
        const captureStarted = await this._setCaptureMode(true)
        if (!captureStarted) {
          if (captureStarted === false) this.scheduleRefresh(tab)
          return await this._getCachedDataUrl(tab)
        }
        // Entering capture mode awaits an IPC round-trip, during which the main
        // process stays unblocked and another tab may have been activated. If so,
        // the renderer is now painting a different tab, so capturing here would
        // save the wrong content as this tab's preview. Bail out with the cache.
        if (!this.previewsEnabled || !showsTabSinceStart() || captureRevision !== this._captureRevision) {
          return await this._getCachedDataUrl(tab)
        }
        const previewFilter = this.previewFilter
        const image = await this.manager.browserWindow.webContents.capturePage()
        // capturePage awaits another round-trip; the presented tab may have
        // changed again. Never persist a screenshot captured for a stale tab,
        // or one whose filter changed while it was taken.
        if (
          !this.previewsEnabled ||
          !showsTabSinceStart() ||
          captureRevision !== this._captureRevision ||
          previewFilter !== this.previewFilter
        ) {
          return await this._getCachedDataUrl(tab)
        }
        if (image.isEmpty()) {
          return await this._getCachedDataUrl(tab)
        }

        const contentBounds = await this._getContentBounds()
        if (!this.previewsEnabled || !showsTabSinceStart() || captureRevision !== this._captureRevision) {
          return await this._getCachedDataUrl(tab)
        }
        const contentImage = contentBounds == null ? image : cropTabPreviewToContent(image, contentBounds)
        if (contentImage == null || contentImage.isEmpty()) {
          return await this._getCachedDataUrl(tab)
        }

        const targetSize = getTabPreviewTargetSize(contentImage.getSize(), contentBounds)
        const preview = targetSize == null
          ? contentImage
          // Resizing runs on the main thread. 'best' took twice as long without
          // a visible difference at the preview's size.
          : contentImage.resize({ ...targetSize, quality: 'better' })
        const previewBuffer = preview.toJPEG(TAB_PREVIEW_JPEG_QUALITY)
        if (previewBuffer.length === 0) {
          return await this._getCachedDataUrl(tab)
        }

        if (!this.previewsEnabled) {
          return null
        }

        const dataUrl = tabPreviewBufferToDataUrl(previewBuffer)
        this._captureRevisions.set(tab, (this._captureRevisions.get(tab) ?? 0) + 1)
        tab.previewFilter = previewFilter
        this._rememberDataUrl(tab, dataUrl)
        tab.previewCapturedAt = Date.now()
        // Incognito tabs keep their previews in memory only
        if (!tab.isIncognito) {
          // Other tabs' previews can evict this one during the write. It stays
          // in memory until the file has it, and counts toward the limit again.
          this._writingPreviewTabIds.add(tab.id)
          try {
            tab.previewFileName = await tabPreviewStorage.writePreview(previewBuffer, tab.previewFileName)
          } finally {
            this._writingPreviewTabIds.delete(tab.id)
          }
          if (tab.previewDataUrl === dataUrl && this.manager.tabs.get(tab.id) === tab) {
            this._rememberDataUrl(tab, dataUrl)
          }
          this.manager._scheduleSessionSave()
        }
        return dataUrl
      } catch (error) {
        console.error('Failed to capture tab preview:', error)
        return await this._getCachedDataUrl(tab)
      } finally {
        await this._setCaptureMode(false)
      }
    } finally {
      releaseLock()
    }
  }

  /**
   * @returns {Promise<import('./tabPreviewGeometry.js').TabPreviewContentBounds | null>}
   */
  async _getContentBounds() {
    try {
      return await this.manager.browserWindow.webContents.executeJavaScript(
        `(${measureTabPreviewContentBounds.toString()})(window, document)`
      )
    } catch {
      return null
    }
  }

  /**
   * @param {boolean} enabled
   */
  async _setCaptureMode(enabled) {
    if (this.manager.browserWindow.webContents.isDestroyed()) {
      return
    }

    const script = enabled
      ? `
        (() => {
          // Interactive preview UI takes priority over background captures.
          // Reuse the cache while a tooltip or keyboard switcher is visible.
          if (document.querySelector('[data-tab-preview-preserve-visibility]')) {
            return false
          }
          let style = document.getElementById(${JSON.stringify(TAB_PREVIEW_CAPTURE_STYLE_ID)})
          if (!style) {
            style = document.createElement('style')
            style.id = ${JSON.stringify(TAB_PREVIEW_CAPTURE_STYLE_ID)}
            style.textContent = 'html.${TAB_PREVIEW_CAPTURE_CLASS} [data-tab-preview-overlay]:not([data-tab-preview-preserve-visibility]) { visibility: hidden !important; }'
            document.head.appendChild(style)
          }
          document.documentElement.classList.add(${JSON.stringify(TAB_PREVIEW_CAPTURE_CLASS)})
          // Two frames: the first callback runs before the frame that applies
          // the class is painted, so resolving there can still capture a
          // visible overlay and put one tab's preview inside another's.
          return new Promise(resolve => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
          })
        })()
      `
      : `document.documentElement.classList.remove(${JSON.stringify(TAB_PREVIEW_CAPTURE_CLASS)})`

    try {
      return await this.manager.browserWindow.webContents.executeJavaScript(script)
    } catch {
      // The shared renderer may be navigating or shutting down.
    }
  }

  /**
   * Remembers an avatar a tab already has, so other tabs can reuse it.
   * @param {unknown} sourceUrl
   * @param {string} dataUrl
   * @returns {string | null} the source URL to keep with the avatar
   */
  rememberAvatar(sourceUrl, dataUrl) {
    const source = normalizeAvatarSourceUrl(sourceUrl)
    if (source == null || !this.avatarsEnabled) return null
    recentAvatars.delete(source)
    recentAvatars.set(source, dataUrl)
    if (recentAvatars.size > RECENT_AVATAR_LIMIT) {
      recentAvatars.delete(recentAvatars.keys().next().value)
    }
    return source
  }

  /**
   * Sets a tab's avatar. Without bytes, it reuses the avatar made from the same
   * source and returns false when there is none, so the caller can download it.
   * @param {TabInfo} tab
   * @param {unknown} avatarBytes
   * @param {string} routePath
   * @param {unknown} [sourceUrl] the remote image the bytes came from
   * @returns {Promise<boolean>}
   */
  async applyAvatar(tab, avatarBytes, routePath, sourceUrl) {
    const matchesRoute = () => getTabAvatarPath(tab.route.path) === getTabAvatarPath(routePath) || tab.route.fullPath === routePath
    if (!this.avatarsEnabled || !matchesRoute()) {
      return false
    }

    const source = normalizeAvatarSourceUrl(sourceUrl)
    if (avatarBytes == null) {
      if (source == null) return false
      // A normal tab without a file, such as a duplicate, still has to save one
      if (tab.avatarSourceUrl === source && tab.avatarDataUrl != null && (tab.isIncognito || tab.avatarFileName != null)) return true
      const dataUrl = recentAvatars.get(source)
      if (dataUrl == null) return false
      return await this._setAvatar(tab, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'), source, matchesRoute)
    }

    try {
      const sourceBuffer = avatarBytes instanceof ArrayBuffer
        ? Buffer.from(avatarBytes)
        : ArrayBuffer.isView(avatarBytes)
          ? Buffer.from(avatarBytes.buffer, avatarBytes.byteOffset, avatarBytes.byteLength)
          : null
      if (sourceBuffer == null) return false
      const sourceSize = sourceBuffer.length <= MAX_TAB_AVATAR_DOWNLOAD_BYTES ? getImageSize(sourceBuffer) : null
      if (sourceSize === null || sourceSize.width * sourceSize.height > MAX_TAB_AVATAR_SOURCE_PIXELS) {
        return false
      }

      let image = nativeImage.createFromBuffer(sourceBuffer)
      if (image.isEmpty()) {
        console.warn('Failed to decode tab avatar image data')
        return false
      }

      const size = image.getSize()
      if (size.width > TAB_AVATAR_SIZE || size.height > TAB_AVATAR_SIZE) {
        const scale = TAB_AVATAR_SIZE / Math.max(size.width, size.height)
        image = image.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
          quality: 'best'
        })
      }

      return await this._setAvatar(tab, image.toJPEG(TAB_PREVIEW_JPEG_QUALITY), source, matchesRoute)
    } catch (error) {
      console.error('Failed to cache tab avatar:', error)
      return false
    }
  }

  /**
   * @param {TabInfo} tab
   * @param {Buffer} buffer the encoded avatar
   * @param {string | null} source
   * @param {() => boolean} matchesRoute
   * @returns {Promise<boolean>}
   */
  async _setAvatar(tab, buffer, source, matchesRoute) {
    try {
      if (
        !this.avatarsEnabled ||
        !this.manager.tabs.has(tab.id) ||
        !matchesRoute() ||
        buffer.length === 0
      ) {
        return false
      }

      const fileName = tab.isIncognito ? null : await tabPreviewStorage.writeAvatar(buffer)
      if (
        !this.avatarsEnabled ||
        !this.manager.tabs.has(tab.id) ||
        !matchesRoute()
      ) {
        await this.releaseAvatarFile(fileName)
        return false
      }
      // Change the file, image, and source together, so a session save in the
      // meantime cannot store the new file with the old source
      const previousFileName = tab.avatarFileName
      tab.avatarFileName = fileName
      tab.avatarDataUrl = tabPreviewBufferToDataUrl(buffer)
      tab.avatarSourceUrl = this.rememberAvatar(source, tab.avatarDataUrl)
      if (previousFileName !== fileName) {
        await this.releaseAvatarFile(previousFileName)
      }
      this.manager._broadcastStateUpdate()
      this.manager._scheduleSessionSave()
      return true
    } catch (error) {
      console.error('Failed to cache tab avatar:', error)
      return false
    }
  }

  /**
   * @param {boolean} enabled
   * @returns {Promise<void>}
   */
  async setAvatarsEnabled(enabled) {
    if (this.avatarsEnabled === enabled) return

    this.avatarsEnabled = enabled
    if (enabled) return
    recentAvatars.clear()

    // Every tab has to let go of its avatar before the first file is released,
    // or a name shared by two tabs would still look referenced and survive.
    const fileNames = Array.from(this.manager._tabsWithHidden(), tab => {
      tab.avatarDataUrl = null
      tab.avatarSourceUrl = null
      const fileName = tab.avatarFileName
      tab.avatarFileName = null
      return fileName
    })
    await Promise.all(fileNames.map(fileName => this.releaseAvatarFile(fileName)))
    this.manager._broadcastStateUpdate()
    this.manager._scheduleSessionSave()
  }

  /**
   * Whether any tab, in this window or another one, still shows this avatar.
   * @param {string} fileName
   * @param {Set<TabInfo>} [ignoredTabs] tabs that are dropping it right now
   * @returns {boolean}
   */
  _isAvatarFileReferenced(fileName, ignoredTabs) {
    for (const manager of this._getManagers()) {
      // Hidden tabs keep theirs for when tabs are turned on again
      for (const tab of manager._tabsWithHidden()) {
        if (ignoredTabs?.has(tab)) continue
        if (normalizeTabPreviewFileName(tab.avatarFileName) === fileName) {
          return true
        }
      }
    }
    return false
  }

  /**
   * Deletes a cached avatar once the last tab using it lets go. Avatars are
   * shared between tabs of the same channel, so unlinking on the first close
   * would take the file out from under the tabs that are still open.
   * @param {string | null | undefined} fileName
   * @param {Set<TabInfo>} [ignoredTabs]
   * @returns {Promise<void>}
   */
  async releaseAvatarFile(fileName, ignoredTabs) {
    const normalizedFileName = normalizeTabPreviewFileName(fileName)
    if (
      normalizedFileName == null ||
      this._isAvatarFileReferenced(normalizedFileName, ignoredTabs)
    ) {
      return
    }
    await tabPreviewStorage.remove(normalizedFileName)
  }
}
