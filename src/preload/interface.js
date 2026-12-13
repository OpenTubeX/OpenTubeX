// @ts-check
import { ipcRenderer, webFrame } from 'electron/renderer'
import { DBActions, IpcChannels, SyncEvents } from '../constants.js'
import { tabs } from './tabs.js'

/**
 * Linux fix for dynamically updating theme preference, this works on
 * all systems running the electron app.
 */
ipcRenderer.on(IpcChannels.NATIVE_THEME_UPDATE, (_, shouldUseDarkColors) => {
  document.body.dataset.systemTheme = shouldUseDarkColors ? 'dark' : 'light'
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
 * @param {string} channel
 * @param {number} action
 * @param {any} [data]
 * @param {string | null} [scope] the separate profile whose data to use, or null for the shared data
 * @param {boolean} [replacesState] whether the result of a full read replaces what the app shows
 */
function requestDatastore(channel, action, data, scope = null, replacesState = false) {
  const startupRead = takeStartupRead(channel)
  // Any other request may change what the startup read would have returned,
  // which only holds the shared data.
  if (startupRead && action === DBActions.GENERAL.FIND && !data && scope === null) return startupRead
  const request = data ? { action, data } : { action }
  return invokeDatastore(channel, scope === null ? request : { ...request, scope }, replacesState)
}

let currentUpdateSearchInputTextListener
let currentYtDlpBinaryDownloadProgressListener
const ytDlpBinaryDownloadProgressListeners = new Set()
const ytDlpBinaryUpdatedListeners = new Set()
const castProgressListeners = new Map()

/**
 * The newest revision of each setting this window has. Settings broadcasts and
 * the replies to this window's saves can arrive out of order, so a broadcast
 * not newer than a save this window already has is dropped.
 * @type {Map<string, number>}
 */
const settingRevisions = new Map()

/**
 * Records `revision` of setting `id`.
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
 * Invokes a request of a datastore that other windows change, see
 * `handleSyncedDatastoreRequests` in the main process.
 * @param {string} channel
 * @param {{ action: number, data?: any }} request
 */
async function invokeDatastore(channel, request, replacesState = false) {
  const { result, revision, savedSetting } = await ipcRenderer.invoke(channel, request)
  if (savedSetting) recordSettingRevision(savedSetting._id, savedSetting.revision)
  const listener = /** @type {SyncListener} */ (syncListeners.get(/** @type {string} */ (datastoreSyncChannels.get(channel))))
  // Reads once the app listens, such as exports, need not replace what it
  // shows. Switching to a separate profile's data does.
  if (revision !== undefined && (!listener.handler || replacesState)) listener.readRevision = revision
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

ipcRenderer.on(IpcChannels.YT_DLP_BINARY_DOWNLOAD_PROGRESS, (_, progress) => {
  for (const listener of ytDlpBinaryDownloadProgressListeners) {
    listener(progress)
  }
})

ipcRenderer.on(IpcChannels.YT_DLP_BINARY_UPDATED, () => {
  for (const listener of ytDlpBinaryUpdatedListeners) {
    listener()
  }
})

/** @type {Set<{ handler: (videoId: string, scheduled: boolean) => void }>} */
const liveReminderUpdatedListeners = new Set()
const videoMetadataCacheClearedListeners = new Set()
const ipBlockRecoveryScriptFinishedListeners = new Set()
/** @type {Set<{ handler: (minimized: boolean) => void }>} */
const windowMinimizedStateListeners = new Set()
/** @type {Set<{ handler: (focused: boolean) => void }>} */
const windowFocusedStateListeners = new Set()

// Video lists subscribe once per row, which would exceed Node's listener
// warning threshold on this channel, so they share a single IPC listener.
ipcRenderer.on(IpcChannels.LIVE_REMINDER_UPDATED, (_, videoId, scheduled) => {
  for (const { handler } of liveReminderUpdatedListeners) {
    handler(videoId, scheduled)
  }
})

ipcRenderer.on(IpcChannels.IP_BLOCK_RECOVERY_SCRIPT_FINISHED, () => {
  for (const listener of ipBlockRecoveryScriptFinishedListeners) {
    listener()
  }
})

ipcRenderer.on(IpcChannels.VIDEO_METADATA_CACHE_CLEARED, () => {
  for (const listener of videoMetadataCacheClearedListeners) {
    listener()
  }
})

ipcRenderer.on(IpcChannels.WINDOW_MINIMIZED_STATE, (_, minimized) => {
  for (const { handler } of windowMinimizedStateListeners) {
    handler(minimized)
  }
})

ipcRenderer.on(IpcChannels.WINDOW_FOCUSED_STATE, (_, focused) => {
  for (const { handler } of windowFocusedStateListeners) {
    handler(focused)
  }
})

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
    onUpdated: handler => {
      const listener = (_event, snapshot) => handler(snapshot)
      ipcRenderer.on(IpcChannels.WATCH_QUEUE_UPDATED, listener)
      return () => ipcRenderer.removeListener(IpcChannels.WATCH_QUEUE_UPDATED, listener)
    }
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
    onChanged: handler => {
      const listener = () => handler()
      ipcRenderer.on(IpcChannels.LIBRARY_NOTICES_CHANGED, listener)
      return () => ipcRenderer.removeListener(IpcChannels.LIBRARY_NOTICES_CHANGED, listener)
    }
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
   * Middle clicks on the custom title bar that the window received instead of
   * the page, on Windows.
   * @param {(point: { x: number, y: number }) => void} handler point in CSS pixels
   * @returns {() => void} unsubscribe
   */
  onTitleBarMiddleClick: handler => {
    const listener = (_event, { x, y }) => {
      const zoomFactor = webFrame.getZoomFactor()
      handler({ x: x / zoomFactor, y: y / zoomFactor })
    }
    ipcRenderer.on(IpcChannels.TITLE_BAR_MIDDLE_CLICK, listener)
    return () => ipcRenderer.removeListener(IpcChannels.TITLE_BAR_MIDDLE_CLICK, listener)
  },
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
    onState: handler => {
      const listener = (_event, state) => handler(state)
      ipcRenderer.on(IpcChannels.WINDOW_CONTROLS_STATE, listener)
      return () => ipcRenderer.removeListener(IpcChannels.WINDOW_CONTROLS_STATE, listener)
    },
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
  handleSystemAccentColorUpdated: (handler) => {
    const listener = (_, color) => handler(color)
    ipcRenderer.on(IpcChannels.SYSTEM_ACCENT_COLOR_UPDATED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.SYSTEM_ACCENT_COLOR_UPDATED, listener)
  },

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

  handleCustomThemeUpdated: (handler) => {
    const listener = (_, theme) => handler(theme)
    ipcRenderer.on(IpcChannels.CUSTOM_THEME_UPDATED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.CUSTOM_THEME_UPDATED, listener)
  },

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
  handleWindowMinimizedState: (handler) => {
    const subscription = { handler }
    windowMinimizedStateListeners.add(subscription)
    return () => windowMinimizedStateListeners.delete(subscription)
  },

  /**
   * Listen for native window focus changes, which are more reliable than DOM
   * focus events when another application closes its covering window.
   * @param {(focused: boolean) => void} handler
   * @returns {() => void} unsubscribe
   */
  handleWindowFocusedState: (handler) => {
    const subscription = { handler }
    windowFocusedStateListeners.add(subscription)
    return () => windowFocusedStateListeners.delete(subscription)
  },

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

  chooseDefaultFolder: () => {
    ipcRenderer.send(IpcChannels.CHOOSE_DEFAULT_FOLDER)
  },

  /**
   * Picks and saves the IP block recovery script.
   * @returns {Promise<string | undefined>}
   */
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
   * @param {string} scriptPath
   * @returns {Promise<boolean>} whether this caller started the run
   */
  startIpBlockRecoveryScript: async (scriptPath) => {
    return await ipcRenderer.invoke(IpcChannels.START_IP_BLOCK_RECOVERY_SCRIPT, scriptPath)
  },

  /**
   * @param {string} scriptPath
   * @returns {Promise<{ exitCode: number | null, signal: NodeJS.Signals | null, stdout: string, stderr: string }>}
   */
  executeIpBlockRecoveryScript: async (scriptPath) => {
    return await ipcRenderer.invoke(IpcChannels.EXECUTE_IP_BLOCK_RECOVERY_SCRIPT, scriptPath)
  },

  /**
   * Waits for the active IP block recovery run, if any.
   * @returns {Promise<void>}
   */
  waitForIpBlockRecoveryScript: async () => {
    await ipcRenderer.invoke(IpcChannels.WAIT_FOR_IP_BLOCK_RECOVERY_SCRIPT)
  },

  /**
   * Runs after every IP block recovery run, which may have changed the IP address.
   * @param {() => void} handler
   * @returns {() => void}
   */
  onIpBlockRecoveryScriptFinished: (handler) => {
    ipBlockRecoveryScriptFinishedListeners.add(handler)
    return () => ipBlockRecoveryScriptFinishedListeners.delete(handler)
  },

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
   * @param {import('../main/ytDlp').YtDlpDownloadPayload} payload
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
   * @param {'pause-all' | 'resume-all' | 'retry-all' | 'refresh'} action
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
   * @param {number} id
   * @param {boolean} [permanent] Deletes the files instead of moving them to the trash
   */
  ytDlpRemoveDownload: (id, permanent = false) => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_REMOVE_DOWNLOAD, id, permanent)
  },

  ytDlpListDownloads: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_LIST_DOWNLOADS)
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
   * @param {(status: import('../main/ytDlp').YtDlpDownloadStatus) => void} handler
   */
  handleYtDlpDownloadStatus: (handler) => {
    ipcRenderer.on(IpcChannels.YT_DLP_DOWNLOAD_STATUS, (event, status) => {
      handler(status)
    })
  },

  /**
   * @param {(ids: number[]) => void} handler
   */
  handleYtDlpDownloadsRemoved: (handler) => {
    ipcRenderer.on(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, (event, ids) => {
      handler(ids)
    })
  },

  /**
   * Picks and saves the download folder.
   * @returns {Promise<string | undefined>}
   */
  ytDlpChooseDownloadFolder: () => {
    return ipcRenderer.invoke(IpcChannels.YT_DLP_CHOOSE_DOWNLOAD_FOLDER)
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
   *   ytDlp: import('../main/ytDlp').YtDlpInfo,
   *   ffmpeg: import('../main/ytDlp').YtDlpBinaryInfo,
   *   ffprobe: import('../main/ytDlp').YtDlpBinaryInfo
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
   * @returns {Promise<import('../main/ytDlp').YtDlpPlaybackInfo | { error: string } | null>}
   */
  ytDlpGetPlaybackInfo: (videoId, useAuthentication = false, includeSubtitles = true, liveFromStart = false, preferHls = false) => {
    return ipcRenderer.invoke(
      IpcChannels.YT_DLP_GET_PLAYBACK_INFO,
      videoId,
      useAuthentication,
      includeSubtitles,
      liveFromStart,
      preferHls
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
   * Which followed Twitch channels the main process checks for live streams.
   * @param {{ enabled: boolean, channels: { id: string, login: string, name: string }[], title: string }} configuration
   */
  configureTwitchLiveNotifications: configuration => ipcRenderer.invoke(IpcChannels.TWITCH_LIVE_CONFIGURE, configuration),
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
   * @param {(live: import('../twitchFollows').TwitchFeedItem[]) => void} handler
   * @returns {() => void} removes the listener
   */
  onTwitchLiveUpdated: (handler) => {
    const listener = (_event, live) => handler(live)
    ipcRenderer.on(IpcChannels.TWITCH_LIVE_UPDATED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.TWITCH_LIVE_UPDATED, listener)
  },

  /**
   * @param {string} currentVideoId
   * @returns {Promise<import('../main/ytDlp').YtDlpRecommendation[] | { error: string } | null>}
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
   * Only one listener can be active at a time, pass null to remove it again
   * @param {((progress: { binary: 'yt-dlp' | 'ffmpeg', percent: number | null, inProgress: boolean }) => void) | null} handler
   */
  setYtDlpBinaryDownloadProgressListener: (handler) => {
    if (currentYtDlpBinaryDownloadProgressListener) {
      ytDlpBinaryDownloadProgressListeners.delete(currentYtDlpBinaryDownloadProgressListener)
      currentYtDlpBinaryDownloadProgressListener = undefined
    }

    if (handler) {
      currentYtDlpBinaryDownloadProgressListener = handler
      ytDlpBinaryDownloadProgressListeners.add(handler)
    }
  },

  /**
   * Adds a binary download progress listener without replacing other listeners
   * @param {(progress: { binary: 'yt-dlp' | 'ffmpeg', percent: number | null, inProgress: boolean }) => void} handler
   * @returns {() => void}
   */
  addYtDlpBinaryDownloadProgressListener: (handler) => {
    ytDlpBinaryDownloadProgressListeners.add(handler)
    return () => ytDlpBinaryDownloadProgressListeners.delete(handler)
  },

  /**
   * @param {() => void} handler
   * @returns {() => void}
   */
  addYtDlpBinaryUpdatedListener: (handler) => {
    ytDlpBinaryUpdatedListeners.add(handler)
    return () => ytDlpBinaryUpdatedListeners.delete(handler)
  },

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
   * @param {number} action
   * @param {any} [data]
   */
  dbSettings: (action, data) => {
    if (action === DBActions.GENERAL.UPSERT && data?._id === 'ytDlpAutomaticDownloadRules' &&
      !navigator.userActivation.isActive) {
      return Promise.resolve(null)
    }
    return requestDatastore(IpcChannels.DB_SETTINGS, action, data)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   * @param {string | null} [scope]
   * @param {boolean} [replacesState]
   */
  dbHistory: (action, data, scope, replacesState) => {
    return requestDatastore(IpcChannels.DB_HISTORY, action, data, scope, replacesState)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   */
  dbWatchStats: (action, data, scope = null) => {
    const request = data ? { action, data } : { action }
    return ipcRenderer.invoke(IpcChannels.DB_WATCH_STATS, scope === null ? request : { ...request, scope })
  },

  dbRecommendations: (action, data, scope = null) => (
    ipcRenderer.invoke(IpcChannels.DB_RECOMMENDATIONS, scope === null ? { action, data } : { action, data, scope })
  ),

  handleSyncRecommendations: handler => {
    ipcRenderer.on(IpcChannels.SYNC_RECOMMENDATIONS, (_, data) => handler(data))
  },

  /**
   * @param {number} action
   * @param {any} [data]
   */
  dbProfiles: (action, data) => {
    return requestDatastore(IpcChannels.DB_PROFILES, action, data)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   * @param {string | null} [scope]
   * @param {boolean} [replacesState]
   */
  dbPlaylists: (action, data, scope, replacesState) => {
    return requestDatastore(IpcChannels.DB_PLAYLISTS, action, data, scope, replacesState)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   * @param {string | null} [scope]
   * @param {boolean} [replacesState]
   */
  dbSearchHistory: (action, data, scope, replacesState) => {
    return requestDatastore(IpcChannels.DB_SEARCH_HISTORY, action, data, scope, replacesState)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   */
  dbSubscriptionCache: (action, data) => {
    return requestDatastore(IpcChannels.DB_SUBSCRIPTION_CACHE, action, data)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   */
  dbFeedCache: (action, data) => {
    return requestDatastore(IpcChannels.DB_FEED_CACHE, action, data)
  },

  /**
   * @param {number} action
   * @param {any} [data]
   */
  dbChannelIndex: (action, data) => (
    ipcRenderer.invoke(IpcChannels.DB_CHANNEL_INDEX, data === undefined ? { action } : { action, data })
  ),

  /**
   * @param {(route: string, tabId?: string) => void} handler
   * @returns {() => void}
   */
  handleChangeView: (handler) => {
    const listener = (_event, payload) => {
      if (typeof payload === 'string') {
        handler(payload)
      } else {
        handler(payload?.route, payload?.tabId)
      }
    }
    ipcRenderer.on(IpcChannels.CHANGE_VIEW, listener)
    return () => ipcRenderer.removeListener(IpcChannels.CHANGE_VIEW, listener)
  },

  /**
   * @param {(view: 'downloads' | 'profile' | null, toggle: boolean) => void} handler
   * @returns {() => void}
   */
  handleShowSettingsWindow: (handler) => {
    const listener = (_event, payload) => {
      handler(payload?.view ?? null, payload?.toggle === true)
    }
    ipcRenderer.on(IpcChannels.SHOW_SETTINGS_WINDOW, listener)
    return () => ipcRenderer.removeListener(IpcChannels.SHOW_SETTINGS_WINDOW, listener)
  },

  /**
   * @param {(url: string) => void} handler
   * @returns {() => void}
   */
  handleSyncServerOidcCallback: (handler) => {
    const listener = (_event, url) => handler(url)
    ipcRenderer.on(IpcChannels.SYNC_SERVER_OIDC_CALLBACK, listener)
    return () => ipcRenderer.removeListener(IpcChannels.SYNC_SERVER_OIDC_CALLBACK, listener)
  },

  /**
   * @param {(url: string, tabId?: string) => void} handler
   * @returns {() => void}
   */
  handleOpenUrl: (handler) => {
    const listener = (_event, payload) => {
      if (typeof payload === 'string') {
        handler(payload)
      } else {
        handler(payload?.url, payload?.tabId)
      }
    }
    ipcRenderer.on(IpcChannels.OPEN_URL, listener)
    ipcRenderer.send(IpcChannels.APP_READY)
    return () => ipcRenderer.removeListener(IpcChannels.OPEN_URL, listener)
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
    onUpdated: (handler) => {
      const subscription = { handler }
      liveReminderUpdatedListeners.add(subscription)
      return () => liveReminderUpdatedListeners.delete(subscription)
    }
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
     * Keeps news the app showed only as a toast, without a system notification.
     * @param {import('../notificationHistory').NotificationHistoryInput} notification
     */
    record: (notification) => ipcRenderer.invoke(IpcChannels.NOTIFICATION_RECORD, notification),

    /**
     * Notifications read or removed on this device, for other devices.
     * @param {() => void} handler
     * @returns {() => void}
     */
    onDismissed: (handler) => {
      const listener = () => handler()
      ipcRenderer.on(IpcChannels.NOTIFICATION_DISMISSALS_UPDATED, listener)
      return () => ipcRenderer.removeListener(IpcChannels.NOTIFICATION_DISMISSALS_UPDATED, listener)
    },

    /**
     * @param {(entries: import('../notificationHistory').NotificationHistoryEntry[]) => void} handler
     * @returns {() => void}
     */
    onUpdated: (handler) => {
      const listener = (_event, entries) => handler(entries)
      ipcRenderer.on(IpcChannels.NOTIFICATION_HISTORY_UPDATED, listener)
      return () => ipcRenderer.removeListener(IpcChannels.NOTIFICATION_HISTORY_UPDATED, listener)
    },

    /**
     * Notifications that arrive while this window is focused, shown in the app instead of the system.
     * @param {(entry: import('../notificationHistory').NotificationHistoryEntry) => void} handler
     * @returns {() => void}
     */
    onShowInApp: (handler) => {
      const listener = (_event, entry) => handler(entry)
      ipcRenderer.on(IpcChannels.NOTIFICATION_SHOW_IN_APP, listener)
      return () => ipcRenderer.removeListener(IpcChannels.NOTIFICATION_SHOW_IN_APP, listener)
    }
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

    /** @returns {Promise<number>} */
    getSize: () => ipcRenderer.invoke(IpcChannels.VIDEO_METADATA_CACHE_GET_SIZE),

    /** @returns {Promise<boolean>} */
    clear: () => ipcRenderer.invoke(IpcChannels.VIDEO_METADATA_CACHE_CLEAR),

    /**
     * @param {() => void} handler
     * @returns {() => void}
     */
    onCleared: (handler) => {
      videoMetadataCacheClearedListeners.add(handler)
      return () => videoMetadataCacheClearedListeners.delete(handler)
    }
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
    onPending: (handler) => {
      const listener = () => handler()
      ipcRenderer.on(IpcChannels.REMOVED_VIDEOS_PENDING, listener)
      return () => ipcRenderer.removeListener(IpcChannels.REMOVED_VIDEOS_PENDING, listener)
    },

    /**
     * @param {() => void} handler called when the list changed
     * @returns {() => void}
     */
    onUpdated: (handler) => {
      const listener = () => handler()
      ipcRenderer.on(IpcChannels.REMOVED_VIDEOS_UPDATED, listener)
      return () => ipcRenderer.removeListener(IpcChannels.REMOVED_VIDEOS_UPDATED, listener)
    }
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
    compactDatabases: () => ipcRenderer.invoke(IpcChannels.STORAGE_COMPACT_DATABASES)
  },

  subscriptionAutoRefresh: {
    processFeed: value => ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_BACKGROUND, 'processFeed', value),
    onBackgroundResultsAvailable: handler => {
      const listener = () => handler()
      ipcRenderer.on(IpcChannels.SUBSCRIPTION_BACKGROUND, listener)
      return () => ipcRenderer.removeListener(IpcChannels.SUBSCRIPTION_BACKGROUND, listener)
    },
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
    onCancelRequested: (handler) => {
      const listener = () => {
        handler()
      }
      ipcRenderer.on(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_CANCEL, listener)
      return () => {
        ipcRenderer.removeListener(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_CANCEL, listener)
      }
    },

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
     * Release ownership of the subscription auto refresh.
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    release: (tabId) => {
      return ipcRenderer.invoke(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_RELEASE, tabId)
    },

    /**
     * Listen for app-wide subscription refresh ownership changes.
     * @param {(state: {inProgress: boolean, percentage: number, tab: string | null}) => void} handler
     * @returns {() => void}
     */
    onStateChanged: (handler) => {
      const listener = (_event, state) => {
        handler(state)
      }
      ipcRenderer.on(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_STATE_CHANGED, listener)
      return () => {
        ipcRenderer.removeListener(IpcChannels.SUBSCRIPTION_AUTO_REFRESH_STATE_CHANGED, listener)
      }
    }
  },

  subscriptionFeeds: {
    /**
     * Listen for a mark-seen request from a tabbed New feed category's context menu.
     * @param {(payload: {tabId: string, feedTab: 'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'}) => void} handler
     * @returns {() => void}
     */
    onRequestMarkSeen: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on(IpcChannels.SUBSCRIPTION_FEED_REQUEST_MARK_SEEN, listener)
      return () => ipcRenderer.removeListener(IpcChannels.SUBSCRIPTION_FEED_REQUEST_MARK_SEEN, listener)
    },

    /**
     * Listen for a reload requested from a subscription feed tab's context menu.
     * @param {(payload: {tabId: string, feedTab: 'videos' | 'shorts' | 'live' | 'posts' | 'all' | 'feeds' | 'platforms'}) => void} handler
     * @returns {() => void}
     */
    onRequestReload: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on(IpcChannels.SUBSCRIPTION_FEED_REQUEST_RELOAD, listener)
      return () => ipcRenderer.removeListener(IpcChannels.SUBSCRIPTION_FEED_REQUEST_RELOAD, listener)
    }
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
  handleShowToast: (handler) => {
    const listener = (_, message, time, icon, buttonAction) => {
      handler(message, time, icon, buttonAction)
    }

    ipcRenderer.on(IpcChannels.SHOW_TOAST, listener)
    return () => {
      ipcRenderer.removeListener(IpcChannels.SHOW_TOAST, listener)
    }
  },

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
      if (event === SyncEvents.SETTINGS.MERGE_SEEN_MARKS || recordSettingRevision(data._id, revision)) handler(event, data)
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
  handleSyncWatchStats: (handler) => {
    ipcRenderer.on(IpcChannels.SYNC_WATCH_STATS, (_, { event, data, scope }) => {
      handler(event, data, scope ?? null)
    })
  },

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

  // Tab management API
  tabs: {
    ...tabs,
    getState: () => takeStartupRead(IpcChannels.TABS_GET_STATE) ?? tabs.getState(),
  }
}
