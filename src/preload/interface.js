// @ts-check
import { ipcRenderer, webFrame, webUtils } from 'electron/renderer'
import { DBActions, IpcChannels } from '../constants.js'
import { SEEN_MARKS_SYNC_EVENT } from '../datastores/opentubex/protocol.js'
import { sharedSubscription, subscribe } from './ipcSubscriptions.js'
import { tabs } from './tabs.js'

/**
 * Linux fix for dynamically updating theme preference, this works on
 * all systems running the electron app.
 */
ipcRenderer.on(IpcChannels.NATIVE_THEME_UPDATE, (_, shouldUseDarkColors) => {
  // While the page has no body yet, its own startup sets the theme later.
  if (document.body) document.body.dataset.systemTheme = shouldUseDarkColors ? 'dark' : 'light'
})

// Picture-in-Picture events bubble, so this covers every video. The main
// process restores and saves the window's bounds, which Electron does not expose.
if (process.platform === 'win32' || process.platform === 'darwin') {
  document.addEventListener('enterpictureinpicture', () => ipcRenderer.send(IpcChannels.PICTURE_IN_PICTURE_SHOWN))
  document.addEventListener('leavepictureinpicture', () => ipcRenderer.send(IpcChannels.PICTURE_IN_PICTURE_HIDDEN))
}

/**
 * The datastores whose changes other windows send, with the channel they use.
 */
const datastoreSyncChannels = new Map([
  [IpcChannels.DB_SETTINGS, IpcChannels.SYNC_SETTINGS],
  [IpcChannels.DB_PROFILES, IpcChannels.SYNC_PROFILES],
  [IpcChannels.DB_HISTORY, IpcChannels.SYNC_HISTORY],
  [IpcChannels.DB_PLAYLISTS, IpcChannels.SYNC_PLAYLISTS],
  [IpcChannels.DB_SEARCH_HISTORY, IpcChannels.SYNC_SEARCH_HISTORY],
  [IpcChannels.DB_SUBSCRIPTION_CACHE, IpcChannels.SYNC_SUBSCRIPTION_CACHE],
  [IpcChannels.DB_FEED_CACHE, IpcChannels.SYNC_FEED_CACHE],
  [IpcChannels.DB_ACCOUNT_RATINGS, IpcChannels.SYNC_ACCOUNT_RATINGS],
])

/**
 * Until the app listens for a datastore's changes, they wait here, so none is
 * lost while the window starts. The app then gets only the ones its last full
 * read before that does not contain, including ones that arrive after the
 * read's reply.
 * @typedef {{ handler: ((message: any) => void) | null, waiting: any[], readRevision: number }} SyncListener
 * @type {Map<string, SyncListener>}
 */
const syncListeners = new Map()
for (const syncChannel of datastoreSyncChannels.values()) {
  /** @type {SyncListener} */
  const listener = { handler: null, waiting: [], readRevision: 0 }
  syncListeners.set(syncChannel, listener)
  ipcRenderer.on(syncChannel, (_, message) => {
    if (!listener.handler) listener.waiting.push(message)
    else if (message.revision > listener.readRevision) listener.handler(message)
  })
}

/**
 * @param {string} syncChannel
 * @param {(message: any) => void} handler
 */
function listenForSync(syncChannel, handler) {
  const listener = /** @type {SyncListener} */ (syncListeners.get(syncChannel))
  const { waiting } = listener
  listener.handler = handler
  listener.waiting = []
  for (const message of waiting) {
    if (message.revision > listener.readRevision) handler(message)
  }
}

/**
 * The tabs, the settings and the library are read while the renderer bundle
 * is evaluated and the app mounts. The app's first full read of each takes
 * that result instead of asking again.
 * @type {Map<string, Promise<any>>}
 */
const startupReads = new Map()
let startupReadsStarted = false

function startStartupReads() {
  if (startupReadsStarted) return
  startupReadsStarted = true

  startupReads.set(IpcChannels.TABS_GET_STATE, ipcRenderer.invoke(IpcChannels.TABS_GET_STATE))
  for (const channel of [
    IpcChannels.DB_SETTINGS,
    IpcChannels.DB_PROFILES,
    IpcChannels.DB_HISTORY,
    IpcChannels.DB_PLAYLISTS,
    IpcChannels.DB_SUBSCRIPTION_CACHE,
  ]) {
    startupReads.set(channel, invokeDatastore(channel, { action: DBActions.GENERAL.FIND }))
  }
  // A read that nothing takes must not report an unhandled rejection.
  for (const read of startupReads.values()) read.catch(() => {})
}

/**
 * @param {string} channel
 * @returns {Promise<any> | undefined} the startup read, the first time it is asked for
 */
function takeStartupRead(channel) {
  const read = startupReads.get(channel)
  startupReads.delete(channel)
  return read
}

/**
 * @typedef {object} DatastoreRequestOptions
 * @property {string | null} [scope] the separate profile whose data to use, or null for the shared data
 * @property {boolean} [replacesState] whether the result of a full read replaces what the app shows
 * @property {boolean} [serialized] whether `data` is JSON text, serialized in a worker
 */

/**
 * @param {string} channel
 * @param {number | string} action
 * @param {any} [data]
 * @param {DatastoreRequestOptions} [options]
 */
function requestDatastore(channel, action, data, { scope = null, replacesState = false, serialized = false } = {}) {
  const startupRead = takeStartupRead(channel)
  // Any other request may change what the startup read would have returned,
  // which only holds the shared data.
  if (startupRead && action === DBActions.GENERAL.FIND && data === undefined && scope === null) return startupRead
  /** @type {{ action: number | string, data?: any, scope?: string, serialized?: true }} */
  const request = { action }
  if (data !== undefined) request.data = data
  if (scope !== null) request.scope = scope
  if (serialized) request.serialized = true
  return invokeDatastore(channel, request, replacesState)
}

/**
 * @param {string} channel
 * @returns {(action: number | string, data?: any, options?: DatastoreRequestOptions) => Promise<any>}
 */
const datastoreRequests = channel => (action, data, options) => requestDatastore(channel, action, data, options)

let currentUpdateSearchInputTextListener
const castProgressListeners = new Map()

/**
 * The newest revision of each setting this window has. Settings broadcasts and
 * the replies to this window's saves can arrive out of order, so a broadcast
 * not newer than a save this window already has is dropped.
 * @type {Map<string, number>}
 */
const settingRevisions = new Map()

/**
 * @param {string} id
 * @param {number} revision
 * @returns {boolean} whether it is newer than the one this window has
 */
function recordSettingRevision(id, revision) {
  if (revision <= (settingRevisions.get(id) ?? 0)) return false
  settingRevisions.set(id, revision)
  return true
}

/**
 * Invokes a datastore request, see `handleDatastoreReplies` in the main
 * process. A failed request rejects with the error's name and message, which
 * the datastore handlers rebuild into an error of that type: the context
 * bridge would pass on only the message of an error.
 * @param {string} channel
 * @param {{ action: number | string, data?: any }} request
 */
async function invokeDatastore(channel, request, replacesState = false) {
  const { result, revision, savedSetting, error } = await ipcRenderer.invoke(channel, request)
  if (error) throw error
  if (savedSetting) recordSettingRevision(savedSetting._id, savedSetting.revision)
  const syncChannel = datastoreSyncChannels.get(channel)
  // Reads once the app listens, such as exports, need not replace what it
  // shows. Switching to a separate profile's data does.
  if (syncChannel !== undefined && revision !== undefined) {
    const listener = /** @type {SyncListener} */ (syncListeners.get(syncChannel))
    if (!listener.handler || replacesState) listener.readRevision = revision
  }
  return result
}

ipcRenderer.on(IpcChannels.CAST_PROGRESS, (_, progress) => {
  castProgressListeners.get(progress?.preparationId)?.(progress.stage)
})

/** @param {'google' | 'fcast'} protocol */
function createCastInterface(protocol) {
  return {
    discover: () => navigator.userActivation.isActive
      ? ipcRenderer.invoke(IpcChannels.CAST_DISCOVER, protocol)
      : Promise.resolve([]),
    start: async (preparePayload, onProgress) => {
      // Authorize the click before subtitle preparation can outlive activation.
      if (!navigator.userActivation.isActive) return { error: 'Casting requires a user action', errorCode: 'CAST_NOT_AUTHORIZED' }
      const preparation = await ipcRenderer.invoke(IpcChannels.CAST_PREPARE)
      if (preparation.error) return preparation
      castProgressListeners.set(preparation.preparationId, onProgress)
      try {
        const payload = await preparePayload()
        if (!payload) return { error: 'Cast start cancelled', errorCode: 'CAST_CANCELLED' }
        return await ipcRenderer.invoke(IpcChannels.CAST_START, payload, preparation.preparationId, protocol)
      } finally {
        castProgressListeners.delete(preparation.preparationId)
        ipcRenderer.send(IpcChannels.CAST_CANCEL_PREPARATION, preparation.preparationId)
      }
    },
    status: castId => ipcRenderer.invoke(IpcChannels.CAST_STATUS, castId, protocol),
    control: (castId, action, value) => navigator.userActivation.isActive
      ? ipcRenderer.invoke(IpcChannels.CAST_CONTROL, castId, action, value, protocol)
      : Promise.resolve({ error: 'Casting requires a user action', errorCode: 'CAST_NOT_AUTHORIZED' }),
    stop: castId => ipcRenderer.invoke(IpcChannels.CAST_STOP, castId, protocol)
  }
}

const subscribeToYtDlpBinaryDownloadProgress = sharedSubscription(IpcChannels.YT_DLP_BINARY_DOWNLOAD_PROGRESS)

export default {
  /**
   * @param {string[]} sections
   * @param {object} [settings] transferable settings, read from the profile when omitted
   * @returns {Promise<Uint8Array>} the zip archive
   */
  createBackupArchive: (sections, settings) => ipcRenderer.invoke(IpcChannels.CREATE_BACKUP_ARCHIVE, sections, settings),
  chooseScheduledBackupFolder: () => ipcRenderer.invoke(IpcChannels.CHOOSE_SCHEDULED_BACKUP_FOLDER),
  watchQueue: {
    update: async (request, scope = null) => {
      const message = JSON.parse(JSON.stringify(request))
      const snapshot = await ipcRenderer.invoke(IpcChannels.WATCH_QUEUE_UPDATE, scope === null ? message : { ...message, scope })
      if (snapshot.error) throw new Error(snapshot.error)
      return snapshot
    },
    onUpdated: handler => subscribe(IpcChannels.WATCH_QUEUE_UPDATED, handler)
  },
  libraryNotices: {
    /**
     * Gets the library notices no window has dismissed yet.
     * @returns {Promise<Array<'olderVersionChanges' | 'libraryFormatChanged'>>}
     */
    get: () => ipcRenderer.invoke(IpcChannels.GET_LIBRARY_NOTICES),
    /**
     * @param {'olderVersionChanges' | 'libraryFormatChanged'} key
     */
    dismiss: key => ipcRenderer.send(IpcChannels.DISMISS_LIBRARY_NOTICE, key),
    /**
     * @param {() => void} handler
     * @returns {() => void}
     */
    onChanged: handler => subscribe(IpcChannels.LIBRARY_NOTICES_CHANGED, handler)
  },
  setTrayIcon: (image, monochrome) => ipcRenderer.invoke(IpcChannels.SET_TRAY_ICON, image, monochrome),
  setAppIcon: image => ipcRenderer.invoke(IpcChannels.SET_APP_ICON, image),
  shareLink: url => ipcRenderer.invoke(IpcChannels.SHARE_LINK, url),
  /** @param {string} url */
  openExternalLinkInBackground: url => ipcRenderer.invoke(IpcChannels.OPEN_EXTERNAL_LINK_IN_BACKGROUND, url),
  /**
   * Appends text to a note in Obsidian, creating the note when it is missing
   * @param {{ vault: string, name: string, content: string }} note
   * @returns {Promise<boolean>} whether Obsidian could be opened
   */
  openObsidianNote: note => ipcRenderer.invoke(IpcChannels.OPEN_OBSIDIAN_NOTE, note),
  startupSplashReady: () => ipcRenderer.send(IpcChannels.STARTUP_SPLASH_READY),
  startStartupReads,
  startupAppearance: {
    background: process.argv.find(argument => argument.startsWith('--startup-background='))?.slice('--startup-background='.length),
    dark: process.argv.includes('--startup-dark=true'),
    systemAccentColor: process.argv.find(argument => argument.startsWith('--system-accent-color='))?.slice('--system-accent-color='.length),
    hideSplash: process.argv.includes('--hide-startup-splash=true')
  },
  customTitleBar: process.argv.includes('--custom-title-bar=true'),
  /** Whether the x64 build runs through emulation on Apple silicon or Windows on Arm */
  runningUnderArm64Translation: process.argv.includes('--arm64-translation=true'),
  /** Whether this is the Windows portable build */
  portableBuild: process.argv.includes('--portable=true'),
  /** Whether the user turned hardware acceleration off, which takes a restart */
  hardwareAccelerationDisabled: process.argv.includes('--hardware-acceleration-disabled=true'),
  /**
   * Tells the main process which own settings the window's active profile
   * shows, for its new tabs and the native theme.
   * @param {Record<string, unknown>} profileSettings
   */
  applyProfileSettings: (profileSettings) => {
    ipcRenderer.send(IpcChannels.APPLY_PROFILE_SETTINGS, profileSettings)
  },
  /**
   * @param {{ color: string, symbolColor: string, height: number }} overlay height in CSS pixels
   */
  setTitleBarOverlay: ({ color, symbolColor, height }) => {
    ipcRenderer.send(IpcChannels.SET_TITLE_BAR_OVERLAY, {
      color,
      symbolColor,
      height: height * webFrame.getZoomFactor()
    })
  },
  /**
   * Hides the native window buttons while a full window player covers the
   * window, on macOS.
   * @param {boolean} hidden
   */
  setWindowButtonsHidden: (hidden) => {
    ipcRenderer.send(IpcChannels.SET_WINDOW_BUTTONS_HIDDEN, hidden === true)
  },
  /**
   * Middle clicks on the custom title bar that the window received instead of
   * the page, on Windows.
   * @param {(point: { x: number, y: number }) => void} handler point in CSS pixels
   * @returns {() => void} unsubscribe
   */
  onTitleBarMiddleClick: handler => subscribe(IpcChannels.TITLE_BAR_MIDDLE_CLICK, ({ x, y }) => {
    const zoomFactor = webFrame.getZoomFactor()
    handler({ x: x / zoomFactor, y: y / zoomFactor })
  }),
  /** Window controls the renderer draws with the custom title bar on Linux. */
  windowControls: {
    /** Plasma's Breeze decoration, or Adwaita for GNOME and other desktops */
    style: /(^|:)KDE(:|$)/i.test(process.env.XDG_CURRENT_DESKTOP ?? '') ? 'breeze' : 'adwaita',
    /**
     * @returns {Promise<{ layout: string, maximized: boolean, fullScreen: boolean }>}
     */
    getState: () => ipcRenderer.invoke(IpcChannels.WINDOW_CONTROLS_GET),
    /**
     * @param {(state: { layout: string, maximized: boolean, fullScreen: boolean }) => void} handler
     * @returns {() => void} unsubscribe
     */
    onState: handler => subscribe(IpcChannels.WINDOW_CONTROLS_STATE, handler),
    /**
     * @param {'minimize' | 'maximize' | 'close'} action
     */
    run: action => ipcRenderer.send(IpcChannels.WINDOW_CONTROL_ACTION, action)
  },
  /**
   * @returns {{ usedHeapSize: number, heapSizeLimit: number }} V8 heap usage of this renderer in KB
   */
  getHeapStatistics: () => {
    const { usedHeapSize, heapSizeLimit } = process.getHeapStatistics()
    return { usedHeapSize, heapSizeLimit }
  },
  runtimeVersions: Object.freeze({
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8
  }),

  /**
   * @returns {Promise<string | undefined>}
   */
  getDeviceName: () => {
    return ipcRenderer.invoke(IpcChannels.GET_DEVICE_NAME)
  },

  /**
   * @returns {Promise<{platform: string, architecture: string, release: string} | undefined>}
   */
  getDeviceInfo: () => {
    return ipcRenderer.invoke(IpcChannels.GET_DEVICE_INFO)
  },

  /**
   * The package manager that installed OpenTubeX and its update command.
   * @returns {Promise<{ packageManager: string, command: string } | null>}
   */
  getPackageManagerUpdate: () => {
    return ipcRenderer.invoke(IpcChannels.GET_PACKAGE_MANAGER_UPDATE)
  },

  /** Updates copies of the app that can update themselves, see src/main/appUpdate.js. */
  appUpdate: {
    /**
     * The release asset that updates this copy, or null when it cannot update
     * itself, and whether the last update failed, which only one window is told.
     * @returns {Promise<{ assetSuffix: string, status: import('../main/appUpdate').AppUpdateStatus | null, failed: boolean } | null>}
     */
    get: () => ipcRenderer.invoke(IpcChannels.GET_APP_UPDATE),
    /**
     * @param {import('../main/appUpdate').AppUpdateRequest} update
     * @returns {Promise<import('../main/appUpdate').AppUpdateResult>} null once the update is ready to install
     */
    download: update => ipcRenderer.invoke(IpcChannels.DOWNLOAD_APP_UPDATE, update),
    cancel: () => ipcRenderer.send(IpcChannels.CANCEL_APP_UPDATE),
    /** Quits the app and installs the update. */
    install: () => ipcRenderer.invoke(IpcChannels.INSTALL_APP_UPDATE),
    onStatus: handler => subscribe(IpcChannels.APP_UPDATE_STATUS, handler)
  },

  /**
   * @param {{ time: number, level: string, message: string }} entry
   */
  addDiagnosticLogEntry: (entry) => {
    ipcRenderer.send(IpcChannels.DIAGNOSTIC_LOG_ADD, entry)
  },

  /**
   * @returns {Promise<{ time: number, level: string, source: string, message: string }[]>}
   */
  getDiagnosticLog: () => {
    return ipcRenderer.invoke(IpcChannels.DIAGNOSTIC_LOG_GET)
  },

  /**
   * @returns {Promise<void>}
   */
  clearDiagnosticLog: () => {
    return ipcRenderer.invoke(IpcChannels.DIAGNOSTIC_LOG_CLEAR)
  },

  /**
   * @returns {Promise<string>}
   */
  getSystemLocale: () => {
    return ipcRenderer.invoke(IpcChannels.GET_SYSTEM_LOCALE)
  },

  /**
   * @returns {Promise<string[]>}
   */
  getSystemFonts: () => {
    return ipcRenderer.invoke(IpcChannels.GET_SYSTEM_FONTS)
  },

  /** @returns {Promise<string | null>} */
  getSystemAccentColor: () => ipcRenderer.invoke(IpcChannels.GET_SYSTEM_ACCENT_COLOR),

  /**
   * @param {(color: string | null) => void} handler
   * @returns {() => void}
   */
  handleSystemAccentColorUpdated: handler => subscribe(IpcChannels.SYSTEM_ACCENT_COLOR_UPDATED, handler),

  /**
   * Also starts reporting changes to `handleAudioOutputDeviceChanged`.
   * @returns {Promise<string | null>} `null` if the main process can't tell, such as on Windows and macOS
   */
  getAudioOutputDevice: () => ipcRenderer.invoke(IpcChannels.GET_AUDIO_OUTPUT_DEVICE),

  /**
   * @param {(device: string) => void} handler
   * @returns {() => void}
   */
  handleAudioOutputDeviceChanged: handler => subscribe(IpcChannels.AUDIO_OUTPUT_DEVICE_CHANGED, handler),

  /** @returns {Promise<boolean>} `true` if the main process can't tell, such as on Windows and macOS */
  getGamepadConnected: () => ipcRenderer.invoke(IpcChannels.GET_GAMEPAD_CONNECTED),

  /**
   * @param {(connected: boolean) => void} handler
   * @returns {() => void}
   */
  handleGamepadConnectedChanged: handler => subscribe(IpcChannels.GAMEPAD_CONNECTED_CHANGED, handler),

  /**
   * @returns {Promise<string>}
   */
  readClipboard: () => {
    return ipcRenderer.invoke(IpcChannels.READ_CLIPBOARD)
  },

  loadCustomTheme: () => {
    return ipcRenderer.invoke(IpcChannels.CUSTOM_THEME_LOAD)
  },

  saveCustomTheme: (theme) => {
    return ipcRenderer.invoke(IpcChannels.CUSTOM_THEME_SAVE, theme)
  },

  deleteCustomTheme: (themeId) => {
    return ipcRenderer.invoke(IpcChannels.CUSTOM_THEME_DELETE, themeId)
  },

  replaceCustomThemes: (themes, expected) => {
    return ipcRenderer.invoke(IpcChannels.CUSTOM_THEME_REPLACE, themes, expected)
  },

  handleCustomThemeUpdated: handler => subscribe(IpcChannels.CUSTOM_THEME_UPDATED, handler),

  /**
   * @returns {Promise<boolean>}
   */
  isWaylandPlatform: () => {
    return ipcRenderer.invoke(IpcChannels.IS_WAYLAND_PLATFORM)
  },

  /**
   * @returns {Promise<boolean>} whether the app icon also changes in app menus and taskbars on Linux
   */
  updatesDesktopEntryIcon: () => {
    return ipcRenderer.invoke(IpcChannels.UPDATES_DESKTOP_ENTRY_ICON)
  },

  /**
   * @returns {Promise<boolean>}
   */
  supportsAutoPictureInPictureMinimize: () => {
    return ipcRenderer.invoke(IpcChannels.SUPPORTS_AUTO_PICTURE_IN_PICTURE_MINIMIZE)
  },

  reopenClosedWindow: () => {
    ipcRenderer.send(IpcChannels.RESTORE_CLOSED_WINDOW)
  },

  /**
   * @param {string} path
   * @param {Record<string, string> | null | undefined} query
   * @param {string | null | undefined} searchQueryText
   * @param {boolean} [incognito] whether the window starts with an incognito tab
   * @param {string} [title] the title of the page, which its tab shows until the page loads
   */
  openInNewWindow: (path, query, searchQueryText, incognito = false, title = undefined) => {
    ipcRenderer.send(IpcChannels.CREATE_NEW_WINDOW, path, query, searchQueryText, incognito === true, title)
  },

  /**
   * @param {string} url
   * @returns {Promise<void>}
   */
  enableProxy: (url) => {
    return ipcRenderer.invoke(IpcChannels.ENABLE_PROXY, url)
  },

  /**
   * @returns {Promise<void>}
   */
  disableProxy: () => {
    return ipcRenderer.invoke(IpcChannels.DISABLE_PROXY)
  },

  /**
   * @param {string} authorization
   * @param {string} url
   */
  setInvidiousAuthorization: (authorization, url) => {
    ipcRenderer.send(IpcChannels.SET_INVIDIOUS_AUTHORIZATION, authorization, url)
  },

  clearInvidiousAuthorization: () => {
    ipcRenderer.send(IpcChannels.SET_INVIDIOUS_AUTHORIZATION, null)
  },

  /**
   * The network error behind a failed fetch of this URL, such as `net::ERR_TOO_MANY_REDIRECTS`
   * @param {string} url
   * @returns {Promise<string | null>}
   */
  getRequestError: (url) => ipcRenderer.invoke(IpcChannels.GET_REQUEST_ERROR, url),

  startPowerSaveBlocker: () => {
    ipcRenderer.send(IpcChannels.START_POWER_SAVE_BLOCKER)
  },

  stopPowerSaveBlocker: () => {
    ipcRenderer.send(IpcChannels.STOP_POWER_SAVE_BLOCKER)
  },

  /**
   * @returns {Promise<boolean>}
   */
  getReplaceHttpCache: () => {
    return ipcRenderer.invoke(IpcChannels.GET_REPLACE_HTTP_CACHE)
  },

  /**
   * @returns {Promise<boolean>}
   */
  getDisableHardwareAcceleration: () => {
    return ipcRenderer.invoke(IpcChannels.GET_DISABLE_HARDWARE_ACCELERATION)
  },

  toggleReplaceHttpCache: () => {
    ipcRenderer.send(IpcChannels.TOGGLE_REPLACE_HTTP_CACHE)
  },

  toggleDisableHardwareAcceleration: () => {
    ipcRenderer.send(IpcChannels.TOGGLE_DISABLE_HARDWARE_ACCELERATION)
  },

  // Allows programmatic entering and leaving of picture-in-picture mode without accompanying user interaction.
  // See: https://developer.mozilla.org/en-US/docs/Web/Security/User_activation#transient_activation
  /**
   * @param {string} tabId
   * @param {boolean} enabled
   */
  requestPiP: (tabId, enabled) => {
    // Fire-and-forget: swallow rejection so it never surfaces as an unhandled rejection.
    ipcRenderer.invoke(IpcChannels.TABS_REQUEST_PICTURE_IN_PICTURE, tabId, enabled).catch(() => {})
  },

  // Allows programmatic toggling of fullscreen without accompanying user interaction.
  // See: https://developer.mozilla.org/en-US/docs/Web/Security/User_activation#transient_activation
  requestFullscreen: (tabId) => {
    // Fire-and-forget: swallow rejection so it never surfaces as an unhandled rejection.
    ipcRenderer.invoke(IpcChannels.TABS_REQUEST_FULLSCREEN, tabId).catch(() => {})
  },

  /**
   * Switches the window to fullscreen before a video enters fullscreen, on macOS.
   * @returns {Promise<boolean>} whether the video can enter fullscreen now
   */
  enterWindowFullscreenForVideo: () => {
    return ipcRenderer.invoke(IpcChannels.ENTER_WINDOW_FULLSCREEN_FOR_VIDEO).then(Boolean, () => true)
  },

  /** Leaves the fullscreen the window entered for a video that didn't go fullscreen, on macOS. */
  leaveWindowFullscreenForVideo: () => {
    ipcRenderer.send(IpcChannels.LEAVE_WINDOW_FULLSCREEN_FOR_VIDEO)
  },

  /**
   * Listen for native window minimize/restore, which the renderer can't reliably
   * detect on its own (notably on Wayland).
   * @param {(minimized: boolean) => void} handler
   * @returns {() => void} unsubscribe
   */
  // Every player subscribes to this and the focused state
  handleWindowMinimizedState: sharedSubscription(IpcChannels.WINDOW_MINIMIZED_STATE),

  /**
   * Listen for native window focus changes, which are more reliable than DOM
   * focus events when another application closes its covering window.
   * @param {(focused: boolean) => void} handler
   * @returns {() => void} unsubscribe
   */
  handleWindowFocusedState: sharedSubscription(IpcChannels.WINDOW_FOCUSED_STATE),

  /**
   * @param {string} key
   * @returns {Promise<ArrayBuffer>}
   */
  playerCacheGet: (key) => {
    return ipcRenderer.invoke(IpcChannels.PLAYER_CACHE_GET, key)
  },

  /**
   * @param {string} key
   * @param {ArrayBuffer} value
   */
  playerCacheSet: async (key, value) => {
    await ipcRenderer.invoke(IpcChannels.PLAYER_CACHE_SET, key, value)
  },

  /**
   * @param {{ videoId: string, duration: number, responseLanguage: 'ru' | 'en' | 'kk', cache?: boolean }} payload
   * @returns {Promise<{ translated: boolean, url?: string, remainingTime: number, status: number }>}
   */
  requestVoiceOverTranslation: (payload) => {
    return ipcRenderer.invoke(IpcChannels.VOICE_OVER_TRANSLATION_REQUEST, payload)
  },

  /**
   * @param {string} videoId YouTube video ID
   * @param {string} context
   * @param {string} initialAttestationData
   * @param {string} ytConfig
   * @returns {Promise<string>}
   */
  generatePoToken: (videoId, context, initialAttestationData, ytConfig) => {
    return ipcRenderer.invoke(IpcChannels.GENERATE_PO_TOKEN, videoId, context, initialAttestationData, ytConfig)
  },

  /**
   * Mints a token from the current BotGuard attestation, without running BotGuard
   * @param {string} videoId
   * @returns {Promise<string | null>} `null` without an attestation
   */
  mintPoToken: (videoId) => {
    return ipcRenderer.invoke(IpcChannels.MINT_PO_TOKEN, videoId)
  },

  openProfileDirectory: () => {
    ipcRenderer.send(IpcChannels.OPEN_PROFILE_DIRECTORY)
  },

  /** @returns {Promise<string | undefined>} the chosen folder */
  chooseDefaultFolder: () => {
    return ipcRenderer.invoke(IpcChannels.CHOOSE_DEFAULT_FOLDER)
  },

  /** @returns {Promise<string | undefined>} */
  chooseIpBlockRecoveryScript: () => {
    return ipcRenderer.invoke(IpcChannels.CHOOSE_IP_BLOCK_RECOVERY_SCRIPT)
  },

  /**
   * @param {string} filename
   * @param {ArrayBuffer} contents
   * @returns {Promise<boolean>}
   */
  writeToDefaultFolder: async (filename, contents) => {
    return await ipcRenderer.invoke(IpcChannels.WRITE_TO_DEFAULT_FOLDER, filename, contents)
  },

  /** @returns {Promise<string | undefined>} the chosen folder */
  chooseThumbnailFolder: () => {
    return ipcRenderer.invoke(IpcChannels.CHOOSE_THUMBNAIL_FOLDER)
  },

  /**
   * Saves a thumbnail into the thumbnail folder without replacing existing files.
   * @param {string} videoId
   * @param {string} fileName
   * @param {ArrayBuffer} contents
   * @param {boolean} automatic skips videos saved before and never asks for a folder
   * @returns {Promise<{ path: string } | null>} null when nothing was saved
   */
  saveThumbnail: (videoId, fileName, contents, automatic) => {
    return ipcRenderer.invoke(IpcChannels.SAVE_THUMBNAIL, videoId, fileName, contents, automatic)
  },

  /**
   * @param {string} videoId
   * @returns {Promise<boolean>}
   */
  hasSavedThumbnail: (videoId) => {
    return ipcRenderer.invoke(IpcChannels.HAS_SAVED_THUMBNAIL, videoId)
  },

  /**
   * @param {string} videoId
   * @returns {Promise<boolean>} whether the saved file still exists
   */
  showSavedThumbnail: (videoId) => {
    return ipcRenderer.invoke(IpcChannels.SHOW_SAVED_THUMBNAIL, videoId)
  },

  /**
   * Atomically starts the shared IP block recovery run.
   * @returns {Promise<boolean>} whether this caller started the run
   */
  startIpBlockRecoveryScript: () => ipcRenderer.invoke(IpcChannels.START_IP_BLOCK_RECOVERY_SCRIPT),

  /** @returns {Promise<{ exitCode: number | null, signal: NodeJS.Signals | null, stdout: string, stderr: string }>} */
  executeIpBlockRecoveryScript: () => ipcRenderer.invoke(IpcChannels.EXECUTE_IP_BLOCK_RECOVERY_SCRIPT),

  /**
   * Waits for the active IP block recovery run, if any.
   * @returns {Promise<void>}
   */
  waitForIpBlockRecoveryScript: async () => {
    await ipcRenderer.invoke(IpcChannels.WAIT_FOR_IP_BLOCK_RECOVERY_SCRIPT)
  },

  /** @returns {Promise<boolean>} whether an IP block recovery run is in progress */
  isIpBlockRecoveryScriptRunning: () => ipcRenderer.invoke(IpcChannels.IS_IP_BLOCK_RECOVERY_SCRIPT_RUNNING),

  /**
   * Runs when an IP block recovery run starts, from any window.
   * @param {() => void} handler
   * @returns {() => void}
   */
  onIpBlockRecoveryScriptStarted: sharedSubscription(IpcChannels.IP_BLOCK_RECOVERY_SCRIPT_STARTED),

  /**
   * Runs after every IP block recovery run, which may have changed the IP address.
   * @param {() => void} handler
   * @returns {() => void}
   */
  onIpBlockRecoveryScriptFinished: sharedSubscription(IpcChannels.IP_BLOCK_RECOVERY_SCRIPT_FINISHED),

  relaunch: () => {
    ipcRenderer.send(IpcChannels.RELAUNCH_REQUEST)
  },

  /**
   * Asks before a restart would interrupt running downloads, so a setting
   * that needs one can stay unchanged when the user cancels.
   * @returns {Promise<boolean>}
   */
  confirmRestart: () => {
    return ipcRenderer.invoke(IpcChannels.CONFIRM_RESTART)
  },

  /**
   * @param {import('../main/externalPlayer').ExternalPlayerPayload} payload
   * @returns {Promise<import('../main/externalPlayer').ExternalPlayerResult | null>}
   */
  openInExternalPlayer: (payload) => {
    // require the user to have interacted with the page recently
    return navigator.userActivation.isActive
      ? ipcRenderer.invoke(IpcChannels.OPEN_IN_EXTERNAL_PLAYER, payload)
      : Promise.resolve(null)
  },

  dlna: {
    discover: () => navigator.userActivation.isActive
      ? ipcRenderer.invoke(IpcChannels.DLNA_DISCOVER)
      : Promise.resolve([]),
    start: async payload => {
      if (!navigator.userActivation.isActive) return { error: 'Casting requires a user action' }
      return ipcRenderer.invoke(IpcChannels.DLNA_START, payload)
    },
    stop: castId => ipcRenderer.invoke(IpcChannels.DLNA_STOP, castId),
    hasFailed: castId => ipcRenderer.invoke(IpcChannels.DLNA_HAS_FAILED, castId),
    recover: (castId, payload) => ipcRenderer.invoke(IpcChannels.DLNA_RECOVER, castId, payload)
  },

  chromecast: createCastInterface('google'),
  fcast: createCastInterface('fcast'),

  /**
   * @param {import('../main/ytDlpDownloads').YtDlpDownloadPayload} payload
   * @param {number} [retryDownloadId]
   * @returns {Promise<{ id: number } | { error: string } | { skipped: string } | null>}
   */
  ytDlpDownload: (payload, retryDownloadId) => {
    // require the user to have interacted with the page recently
    if (payload?.automatic === true || navigator.userActivation.isActive) {
      return ipcRenderer.invoke(IpcChannels.YT_DLP_DOWNLOAD, payload, retryDownloadId)
    }

    return Promise.resolve(null)
  },

  /**
   * @param {number} id
   */
  ytDlpCancelDownload: (id) => {
    ipcRenderer.send(IpcChannels.YT_DLP_CANCEL_DOWNLOAD, id)
  },

  /**
   * @param {number} id
   * @param {'pause' | 'resume' | 'stop' | 'move'} action
   * @param {number} [value]
   */
  ytDlpControlDownload: (id, action, value) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CONTROL_DOWNLOAD, id, action, value)
  },

  /**
   * @param {'pause-all' | 'resume-all' | 'retry-all'} action
   */
  ytDlpQueueAction: (action) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_QUEUE_ACTION, action)
  },

  /**
   * @param {number} id
   */
  ytDlpOpenDownload: (id) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_OPEN_DOWNLOAD, id)
  },

  /**
   * @param {number[]} ids
   * @param {boolean} [permanent] Deletes the files instead of moving them to the trash
   * @returns {Promise<number[]>} those that were removed
   */
  ytDlpRemoveDownloads: (ids, permanent = false) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_REMOVE_DOWNLOADS, ids, permanent)
  },

  /**
   * @param {number[]} [ids] The only downloads to list and to check the files of, all by default
   */
  ytDlpListDownloads: (ids) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_LIST_DOWNLOADS, ids)
  },

  /**
   * Picks a file of a Twitch VOD that is on the disk already.
   * @param {'media' | 'chat'} kind
   */
  chooseLocalTwitchVodFile: (kind) => {
    return ipcRenderer.invoke(IpcChannels.CHOOSE_LOCAL_TWITCH_VOD_FILE, kind)
  },

  /**
   * Lists the VOD of the picked files as a download.
   * @param {import('../renderer/helpers/localTwitchVod').LocalTwitchVod} vod
   */
  addLocalTwitchVod: (vod) => {
    return ipcRenderer.invoke(IpcChannels.ADD_LOCAL_TWITCH_VOD, vod)
  },

  /**
   * Picks the folder with the files of downloads from another app.
   * @param {{ names: string[], folder: string }} request the names of the files to find in it,
   *   and where they were on the other device, which only Android opens first
   */
  chooseImportedDownloadsFolder: ({ names }) => {
    return ipcRenderer.invoke(IpcChannels.CHOOSE_IMPORTED_DOWNLOADS_FOLDER, names)
  },

  localFiles: {
    /**
     * Opens the picker for media files, or for a folder of them.
     * @param {{ folder?: boolean, multiple?: boolean }} [options]
     * @returns {Promise<import('../main/localFileRegistry').LocalFile[] | null>} null when it was canceled
     */
    choose: (options) => ipcRenderer.invoke(IpcChannels.LOCAL_FILES_CHOOSE, options),

    /**
     * Opens files and folders that the user dropped on the page. Files that a
     * page made itself have no path.
     * @param {File[]} files
     * @returns {Promise<import('../main/localFileRegistry').LocalFile[]>}
     */
    add: (files) => ipcRenderer.invoke(IpcChannels.LOCAL_FILES_ADD, files.map(file => webUtils.getPathForFile(file))),

    /**
     * @param {string} id
     * @returns {Promise<import('../main/localFileRegistry').LocalFile | null>} null when it is gone
     */
    get: (id) => ipcRenderer.invoke(IpcChannels.LOCAL_FILES_GET, id),

    /**
     * @param {string[]} ids the files to find again after a restart
     * @param {string[]} kept other files that must not make room for them
     */
    remember: (ids, kept) => ipcRenderer.invoke(IpcChannels.LOCAL_FILES_REMEMBER, ids, kept),

    /** @param {string[]} ids the only files to still find then */
    keepOnly: (ids) => ipcRenderer.invoke(IpcChannels.LOCAL_FILES_KEEP_ONLY, ids),

    /** @returns {Promise<string[]>} the files in the queues of all profiles and the tabs of all windows */
    readNeeded: () => ipcRenderer.invoke(IpcChannels.LOCAL_FILES_NEEDED),
  },

  /**
   * Lists downloads from another app.
   * @param {import('../renderer/helpers/downloadImportPlan').ImportedDownload[]} downloads
   */
  importDownloads: (downloads, replacedIds) => {
    return ipcRenderer.invoke(IpcChannels.IMPORT_DOWNLOADS, downloads, replacedIds)
  },

  /**
   * @param {number[]} ids
   */
  ytDlpClearDownloads: (ids) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CLEAR_DOWNLOADS, ids)
  },

  /**
   * @param {number} id
   * @returns {Promise<string[] | null>} yt-dlp's output, or null when this session has not run the download
   */
  ytDlpGetDownloadLog: (id) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_GET_DOWNLOAD_LOG, id)
  },

  /**
   * @param {(status: import('../main/ytDlpDownloads').YtDlpDownloadStatus) => void} handler
   * @returns {() => void}
   */
  handleYtDlpDownloadStatus: handler => subscribe(IpcChannels.YT_DLP_DOWNLOAD_STATUS, handler),

  /**
   * @param {(ids: number[]) => void} handler
   * @returns {() => void}
   */
  handleYtDlpDownloadsRemoved: handler => subscribe(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, handler),

  /** @returns {Promise<string | undefined>} */
  ytDlpChooseDownloadFolder: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CHOOSE_DOWNLOAD_FOLDER)
  },

  /**
   * Picks a folder that the downloads of a template, or a single download, can use.
   * @returns {Promise<string | undefined>}
   */
  ytDlpChooseTemplateFolder: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CHOOSE_TEMPLATE_FOLDER)
  },

  /**
   * Picks and saves an executable path setting.
   * @param {'externalPlayerExecutable' | 'ytDlpFfmpegPath' | 'ytDlpPath'} settingId
   * @returns {Promise<string | undefined>}
   */
  chooseExecutable: (settingId) => {
    return ipcRenderer.invoke(IpcChannels.CHOOSE_EXECUTABLE, settingId)
  },

  /**
   * Picks and saves the yt-dlp cookie file.
   * @returns {Promise<string | undefined>}
   */
  ytDlpChooseCookies: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CHOOSE_COOKIES)
  },

  /**
   * Picks and saves the browser profile folder for yt-dlp cookies.
   * @returns {Promise<string | undefined>}
   */
  ytDlpChooseBrowserProfile: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CHOOSE_BROWSER_PROFILE)
  },

  /**
   * System sources use the saved paths.
   * @param {{
   *   ytDlpSource: 'system' | 'managed',
   *   ffmpegSource: 'system' | 'managed'
   * } | undefined} [options]
   * @returns {Promise<{
   *   ytDlp: import('../main/ytDlpBinaries').YtDlpInfo,
   *   ffmpeg: import('../main/ytDlpBinaries').YtDlpBinaryInfo,
   *   ffprobe: import('../main/ytDlpBinaries').YtDlpBinaryInfo
   * } | null>}
   */
  ytDlpGetInfo: (options) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_GET_INFO, options)
  },

  ytDlpCancelHistoryRepair: () => ipcRenderer.invoke(IpcChannels.YT_DLP_CANCEL_HISTORY_REPAIR),
  ytDlpGetHistoryMetadata: videoId => ipcRenderer.invoke(IpcChannels.YT_DLP_GET_HISTORY_METADATA, videoId),

  /**
   * @param {string} videoId
   * @param {boolean} [useAuthentication]
   * @param {boolean} [includeSubtitles]
   * @param {boolean} [liveFromStart]
   * @param {boolean} [preferHls]
   * @param {boolean} [forDownload] lists YouTube's subtitles under the codes a download selects, and leaves out what only playback needs
   * @returns {Promise<import('../main/ytDlpPlayback').YtDlpPlaybackInfo | { error: string } | null>}
   */
  ytDlpGetPlaybackInfo: (videoId, useAuthentication = false, includeSubtitles = true, liveFromStart = false, preferHls = false, forDownload = false) => {
    return ipcRenderer.invoke(
      IpcChannels.YT_DLP_GET_PLAYBACK_INFO,
      videoId,
      useAuthentication,
      includeSubtitles,
      liveFromStart,
      preferHls,
      forDownload
    )
  },

  twitchChatReplayPage: (videoId, position) => ipcRenderer.invoke(IpcChannels.TWITCH_CHAT_REPLAY_PAGE, videoId, position),
  twitchSubOnlyVod: videoId => ipcRenderer.invoke(IpcChannels.TWITCH_SUB_ONLY_VOD, videoId),
  twitchLiveVod: login => ipcRenderer.invoke(IpcChannels.TWITCH_LIVE_VOD, login),
  /**
   * @param {string} login
   * @param {boolean} allowAds
   * @param {string | null} accessToken the Twitch account's, which unlocks qualities such as 1440p
   */
  twitchAdFreeLivePlaylist: (login, allowAds, accessToken) => ipcRenderer.invoke(IpcChannels.TWITCH_AD_FREE_LIVE_PLAYLIST, login, allowAds, accessToken),
  /**
   * Which followed channels of a platform the main process checks for live streams.
   * @param {string} platform
   * @param {{ enabled: boolean, channels: { id: string, login: string, name: string, notify?: true, autoplay?: true }[], title: string }} configuration
   */
  configurePlatformLiveNotifications: (platform, configuration) => ipcRenderer.invoke(IpcChannels.PLATFORM_LIVE_CONFIGURE, platform, configuration),
  /**
   * Loads a Rumble page with the cookies of the app's session.
   * @param {string} url
   * @returns {Promise<{ status: number, text: string, challenge: boolean }>}
   */
  fetchRumblePage: url => ipcRenderer.invoke(IpcChannels.RUMBLE_FETCH, url),
  /**
   * Opens a Rumble page in a window where the user can pass Cloudflare's check.
   * Settles once they passed it or closed the window.
   * @param {string} url
   * @returns {Promise<void>}
   */
  passRumbleChallenge: url => ipcRenderer.invoke(IpcChannels.RUMBLE_PASS_CHALLENGE, url),
  /**
   * @param {(update: { platform: string, live: import('../platforms/types').PlatformItem[], channelIds: string[] }) => void} handler
   * gets the live streams of the channels it checked on a platform
   * @returns {() => void} removes the listener
   */
  onPlatformLiveUpdated: handler => subscribe(IpcChannels.PLATFORM_LIVE_UPDATED, handler),

  /**
   * @param {string} currentVideoId
   * @returns {Promise<import('../main/ytDlpPlayback').YtDlpRecommendation[] | { error: string } | null>}
   */
  ytDlpGetRecommendations: (currentVideoId) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_GET_RECOMMENDATIONS, currentVideoId)
  },

  ytDlpSearch: (query, params, page) => ipcRenderer.invoke(IpcChannels.YT_DLP_SEARCH, query, params, page),

  ytDlpGetSubtitle: (url) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_GET_SUBTITLE, url)
  },

  /**
   * @param {object[]} requests the `streamRequests` of cached playback metadata of external media
   */
  ytDlpRegisterStreamRequests: (requests) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_REGISTER_STREAM_REQUESTS, requests)
  },

  ytDlpPlaybackCacheGet: (videoId, cacheKey) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_PLAYBACK_CACHE_GET, videoId, cacheKey)
  },

  /**
   * @param {string} videoId
   * @param {string} cacheKey
   * @param {number} expiryTime
   * @param {object} source
   * @param {number} extractionStartedAt
   */
  ytDlpPlaybackCacheSet: (videoId, cacheKey, expiryTime, source, extractionStartedAt) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_PLAYBACK_CACHE_SET, videoId, cacheKey, expiryTime, source, extractionStartedAt)
  },

  /**
   * @param {string[]} videoIds
   * @param {string} cacheKey
   * @param {boolean} requireSubtitles
   * @returns {Promise<number | null>} until when every video has a reusable stored source
   */
  ytDlpPlaybackCacheUsableUntil: (videoIds, cacheKey, requireSubtitles) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_PLAYBACK_CACHE_USABLE_UNTIL, videoIds, cacheKey, requireSubtitles)
  },

  ytDlpPlaybackCacheDelete: (videoId) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_PLAYBACK_CACHE_DELETE, videoId)
  },

  ytDlpPlaybackCacheClear: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_PLAYBACK_CACHE_CLEAR)
  },

  /**
   * @param {'yt-dlp' | 'ffmpeg'} binary
   * @returns {Promise<{ available: boolean } | { error: string } | null>}
   */
  ytDlpCheckBinaryUpdate: (binary) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CHECK_BINARY_UPDATE, binary)
  },

  /**
   * @param {'yt-dlp' | 'ffmpeg'} binary
   * @returns {Promise<{ version: string, updated: boolean } | { error: string } | null>}
   */
  ytDlpDownloadBinary: (binary) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_DOWNLOAD_BINARY, binary)
  },

  /**
   * @param {(progress: { binary: 'yt-dlp' | 'ffmpeg', percent: number | null, inProgress: boolean }) => void} handler
   * @returns {() => void}
   */
  addYtDlpBinaryDownloadProgressListener: subscribeToYtDlpBinaryDownloadProgress,

  /**
   * @param {() => void} handler
   * @returns {() => void}
   */
  addYtDlpBinaryUpdatedListener: sharedSubscription(IpcChannels.YT_DLP_BINARY_UPDATED),

  /**
   * @param {number} factor
   */
  setZoomFactor: (factor) => {
    if (typeof factor === 'number' && factor > 0) {
      webFrame.setZoomFactor(factor)
    }
  },

  /** @returns {number} */
  getZoomFactor: () => webFrame.getZoomFactor(),

  /**
   * @param {string} url
   * @returns {Promise<string>}
   */
  resolveFavicon: (url) => {
    return ipcRenderer.invoke(IpcChannels.RESOLVE_FAVICON, url)
  },

  /**
   * Authorizes one queued rule write while its initiating user action is active.
   * @returns {((value: string) => Promise<null>) | null}
   */
  prepareAutomaticDownloadRulesWrite: () => {
    if (!navigator.userActivation.isActive) return null
    let used = false
    return value => {
      if (used) return Promise.reject(new Error('Automatic download rule writer already used'))
      used = true
      if (typeof value !== 'string') return Promise.reject(new Error('Automatic download rules must be a string'))
      return requestDatastore(IpcChannels.DB_SETTINGS, DBActions.GENERAL.UPSERT, { _id: 'ytDlpAutomaticDownloadRules', value })
    }
  },

  /**
   * @param {number | string} action
   * @param {any} [data]
   * @param {DatastoreRequestOptions} [options]
   */
  dbSettings: (action, data, options) => {
    // The checks here and in the main process read the setting from `data`,
    // which JSON text would hide from this one. No settings request needs it.
    if (options?.serialized) return Promise.reject(new TypeError('Settings requests cannot be serialized'))
    if (action === DBActions.GENERAL.UPSERT && data?._id === 'ytDlpAutomaticDownloadRules' &&
      !navigator.userActivation.isActive) {
      return Promise.resolve(null)
    }
    return requestDatastore(IpcChannels.DB_SETTINGS, action, data, options)
  },

  /**
   * A setting's saved value if it is newer than the one this window has,
   * whose broadcast may not have arrived yet.
   * @param {string} id
   * @returns {Promise<{ value: unknown } | null>}
   */
  findNewerSetting: async (id) => {
    const saved = await requestDatastore(IpcChannels.DB_SETTINGS, 'findValueIfNewer', [id, settingRevisions.get(id) ?? 0])
    // The broadcast of a newer save may have arrived meanwhile.
    return saved !== null && recordSettingRevision(id, saved.revision) ? { value: saved.value } : null
  },

  // Each takes the action, the data, and the `DatastoreRequestOptions`.
  dbHistory: datastoreRequests(IpcChannels.DB_HISTORY),
  dbWatchStats: datastoreRequests(IpcChannels.DB_WATCH_STATS),
  dbRecommendations: datastoreRequests(IpcChannels.DB_RECOMMENDATIONS),

  handleSyncRecommendations: handler => subscribe(IpcChannels.SYNC_RECOMMENDATIONS, handler),

  dbProfiles: datastoreRequests(IpcChannels.DB_PROFILES),
  dbPlaylists: datastoreRequests(IpcChannels.DB_PLAYLISTS),
  dbSearchHistory: datastoreRequests(IpcChannels.DB_SEARCH_HISTORY),
  dbSubscriptionCache: datastoreRequests(IpcChannels.DB_SUBSCRIPTION_CACHE),
  dbFeedCache: datastoreRequests(IpcChannels.DB_FEED_CACHE),
  dbChannelIndex: datastoreRequests(IpcChannels.DB_CHANNEL_INDEX),
  dbCommentPins: datastoreRequests(IpcChannels.DB_COMMENT_PINS),

  /**
   * Comment pins that other windows changed. Windows read the pins of a video
   * when they show it, so changes made before listening need no buffering.
   * @param {(event: number, records: object[], scope: string | null) => void} handler
   * @returns {() => void}
   */
  handleSyncCommentPins: handler => subscribe(IpcChannels.SYNC_COMMENT_PINS, ({ event, data, scope }) => handler(event, data, scope ?? null)),

  dbAccountRatings: datastoreRequests(IpcChannels.DB_ACCOUNT_RATINGS),

  /**
   * @param {(route: string, tabId?: string) => void} handler
   * @returns {() => void}
   */
  handleChangeView: handler => subscribe(IpcChannels.CHANGE_VIEW, payload => {
    if (typeof payload === 'string') {
      handler(payload)
    } else {
      handler(payload?.route, payload?.tabId)
    }
  }),

  /**
   * @param {() => void} handler
   * @returns {() => void}
   */
  handleShowOpenFilePrompt: handler => subscribe(IpcChannels.SHOW_OPEN_FILE_PROMPT, handler),

  /**
   * @param {(view: 'downloads' | 'profile' | null, toggle: boolean) => void} handler
   * @returns {() => void}
   */
  handleShowSettingsWindow: handler => subscribe(IpcChannels.SHOW_SETTINGS_WINDOW, payload => {
    handler(payload?.view ?? null, payload?.toggle === true)
  }),

  /**
   * @param {(url: string) => void} handler
   * @returns {() => void}
   */
  handleSyncServerOidcCallback: handler => subscribe(IpcChannels.SYNC_SERVER_OIDC_CALLBACK, handler),

  /**
   * @param {(url: import('../main/openUrl').OpenTarget, tabId?: string | null) => void} handler files instead of a URL when the system opens the app with them
   * @returns {() => void}
   */
  handleOpenUrl: (handler) => {
    const unsubscribe = subscribe(IpcChannels.OPEN_URL, ({ url, tabId }) => handler(url, tabId))
    ipcRenderer.send(IpcChannels.APP_READY)
    return unsubscribe
  },

  /**
   * @param {string} message
   * @param {number | null} time
   * @param {[string, string] | null} icon
   * @param {'open-sync-settings' | null} buttonAction
   */
  showToastOnAllTabs: (message, time, icon = null, buttonAction = null) => {
    ipcRenderer.send(IpcChannels.SHOW_TOAST, message, time, icon, buttonAction)
  },

  /**
   * Like `showToastOnAllTabs`, but skips this window, which shows its own message.
   * @param {string} message
   * @param {number | null} time
   * @param {[string, string] | null} icon
   */
  showToastOnOtherWindows: (message, time, icon = null) => {
    ipcRenderer.send(IpcChannels.SHOW_TOAST, message, time, icon, null, true)
  },

  liveReminder: {
    list: () => ipcRenderer.invoke(IpcChannels.LIVE_REMINDER_LIST),

    /**
     * @param {string} videoId
     */
    get: (videoId) => ipcRenderer.invoke(IpcChannels.LIVE_REMINDER_GET, videoId),

    /**
     * @param {{ videoId: string, startTimestamp: number, notificationTitle: string, notificationBody: string }} reminder
     */
    schedule: (reminder) => ipcRenderer.invoke(IpcChannels.LIVE_REMINDER_SCHEDULE, reminder),

    /**
     * @param {string} videoId
     */
    cancel: (videoId) => ipcRenderer.invoke(IpcChannels.LIVE_REMINDER_CANCEL, videoId),

    /**
     * @param {(videoId: string, scheduled: boolean) => void} handler
     * @returns {() => void}
     */
    // Video lists subscribe once per row
    onUpdated: sharedSubscription(IpcChannels.LIVE_REMINDER_UPDATED)
  },

  notificationHistory: {
    /** @returns {Promise<import('../notificationHistory').NotificationHistoryEntry[]>} */
    list: () => ipcRenderer.invoke(IpcChannels.NOTIFICATION_HISTORY_LIST),

    /** @param {string} [id] Omit to mark every entry read. */
    markRead: (id) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_HISTORY_MARK_READ, id),

    /** @param {string} id */
    remove: (id) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_HISTORY_REMOVE, id),

    clear: () => ipcRenderer.invoke(IpcChannels.NOTIFICATION_HISTORY_CLEAR),

    /** @returns {Promise<import('../notificationHistory').NotificationDismissals>} */
    getDismissals: () => ipcRenderer.invoke(IpcChannels.NOTIFICATION_DISMISSALS_GET),

    /**
     * Adds and applies the dismissals of other devices.
     * @param {import('../notificationHistory').NotificationDismissals} dismissals
     * @returns {Promise<import('../notificationHistory').NotificationDismissals>} the combined dismissals
     */
    mergeDismissals: (dismissals) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_DISMISSALS_MERGE, dismissals),

    /**
     * Announces a reply to a watched comment, or a heart or like milestone on the account's.
     * @param {{ kind: 'comment-reply' | 'comment-heart' | 'comment-like', videoId: string, commentId: string, likes?: string, title: string, body: string, thumbnail?: string }} notification
     *   `videoId` is the video's or the post's ID, `commentId` the reply's, or the hearted or liked comment's,
     *   and `likes` the milestone of a like notification
     */
    notifyComment: (notification) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_COMMENT, notification),

    /**
     * Announces a new item of a followed RSS feed, such as a podcast episode.
     * @param {{ url: string, title: string, body: string, thumbnail?: string, silent?: boolean }} notification
     *   `url` is the item's link, and `silent` is set during quiet hours
     */
    notifyFeedItem: (notification) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_FEED_ITEM, notification),

    /**
     * Keeps news the app showed only as a toast, without a system notification.
     * @param {import('../notificationHistory').NotificationHistoryInput} notification
     */
    record: (notification) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_RECORD, notification),

    /**
     * Sets the buttons of system notifications about videos for this window's profile.
     * @param {import('../main/notificationActions').NotificationButtons} buttons
     */
    configureActions: (buttons) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_ACTIONS_CONFIGURE, buttons),

    /**
     * Also tells that the last one this window took ran.
     * @param {string | null | undefined} scope the data scope this window shows, or undefined for no other one
     * @returns {Promise<import('../main/notificationActions').QueuedNotificationAction | null>} what a pressed button does, for this window to run
     */
    takeAction: (scope) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_ACTION_TAKE, scope),

    /**
     * @param {() => void} handler
     * @returns {() => void}
     */
    onActionsQueued: handler => subscribe(IpcChannels.NOTIFICATION_ACTIONS_QUEUED, handler),

    /**
     * Notifications read or removed on this device, for other devices.
     * @param {() => void} handler
     * @returns {() => void}
     */
    onDismissed: handler => subscribe(IpcChannels.NOTIFICATION_DISMISSALS_UPDATED, handler),

    /**
     * @param {(entries: import('../notificationHistory').NotificationHistoryEntry[]) => void} handler
     * @returns {() => void}
     */
    onUpdated: handler => subscribe(IpcChannels.NOTIFICATION_HISTORY_UPDATED, handler),

    /**
     * Notifications that arrive while this window is focused, shown in the app instead of the system.
     * @param {(entry: import('../notificationHistory').NotificationHistoryEntry) => void} handler
     * @returns {() => void}
     */
    onShowInApp: handler => subscribe(IpcChannels.NOTIFICATION_SHOW_IN_APP, handler)
  },

  videoMetadataCache: {
    /**
     * @param {{ videoId: string, title: string, description: string, thumbnailUrl: string, observedAt: number }} metadata
     * @returns {Promise<{ revisions: object[], feedTitles: { title: string, observedAt: number }[] } | null>}
     */
    update: (metadata) => ipcRenderer.invoke(IpcChannels.VIDEO_METADATA_CACHE_UPDATE, metadata),

    /**
     * The original titles that feed cards looked up for the titles the feeds show, and when.
     * @param {{ videoId: string, feedTitle: string, title: string, lookedUpAt: number }[]} titles
     * @returns {Promise<void>}
     */
    recordOriginalTitles: (titles) => ipcRenderer.invoke(IpcChannels.VIDEO_METADATA_CACHE_RECORD_ORIGINAL_TITLES, titles),

    /** @returns {Promise<boolean>} */
    clear: () => ipcRenderer.invoke(IpcChannels.VIDEO_METADATA_CACHE_CLEAR),

    /**
     * @param {() => void} handler
     * @returns {() => void}
     */
    onCleared: sharedSubscription(IpcChannels.VIDEO_METADATA_CACHE_CLEARED)
  },

  removedVideos: {
    /** @returns {Promise<{ claim: string, videoIds: string[], channelIds: string[] } | null>} the videos and channel view counts this window should check now */
    claim: () => ipcRenderer.invoke(IpcChannels.REMOVED_VIDEOS_CLAIM),

    /**
     * @param {string} claim
     * @param {{ videoId: string, status: import('../removedVideos.js').VideoAvailability }[]} results
     * @param {{ channelId: string, viewCount: number | null }[]} channelResults null for a failed check
     * @returns {Promise<void>}
     */
    report: (claim, results, channelResults) => ipcRenderer.invoke(IpcChannels.REMOVED_VIDEOS_REPORT, claim, results, channelResults),

    /** @returns {Promise<object[]>} */
    list: () => ipcRenderer.invoke(IpcChannels.REMOVED_VIDEOS_LIST),

    /**
     * @param {string} videoId
     * @returns {Promise<{ revisions: object[], feedTitles: { title: string, observedAt: number }[] } | null>}
     */
    getHistory: (videoId) => ipcRenderer.invoke(IpcChannels.REMOVED_VIDEOS_GET_HISTORY, videoId),

    /**
     * @param {string} videoId
     * @param {boolean} kept kept videos stay after the retention period
     * @returns {Promise<void>}
     */
    setKept: (videoId, kept) => ipcRenderer.invoke(IpcChannels.REMOVED_VIDEOS_SET_KEPT, videoId, kept),

    /**
     * @param {string[]} videoIds
     * @returns {Promise<void>}
     */
    dismiss: (videoIds) => ipcRenderer.invoke(IpcChannels.REMOVED_VIDEOS_DISMISS, videoIds),

    /**
     * @param {() => void} handler called when videos are due for a check
     * @returns {() => void}
     */
    onPending: handler => subscribe(IpcChannels.REMOVED_VIDEOS_PENDING, handler),

    /**
     * @param {() => void} handler called when the list changed
     * @returns {() => void}
     */
    onUpdated: handler => subscribe(IpcChannels.REMOVED_VIDEOS_UPDATED, handler)
  },

  storage: {
    /** @returns {Promise<Record<string, number | null>>} */
    getUsage: () => ipcRenderer.invoke(IpcChannels.STORAGE_GET_USAGE),

    /**
     * @param {'http-cache' | 'tab-previews' | 'yt-dlp-playback' | 'player-cache'} category
     * @returns {Promise<boolean>}
     */
    clear: (category) => ipcRenderer.invoke(IpcChannels.STORAGE_CLEAR, category),

    /** @returns {Promise<boolean>} */
    compactDatabases: () => ipcRenderer.invoke(IpcChannels.STORAGE_COMPACT_DATABASES),

    /**
     * Deletes all app data and restarts the app.
     * @returns {Promise<boolean>}
     */
    factoryReset: () => ipcRenderer.invoke(IpcChannels.STORAGE_FACTORY_RESET)
  },

  subscriptionAutoRefresh: {
    processFeed: value => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'processFeed', value),
    onBackgroundResultsAvailable: handler => subscribe(IpcChannels.SUBSCRIPTION_BACKGROUND, handler),
    configureBackground: configuration => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'configure', configuration),
    nextBackgroundResult: feedType => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'next', feedType),
    acknowledgeBackgroundResult: id => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'acknowledge', id),
    backgroundCompleted: value => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'completed', value),
    configureUploadNotifications: configuration => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'configureUploadNotifications', configuration),
    observeUploads: value => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'observeUploads', value),
    /**
     * Atomically claim ownership of the subscription auto refresh.
     * @param {string} tabId
     * @param {'videos' | 'shorts' | 'live' | 'posts'} feedTab
     * @returns {Promise<boolean>}
     */
    acquire: (tabId, feedTab) => {
      return ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_ACQUIRE, tabId, feedTab)
    },

    /**
     * Ask the renderer that owns the subscription refresh to cancel it.
     */
    cancel: () => {
      ipcRenderer.send(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_CANCEL)
    },

    /**
     * Listen for cancellation requests from other windows.
     * @param {() => void} handler
     * @returns {() => void}
     */
    onCancelRequested: handler => subscribe(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_CANCEL, handler),

    /**
     * Check whether a renderer currently owns the subscription refresh.
     * @returns {Promise<{inProgress: boolean, percentage: number, tab: string | null}>}
     */
    isInProgress: () => {
      return ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_GET_STATE)
    },

    /**
     * Publish subscription refresh progress to every renderer.
     * @param {string} tabId
     * @param {number} percentage
     */
    setProgress: (tabId, percentage) => {
      ipcRenderer.send(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_SET_PROGRESS, tabId, percentage)
    },

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    release: (tabId) => {
      return ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_RELEASE, tabId)
    },

    /**
     * @param {(state: {inProgress: boolean, percentage: number, tab: string | null}) => void} handler
     * @returns {() => void}
     */
    onStateChanged: handler => subscribe(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_STATE_CHANGED, handler)
  },

  subscriptionFeeds: {
    /**
     * Listen for a mark-seen request from a tabbed New feed category's context menu.
     * @param {(payload: {tabId: string, feedTab: 'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'}) => void} handler
     * @returns {() => void}
     */
    onRequestMarkSeen: handler => subscribe(IpcChannels.SUBSCRIPTION_FEED_REQUEST_MARK_SEEN, handler),

    /**
     * Listen for a reload requested from a subscription feed tab's context menu.
     * @param {(payload: {tabId: string, feedTab: 'videos' | 'shorts' | 'live' | 'posts' | 'all' | 'feeds' | 'platforms'}) => void} handler
     * @returns {() => void}
     */
    onRequestReload: handler => subscribe(IpcChannels.SUBSCRIPTION_FEED_REQUEST_RELOAD, handler)
  },

  contextMenu: {
    /**
     * Build the custom context menu for the element under the pointer.
     * @param {object} parameters
     * @returns {Promise<{sessionId: number, items: Array}>}
     */
    open: (parameters) => {
      return ipcRenderer.invoke(IpcChannels.CONTEXT_MENU_OPEN, parameters)
    },

    /**
     * Run an action from the currently open custom context menu.
     * @param {number} sessionId
     * @param {string} actionId
     * @returns {Promise<{ tabId: string } | null>} the tab the action opened
     */
    execute: (sessionId, actionId) => {
      return ipcRenderer.invoke(IpcChannels.CONTEXT_MENU_EXECUTE, { sessionId, actionId })
    }
  },

  /**
   * @param {(message: string, time: number | null, icon: [string, string] | null, buttonAction: 'open-sync-settings' | null) => void} handler
   * @returns {() => void}
   */
  handleShowToast: handler => subscribe(IpcChannels.SHOW_TOAST, handler),

  /**
   * Pass `null` to clear the handler
   * @param {(text: string) => void | null} handler
   */
  handleUpdateSearchInputText: (handler) => {
    if (currentUpdateSearchInputTextListener) {
      ipcRenderer.off(IpcChannels.UPDATE_SEARCH_INPUT_TEXT, currentUpdateSearchInputTextListener)
      currentUpdateSearchInputTextListener = undefined
    }

    if (handler) {
      currentUpdateSearchInputTextListener = (_, text) => {
        handler(text)
      }

      ipcRenderer.on(IpcChannels.UPDATE_SEARCH_INPUT_TEXT, currentUpdateSearchInputTextListener)
    }
  },

  /**
   * @param {(event: number, data: any) => void} handler
   */
  handleSyncSettings: (handler) => {
    listenForSync(IpcChannels.SYNC_SETTINGS, ({ event, data, revision }) => {
      // Seen-mark changes apply in any order, and never replace the setting.
      if (event === SEEN_MARKS_SYNC_EVENT || recordSettingRevision(data._id, revision)) handler(event, data)
    })
  },

  /**
   * @param {(event: number, data: any, scope: string | null) => void} handler
   */
  handleSyncHistory: (handler) => {
    listenForSync(IpcChannels.SYNC_HISTORY, ({ event, data, scope }) => handler(event, data, scope ?? null))
  },

  /**
   * @param {(event: number, data: any, scope: string | null) => void} handler
   */
  handleSyncWatchStats: handler => subscribe(IpcChannels.SYNC_WATCH_STATS, ({ event, data, scope }) => {
    handler(event, data, scope ?? null)
  }),

  /**
   * @param {(event: number, data: any, scope: string | null) => void} handler
   */
  handleSyncSearchHistory: (handler) => {
    listenForSync(IpcChannels.SYNC_SEARCH_HISTORY, ({ event, data, scope }) => handler(event, data, scope ?? null))
  },

  /**
   * @param {(event: number, data: any) => void} handler
   */
  handleSyncProfiles: (handler) => {
    listenForSync(IpcChannels.SYNC_PROFILES, ({ event, data }) => handler(event, data))
  },

  /**
   * @param {(event: number, data: any, scope: string | null) => void} handler
   */
  handleSyncPlaylists: (handler) => {
    listenForSync(IpcChannels.SYNC_PLAYLISTS, ({ event, data, scope }) => handler(event, data, scope ?? null))
  },

  /**
   * @param {(event: number, data: any) => void} handler
   */
  handleSyncSubscriptionCache: (handler) => {
    listenForSync(IpcChannels.SYNC_SUBSCRIPTION_CACHE, ({ event, data }) => handler(event, data))
  },

  /**
   * @param {(event: number, data: any) => void} handler
   */
  handleSyncFeedCache: (handler) => {
    listenForSync(IpcChannels.SYNC_FEED_CACHE, ({ event, data }) => handler(event, data))
  },

  /**
   * @param {(event: number, data: any) => void} handler
   */
  handleSyncAccountRatings: (handler) => {
    listenForSync(IpcChannels.SYNC_ACCOUNT_RATINGS, ({ event, data }) => handler(event, data))
  },

  // Tab management API
  tabs: {
    ...tabs,
    getState: () => takeStartupRead(IpcChannels.TABS_GET_STATE) ?? tabs.getState(),
  }
}
