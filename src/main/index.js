import { ClosedWindowHistory } from './tabs/ClosedWindowHistory.js'
import { createScopedFileWatchQueues } from './watchQueue.js'
import { fetchRumblePage, passRumbleChallenge } from './rumblePages.js'
import {
  app, BrowserWindow, Menu, dialog,
  powerSaveBlocker, screen, session,
  nativeTheme, net, protocol, clipboard, ClipboardItem,
  shell, ShareMenu,
  webContents as electronWebContents
} from 'electron'
import './applicationDataBootstrap'
import { isPortableBuild } from './applicationDataPaths'
import path from 'path'
import { createDesktopShareHandler, loadWindowsShare } from './desktopShare'
import cp from 'child_process'
import { once } from 'events'

import {
  IpcChannels,
  getConfiguredKeyboardShortcuts,
  getElectronAccelerator,
  SEARCH_CHAR_LIMIT,
  LIGHT_BASE_THEMES,
  DARK_BASE_THEMES,
  UI_SCALE,
} from '../constants'
import { isCustomThemeValue } from '../customTheme'
import { profileSettingsOf } from '../profileSettings.js'
import { SHARED_ONLY_SETTINGS } from '../settingTraits.js'
import { applySyncServerUserAgent } from '../syncServerUserAgent'
import { applyYouTubeUserAgent } from '../youTubeUserAgent'
import { TRANSLATION_ATTACHMENTS_HOST, TRANSLATION_DOWNLOAD_USER_AGENT } from '../translationDownloads'
import * as baseHandlers from '../datastores/handlers/base'
import { liveReminders, profileDatastorePrefix, waitForDatastores } from '../datastores'
import { createImageCacheHandler, ImageCache } from './ImageCache'
import { existsSync } from 'fs'
import asyncFs from 'fs/promises'
import { promisify } from 'util'
import { brotliDecompress } from 'zlib'

import packageDetails from '../../package.json'
import { handleOpenInExternalPlayer } from './externalPlayer'
import { stopDlnaCast } from './dlnaCast'
import { ChromecastManager } from './chromecast'
import { FcastManager } from './fcast'
import { handleTwitchAdFreeLivePlaylist, handleTwitchChatReplayPage, handleTwitchLiveVod, handleTwitchSubOnlyVod } from './twitchChat'
import { applyTwitchPlaylistOrigin } from '../twitchPlaylistOrigin'
import { removeBilibiliApiOrigin } from '../bilibiliApiOrigin'
import { PLATFORM_METADATA } from '../platforms/routes'
import { parseLiveStreamChannel } from '../liveNotificationTargets'
import { createTwitchLiveAutoplay } from './twitchLiveAutoplay'
import { createPlatformLiveNotifier, normalizeLiveConfiguration } from './platformLiveNotifications'
import { getTwitchLiveAutoplayRoute } from '../twitchFollows'
import { parseTwitchChannelLogin } from '../twitchUrls'
import { isLiveAutoplayTab } from './tabs/tabRoutes'
import { discardUnfinishedYtDlpDownloads, getRunningYtDlpDownloadCount, getYtDlpDownloadPaths, isYtDlpStoryboardUrl, getYtDlpExternalStreamCookieHeader, getYtDlpExternalStreamHeaders, refreshYtDlpDownloadQueue, restoreYtDlpDownloadQueue, resumeYtDlpDownloads, shutdownYtDlpDownloads } from './ytDlp'
import { applyYtDlpPlaybackCacheSettings } from './ytDlpPlaybackCache'
import { generatePoToken, mintPoTokenFromAttestation } from './poTokenGenerator'
import { disableSpellChecker } from './spellChecker'
import { createRealtimeAudio } from './realtimeAudio'
import { getObsidianAppendUri } from './obsidian'
import { buildProxyUrl, DEFAULT_PROXY_SETTINGS, isConfiguredProxyChallenge, isExternalBrowserUrl, isNonPublicNetworkHost, isOpenTubeXUrl } from './utils'
import { createBackgroundExternalLinkOpener } from './backgroundExternalLink'
import { isInvidiousInstanceUrl } from './invidiousAuthorization'
import { usesInvidiousApi, usesInvidiousInstance } from '../apiBackends'
import { RendererCors } from './rendererCors'
import { RequestErrors } from './requestErrors'
import { TabManager } from './tabs/TabManager'
import { tabPreviewStorage } from './tabs/TabPreviewStorage'
import { setupTabsIPC } from './tabs/tabIpc'
import { getStoredSwitchToNewTabs } from './tabs/tabPreferences.js'
import { clearAllTabSessions, copyTabSessionWithNewIds, loadAllTabSessions } from './tabs/TabSessionStore'
import { isShareableOpenTubeXRoute, transformOpenTubeXRouteUrl } from '../renderer/helpers/share'
import { DEFAULT_SEARCH_ENGINES_SETTING } from '../searchEngines'
import { LiveReminderManager } from './LiveReminderManager'
import { requestVoiceOverTranslation } from './voiceOverTranslation'
import { setupVideoMetadataCacheIpc } from './videoMetadataCache'
import { setupRemovedVideosIpc } from './removedVideos'
import { setupDockMedia } from './dockMedia'
import { setupStorageIpc } from './storage'
import { cancelFactoryReset, finishFactoryReset, scheduleFactoryReset } from './factoryReset'
import {
  createKdeWaylandWindowStateBackend,
  isWaylandPlatform as detectWaylandPlatform,
  shouldMonitorKdeWaylandWindowState,
} from './kdeWaylandWindowState'
import { createSubscriptionBackgroundService } from './subscriptionBackground'
import { setupPictureInPicture } from './pictureInPicture'
import { createUploadNotifier } from './uploadNotifications'
import { setupNotifications } from './notifications'
import { getLiveReminderTarget } from '../notificationHistory'
import { setupTray } from './tray'
import { createScheduledBackups } from './scheduledBackups'
import { createBackupArchiveFactory } from './backupArchive'
import { createDatastoreRequestTracker } from './datastoreRequests'
import { resolveScope, setupDatastoreIpc } from './datastoreIpc'
import { settingSyncMessage, writeSynced } from './datastoreSync'
import { customTitleBarWindowOptions, setupCustomTitleBar } from './customTitleBar'
import { setupThemeSource } from './themeSource'
import { createAppIconManager } from './appIcon'
import { createLinuxDesktopEntry } from './linuxDesktopEntry'
import { setupVideoFullscreen } from './videoFullscreen'
import { createKdeWindowIdentity, reloadCrashedRenderer } from './windowState'
import { readStartupColorScheme, systemPrefersDark } from './startupColorScheme'
import { setDiagnosticLogging, setupDiagnosticLogIpc } from './diagnosticLog'
import { getMainTranslator, resetMainTranslator } from './mainTranslator'
import { pointsToLocalNetwork } from './localNetworkLink'
import { createConfirmations } from './confirmations'
import { setupCustomThemes } from './customThemes'
import { contextMenuLabel, setupContextMenu } from './contextMenu'
import { truncateSelectionForLabel } from '../renderer/helpers/selectionLabel'
import { setupIpBlockRecoveryIpc } from './ipBlockRecovery'
import { isSubscriptionAutoRefreshInProgress, setupSubscriptionAutoRefreshIpc } from './subscriptionAutoRefresh'
import { setupCastIpc } from './castIpc'
import { createAppRouteUrl, createUrlOpener, getDirectOpenUrl } from './openUrl'
import { handleTrusted, isTrustedSender, onTrusted, sendToAppWindows } from './ipc'
import { setupPlayerCacheIpc } from './playerCacheIpc'
import { setupPowerSaveBlockerIpc } from './powerSaveBlockerIpc'
import { setupScreenshotFolderIpc } from './screenshotFolderIpc'
import { saveClosedAppThumbnails, setupThumbnailSavingIpc } from './thumbnailSavingIpc'
import { setupBackupIpc } from './backupIpc'
import { setupLibraryNotices } from './libraryNotices'
import { setupLiveReminderIpc } from './liveReminderIpc'
import { getSystemAccentColor, setupSystemInfoIpc } from './systemInfoIpc'
import { setupToastIpc } from './toastIpc'
import { setupWatchQueueIpc } from './watchQueueIpc'
import { handleDownloadMediaRequest, setupYtDlpIpc } from './ytDlpIpc'
import { getLinkUrl, getNormalizedLinkArg, registerProtocolClient } from './deepLinks'
import { getConfiguredApiServerUrl, readSetting, readSettings, settingDefault, settingValue } from './settings'
import { isSyncServerOidcCallbackUrl } from '../renderer/helpers/sync-server-oidc'

const castSenderPath = path.resolve(__dirname, process.env.NODE_ENV === 'development' ? '../../dist/opentubex-cast' : 'opentubex-cast') + (process.platform === 'win32' ? '.exe' : '')
const chromecast = new ChromecastManager(castSenderPath.replace(/\.asar([\\/])/, '.asar.unpacked$1'), powerSaveBlocker)
// The packaged Cast helper also discovers FCast receivers.
const fcast = new FcastManager(castSenderPath.replace(/\.asar([\\/])/, '.asar.unpacked$1'), powerSaveBlocker, { appVersion: packageDetails.version })
const brotliDecompressAsync = promisify(brotliDecompress)
if (process.argv.includes('--version')) {
  console.log(`v${packageDetails.version} Beta`) // eslint-disable-line no-console
  app.exit()
} else if (process.argv.includes('--help') || process.argv.includes('-h')) {
  printHelp()
  app.exit()
} else {
  // Only allow single instance of the application
  // Exit if we didn't get the lock, because another instance already has it
  if (process.env.NODE_ENV !== 'development' && !app.requestSingleInstanceLock()) {
    app.exit()
  } else {
    const undeletedPaths = finishFactoryReset(app.getPath('userData'))
    baseHandlers.loadDatastores()
    runApp()
    if (undeletedPaths.length > 0) app.whenReady().then(() => showIncompleteFactoryReset(undeletedPaths))
  }
}

/** @param {string[]} undeletedPaths */
async function showIncompleteFactoryReset(undeletedPaths) {
  const t = await getMainTranslator()
  await dialog.showMessageBox({
    type: 'warning',
    message: t('Settings.Storage Settings.Cleanup Failed'),
    detail: undeletedPaths.join('\n')
  })
}

function printHelp() {
  // eslint-disable-next-line no-console
  console.log(`\
usage: ${process.argv0} [options...] [url]
Options:
  --help, -h           show this message, then exit
  --version            print the current version, then exit
  --new-window         reuse an existing instance if possible`)
}

function runApp() {
  readStartupColorScheme()
  let deferredDatastoresStarted = false

  // Electron otherwise builds its default menu before the app is ready, only
  // for the app's own menu to replace it with the first window.
  Menu.setApplicationMenu(null)

  // Registered synchronously, before any datastore loading started above can finish.
  setupLibraryNotices()
  /** @type {Set<string>} */
  const ALLOWED_RENDERER_FILES = process.env.NODE_ENV === 'production'
    // __FREETUBE_ALLOWED_PATHS__ is replaced by the injectAllowedPaths.mjs script
    ? new Set(__FREETUBE_ALLOWED_PATHS__)
    : new Set()

  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'imagecache',
      privileges: {
        secure: true,
        corsEnabled: true
      }
    },
    {
      scheme: 'downloadmedia',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    },
    ...(process.env.NODE_ENV === 'production'
      ? [{
          scheme: 'app',
          privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            codeCache: true
          }
        }]
      : []),
  ])

  const devServerPort = process.env.OPENTUBEX_DEV_SERVER_PORT ?? '9080'
  const ROOT_APP_URL = process.env.NODE_ENV === 'development' ? `http://localhost:${devServerPort}` : 'app://bundle/index.html'
  // URL leaves custom schemes such as app: without an origin.
  const ROOT_APP_ORIGIN = process.env.NODE_ENV === 'development' ? `http://localhost:${devServerPort}` : 'app://bundle'

  let backendPreference = settingDefault('backendPreference')
  let backendFallback = settingDefault('backendFallback')
  const DEFAULT_STARTUP_BEHAVIOR = settingDefault('startupBehavior')
  const VALID_STARTUP_BEHAVIORS = new Set([
    'loadAllTabs',
    'restoreTabLoadState',
    'loadLastActiveTab',
    'loadLandingPage',
    'emptySession'
  ])
  const closeConfirmedWindowIds = new Set()
  const closingWindowIds = new Set()
  /** @type {Set<Promise<void>>} */
  const windowSessionWrites = new Set()
  const appShortcutBlockedWindows = new WeakSet()
  let isQuitConfirmed = false

  /**
   * Persist a setting changed by a native main-process prompt and update every
   * open renderer so its Settings UI remains accurate.
   * @param {string} settingKey
   * @param {unknown} value
   * @param {unknown} [expectedValue] Only repair a value that has not changed.
   */
  function updateSettingFromMain(settingKey, value, expectedValue) {
    return writeSynced([IpcChannels.SYNC_SETTINGS], async () => {
      if (expectedValue !== undefined) {
        if (!await baseHandlers.settings._updateIfUnchanged(settingKey, expectedValue, value)) return
      } else {
        await baseHandlers.settings.upsert(settingKey, value)
      }
      sendToAppWindows(IpcChannels.SYNC_SETTINGS, settingSyncMessage(settingKey, value))
    })
  }

  const {
    confirmCloseApp,
    confirmCloseWindowWithMultipleTabs,
    confirmMultipleTabsAction,
    confirmRestartWithRunningDownloads
  } = createConfirmations({
    isQuitting: () => isQuitting,
    isQuitConfirmed: () => isQuitConfirmed,
    confirmQuit: () => { isQuitConfirmed = true },
    hideWindowToTray: window => tray.hideWindow(window),
    updateSettingFromMain,
    getRunningDownloadCount: getRunningYtDlpDownloadCount
  })

  /**
   * @param {BrowserWindow} browserWindow
   */
  async function confirmCloseWindow(browserWindow) {
    const isLastWindow = TabManager.getWindows().length === 1
    if (isLastWindow) return confirmQuitByClosingTabs(browserWindow)

    const manager = TabManager.getForWindow(browserWindow.id)
    if (manager && manager.tabs.size > 1 && !await confirmCloseWindowWithMultipleTabs(browserWindow, manager.tabs.size)) {
      return false
    }
    // Closing the other windows meanwhile turns this close into a quit. A
    // window stays in TabManager.getWindows() until it is destroyed, after its close.
    const openWindowCount = TabManager.getWindows()
      .filter(window => !closingWindowIds.has(window.id)).length
    return openWindowCount > 1 || confirmQuitByClosingTabs(browserWindow)
  }

  /**
   * Closing the last window's last tabs offers the close button's choices.
   * Without a prompt it still quits instead of hiding, also in background
   * mode and on macOS, once the emptied window has closed.
   * @param {BrowserWindow} browserWindow
   */
  async function confirmQuitByClosingTabs(browserWindow) {
    const confirmed = await confirmCloseApp(browserWindow, keepRefreshingInBackground)
    if (confirmed) isQuitConfirmed = true
    return confirmed
  }

  // Becomes true once the user asks the app to quit (e.g. Ctrl+Q / "Quit" menu
  // item / last-window-closed on non-darwin). Window close handlers use this to
  // decide whether their persisted tab session record should be kept (so the
  // window is restored on the next launch) or cleared (so a window that was
  // manually closed while the app keeps running is forgotten).
  let isQuitting = false
  let relaunchRequested = false
  // Kept across restarts, as closing one of several windows forgets its tab session
  const closedWindows = new ClosedWindowHistory(path.join(app.getPath('userData'), 'closed-windows.json'))

  async function reopenClosedWindow() {
    try {
      await closedWindows.restore(sessionData => createWindow({
        replaceMainWindow: false,
        sessionData,
        restoreTabLoadStateOnRestore: true,
        waitForInitialization: true
      }))
    } catch (error) {
      console.error('Failed to reopen closed window:', error)
    }
  }

  /** Whether a link or selection menu belongs to an incognito tab, so what it opens stays incognito */
  function isContextMenuTabIncognito(webContents) {
    const manager = TabManager.getFromWebContents(webContents)
    return manager?.tabs.get(manager.contextMenuTabId ?? manager.presentedTabId ?? manager.activeTabId)?.isIncognito === true
  }

  // Registered per-webContents in 'web-contents-created' so the shared
  // BrowserWindow renderer can resolve native menu targets through TabManager.
  /** @type {Record<string, Function | boolean>} */
  const contextMenuOptions = {
    showSearchWithGoogle: false,
    showSaveImageAs: true,
    showCopyImageAddress: true,
    showSelectAll: false,
    showCopyLink: false,
    prepend: (defaultActions, parameters, webContents) => {
      const pageUrl = parameters.pageURL || ''
      const isInAppUrl = isOpenTubeXUrl(pageUrl) && parameters.linkURL.split('#')[0] === pageUrl.split('#')[0]

      return [
        ...contextMenu.createTabItems(webContents),
        {
          label: contextMenuLabel('Open in a New Tab'),
          // Only show the option for in-app URLs and not external ones
          visible: isInAppUrl && TabManager.areTabsEnabled(),
          // Resolves with the tab, which the link morphs into
          click: async () => {
            const manager = TabManager.getFromWebContents(webContents)
            const openerTabId = manager?.contextMenuTabId ?? manager?.presentedTabId ?? manager?.activeTabId
            // Read before waiting, so the link stays incognito even if its tab closes in the meantime
            const isIncognito = isContextMenuTabIncognito(webContents)
            // Like in browsers, the current tab stays in front unless the user chose to switch to new tabs
            const makeActive = await getStoredSwitchToNewTabs()
            return manager?.createTabWithPreferenceFromOpener(
              {
                url: parameters.linkURL,
                title: parameters.linkTitle || undefined,
                makeActive,
                isIncognito,
                preloadInBackground: !makeActive && parameters.linkURL.split('#')[1]?.startsWith('/watch/') === true
              },
              openerTabId
            ).then(tab => {
              // As in the app: opening a page in a background tab sees its news, except in incognito tabs, which leave no trace.
              if (tab && !makeActive && !tab.isIncognito) markBackgroundTabNotificationsRead(tab.route)
              return tab
            }).catch(error => {
              console.error('Failed to open link in a new tab:', error)
            })
          }
        },
        {
          label: contextMenuLabel('Open in an Incognito Tab'),
          visible: isInAppUrl && TabManager.areTabsEnabled(),
          click: () => {
            return TabManager.getFromWebContents(webContents)?.createTabWithPreference({
              url: parameters.linkURL,
              title: parameters.linkTitle || undefined,
              makeActive: true,
              isIncognito: true
            }).catch(error => {
              console.error('Failed to open link in an incognito tab:', error)
            })
          }
        },
        {
          label: contextMenuLabel('Open in a New Window'),
          // Only show the option for in-app URLs and not external ones
          visible: isInAppUrl,
          click: () => {
            createWindow({
              replaceMainWindow: false,
              windowStartupUrl: parameters.linkURL,
              windowStartupTitle: parameters.linkTitle || null,
              incognito: isContextMenuTabIncognito(webContents)
            })
          }
        },
        // Only show select all in text fields
        {
          label: contextMenuLabel('Select All'),
          enabled: parameters.editFlags.canSelectAll,
          visible: parameters.isEditable,
          click: () => {
            webContents.selectAll()
          }
        }
      ]
    },
    // only show the copy link entry for external links and the /playlist, /channel and /watch in-app URLs
    // the /playlist, /channel and /watch in-app URLs get transformed to their equivalent YouTube or Invidious URLs
    append: async (defaultActions, parameters, webContents) => {
      const pageUrl = parameters.pageURL || ''
      let visible = false
      const urlParts = parameters.linkURL.split('#')
      const isInAppUrl = isOpenTubeXUrl(pageUrl) && urlParts[0] === pageUrl.split('#')[0]

      if (parameters.linkURL.length > 0) {
        if (isInAppUrl) {
          visible = isShareableOpenTubeXRoute(urlParts[1])
        } else {
          visible = true
        }
      }

      const copy = async (url) => {
        if (parameters.linkText) {
          await clipboard.write([
            new ClipboardItem({
              'text/plain': url,
              'electron application/bookmark': {
                title: parameters.linkText,
                url,
              },
            })
          ])
        } else {
          await clipboard.writeText(url)
        }
      }

      const selectionText = parameters.selectionText.trim()
      const selectionLabelText = truncateSelectionForLabel(selectionText)
      const textShortEnoughForSearch = selectionText.length <= SEARCH_CHAR_LIMIT
      const externalSearch = await contextMenu.createExternalSearchItem(selectionText)

      return [
        {
          label: contextMenuLabel('Copy Link'),
          visible: visible && !isInAppUrl,
          click: () => copy(parameters.linkURL)
        },
        {
          label: contextMenuLabel('Copy YouTube Link'),
          visible: visible && isInAppUrl,
          click: () => copy(transformOpenTubeXRouteUrl(urlParts[1], true))
        },
        {
          label: contextMenuLabel('Copy Invidious Link'),
          visible: visible && isInAppUrl && usesInvidiousInstance(backendPreference, backendFallback),
          click: () => copy(transformOpenTubeXRouteUrl(urlParts[1], false))
        },
        // Only show search in new tab/window for
        // Static text or link
        // NOT internal link
        // NOT link with no customized link text
        // NOT link for timestamp
        {
          label: textShortEnoughForSearch
            ? contextMenuLabel(
                'Search Selection in New Tab',
                { selection: selectionLabelText },
                `Search "${selectionLabelText}" in a New Tab`
              )
            : contextMenuLabel(
                'Selection Too Long',
                { count: SEARCH_CHAR_LIMIT },
                `"${selectionLabelText}" is too long for search (> ${SEARCH_CHAR_LIMIT} chars)`
              ),
          enabled: textShortEnoughForSearch,
          visible: (
            TabManager.areTabsEnabled() &&
            !isInAppUrl &&
            !parameters.isEditable &&
            (parameters.linkURL != null && !parameters.linkURL.includes(parameters.selectionText) && !(/(\d{1,2}:)*\d{1,2}:\d{2}/.test(parameters.linkText))) &&
            selectionText.length > 0
          ),
          click: () => {
            const manager = TabManager.getFromWebContents(webContents)
            if (manager) {
              manager.createTabWithPreferenceFromOpener(
                {
                  route: `/search/${encodeURIComponent(selectionText)}`,
                  makeActive: true
                },
                manager.contextMenuTabId ?? manager.presentedTabId ?? manager.activeTabId
              ).catch(error => {
                console.error('Failed to open search in a new tab:', error)
              })
            }
          }
        },
        {
          label: textShortEnoughForSearch
            ? contextMenuLabel(
                'Search Selection in New Window',
                { selection: selectionLabelText },
                `Search "${selectionLabelText}" in a New Window`
              )
            : contextMenuLabel(
                'Selection Too Long',
                { count: SEARCH_CHAR_LIMIT },
                `"${selectionLabelText}" is too long for search (> ${SEARCH_CHAR_LIMIT} chars)`
              ),
          enabled: textShortEnoughForSearch,
          visible: (
            !isInAppUrl &&
            !parameters.isEditable &&
            (parameters.linkURL != null && !parameters.linkURL.includes(parameters.selectionText) && !(/(\d{1,2}:)*\d{1,2}:\d{2}/.test(parameters.linkText))) &&
            selectionText.length > 0
          ),
          click: () => {
            createWindow({
              replaceMainWindow: false,
              windowStartupUrl: `${ROOT_APP_URL}#/search/${encodeURIComponent(selectionText)}`,
              searchQueryText: selectionText,
              incognito: isContextMenuTabIncognito(webContents)
            })
          }
        },
        externalSearch,
      ]
    },
  }

  const contextMenu = setupContextMenu(contextMenuOptions, {
    createWindow,
    confirmCloseWindow,
    confirmMultipleTabsAction,
    closeConfirmedWindowIds
  })

  const watchQueues = createScopedFileWatchQueues(app.getPath('userData'), profileDatastorePrefix)
  setupWatchQueueIpc(watchQueues.update, resolveScope)
  baseHandlers.onScopeDataDeleted(scope => watchQueues.forget(scope))

  if (process.platform === 'win32' && !isPortableBuild()) {
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: '--new-window',
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'New Window',
        description: 'Open New Window'
      }
    ])
  }

  // disable electron warning
  process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'
  // The AppImage sets this where the system blocks the Chromium sandbox
  // (_scripts/linux/appimage-sandbox.hook). Keep other Electron apps that
  // OpenTubeX starts, such as through links, from running without theirs.
  delete process.env.ELECTRON_DISABLE_SANDBOX
  const isDebug = process.argv.includes('--debug')

  let mainWindow
  let startupUrl
  // The icon pack of the tray menu and the taskbar's media buttons
  let menuIconPack = settingDefault('iconPack')
  const ozonePlatform = app.commandLine.getSwitchValue('ozone-platform')
  const isWaylandPlatform = detectWaylandPlatform({
    platform: process.platform,
    ozonePlatform,
    environment: process.env,
  })
  const monitorsKdeWaylandWindowState = shouldMonitorKdeWaylandWindowState({
    platform: process.platform,
    ozonePlatform,
    environment: process.env,
  })
  const kdeWaylandWindowStateBackend = monitorsKdeWaylandWindowState
    ? createKdeWaylandWindowStateBackend()
    : Promise.resolve(null)
  app.once('will-quit', () => {
    kdeWaylandWindowStateBackend.then(backend => backend?.close()).catch(() => {})
  })
  const supportsAutoPictureInPictureMinimize = isWaylandPlatform
    ? kdeWaylandWindowStateBackend.then(backend => backend !== null)
    : Promise.resolve(true)
  let isTrayOnMinimizeSupported = !isWaylandPlatform
  supportsAutoPictureInPictureMinimize.then(supported => { isTrayOnMinimizeSupported = supported })

  const userDataPath = app.getPath('userData')
  const appLogoPath = process.env.NODE_ENV === 'development'
    ? path.join(__dirname, '../../_icons/iconColor.png')
    : path.join(__dirname, '../_icons/iconColor.png')
  const dockMedia = setupDockMedia({
    createWindow,
    getIconPack: () => menuIconPack,
    refreshTrayMenu: () => tray.refreshMenu()
  })
  const tray = setupTray({
    userDataPath,
    defaultIconPath: appLogoPath,
    getMainWindow: () => mainWindow,
    setMainWindow: window => { mainWindow = window },
    createWindow,
    requestQuit,
    isQuitting: () => isQuitting,
    isRefreshingInBackground: () => keepRefreshingInBackground,
    isMinimizeSupported: () => isTrayOnMinimizeSupported,
    getIconPack: () => menuIconPack,
    createMediaMenuItems: dockMedia.createMediaMenuItems,
    getNewWindowLabel: dockMedia.getNewWindowLabel,
  })
  const notifications = setupNotifications({ userDataPath, rootAppUrl: ROOT_APP_URL, openUrl: openNotificationUrl, showWindow: showWindowForUrl })
  const { markBackgroundTabNotificationsRead, showUrlNotification } = notifications

  /** @param {string} url */
  function openNotificationUrl(url) {
    // The stream of a live notification may already play in a background tab
    const autoplayTabId = twitchLiveAutoplay.findTab(parseTwitchChannelLogin(url))
    const autoplayManager = autoplayTabId ? TabManager.getManagerForTabId(autoplayTabId) : null
    if (autoplayManager) {
      showWindowForUrl(autoplayManager.browserWindow)
      autoplayManager.activateTab(autoplayTabId)
      return
    }
    // Live notifications lead to the stream, while the channel's address leads to its page everywhere else
    if (parseLiveStreamChannel(url)) url = createAppRouteUrl(ROOT_APP_URL, '/external-media', { url })
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindowForOpenUrl(url, {
        reuseEmptyRootTab: true
      }).catch(error => {
        console.error('Failed to open notification URL', error)
      })
      return
    }

    showWindowForUrl(mainWindow)
    openUrlInWindow(mainWindow, url)
  }

  /** @param {BrowserWindow} window */
  function showWindowForUrl(window) {
    if (tray.isHidden(window)) {
      tray.showWindow(window)
    } else if (window.isMinimized()) {
      window.restore()
    } else if (!window.isVisible()) {
      window.show()
    }
    window.focus()
  }

  /**
   * @param {import('./platformLiveNotifications').PlatformLiveConfiguration} configuration
   */
  const getAutoplayChannels = configuration => configuration.channels.filter(channel => channel.autoplay)
  /** @type {Map<string, BrowserWindow>} The window of each tab that plays a stream on its own */
  const autoplayWindows = new Map()
  /**
   * The tab, not its copy in the window it moves to, which closing ignores
   * @param {string} tabId
   */
  const findAutoplayTab = tabId => {
    for (const manager of TabManager.getAll()) {
      const tab = manager.tabs.get(tabId)
      if (tab && tab.isTransferStaged !== true) return { manager, tab }
    }
    return null
  }
  const twitchLiveAutoplay = createTwitchLiveAutoplay({
    file: path.join(userDataPath, 'twitch-live-autoplay.json'),
    tabs: {
      async open(login, streamId) {
        const route = getTwitchLiveAutoplayRoute(login, streamId)
        // The streams play in background tabs, which the app has none of without tabs
        if (!route || isQuitting || !TabManager.areTabsEnabled()) return null
        // A window hidden to the tray plays it too, and without one, the app
        // opens one there, as it runs in the background
        let window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : TabManager.getWindows().find(item => !item.isDestroyed())
        window ??= await createWindow({ startHidden: true })
        const manager = TabManager.getForWindow(window.id)
        if (!manager) return null
        await manager.initialTabsCreated
        // Tabs may have turned off while the window opened
        if (window.isDestroyed() || !TabManager.areTabsEnabled()) return null
        // At the end, apart from the user's tabs
        const tab = await manager.createTabWithPreference({
          route: route.path, query: route.query, makeActive: false, openPosition: 'end', openerTabId: null
        })
        if (tab) autoplayWindows.set(tab.id, window)
        return tab?.id ?? null
      },
      getState(tabId, streamId) {
        const { manager, tab } = findAutoplayTab(tabId) ?? {}
        if (!manager || !tab) {
          // Kept while the window stays, as notifications look the tab up too
          const closedWindow = autoplayWindows.get(tabId)
          if (closedWindow && !closedWindow.isDestroyed()) return 'closed'
          autoplayWindows.delete(tabId)
          return 'gone'
        }
        // The user may move it to another window
        autoplayWindows.set(tabId, manager.browserWindow)
        if (!isLiveAutoplayTab(tab) || tab.route.query.stream !== streamId) return 'shown'
        if (tab.loadState === 'unloaded') return 'unloaded'
        // Such as from the Twitch page or a notification in the app. A tab left
        // from an earlier stream of the channel doesn't play the new one.
        const opensStream = other => other !== tab && other.isPlaying === true && other.route.path === tab.route.path &&
          other.route.query.url === tab.route.query.url && !isLiveAutoplayTab(other)
        return [...TabManager.getAll()].some(manager => [...manager.tabs.values()].some(opensStream)) ? 'redundant' : 'playing'
      },
      async close(tabId) {
        autoplayWindows.delete(tabId)
        let found = findAutoplayTab(tabId)
        if (!found) return true
        // The window stays, with its landing page in place of the stream
        if (found.manager.tabs.size === 1) {
          const { manager } = found
          const route = await manager.getLandingRoute()
          // The user may have closed or opened it meanwhile, unlike when its window closed
          found = findAutoplayTab(tabId)
          if (!found) return manager.browserWindow.isDestroyed()
          if (!isLiveAutoplayTab(found.tab)) return false
          if (found.manager.tabs.size === 1) found.manager.createTab({ route, makeActive: true })
        }
        await found.manager.closeTabs([tabId])
        return true
      }
    }
  })
  // Run without windows too, for example while the app refreshes subscriptions from the tray.
  const liveNotifiers = new Map(PLATFORM_METADATA.filter(platform => platform.liveNotifications).map(({ id: platform }) => [platform, createPlatformLiveNotifier({
    platform,
    file: path.join(userDataPath, `${platform}-live-notifications.json`),
    // Uses the session's proxy settings, like the background refresh requests.
    fetch: (url, options) => net.fetch(url, options),
    show: showUrlNotification,
    onLive: (live, configuration, channelIds) => {
      sendToAppWindows(IpcChannels.PLATFORM_LIVE_UPDATED, { platform, live, channelIds })
      if (platform === 'twitch') twitchLiveAutoplay.update(live, getAutoplayChannels(configuration)).catch(() => {})
    }
  })]))
  handleTrusted(IpcChannels.PLATFORM_LIVE_CONFIGURE, async (_event, platform, configuration) => {
    const notifier = liveNotifiers.get(platform)
    if (!notifier) return
    // Without these channels, the checks may stop, so their streams stop now.
    // Before the notifier's update, so overlapping ones apply in order.
    if (platform === 'twitch') {
      twitchLiveAutoplay.setChannels(getAutoplayChannels(normalizeLiveConfiguration(platform, configuration))).catch(() => {})
    }
    await notifier.configure(configuration)
  })
  handleTrusted(IpcChannels.RUMBLE_FETCH, (_event, url) => fetchRumblePage(net, url))
  handleTrusted(IpcChannels.RUMBLE_PASS_CHALLENGE, (event, url) => passRumbleChallenge({
    BrowserWindow,
    parent: BrowserWindow.fromWebContents(event.sender)
  }, url))
  const uploadNotifier = createUploadNotifier({
    file: path.join(userDataPath, 'upload-notifications.json'),
    show: showUrlNotification,
    // Uses the session's proxy settings, like the background refresh requests.
    fetch: (input, init) => net.fetch(input, init),
    isWatched: videoId => baseHandlers.history._includesInAnyScope(videoId)
  })
  const backgroundSubscriptions = createSubscriptionBackgroundService(userDataPath, {
    onUploads: value => uploadNotifier.observe(value).catch(() => {}),
    onThumbnails: (found, configuration) => saveClosedAppThumbnails(found, configuration).catch(error => console.error(error))
  })
  // Builds archives in a worker from read-only database snapshots, so neither
  // this process nor the renderer stalls on large libraries.
  // The worker reads from its own connection, so an archive includes a write
  // only once its request has finished.
  const datastoreRequests = createDatastoreRequestTracker()
  const createBackupArchive = createBackupArchiveFactory(userDataPath,
    path.join(__dirname, process.env.NODE_ENV === 'development' ? '../../dist/backupArchiveWorker.js' : 'backupArchiveWorker.js'), {
      waitForDatastores: async () => {
        await waitForDatastores()
        await datastoreRequests.settled()
      },
      settings: baseHandlers.settings,
      watchStats: baseHandlers.watchStats,
    })
  const scheduledBackups = createScheduledBackups({
    async readConfiguration() {
      const settings = await readSettings(['scheduledBackupEnabled', 'scheduledBackupFolderPath', 'scheduledBackupInterval', 'scheduledBackupKeepCount', 'scheduledBackupStatus'])
      return {
        enabled: settings.scheduledBackupEnabled,
        directory: settings.scheduledBackupFolderPath,
        interval: settings.scheduledBackupInterval,
        keepCount: settings.scheduledBackupKeepCount,
        status: settings.scheduledBackupStatus
      }
    },
    createArchive: () => createBackupArchive(),
    saveStatus: status => updateSettingFromMain('scheduledBackupStatus', status),
  })
  function checkScheduledBackup() {
    scheduledBackups.tick().catch(error => console.error('Could not check scheduled backups', error))
  }
  let scheduledBackupTimer
  let keepRefreshingInBackground = false

  handleTrusted(IpcChannels.SUBSCRIPTION_BACKGROUND, async (event, method, value) => {
    if (!TabManager.getFromWebContents(event.sender)) return
    switch (method) {
      case 'processFeed': return backgroundSubscriptions.processFeed(value)
      case 'configure':
        keepRefreshingInBackground = value.enabled === true
        await backgroundSubscriptions.configure(value)
        tray.updateEnabled()
        return
      case 'next':
        await backgroundSubscriptions.setBackground(false)
        return backgroundSubscriptions.next(typeof value === 'string' ? value : undefined)
      case 'acknowledge': return backgroundSubscriptions.acknowledge(value)
      case 'completed': return backgroundSubscriptions.completed(value)
      case 'configureUploadNotifications':
        try {
          await uploadNotifier.configure(value)
        } finally {
          // The worker still needs the channels when the saved state could not
          // be read, so its notifications resume once the file is readable.
          await backgroundSubscriptions.configureUploads(value)
        }
        return
      case 'observeUploads': return uploadNotifier.observe(value)
    }
  })

  function updateBackgroundSubscriptionVisibility() {
    const hidden = TabManager.getWindows().every(window => !window.isVisible() || window.isMinimized())
    backgroundSubscriptions.setBackground(hidden && !isSubscriptionAutoRefreshInProgress()).catch(console.error)
  }

  // Electron sets CHROME_DESKTOP to package.json's desktopName.
  const desktopEntry = process.platform === 'linux' && process.env.CHROME_DESKTOP
    ? createLinuxDesktopEntry({ desktopName: process.env.CHROME_DESKTOP, executablePath: process.execPath, appPath: app.getAppPath() })
    : null
  const appIcon = createAppIconManager({
    userDataPath,
    defaultIconPath: appLogoPath,
    executablePath: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath,
    desktopEntry,
  })
  app.whenReady().then(() => appIcon.restore())
  const pictureInPicture = setupPictureInPicture({ userDataPath, appIcon, isWaylandPlatform })
  handleTrusted(IpcChannels.UPDATES_DESKTOP_ENTRY_ICON, async () => {
    return desktopEntry !== null && await desktopEntry.isAvailable()
  })
  handleTrusted(IpcChannels.SET_APP_ICON, async (event, dataUrl) => {
    if (!TabManager.getFromWebContents(event.sender)) return
    await appIcon.set(dataUrl)
  })

  asyncFs.rm(path.join(userDataPath, 'voice_over_translation_cache'), {
    force: true,
    recursive: true
  }).catch(error => {
    console.error('Failed to remove the obsolete voice-over translation cache:', error)
  })

  function broadcastLiveReminderUpdate(videoId, scheduled) {
    sendToAppWindows(IpcChannels.LIVE_REMINDER_UPDATED, videoId, scheduled)
  }

  function showLiveReminderNotification(reminder) {
    showUrlNotification({
      title: reminder.notificationTitle,
      body: reminder.notificationBody,
      thumbnail: reminder.thumbnail,
      url: `https://www.youtube.com/watch?v=${reminder.videoId}`,
      // Every device dates the reminder by its start, so dismissals match it even when it fires late.
      createdAt: reminder.startTimestamp,
      target: getLiveReminderTarget(reminder.videoId)
    })
  }

  const liveReminderManager = new LiveReminderManager({
    notify: showLiveReminderNotification,
    onChange: broadcastLiveReminderUpdate,
    datastore: liveReminders
  })

  // command line switches need to be added before the app ready event first
  // that means we can't use the normal settings system as that is asynchronous,
  // doing it synchronously ensures that we add it before the event fires
  const REPLACE_HTTP_CACHE_PATH = `${userDataPath}/experiment-replace-http-cache`
  const replaceHttpCache = existsSync(REPLACE_HTTP_CACHE_PATH)
  if (replaceHttpCache) {
    // the http cache causes excessive disk usage during video playback
    // we've got a custom image cache to make up for disabling the http cache
    // experimental as it increases RAM use in favour of reduced disk use
    app.commandLine.appendSwitch('disable-http-cache')
  }

  if (process.platform === 'linux') {
    const middleClickAutoscrollFeature = 'MiddleClickAutoscroll'
    const enabledBlinkFeatures = app.commandLine.getSwitchValue('enable-blink-features')
      .split(',')
      .filter(Boolean)

    if (!enabledBlinkFeatures.includes(middleClickAutoscrollFeature)) {
      app.commandLine.appendSwitch('enable-blink-features', [
        ...enabledBlinkFeatures,
        middleClickAutoscrollFeature
      ].join(','))
    }
  }

  // Electron patches the live caption button out of Chromium's video
  // Picture-in-Picture window, and with it the code that positions the mute
  // button next to it, so the mute button sits on top of the site icon.
  const pictureInPictureMuteControlFeature = 'PictureInPictureMuteControl'
  const disabledFeatures = app.commandLine.getSwitchValue('disable-features')
    .split(',')
    .filter(Boolean)

  if (!disabledFeatures.includes(pictureInPictureMuteControlFeature)) {
    app.commandLine.appendSwitch('disable-features', [
      ...disabledFeatures,
      pictureInPictureMuteControlFeature
    ].join(','))
  }

  const DISABLE_HARDWARE_ACCELERATION_PATH = `${userDataPath}/experiment-disable-hardware-acceleration`
  const disableHardwareAcceleration = existsSync(DISABLE_HARDWARE_ACCELERATION_PATH)
  if (disableHardwareAcceleration) {
    app.commandLine.appendSwitch('disable-gpu')
  }

  const PLAYER_CACHE_PATH = `${userDataPath}/player_cache`

  if (process.env.NODE_ENV !== 'development') {
    app.on('second-instance', async (_, commandLine, __) => {
      // Keep the profile locked until cleanup finishes. Opening a window now
      // would lose the launch when the pending quit closes it again.
      // AppImage cannot use Electron's relaunch on its FUSE mount.
      if (isQuitting && !process.env.APPIMAGE) {
        // Retry scheduling once; later launch requests can retry if both fail.
        for (let attempt = 0; attempt < 2 && !relaunchRequested; attempt++) {
          try {
            const scheduled = app.relaunch({
              args: commandLine.slice(1),
              execPath: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
            })
            if (scheduled === false) throw new Error('Electron could not schedule the relaunch')
            relaunchRequested = true
          } catch (error) {
            console.error('Failed to schedule app relaunch', error)
          }
        }
        return
      }

      // Someone tried to run a second instance
      if (typeof commandLine !== 'undefined') {
        if (sendSyncServerOidcCallback(commandLine.slice(1))) return

        const newStartupUrl = getLinkUrl(commandLine)

        if (!(mainWindow && mainWindow.webContents)) {
          startupUrl = newStartupUrl
          if (app.isReady()) {
            await createWindowForOpenUrl(startupUrl, {
              reuseEmptyRootTab: true
            })
            startupUrl = null
          }
          return
        }

        if (commandLine.includes('--new-window')) {
          // The user wants to create a new window in the existing instance
          await createWindowForOpenUrl(newStartupUrl, {
            replaceMainWindow: true,
            reuseEmptyRootTab: true
          })
          return
        }

        const openDeepLinksInNewWindow = await readSetting('openDeepLinksInNewWindow')
        // Launching the app again without a URL is not a deep link
        if (!openDeepLinksInNewWindow || !newStartupUrl) {
          let targetWindow = mainWindow
          if (!newStartupUrl) {
            // Minimized windows count as visible, so they're excluded here.
            const isOnScreen = window => window.isVisible() && !window.isMinimized()
            const onScreenWindow = TabManager.getWindows().find(isOnScreen)
            if (!onScreenWindow) {
              // Launching the app while no window is on screen brings back the ones
              // hidden to the tray, like the Dock does, so none of them looks lost.
              tray.showHiddenWindows()
            } else if (!isOnScreen(mainWindow)) {
              // Windows hidden or minimized on purpose stay that way while
              // another one is on screen
              targetWindow = onScreenWindow
            }
          }
          // Just focus the main window (instead of starting a new instance)
          if (!targetWindow.isVisible() || targetWindow.isMinimized()) {
            if (tray.isHidden(targetWindow)) {
              tray.showWindow(targetWindow)
            } else {
              targetWindow.restore()
            }
          }
          targetWindow.focus()
          openUrlInWindow(targetWindow, newStartupUrl)
          return
        }

        await createWindowForOpenUrl(newStartupUrl, {
          replaceMainWindow: false,
          reuseEmptyRootTab: true
        })
      }
    })
  }

  let proxyUrl

  app.on('ready', async (_, __) => {
    disableSpellChecker(session.defaultSession)
    scheduledBackupTimer = setInterval(checkScheduledBackup, 60_000)
    checkScheduledBackup()
    // None of these gate the first window: the playback cache and download
    // list handlers wait for their own setup, and the tray and dock menus are
    // rebuilt once the translations are loaded.
    applyYtDlpPlaybackCacheSettings().catch(error => {
      console.warn('Could not apply the yt-dlp playback cache settings', error)
    })
    restoreYtDlpDownloadQueue().catch(error => {
      console.warn('Could not restore the download queue', error)
    })
    translateTrayAndDock().catch(error => {
      console.warn('Could not translate the tray and dock menus', error)
    })

    if (process.env.NODE_ENV === 'production') {
      protocol.handle('app', async (request) => {
        if (request.method !== 'GET') {
          return new Response(null, {
            status: 405,
            headers: {
              Allow: 'GET'
            }
          })
        }

        const { host, pathname } = new URL(request.url)

        if (host !== 'bundle' || !ALLOWED_RENDERER_FILES.has(pathname)) {
          return new Response(null, {
            status: 400
          })
        }

        const contents = await asyncFs.readFile(path.join(__dirname, pathname))

        if (pathname.endsWith('.json.br')) {
          const decompressed = await brotliDecompressAsync(contents)

          return new Response(decompressed, {
            status: 200,
            headers: {
              'Content-Type': 'application/json'
            }
          })
        } else {
          const headers = {
            'Content-Type': contentTypeFromFileExtension(pathname.split('.').at(-1))
          }

          if (pathname.endsWith('.html')) {
            // Keep in sync with index.ejs, which repeats the directives a meta
            // tag supports for dev, web and Capacitor builds; frame-ancestors
            // only works as a header. script-src keeps markup that slips past
            // the sanitizer from running script next to the user's credentials.
            headers['Content-Security-Policy'] = "object-src 'none'; base-uri 'self'; form-action 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; frame-ancestors 'none'"
          }

          return new Response(contents.buffer, {
            status: 200,
            headers
          })
        }
      })
    }

    // Electron defaults to approving all permission checks and permission requests.
    // OpenTubeX only needs a few permissions, so we reject requests for other permissions
    // and reject all requests on non-OpenTubeX URLs.
    //
    // OpenTubeX needs the following permissions:
    // - "fullscreen": So that the video player can enter full screen
    // - "clipboard-sanitized-write": To allow the user to copy video URLs and error messages
    // - "fileSystem" Needed for the Web File System API (e.g. importing and exporting data)
    // - video-only "media": To scan secure sync pairing QR codes
    // - the audio "media" check on Windows and macOS: To read the name of the audio output device,
    //   for its remembered volume. Recording audio needs a permission request, which is rejected.

    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      if (!isOpenTubeXUrl(requestingOrigin)) {
        return false
      }

      return (
        permission === 'fullscreen' ||
        permission === 'clipboard-sanitized-write' ||
        (permission === 'media' &&
          (details.mediaType === 'video' || (details.mediaType === 'audio' && process.platform !== 'linux'))) ||
        (permission === 'fileSystem' && !details.isDirectory)
      )
    })

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      if (!isOpenTubeXUrl(webContents.getURL())) {
        // eslint-disable-next-line n/no-callback-literal
        callback(false)
        return
      }

      callback(
        permission === 'fullscreen' ||
        permission === 'clipboard-sanitized-write' ||
        (permission === 'media' &&
          details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video') ||
        (permission === 'fileSystem' && !details.isDirectory)
      )
    })

    session.defaultSession.on('file-system-access-restricted', (event, details, callback) => {
      if (!isOpenTubeXUrl(details.origin)) {
        // eslint-disable-next-line n/no-callback-literal
        callback('deny')
        return
      }

      // eslint-disable-next-line n/no-callback-literal
      callback(details.isDirectory ? 'deny' : 'allow')
    })

    let docArray
    try {
      docArray = await baseHandlers.settings._findAppReadyRelatedSettings()
    } catch (err) {
      console.error(err)
      app.exit()
      return
    }

    const startupSettings = new Map((docArray ?? []).map(doc => [doc._id, doc]))

    let disableSmoothScrolling = false
    let useProxy = false
    let proxyProtocol = DEFAULT_PROXY_SETTINGS.protocol
    let proxyHostname = DEFAULT_PROXY_SETTINGS.hostname
    let proxyPort = DEFAULT_PROXY_SETTINGS.port

    if (docArray?.length > 0) {
      docArray.forEach((doc) => {
        switch (doc._id) {
          case 'disableSmoothScrolling':
            disableSmoothScrolling = doc.value
            break
          case 'useProxy':
            useProxy = doc.value
            break
          case 'proxyProtocol':
            proxyProtocol = doc.value
            break
          case 'proxyHostname':
            proxyHostname = doc.value
            break
          case 'proxyPort':
            proxyPort = doc.value
            break
          case 'backendFallback':
            backendFallback = doc.value
            break
          case 'backendPreference':
            backendPreference = doc.value
            break
        }
      })
    }

    const startupSetting = key => settingValue(key, startupSettings.get(key))
    tray.configure({
      useTrayIcon: startupSetting('useTrayIcon'),
      hideToTrayOnClose: startupSetting('hideToTrayOnClose'),
      hideToTrayOnMinimize: startupSetting('hideToTrayOnMinimize'),
    })
    menuIconPack = startupSetting('iconPack')
    dockMedia.setShowTaskbarMediaButtons(startupSetting('showTaskbarMediaButtons'))
    for (const key of ['notificationMode', 'thumbnailPreference', 'blurThumbnails']) {
      notifications.applySetting(key, startupSetting(key))
    }
    tray.updateEnabled()

    if (disableSmoothScrolling) {
      app.commandLine.appendSwitch('disable-smooth-scrolling')
    } else {
      app.commandLine.appendSwitch('enable-smooth-scrolling')
    }

    if (useProxy) {
      proxyUrl = buildProxyUrl({ protocol: proxyProtocol, hostname: proxyHostname, port: proxyPort })

      session.defaultSession.setProxy({
        proxyRules: proxyUrl
      })
    }

    const fixedUserAgent = session.defaultSession.getUserAgent()
      .split(' ')
      .filter(part => !part.includes(packageDetails.productName))
      .join(' ')
    session.defaultSession.setUserAgent(fixedUserAgent)

    // Set CONSENT cookie on reasonable domains
    const consentCookieDomains = [
      'https://www.youtube.com',
      'https://youtube.com'
    ]
    consentCookieDomains.forEach(url => {
      session.defaultSession.cookies.set({
        url: url,
        name: 'CONSENT',
        value: 'YES+',
        sameSite: 'no_restriction'
      })
    })

    session.defaultSession.cookies.set({
      url: 'https://www.youtube.com',
      name: 'SOCS',
      value: 'CAI',
      sameSite: 'no_restriction',
    })

    const onBeforeSendHeadersRequestFilter = {
      urls: ['https://*/*', 'http://*/*'],
      types: ['xhr', 'media', 'image']
    }
    const rendererCors = new RendererCors()
    const storyboardRequestIds = new Set()
    session.defaultSession.webRequest.onBeforeSendHeaders(onBeforeSendHeadersRequestFilter, (details, callback) => {
      // Capture the app's original Origin before the YouTube header adjustments.
      let originalOrigin = null
      for (const key in details.requestHeaders) {
        if (key.length === 6 && key.toLowerCase() === 'origin') {
          const val = details.requestHeaders[key]
          originalOrigin = Array.isArray(val) ? val.join(', ') : val ?? null
          break
        }
      }
      let { requestHeaders } = details
      const { url, webContents } = details
      const urlObj = new URL(url)
      const isAppRequest = webContents != null && isOpenTubeXUrl(webContents.getURL())

      if (isAppRequest) {
        applySyncServerUserAgent(requestHeaders)
        applyYouTubeUserAgent(url, requestHeaders)
      }

      if (urlObj.hostname === TRANSLATION_ATTACHMENTS_HOST) {
        requestHeaders['User-Agent'] = TRANSLATION_DOWNLOAD_USER_AGENT
      }

      if (url.startsWith('https://www.youtube.com/youtubei/')) {
        // make InnerTube requests work with the fetch function
        // InnerTube rejects requests if the referer isn't YouTube or empty
        requestHeaders.Referer = 'https://www.youtube.com/'
        requestHeaders.Origin = 'https://www.youtube.com'

        requestHeaders['Sec-Fetch-Site'] = 'same-origin'
        requestHeaders['Sec-Fetch-Mode'] = 'same-origin'
        requestHeaders['X-Youtube-Bootstrap-Logged-In'] = 'false'
      } else if (
        url.startsWith('https://www.youtube.com/watch') ||
        (urlObj.hostname === 'www.youtube.com' && urlObj.pathname === '/')
      ) {
        delete requestHeaders.Referer
        delete requestHeaders.Origin
        requestHeaders['Sec-Fetch-Dest'] = 'document'
        requestHeaders['Sec-Fetch-Mode'] = 'navigate'
        requestHeaders['Sec-Fetch-Site'] = 'none'
        requestHeaders['Sec-Fetch-User'] = '?1'

        if (requestHeaders['X-Cookie']) {
          requestHeaders.Cookie = requestHeaders.Cookie
            ? requestHeaders.Cookie + ';' + requestHeaders['X-Cookie']
            : requestHeaders['X-Cookie']

          delete requestHeaders['X-Cookie']
        }
      } else if (url === 'https://www.youtube.com/sw.js_data' || url.startsWith('https://www.youtube.com/api/timedtext')) {
        requestHeaders.Referer = 'https://www.youtube.com/sw.js'
        requestHeaders['Sec-Fetch-Site'] = 'same-origin'
        requestHeaders['Sec-Fetch-Mode'] = 'same-origin'
      } else if (
        urlObj.origin.endsWith('.googleusercontent.com') ||
        urlObj.origin.endsWith('.ggpht.com') ||
        urlObj.origin.endsWith('.ytimg.com')
      ) {
        requestHeaders.Referer = 'https://www.youtube.com/'
        requestHeaders.Origin = 'https://www.youtube.com'
      } else if (urlObj.origin.endsWith('.googlevideo.com') && urlObj.pathname === '/videoplayback') {
        requestHeaders.Referer = 'https://www.youtube.com/'
        requestHeaders.Origin = 'https://www.youtube.com'

        // YouTube doesn't send the Content-Type header for the media requests, so we shouldn't either
        delete requestHeaders['Content-Type']
      } else if (urlObj.origin === 'https://ipwho.is') {
        // Fix the CORS error with the proxy test button
        requestHeaders = {}
      } else if (webContents) {
        const invidiousAuthorization = invidiousAuthorizations.get(webContents.id)

        if (invidiousAuthorization && isInvidiousInstanceUrl(url, invidiousAuthorization.url)) {
          requestHeaders.Authorization = invidiousAuthorization.authorization
        }
      }

      if (isAppRequest) {
        Object.assign(requestHeaders, getYtDlpExternalStreamHeaders(webContents, url))
        applyTwitchPlaylistOrigin(urlObj, requestHeaders)
        removeBilibiliApiOrigin(urlObj, requestHeaders)
        if (isYtDlpStoryboardUrl(webContents, url)) storyboardRequestIds.add(details.id)
        if (url.startsWith('http:') && storyboardRequestIds.has(details.id)) {
          for (const name of Object.keys(requestHeaders)) {
            if (name.toLowerCase() === 'cookie') delete requestHeaders[name]
          }
        } else {
          const streamCookies = getYtDlpExternalStreamCookieHeader(webContents, url)
          if (streamCookies !== null) {
            const names = new Set(streamCookies.split('; ').map(cookie => cookie.split('=')[0]))
            const existing = (requestHeaders.Cookie ?? '').split('; ')
              .filter(cookie => cookie && !names.has(cookie.split('=')[0]))
            requestHeaders.Cookie = [...existing, streamCookies].join('; ')
          }
        }
      }

      rendererCors.rememberRequest({ ...details, requestHeaders }, originalOrigin)
      if (details.resourceType === 'xhr' && isAppRequest) {
        requestErrors.rememberRequest(details)
      }
      // eslint-disable-next-line n/no-callback-literal
      callback({ requestHeaders })
    })

    // when we create a real session on the watch page, youtube returns tracking cookies, which we definitely don't want
    const httpRequestFilter = { urls: ['https://*/*', 'http://*/*'] }
    session.defaultSession.webRequest.onHeadersReceived(httpRequestFilter, (details, callback) => {
      const { url, responseHeaders } = details
      if (responseHeaders && url.startsWith('https://www.youtube.com/') && (
        url === 'https://www.youtube.com/sw.js_data' ||
        url === 'https://www.youtube.com/iframe_api' ||
        url.startsWith('https://www.youtube.com/watch?') ||
        URL.parse(url)?.pathname === '/'
      )) {
        delete responseHeaders['set-cookie']
        delete responseHeaders['content-security-policy']
        delete responseHeaders['cross-origin-opener-policy']
        delete responseHeaders['report-to']
        delete responseHeaders['reporting-endpoints']
      }

      // eslint-disable-next-line n/no-callback-literal
      callback({ responseHeaders, ...rendererCors.allowResponse(details) })
    })
    session.defaultSession.webRequest.onBeforeRedirect(httpRequestFilter, details => {
      rendererCors.rememberRedirect(details)
    })
    session.defaultSession.webRequest.onCompleted(httpRequestFilter, details => {
      rendererCors.forgetRequest(details)
      requestErrors.forgetRequest(details)
      storyboardRequestIds.delete(details.id)
    })
    session.defaultSession.webRequest.onErrorOccurred(httpRequestFilter, details => {
      rendererCors.forgetRequest(details)
      requestErrors.recordError(details)
      storyboardRequestIds.delete(details.id)
    })

    protocol.handle('downloadmedia', handleDownloadMediaRequest)

    if (replaceHttpCache) {
      // in-memory image cache

      protocol.handle('imagecache', createImageCacheHandler(new ImageCache(), (url, webContentsId) => {
        const invidiousAuthorization = invidiousAuthorizations.get(webContentsId)

        if (invidiousAuthorization && isInvidiousInstanceUrl(url, invidiousAuthorization.url)) {
          return { Authorization: invidiousAuthorization.authorization }
        }
      }, net.request))

      const imageRequestFilter = { urls: ['https://*/*', 'http://*/*'], types: ['image'] }
      session.defaultSession.webRequest.onBeforeRequest(imageRequestFilter, (details, callback) => {
        // the requests made by the imagecache:// handler to fetch the image,
        // are allowed through, as their resourceType is 'other'

        let redirectURL = `imagecache://${encodeURIComponent(details.url)}`

        if (details.webContents) {
          redirectURL += `#${details.webContents.id}`
        }

        // eslint-disable-next-line n/no-callback-literal
        callback({
          redirectURL
        })
      })

      // --- end of `if experimentsDisableDiskCache` ---
    }

    const themeReady = (async () => {
      try {
        const baseTheme = startupSettings.get('baseTheme')

        if (baseTheme?.value) {
          if (isCustomThemeValue(baseTheme.value)) {
            nativeTheme.themeSource = (await getSelectedCustomTheme(baseTheme.value))?.isDark ? 'dark' : 'light'
          } else {
            updateThemeSource(baseTheme.value)
          }
        }
      } catch {}
    })()

    // Setup tab IPC handlers
    const tabsIpcReady = setupTabsIPC({
      confirmCloseWindow,
      confirmMultipleTabsAction,
      markWindowCloseConfirmed: (browserWindow) => {
        if (TabManager.getWindows().length === 1) {
          closeConfirmedWindowIds.add(browserWindow.id)
        }
      },
      mediaSessionStateChanged: dockMedia.updateMediaSession
    })

    // Reminder initialization is ordered with later reminder operations by the
    // manager itself, so loading and pruning its datastore need not hold the
    // first window open.
    liveReminderManager.initialize().catch(error => {
      console.error('Failed to initialize live stream reminders', error)
    })

    const rawStartupBehavior = startupSettings.get('startupBehavior')?.value
    const startupBehavior = VALID_STARTUP_BEHAVIORS.has(rawStartupBehavior) ? rawStartupBehavior : DEFAULT_STARTUP_BEHAVIOR
    const shouldRestoreSession = startupBehavior !== 'emptySession'
    const savedSessionsReady = shouldRestoreSession
      ? loadAllTabSessions()
      : clearAllTabSessions().then(() => [])

    const [, , savedSessions] = await Promise.all([themeReady, tabsIpcReady, savedSessionsReady])

    // Start dropping cache entries that no restored tab points at. Captures wait
    // on this maintenance inside TabManager, but window creation does not.
    tabPreviewStorage.startPrune(
      savedSessions.flatMap(session => (
        Array.isArray(session?.tabs)
          ? session.tabs.flatMap(tab => [tab?.previewFileName, tab?.avatarFileName])
          : []
      ))
    )

    let firstWindow

    const directStartupUrl = getDirectOpenUrl(startupUrl, ROOT_APP_URL)

    if (savedSessions.length === 0) {
      firstWindow = await createWindow({
        windowStartupUrl: directStartupUrl,
        startupSettings
      })
    } else {
      firstWindow = await createWindow({
        sessionData: savedSessions[0],
        loadInactiveTabsOnRestore: startupBehavior === 'loadAllTabs',
        restoreTabLoadStateOnRestore: startupBehavior === 'restoreTabLoadState',
        loadLandingPageOnRestore: startupBehavior === 'loadLandingPage',
        startupSettings
      })
      for (let i = 1; i < savedSessions.length; i++) {
        await createWindow({
          replaceMainWindow: false,
          sessionData: savedSessions[i],
          loadInactiveTabsOnRestore: startupBehavior === 'loadAllTabs',
          restoreTabLoadStateOnRestore: startupBehavior === 'restoreTabLoadState',
          loadLandingPageOnRestore: startupBehavior === 'loadLandingPage',
          startupSettings
        })
      }
    }
    startupWindowsCreated = true

    if (startupUrl) {
      if (directStartupUrl === null || savedSessions.length > 0) {
        openUrlInWindow(firstWindow, startupUrl, {
          reuseEmptyRootTab: savedSessions.length === 0
        })
      }
      startupUrl = null
    }
    if (isDebug) {
      // Logical tabs share the BrowserWindow renderer.
      const tabManager = TabManager.getForWindow(mainWindow.id)
      if (tabManager) {
        const webContents = tabManager.getActiveWebContents()
        if (webContents) {
          webContents.openDevTools()
        }
      }
    }
  })

  app.on('login', async (event, webContents, request, authInfo, callback) => {
    if (!authInfo.isProxy) return
    // The settings are read asynchronously, so take over the challenge and cancel it with an empty callback when it is not ours.
    event.preventDefault()
    const { useProxy, proxyHostname: hostname, proxyPort: port } = await readSettings(['useProxy', 'proxyHostname', 'proxyPort'])
    if (!isConfiguredProxyChallenge(authInfo, { useProxy, hostname, port })) {
      callback()
      return
    }
    // Without saved credentials, the challenge is cancelled instead of answered with empty ones.
    const credential = async id => (await baseHandlers.settings._findOne(id))?.value
    callback(await credential('proxyUsername'), await credential('proxyPassword'))
  })

  /**
   * @param {string} extension
   */
  function contentTypeFromFileExtension(extension) {
    switch (extension) {
      case 'html':
        return 'text/html'
      case 'css':
        return 'text/css'
      case 'js':
        return 'text/javascript'
      case 'wasm':
        return 'application/wasm'
      case 'ttf':
        return 'font/ttf'
      case 'woff2':
        return 'font/woff2'
      case 'svg':
        return 'image/svg+xml'
      case 'png':
        return 'image/png'
      case 'json':
        return 'application/json'
      case 'txt':
        return 'text/plain'
      default:
        return 'application/octet-stream'
    }
  }

  const htmlFullscreenWindowIds = new Set()
  // Windows opened while the app runs show right away; see createWindow.
  let startupWindowsCreated = false

  async function createWindow(
    {
      replaceMainWindow = true,
      windowStartupUrl = null,
      windowStartupTitle = null,
      searchQueryText = null,
      incognito = false,
      sessionData = null,
      loadInactiveTabsOnRestore = false,
      restoreTabLoadStateOnRestore = false,
      loadLandingPageOnRestore = false,
      waitForInitialization = false,
      startupSettings = null,
      // For tabs that move here from another window
      withoutTabs = false,
      // Hides the window to the tray right away, for playback the app starts on its own
      startHidden = false
    } = { }) {
    // Don't wait for a running background refresh to stop. The renderer's own
    // refresh waits for that before it starts.
    backgroundSubscriptions.setBackground(false).catch(console.error)
    const findWindowSetting = key => (
      startupSettings ? Promise.resolve(startupSettings.get(key) ?? null) : baseHandlers.settings._findOne(key)
    )
    const needsBoundsSetting = !(sessionData?.bounds && typeof sessionData.bounds === 'object')
    const [systemDark, baseThemeSetting, boundsDoc, hideStartupSplashDoc, customTitleBarDoc] = await Promise.all([
      systemPrefersDark(),
      // An unreadable theme falls back to the default background below
      findWindowSetting('baseTheme').catch((error) => {
        console.error(error)
        return null
      }),
      needsBoundsSetting ? findWindowSetting('bounds') : Promise.resolve(null),
      findWindowSetting('hideStartupSplash'),
      findWindowSetting('customTitleBar'),
    ])
    // Syncing new window background to theme choice.
    const windowBackground = await themeSource.getWindowBackground(findWindowSetting, systemDark, baseThemeSetting)

    let savedBounds, savedMaximized

    /**
     * Check that the saved bounds still lie on one of the currently connected
     * displays. If a monitor was disconnected since the bounds were saved, we
     * want to fall back to a default position instead of placing the window
     * off-screen.
     * @param {{x: number, y: number, width: number, height: number}} bounds
     */
    const boundsOnVisibleDisplay = (bounds) => {
      return screen.getAllDisplays().some(display => {
        const { x, y, width, height } = display.bounds
        return !(bounds.x > x + width || bounds.x + bounds.width < x || bounds.y > y + height || bounds.y + bounds.height < y)
      })
    }

    // Prefer this window's own persisted bounds (from its last session) if
    // available. Otherwise fall back to the legacy app-wide `bounds` setting
    // so brand-new windows still open where the user last had one.
    if (sessionData?.bounds && typeof sessionData.bounds === 'object') {
      const { maximized, fullScreen: _fullScreen, ...bounds } = sessionData.bounds
      if (boundsOnVisibleDisplay(bounds)) {
        savedBounds = bounds
      }
      savedMaximized = maximized
    } else if (typeof boundsDoc?.value === 'object') {
      const { maximized, ...bounds } = boundsDoc.value
      if (boundsOnVisibleDisplay(bounds)) {
        savedBounds = bounds
      }
      savedMaximized = maximized
    }

    const hideStartupSplash = settingValue('hideStartupSplash', hideStartupSplashDoc) === true
    const customTitleBar = settingValue('customTitleBar', customTitleBarDoc) === true

    const newWindow = new BrowserWindow({
      // The initial HTML paints a splash before the shared renderer boots.
      show: false,
      backgroundColor: windowBackground,
      icon: appIcon.getWindowIcon(),
      autoHideMenuBar: true,
      ...customTitleBar ? customTitleBarWindowOptions(windowBackground, systemDark) : {},
      // useContentSize: true,
      webPreferences: {
        backgroundThrottling: false,
        additionalArguments: [
          `--startup-background=${windowBackground}`,
          `--startup-dark=${systemDark}`,
          `--system-accent-color=${getSystemAccentColor() ?? ''}`,
          `--hide-startup-splash=${hideStartupSplash}`,
          `--custom-title-bar=${customTitleBar}`,
          // The x64 build runs through much slower emulation on Apple silicon and Windows on Arm
          `--arm64-translation=${app.runningUnderARM64Translation === true}`,
          `--portable=${isPortableBuild()}`,
          `--hardware-acceleration-disabled=${disableHardwareAcceleration}`
        ],
        preload: process.env.NODE_ENV === 'development'
          ? path.resolve(__dirname, '../../dist/preload.js')
          : path.resolve(__dirname, 'preload.js')
      },
      minWidth: 340,
      minHeight: 380,
      ...savedBounds
        ? {
            x: savedBounds.x,
            y: savedBounds.y,
            width: savedBounds.width,
            height: savedBounds.height
          }
        : {
            width: 1200,
            height: 800
          }
    })
    // Electron loads its fetch implementation when the first request reaches a
    // protocol handler. Load it while the renderer process starts instead.
    Reflect.get(globalThis, 'Request')
    newWindow.once('show', () => {
      if (deferredDatastoresStarted) return
      deferredDatastoresStarted = true
      // Give the native splash its first frame before parsing the larger stores.
      setImmediate(() => { baseHandlers.loadDeferredDatastores() })
    })
    const kdeWindowIdentity = createKdeWindowIdentity(newWindow, monitorsKdeWaylandWindowState)

    // The single BrowserWindow renderer owns window.open handling through its
    // TabManager; logical tabs do not create child webContents.

    // Initialize TabManager for this window
    const preloadPath = process.env.NODE_ENV === 'development'
      ? path.resolve(__dirname, '../../dist/preload.js')
      : path.resolve(__dirname, 'preload.js')

    // Sync can give an open window a closed window's session, also while this
    // window awaited its settings. Two windows saving to one session would
    // overwrite each other's tabs, so check right before registering this one.
    if (sessionData?.sessionId != null &&
      Array.from(TabManager.getAll()).some(manager => manager.sessionId === sessionData.sessionId)) {
      sessionData = copyTabSessionWithNewIds(sessionData)
    }

    const tabManager = new TabManager(
      newWindow,
      ROOT_APP_URL,
      preloadPath,
      sessionData?.sessionId,
      title => newWindow.setTitle(kdeWindowIdentity.formatTitle(title))
    )

    tray.followWindow(newWindow, {
      kdeBackend: monitorsKdeWaylandWindowState ? kdeWaylandWindowStateBackend : null,
      identity: kdeWindowIdentity
    })
    newWindow.on('focus', () => { mainWindow = newWindow })

    if (replaceMainWindow) {
      mainWindow = newWindow
    }

    reloadCrashedRenderer(newWindow)

    if (savedMaximized) {
      newWindow.maximize()
    }

    // If called multiple times
    // Duplicate menu items will be added
    if (replaceMainWindow) {
      setMenu()
    }

    let startupWindowShown = false
    const showWindow = () => {
      // A later load/presentation callback must not resurface a window the user
      // already minimized or hid while its splash was visible.
      if (newWindow.isDestroyed() || startupWindowShown) return
      startupWindowShown = true
      if (startHidden) {
        tray.hideWindow(newWindow)
        // Without a tray, it shows without taking the focus
        if (tray.isHidden(newWindow)) updateBackgroundSubscriptionVisibility()
        else newWindow.showInactive()
        return
      }
      if (newWindow.isVisible()) {
        // only open the dev tools if they aren't already open
        if (process.env.NODE_ENV === 'development' && !newWindow.webContents.isDevToolsOpened()) {
          newWindow.webContents.openDevTools({ activate: false })
        }
        return
      }

      if (tray.showsNewWindowsFromTray()) {
        tray.showWindow(newWindow)
      } else {
        kdeWindowIdentity.apply()
        newWindow.show()
        newWindow.focus()
      }

      if (process.env.NODE_ENV === 'development') {
        newWindow.webContents.openDevTools({ activate: false })
      }
    }

    if (customTitleBar) {
      setupCustomTitleBar(newWindow)
    }

    newWindow.once('ready-to-show', showWindow)
    const stopWaitingForSplash = onTrusted(IpcChannels.STARTUP_SPLASH_READY, () => {
      stopWaitingForSplash()
      showWindow()
    }, { ipc: newWindow.webContents.ipc })

    // Initialize tabs - try to restore session or create initial tab
    const createInitialTabs = async () => {
      if (withoutTabs) return
      // Restore tabs from the pre-loaded session data if one was passed in
      // (the startup flow loads every window's session up-front so that each
      // window gets its own data).
      let sessionRestored = false
      if (!windowStartupUrl) {
        sessionRestored = await tabManager.restoreFromData(sessionData, {
          loadInactiveTabs: loadInactiveTabsOnRestore,
          restoreTabLoadState: restoreTabLoadStateOnRestore,
          loadLandingPage: loadLandingPageOnRestore
        })
      }

      if (!sessionRestored) {
        // Create initial tab
        if (windowStartupUrl != null) {
          tabManager.createTab({ url: windowStartupUrl, title: windowStartupTitle ?? undefined, makeActive: true, isIncognito: incognito })
        } else {
          await tabManager.createTabWithPreference({ makeActive: true, ...(incognito && { isIncognito: true }) })
        }
      }
    }
    const initialTabsCreated = createInitialTabs()
    // A link opened while these tabs are created waits for them, so the
    // restored active tab does not take over from the link's tab.
    tabManager.initialTabsCreated = initialTabsCreated.catch(() => {})

    const initializeTabs = async () => {
      await initialTabsCreated

      // Load the shared Vue shell exactly once. Logical tab routes are projected
      // by the renderer after it reconciles the main-owned metadata.
      await newWindow.loadURL(ROOT_APP_URL)
      // The shared shell has finished loading and can paint its themed frame.
      // Do not keep the whole native window hidden while the initial logical
      // route finishes mounting; that made startup feel substantially slower.
      showWindow()
      await tabManager.waitForInitialPresentation()
      if (typeof searchQueryText === 'string' && searchQueryText.length > 0) {
        newWindow.webContents.send(IpcChannels.UPDATE_SEARCH_INPUT_TEXT, searchQueryText)
      }
    }

    const initialization = initializeTabs()
    initialization.then(registerProtocolClient, registerProtocolClient)
    if (!waitForInitialization) {
      initialization.catch(error => {
        console.error('Failed to initialize tabs', error)
        showWindow()
      })
    }

    // Renderer presentation readiness above has a bounded timeout, so the
    // window cannot remain hidden if the initial logical tab fails to mount.

    newWindow.on('enter-html-full-screen', () => {
      htmlFullscreenWindowIds.add(newWindow.id)
    })

    newWindow.on('leave-html-full-screen', () => {
      htmlFullscreenWindowIds.delete(newWindow.id)
    })

    const videoFullscreen = setupVideoFullscreen(newWindow, htmlFullscreenWindowIds)

    newWindow.on('close', async (event) => {
      // While the window still shows which streams' tabs the user closed or opened
      twitchLiveAutoplay.noteDismissals().catch(() => {})
      if (tray.hideOnCloseIfEnabled(newWindow, tabManager.tabs.size > 0)) {
        event.preventDefault()
        return
      }

      const wasLastWindow = TabManager.getWindows().length === 1

      if (!isQuitting && !closeConfirmedWindowIds.delete(newWindow.id) &&
          (wasLastWindow || tabManager.tabs.size > 1)) {
        event.preventDefault()

        // An explicit tray Close or closing the last tab still quits instead of hiding the window.
        const hideWithoutPrompt = keepRefreshingInBackground &&
          !tray.isClosingFromTray(newWindow.id) && tabManager.tabs.size > 0
        let quitsApp = wasLastWindow
        let confirmed = quitsApp
          ? await confirmCloseApp(newWindow, keepRefreshingInBackground, hideWithoutPrompt)
          : await confirmCloseWindowWithMultipleTabs(newWindow, tabManager.tabs.size)
        const openWindowCount = TabManager.getWindows()
          .filter(window => !closingWindowIds.has(window.id)).length
        if (confirmed && !wasLastWindow && openWindowCount === 1) {
          confirmed = await confirmCloseApp(newWindow, keepRefreshingInBackground, hideWithoutPrompt)
          quitsApp = confirmed
        }
        if (confirmed && quitsApp) {
          isQuitConfirmed = true
          app.quit()
        } else if (confirmed) {
          closeConfirmedWindowIds.add(newWindow.id)
          newWindow.close()
        } else {
          tray.cancelClosing(newWindow.id)
        }

        return
      }

      if (!isQuitting) {
        closedWindows.remember(tabManager.getSessionDataForWindowClose())
      }

      closingWindowIds.add(newWindow.id)

      // A confirmation can remain open while another window closes. Recompute
      // this after the async prompt so the session decision uses current state.
      const isLastWindow = TabManager.getWindows()
        .filter(window => window.id === newWindow.id || !closingWindowIds.has(window.id))
        .length === 1

      // returns true if the element existed in the set
      const htmlFullscreen = htmlFullscreenWindowIds.delete(newWindow.id)

      const value = {
        ...newWindow.getNormalBounds(),
        maximized: newWindow.isMaximized(),

        // Don't save the full screen state if it was triggered by an HTML API e.g. the video player
        fullScreen: newWindow.isFullScreen() && !htmlFullscreen && !videoFullscreen.isFullscreenForVideo()
      }

      // The current window is still part of TabManager.getWindows() at the point the
      // `close` event fires, so length === 1 means we're closing the last one.
      // Preserve this window's tab session when:
      //   - the app is quitting (so every open window comes back on next launch)
      //   - or this is the last window closing (single-window sessions have
      //     always been restored historically, keep that behavior)
      // Otherwise the user manually closed one of several windows and we don't
      // want it resurrected the next time the app runs.
      const sessionWrite = isQuitting || isLastWindow
        ? tabManager._saveSession().catch(err => console.error('Failed to persist tab session on window close', err))
        : tabManager.clearSession().catch(err => console.error('Failed to clear tab session on window close', err))
      // Quitting waits for this, so a window closed just before does not come back.
      windowSessionWrites.add(sessionWrite)
      await sessionWrite
      windowSessionWrites.delete(sessionWrite)

      // Keep the legacy single-window `bounds` setting up to date so brand-new
      // windows (with no saved session of their own) still open at the user's
      // preferred size/position.
      if (isLastWindow) {
        await baseHandlers.settings._updateBounds(value)
      }
    })

    for (const event of ['show', 'hide', 'minimize', 'restore']) {
      newWindow.on(event, () => {
        updateBackgroundSubscriptionVisibility()
        // backgroundThrottling is disabled, so Chromium may not emit visibilitychange.
        if (event === 'show' || event === 'restore') {
          newWindow.webContents.send(IpcChannels.SUBSCRIPTION_BACKGROUND)
        }
      })
    }

    if (startupWindowsCreated) {
      // A new renderer takes 100 ms or more to paint its splash. Once the app
      // runs, show the window in its theme's background right away instead.
      // At launch, the window waits for its splash, so it never opens empty.
      // Showing emits 'show' synchronously, so this follows its listeners.
      showWindow()
    }

    newWindow.once('closed', () => {
      closingWindowIds.delete(newWindow.id)
      const allWindows = TabManager.getWindows()
      if (allWindows.length !== 0 && newWindow === mainWindow) {
        // Replace mainWindow to avoid accessing `mainWindow.webContents`
        // Which raises "Object has been destroyed" error
        mainWindow = allWindows[0]
      }

      stopPowerSaveBlockerForWindow(newWindow)
      updateBackgroundSubscriptionVisibility()
      // The base theme it showed no longer counts for the native theme.
      if (allWindows.length !== 0) {
        themeSource.applyShownBaseThemes().catch(error => console.error('Failed to apply the base themes of the open windows', error))
      }
      // Closing the last tabs confirmed the quit before closing their window.
      // Auxiliary windows, such as GPU Internals, would keep window-all-closed from firing.
      if (allWindows.length === 0 && isQuitConfirmed && !isQuitting) app.quit()
    })

    if (waitForInitialization) {
      try {
        await initialization
      } catch (error) {
        try {
          await tabManager.clearSession({
            preservePersistedSession: typeof sessionData?.sessionId === 'string' &&
              sessionData.sessionId === tabManager.sessionId
          })
        } finally {
          // Destroy skips the close handler, so a failed partial restore is not
          // remembered as another recently closed window.
          if (!newWindow.isDestroyed()) newWindow.destroy()
        }
        throw error
      }
    }

    return newWindow
  }

  const {
    createWindowForOpenUrl,
    openUrlInWindow,
    openPendingUrlForReadyWebContents,
    forgetOpenUrlRenderer,
    forgetOpenUrlWebContents
  } = createUrlOpener({ rootAppUrl: ROOT_APP_URL, createWindow, confirmUrl: confirmLocalNetworkLink })

  /**
   * Asks before opening a link to this computer or the local network, as
   * other apps and websites can open links in the app.
   * @param {string} url
   * @param {BrowserWindow} browserWindow
   */
  async function confirmLocalNetworkLink(url, browserWindow) {
    // yt-dlp opens the link through the app's own proxy, which resolves names itself, so looking
    // them up here would only tell the local resolver. It may not use a system proxy.
    const isLocal = await readSetting('useProxy')
      ? isNonPublicNetworkHost(new URL(url).hostname)
      : await pointsToLocalNetwork(url, async hostname => (
          await session.defaultSession.resolveHost(hostname, { cacheUsage: 'disallowed' })
        ).endpoints.map(({ address }) => address))
    if (!isLocal) return true
    const t = await getMainTranslator()
    if (browserWindow.isDestroyed()) return false
    const { response } = await dialog.showMessageBox(browserWindow, {
      type: 'question',
      message: t('Video.External Media.Open Local Network Link', { url }),
      buttons: [t('Cancel'), t('Yes')],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    return response === 1
  }

  handleTrusted(IpcChannels.SHARE_LINK, createDesktopShareHandler({
    platform: process.platform,
    isTrustedSender: event => event.senderFrame === event.sender.mainFrame && isTrustedSender(event),
    getWindow: event => BrowserWindow.fromWebContents(event.sender),
    ShareMenu,
    loadWindowsShare: () => loadWindowsShare(__dirname, process.env.NODE_ENV === 'development')
  }), new Error('Invalid share request'))

  const openExternalInBackground = createBackgroundExternalLinkOpener({
    platform: process.platform,
    openExternal: (url, options) => shell.openExternal(url, options),
    loadWindowsNative: () => loadWindowsShare(__dirname, process.env.NODE_ENV === 'development')
  })

  handleTrusted(IpcChannels.OPEN_EXTERNAL_LINK_IN_BACKGROUND, async (event, url) => {
    const parsedUrl = typeof url === 'string' ? URL.parse(url) : null
    if (event.senderFrame !== event.sender.mainFrame || parsedUrl === null || !isExternalBrowserUrl(parsedUrl)) {
      return
    }
    try {
      await openExternalInBackground(url)
    } catch (error) {
      console.error('Failed to open external link in the background:', error)
    }
  })

  handleTrusted(IpcChannels.OPEN_OBSIDIAN_NOTE, async (event, note) => {
    const uri = getObsidianAppendUri(note)
    if (event.senderFrame !== event.sender.mainFrame || uri === null) return false
    try {
      await shell.openExternal(uri, { activate: false })
      return true
    } catch (error) {
      console.error('Failed to open Obsidian:', error)
      return false
    }
  })

  onTrusted(IpcChannels.APP_READY, openPendingUrlForReadyWebContents)

  setupToastIpc()
  setupLiveReminderIpc(liveReminderManager)

  setupVideoMetadataCacheIpc({ getConfiguredApiServerUrl })
  setupRemovedVideosIpc({
    show: showUrlNotification,
    getTranslator: getMainTranslator,
    // System notifications open the page instead of the video, which may be gone
    getAppUrl: (path, query) => createAppRouteUrl(ROOT_APP_URL, path, query)
  })

  setupStorageIpc({
    // Windows that ask at the same time share one reset.
    factoryReset: () => (factoryReset ??= startFactoryReset().catch(error => {
      factoryReset = null
      throw error
    }))
  })

  setupSubscriptionAutoRefreshIpc({ backgroundSubscriptions, updateBackgroundSubscriptionVisibility })

  let isRelaunching = false

  async function relaunch() {
    // A second request would start a second instance
    if (isRelaunching) return
    isRelaunching = true

    if (process.env.NODE_ENV === 'development') {
      app.exit(parseInt(process.env.OPENTUBEX_RELAUNCH_EXIT_CODE))
      return
    }

    // The AppImage and Windows portable formats must be accounted for
    // because `process.execPath` points at the temporarily extracted
    // executables, not the executables themselves
    //
    // It's possible to detect these formats and identify their
    // executables' paths by checking the environmental variables
    const { env: { APPIMAGE, PORTABLE_EXECUTABLE_FILE } } = process

    try {
      if (!APPIMAGE) {
        // If it's a Windows portable, PORTABLE_EXECUTABLE_FILE will
        // hold a value.
        // Otherwise, `process.execPath` should be used instead.
        const scheduled = app.relaunch({
          args: process.argv.slice(1),
          execPath: PORTABLE_EXECUTABLE_FILE || process.execPath
        })
        if (scheduled !== false) relaunchRequested = true
      } else {
        // If it's an AppImage, things must be done the "hard way"
        // `app.relaunch` doesn't work because of FUSE limitations
        // Spawn a new process using the APPIMAGE env variable
        const subprocess = cp.spawn(APPIMAGE, { detached: true, stdio: 'ignore' })
        // Rejects if the AppImage is gone, for example after the user moved it
        await once(subprocess, 'spawn')
        subprocess.unref()
      }
    } catch (error) {
      // Let a later request try again
      isRelaunching = false
      throw error
    }

    isQuitConfirmed = true
    app.quit()
  }

  /** @type {Promise<boolean> | null} */
  let factoryReset = null

  /** Restarts the app, which deletes its data before it opens it again. */
  async function startFactoryReset() {
    // First, as a live recording that ends now becomes one of the user's files.
    const undeletedPaths = await discardUnfinishedYtDlpDownloads()
    try {
      await scheduleFactoryReset(userDataPath, [
        ...Object.values(await readSettings(['ytDlpDownloadFolderPath', 'thumbnailFolderPath', 'screenshotFolderPath', 'scheduledBackupFolderPath'])),
        ...await getYtDlpDownloadPaths()
      ], undeletedPaths)
      // Shortcuts outside the profile folder would keep pointing to an icon in it.
      await appIcon.set(null).catch(error => console.error('Could not restore the app icon', error))
      await relaunch()
    } catch (error) {
      resumeYtDlpDownloads()
      await cancelFactoryReset(userDataPath)
      throw error
    }
    return true
  }

  onTrusted(IpcChannels.RELAUNCH_REQUEST, () => {
    relaunch().catch(error => console.error('Could not restart the app', error))
  })
  handleTrusted(IpcChannels.CONFIRM_RESTART, (event) => (
    confirmRestartWithRunningDownloads(BrowserWindow.fromWebContents(event.sender))
  ))

  nativeTheme.on('updated', () => {
    sendToAppWindows(IpcChannels.NATIVE_THEME_UPDATE, nativeTheme.shouldUseDarkColors)
  })

  handleTrusted(IpcChannels.GENERATE_PO_TOKEN, (_event, videoId, context, initialAttestationData, ytConfig) => {
    if ([videoId, context, initialAttestationData, ytConfig].every(value => typeof value === 'string')) {
      return generatePoToken(videoId, context, initialAttestationData, ytConfig, proxyUrl)
    }
  })

  handleTrusted(IpcChannels.MINT_PO_TOKEN, (_event, videoId) => (
    typeof videoId === 'string' ? mintPoTokenFromAttestation(videoId, proxyUrl) : null
  ), null)

  // Resolve once requests use the new proxy, so a proxy test cannot reach the
  // IP check through the previous connection.
  handleTrusted(IpcChannels.ENABLE_PROXY, async (_event, url) => {
    proxyUrl = url
    await session.defaultSession.setProxy({
      proxyRules: url
    })
    await session.defaultSession.closeAllConnections()
  })

  handleTrusted(IpcChannels.DISABLE_PROXY, async () => {
    proxyUrl = undefined
    await session.defaultSession.setProxy({ mode: 'system' })
    await session.defaultSession.closeAllConnections()
  })

  setupSystemInfoIpc()
  setupDiagnosticLogIpc()
  readSetting('diagnosticLogging').then((value) => {
    setDiagnosticLogging(value === true)
  }).catch(error => console.error('Failed to read the diagnostic logging setting', error))

  // we should switch to getPreferredSystemLanguages at some point and iterate through until we find a supported locale
  handleTrusted(IpcChannels.GET_SYSTEM_LOCALE, () => app.getSystemLocale())

  handleTrusted(IpcChannels.IS_WAYLAND_PLATFORM, () => isWaylandPlatform)

  handleTrusted(IpcChannels.SUPPORTS_AUTO_PICTURE_IN_PICTURE_MINIMIZE, () => supportsAutoPictureInPictureMinimize)

  onTrusted(IpcChannels.OPEN_PROFILE_DIRECTORY, () => {
    shell.openPath(app.getPath('userData')).then((error) => {
      if (error) {
        console.error(`Unable to open profile directory: ${error}`)
      }
    }).catch((error) => {
      console.error('Unable to open profile directory', error)
    })
  })

  setupBackupIpc({ createBackupArchive, updateSettingFromMain, checkScheduledBackup })

  setupScreenshotFolderIpc()
  setupThumbnailSavingIpc()

  setupIpBlockRecoveryIpc({ updateSettingFromMain })

  const { stopPowerSaveBlockerForWindow } = setupPowerSaveBlockerIpc()

  handleTrusted(IpcChannels.TABS_SET_SHORTCUTS_BLOCKED, (event, blocked) => {
    if (typeof blocked !== 'boolean') {
      return
    }

    const browserWindow = BrowserWindow.fromWebContents(event.sender)
    if (!browserWindow) return

    if (blocked) {
      appShortcutBlockedWindows.add(browserWindow)
    } else {
      appShortcutBlockedWindows.delete(browserWindow)
    }
  })

  onTrusted(IpcChannels.RESTORE_CLOSED_WINDOW, (event) => {
    const browserWindow = BrowserWindow.fromWebContents(event.sender)
    if (!browserWindow || appShortcutBlockedWindows.has(browserWindow)) return
    reopenClosedWindow()
  })

  onTrusted(IpcChannels.CREATE_NEW_WINDOW, (event, path, query, searchQueryText, incognito, title) => {
    if (
      typeof path !== 'string' ||
      (query != null && typeof query !== 'object') ||
      (searchQueryText != null && typeof searchQueryText !== 'string')
    ) {
      return
    }

    if (path.charAt(0) !== '/') {
      path = `/${path}`
    }

    const searchParams = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== null && item !== undefined) {
            searchParams.append(key, String(item))
          }
        }
      } else if (value !== null && value !== undefined) {
        searchParams.set(key, String(value))
      }
    }
    const search = searchParams.toString()
    const windowStartupUrl = `${ROOT_APP_URL}#${path}${search.length > 0 ? `?${search}` : ''}`

    // A window opened from an incognito tab starts with an incognito tab. The renderer names the tab a
    // link came from, since another tab may be shown by the time it opens.
    createWindow({
      replaceMainWindow: false,
      windowStartupUrl,
      windowStartupTitle: typeof title === 'string' && title.trim() !== '' ? title.trim().slice(0, 1000) : null,
      searchQueryText,
      incognito: incognito === true || TabManager.getFromWebContents(event.sender)?.isPresentingIncognito() === true
    })
  })

  handleTrusted(IpcChannels.OPEN_IN_EXTERNAL_PLAYER, async (event, payload) => {
    try {
      return await handleOpenInExternalPlayer(event, payload)
    } catch (error) {
      console.error('Could not open the external player', error)
      return null
    }
  }, null, { requireFocus: true })

  setupYtDlpIpc({ updateSettingFromMain })
  handleTrusted(IpcChannels.TWITCH_CHAT_REPLAY_PAGE, handleTwitchChatReplayPage, null)
  handleTrusted(IpcChannels.TWITCH_SUB_ONLY_VOD, handleTwitchSubOnlyVod, null)
  handleTrusted(IpcChannels.TWITCH_LIVE_VOD, handleTwitchLiveVod, null)
  handleTrusted(IpcChannels.TWITCH_AD_FREE_LIVE_PLAYLIST, handleTwitchAdFreeLivePlaylist, null)

  handleTrusted(IpcChannels.GET_REPLACE_HTTP_CACHE, () => replaceHttpCache)

  /**
   * Toggles a setting stored as a marker file, which only applies after a restart.
   * @param {string} channel
   * @param {boolean} isEnabled
   * @param {string} markerPath
   */
  function onRestartSettingToggle(channel, isEnabled, markerPath) {
    onTrusted(channel, async () => {
      try {
        if (isEnabled) {
          await asyncFs.rm(markerPath, { force: true })
        } else {
          await asyncFs.writeFile(markerPath, '')
        }
        await relaunch()
      } catch (error) {
        console.error(`Failed to toggle ${channel}`, error)
      }
    })
  }

  onRestartSettingToggle(IpcChannels.TOGGLE_REPLACE_HTTP_CACHE, replaceHttpCache, REPLACE_HTTP_CACHE_PATH)

  handleTrusted(IpcChannels.GET_DISABLE_HARDWARE_ACCELERATION, () => disableHardwareAcceleration)

  onRestartSettingToggle(IpcChannels.TOGGLE_DISABLE_HARDWARE_ACCELERATION, disableHardwareAcceleration, DISABLE_HARDWARE_ACCELERATION_PATH)

  setupPlayerCacheIpc(PLAYER_CACHE_PATH)

  handleTrusted(IpcChannels.VOICE_OVER_TRANSLATION_REQUEST, (_event, payload) => requestVoiceOverTranslation(payload))

  /** @type {Map<number, { url: string, authorization: string }>} */
  const invidiousAuthorizations = new Map()

  const requestErrors = new RequestErrors()

  handleTrusted(IpcChannels.GET_REQUEST_ERROR, (event, url) => (
    typeof url === 'string' ? requestErrors.getError(event.sender.id, url) : null
  ), null)

  onTrusted(IpcChannels.SET_INVIDIOUS_AUTHORIZATION, (event, authorization, url) => {
    if (!authorization) {
      invidiousAuthorizations.delete(event.sender.id)
    } else if (typeof authorization === 'string' && typeof url === 'string') {
      invidiousAuthorizations.set(event.sender.id, { authorization, url })
    }
  })

  function updateThemeSource(baseTheme) {
    nativeTheme.themeSource = LIGHT_BASE_THEMES.includes(baseTheme)
      ? 'light'
      : (DARK_BASE_THEMES.includes(baseTheme)
          ? 'dark'
          : 'system')
  }

  handleTrusted(IpcChannels.READ_CLIPBOARD, () => clipboard.readText())

  const { loadCustomThemes, getSelectedCustomTheme } = setupCustomThemes({ updateSettingFromMain, refreshThemeSource: () => themeSource.applyShownBaseThemes() })
  const themeSource = setupThemeSource({ loadCustomThemes, getSelectedCustomTheme })
  setupCastIpc({ chromecast, fcast, invidiousAuthorizations, getConfiguredApiServerUrl })

  setupDatastoreIpc({
    datastoreRequests,
    onSettingUpserted: applyUpdatedSetting,
    onSettingDeleted: id => {
      if (id === 'contextMenuSearchEngines') contextMenu.setSearchEngines(DEFAULT_SEARCH_ENGINES_SETTING)
    }
  })

  // A window's active profile can show its own settings instead of the saved
  // ones: its tabs open its landing page, and the native theme follows its
  // base theme.
  onTrusted(IpcChannels.APPLY_PROFILE_SETTINGS, (event, profileSettings) => {
    const tabManager = TabManager.getFromWebContents(event.sender)
    if (!tabManager) return
    tabManager.profileSettings = profileSettingsOf(profileSettings, settingId => !SHARED_ONLY_SETTINGS.has(settingId))
    themeSource.applyShownBaseThemes().catch(error => console.error('Failed to apply the profile base theme', error))
  })

  /** @param {{ _id: string, value: any }} data */
  async function applyUpdatedSetting(data) {
    switch (data._id) {
      case 'scheduledBackupEnabled':
      case 'scheduledBackupInterval':
      case 'scheduledBackupKeepCount':
        checkScheduledBackup()
        break
      case 'contextMenuSearchEngines':
        contextMenu.setSearchEngines(data.value)
        break
        // Update app menu on related setting update
      case 'backendFallback':
        backendFallback = data.value
        await setMenu()
        break
      case 'backendPreference':
        backendPreference = data.value
        await setMenu()
        break
      case 'keyboardShortcuts':
        await setMenu()
        break
      case 'currentLocale':
      case 'useAITranslationCompletions':
        resetMainTranslator()
        await Promise.all([setMenu(), translateTrayAndDock()])
        break
      case 'tabCloseFocus':
        TabManager.setTabCloseFocus(data.value)
        break
      case 'enableMobileTabs':
      case 'tvLayout':
        TabManager.setTabsSetting(data._id, data.value)
        // The tab menu items
        await setMenu()
        break
      case 'rememberTabNavigationHistory':
        // The renderer does this for the tabs it shows
        TabManager.setHiddenNavigationHistoriesSaved(data.value === true)
        break
      case 'diagnosticLogging':
        setDiagnosticLogging(data.value === true)
        break
      case 'showSkipSilenceButton':
        TabManager.setShowSkipSilenceButton(data.value)
        break
      case 'enableSkipSilenceByDefault':
        TabManager.setEnableSkipSilenceByDefault(data.value)
        break
      case 'useTrayIcon':
        tray.configure({ useTrayIcon: data.value })
        tray.updateEnabled()
        break
      case 'hideToTrayOnClose':
      case 'hideToTrayOnMinimize':
        tray.configure({ [data._id]: data.value })
        break
      case 'iconPack':
        menuIconPack = data.value
        dockMedia.updateMenus()
        break
      case 'showTaskbarMediaButtons':
        dockMedia.setShowTaskbarMediaButtons(data.value)
        dockMedia.updateThumbarButtons()
        break
      case 'notificationMode':
      case 'thumbnailPreference':
      case 'blurThumbnails':
        notifications.applySetting(data._id, data.value)
        break
      case 'baseTheme':
        await themeSource.applyBaseTheme(data.value)
        break
      case 'ytDlpMaxConcurrentDownloads':
      case 'ytDlpDownloadBandwidthLimit':
      case 'ytDlpAutomaticDownloadConditions':
        await refreshYtDlpDownloadQueue()
        break
      case 'ytDlpPlaybackCacheMaxEntrySize':
        try {
          await applyYtDlpPlaybackCacheSettings()
        } catch (error) {
          console.warn('Could not apply the yt-dlp playback cache settings', error)
        }
        break

      default:
      // Do nothing for unmatched settings
    }
  }

  // ************************************************* //

  let resourcesCleanUpDone = false
  let resourcesCleanUpPromise = null

  // `before-quit` fires on every platform before any windows start closing.
  // Confirm app-level quit requests here, then mark the app as quitting so
  // BrowserWindow close handlers preserve their tab sessions.
  app.on('before-quit', (event) => {
    if (!isQuitConfirmed) {
      event.preventDefault()
      requestQuit(BrowserWindow.getFocusedWindow() ?? mainWindow)
      return
    }

    isQuitting = true
    stopDlnaCast().catch(error => console.error('Failed to stop DLNA casting', error))
    chromecast.stop().catch(error => console.error('Failed to stop Google Cast', error))
    fcast.stop().catch(error => console.error('Failed to stop FCast', error))
    backgroundSubscriptions.stop()
    for (const notifier of liveNotifiers.values()) notifier.stop()
    // Before the windows close, which closes the streams' tabs too
    twitchLiveAutoplay.stop()
    tray.remove()
  })

  app.on('window-all-closed', () => {
    mainWindow = null
    tray.forgetHiddenWindows()
    if (keepRefreshingInBackground && !isQuitting) {
      tray.ensure()
      backgroundSubscriptions.setBackground(true).catch(error => console.error(error))
      return
    }
    // macOS keeps the app and its backup schedule running without open windows.
    if (process.platform === 'darwin' && !isQuitting) return
    // Clean up resources (datastores' compaction + Electron cache and storage data clearing)
    handleQuit()
  })

  // Actual Quit also needs cleanup after the last window closed into background mode.
  app.on('will-quit', event => {
    if (resourcesCleanUpDone) return
    event.preventDefault()
    cleanUpResources().finally(() => app.quit())
  })

  function handleQuit() {
    cleanUpResources().finally(() => {
      mainWindow = null
      if (process.platform !== 'darwin' && !isQuitting) {
        app.quit()
      }
    })
  }

  /**
   * @param {import('electron').BrowserWindow | null | undefined} browserWindow
   */
  function requestQuit(browserWindow) {
    confirmCloseApp(browserWindow).then((shouldQuit) => {
      if (!shouldQuit) {
        return
      }

      isQuitConfirmed = true
      app.quit()
    }).catch((error) => {
      console.error('Failed to confirm app quit:', error)
    })
  }

  async function cleanUpResources() {
    if (resourcesCleanUpDone) {
      return
    }

    resourcesCleanUpPromise ??= (async () => {
      clearInterval(scheduledBackupTimer)
      await scheduledBackups.stop().catch(error => console.error('Could not finish scheduled backup', error))
      await Promise.all(windowSessionWrites)

      await Promise.allSettled([
        tray.settled(),
        appIcon.flush(),
        closedWindows.settled(),
        pictureInPicture.close(),
        watchQueues.settled(),
        baseHandlers.compactAllDatastores(),
        shutdownYtDlpDownloads(),
        // Uploads are saved as notified before an original title lookup, so a
        // quit during the lookup would otherwise lose their alerts.
        uploadNotifier.settle(),
        twitchLiveAutoplay.stop(),
        session.defaultSession.clearCache(),
        // The app's own file system keeps the translation models it downloaded.
        session.defaultSession.clearData({ dataTypes: ['fileSystems'], excludeOrigins: [ROOT_APP_ORIGIN] }),
        session.defaultSession.clearStorageData({
          storages: [
            'appcache',
            'cookies',
            'indexdb',
            'shadercache',
            'websql',
            'serviceworkers',
            'cachestorage'
          ]
        })
      ])

      resourcesCleanUpDone = true
    })()
    return resourcesCleanUpPromise
  }

  // MacOS event
  // https://www.electronjs.org/docs/latest/api/app#event-activate-macos
  app.on('activate', (_event, hasVisibleWindows) => {
    if (TabManager.getWindows().length === 0) {
      createWindow()
    } else if (!hasVisibleWindows) {
      // Windows hidden to the tray or kept for background refreshes come back from the Dock.
      tray.showHiddenWindows()
    }
  })

  /*
   * Callback when processing an opentubex:// link (macOS)
   */
  app.on('open-url', async (event, url) => {
    event.preventDefault()
    if (sendSyncServerOidcCallback([url])) return

    // Like links from the command line, only web links may open, not internal app routes
    const newStartupUrl = getNormalizedLinkArg(url)
    if (!newStartupUrl) return
    if (!(mainWindow && mainWindow.webContents)) {
      startupUrl = newStartupUrl
      if (app.isReady()) {
        await createWindowForOpenUrl(startupUrl, {
          reuseEmptyRootTab: true
        })
        startupUrl = null
      }
      return
    }

    const openDeepLinksInNewWindow = await readSetting('openDeepLinksInNewWindow')
    if (!openDeepLinksInNewWindow) {
      showWindowForUrl(mainWindow)
      openUrlInWindow(mainWindow, newStartupUrl)
      return
    }

    await createWindowForOpenUrl(newStartupUrl, {
      replaceMainWindow: false,
      reuseEmptyRootTab: true
    })
  })

  const realtimeAudio = process.platform === 'linux'
    ? createRealtimeAudio({
        getAudioServicePids: () => app.getAppMetrics()
          .filter(metric => metric.serviceName === 'audio.mojom.AudioService')
          .map(metric => metric.pid)
      })
    : null

  app.on('web-contents-created', (_, webContents) => {
    if (realtimeAudio) {
      let audiblePid = 0
      webContents.on('audio-state-changed', ({ audible }) => {
        if (audiblePid) realtimeAudio.setAudible(audiblePid, false)
        audiblePid = audible ? webContents.getOSProcessId() : 0
        if (audiblePid) realtimeAudio.setAudible(audiblePid, true)
      })
      webContents.once('destroyed', () => {
        if (audiblePid) realtimeAudio.setAudible(audiblePid, false)
      })
    }

    // When a main-frame document starts loading, the previous renderer is gone.
    // Drop its readiness entry so sendOpenUrlToWebContents queues messages until
    // the new renderer signals APP_READY again, instead of delivering to a
    // renderer that has not registered its OPEN_URL listener yet.
    // Blocked navigations to other documents keep the previous renderer.
    webContents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace && isOpenTubeXUrl(url)) {
        forgetOpenUrlRenderer(webContents.id)
        const browserWindow = BrowserWindow.fromWebContents(webContents)
        if (browserWindow) {
          appShortcutBlockedWindows.delete(browserWindow)
        }
      }
    })

    webContents.once('destroyed', () => {
      contextMenu.forgetWebContents(webContents.id)
      forgetOpenUrlWebContents(webContents.id)
      invidiousAuthorizations.delete(webContents.id)
    })
  })

  /*
   * Check if an argument was passed and send it over to the GUI (Linux / Windows).
   * Remove app protocol if present
   */
  const url = getLinkUrl(process.argv)
  if (url) {
    startupUrl = url
  }

  /**
   * Hands a sync server OIDC callback to the app's renderers. Each ignores it
   * unless it started the sign-in, so a cold start, which no window could have started,
   * needs no handling: getLinkUrl skips the link.
   * @param {string[]} args
   * @returns {boolean} whether the arguments contained a callback
   */
  function sendSyncServerOidcCallback(args) {
    const url = args.find(isSyncServerOidcCallbackUrl)
    if (!url) return false
    // Tabs run in their own renderers. Only app pages may receive the token.
    for (const contents of electronWebContents.getAllWebContents()) {
      if (!contents.isDestroyed() && isOpenTubeXUrl(contents.getURL())) {
        contents.send(IpcChannels.SYNC_SERVER_OIDC_CALLBACK, url)
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) showWindowForUrl(mainWindow)
    return true
  }

  /*
   * Auto Updater
   *
   * Uncomment the following code below and install `electron-updater` to
   * support auto updating. Code Signing with a valid certificate is required.
   * https://simulatedgreg.gitbooks.io/electron-vue/content/en/using-electron-builder.html#auto-updating
   */

  /*
  import { autoUpdater } from 'electron-updater'
  autoUpdater.on('update-downloaded', () => {
    autoUpdater.quitAndInstall()
  })

  app.on('ready', () => {
    if (process.env.NODE_ENV === 'production') autoUpdater.checkForUpdates()
  })
   */

  function navigateTo(path, browserWindow) {
    if (browserWindow == null || !isOpenTubeXUrl(browserWindow.webContents.getURL())) {
      return
    }

    const tabManager = TabManager.getForWindow(browserWindow.id)
    browserWindow.webContents.send(IpcChannels.CHANGE_VIEW, tabManager?.activeTabId
      ? { tabId: tabManager.activeTabId, route: path }
      : path)
  }

  /**
   * @param {BrowserWindow | undefined} browserWindow
   * @param {'downloads' | 'profile' | null} view
   * @param {boolean} [toggle]
   */
  function showSettingsWindow(browserWindow, view, toggle = false) {
    if (browserWindow != null && isOpenTubeXUrl(browserWindow.webContents.getURL())) {
      browserWindow.webContents.send(IpcChannels.SHOW_SETTINGS_WINDOW, { view, toggle })
    }
  }

  async function translateTrayAndDock() {
    const t = await getMainTranslator()
    tray.setTranslator(t)
    dockMedia.translate(t)
  }

  // Zoom steps build on each other, so presses in quick succession all count.
  let zoomUpdate = Promise.resolve()

  /**
   * Zooms through the UI Scale setting, so the settings show the zoom and it
   * applies to every window.
   * @param {BrowserWindow | undefined} browserWindow
   * @param {'in' | 'out' | 'reset'} action
   */
  function handleZoom(browserWindow, action) {
    if (
      browserWindow == null ||
      appShortcutBlockedWindows.has(browserWindow) ||
      !isOpenTubeXUrl(browserWindow.webContents.getURL())
    ) {
      return
    }

    zoomUpdate = zoomUpdate.then(async () => {
      const saved = await readSetting('uiScale')
      const currentPercent = typeof saved === 'number' ? saved : settingDefault('uiScale')

      let percent
      switch (action) {
        case 'in':
          percent = Math.min(UI_SCALE.MAX, currentPercent + UI_SCALE.STEP)
          break
        case 'out':
          percent = Math.max(UI_SCALE.MIN, currentPercent - UI_SCALE.STEP)
          break
        default:
          percent = 100
      }

      await updateSettingFromMain('uiScale', percent)
    }).catch((error) => {
      console.error('Failed to update the UI scale', error)
    })
  }

  async function setMenu() {
    const t = await getMainTranslator()
    // The app has no other menu to fall back on, so a failed read uses the default shortcuts.
    const keyboardShortcutsSetting = await readSetting('keyboardShortcuts').catch((error) => {
      console.error('Could not read the keyboard shortcuts for the menu', error)
      return undefined
    })
    const keyboardShortcuts = getConfiguredKeyboardShortcuts(keyboardShortcutsSetting)
    // Without tabs, Close Tab closes the window and Reload Tab reloads the page.
    // Hidden items would still take their shortcuts, so the others are left out.
    const tabsEnabled = TabManager.areTabsEnabled()
    const reloadTabs = (_menuItem, browserWindow) => {
      if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
        const tabManager = TabManager.getForWindow(browserWindow.id)
        if (tabManager) {
          const tabIds = tabManager.selectedTabIds.length > 1
            ? tabManager.selectedTabIds
            : [tabManager.activeTabId]
          for (const tabId of tabIds) {
            tabManager.requestReload(tabId)
          }
        }
      }
    }

    const template = [
      ...process.platform === 'darwin'
        ? [
            {
              label: app.getName(),
              submenu: [
                { role: 'about', label: t('App Menu.About App', { appName: app.getName() }) },
                { type: 'separator' },
                { role: 'services', label: t('App Menu.Services') },
                { type: 'separator' },
                { role: 'hide', label: t('App Menu.Hide App', { appName: app.getName() }) },
                { role: 'hideothers', label: t('App Menu.Hide Others') },
                { role: 'unhide', label: t('App Menu.Show All') },
                { type: 'separator' },
                { role: 'quit', label: t('App Menu.Quit App', { appName: app.getName() }) }
              ]
            }
          ]
        : [],
      {
        label: t('File'),
        submenu: [
          {
            label: t('New Window'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.NEW_WINDOW),
            click: (_menuItem, browserWindow, _event) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              const incognito = browserWindow ? TabManager.getForWindow(browserWindow.id)?.isPresentingIncognito() === true : false
              createWindow({ replaceMainWindow: false, incognito })
            },
            type: 'normal'
          },
          {
            label: t('App Menu.Reopen Closed Window'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.RESTORE_CLOSED_WINDOW),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) return
              reopenClosedWindow()
            }
          },
          { type: 'separator' },
          {
            label: t('Preferences'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.NAVIGATE_TO_SETTINGS),
            click: (_menuItem, browserWindow, _event) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              showSettingsWindow(browserWindow, null, true)
            },
            type: 'normal'
          },
          { type: 'separator' },
          { role: 'quit', label: t('Quit') }
        ]
      },
      {
        label: t('Edit'),
        submenu: [
          { role: 'cut', label: t('Cut') },
          {
            role: 'copy',
            label: t('Copy'),
            accelerator: 'CmdOrCtrl+C',
            selector: 'copy:'
          },
          {
            role: 'paste',
            label: t('Paste'),
            accelerator: 'CmdOrCtrl+V',
            selector: 'paste:'
          },
          { role: 'pasteandmatchstyle', label: t('App Menu.Paste and Match Style') },
          { role: 'delete', label: t('Delete') },
          { role: 'selectall', label: t('Select all') }
        ]
      },
      {
        label: t('App Menu.View'),
        submenu: [
          {
            label: t('Toggle Developer Tools'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.TOGGLE_DEVTOOLS),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              browserWindow?.webContents.toggleDevTools()
            }
          },
          {
            label: t('App Menu.Enter Inspect Element Mode'),
            accelerator: 'CmdOrCtrl+Shift+Alt+C',
            click: (_, window) => {
              // macOS keeps the menu without any window
              if (!window || appShortcutBlockedWindows.has(window)) { return }
              if (window.webContents.isDevToolsOpened()) {
                window.devToolsWebContents.executeJavaScript('DevToolsAPI.enterInspectElementMode()')
              } else {
                window.webContents.once('devtools-opened', () => {
                  window.devToolsWebContents.executeJavaScript('DevToolsAPI.enterInspectElementMode()')
                })
                window.webContents.openDevTools()
              }
            }
          },
          {
            label: t('App Menu.GPU Internals'),
            click() {
              const gpuWindow = new BrowserWindow({
                show: true,
                autoHideMenuBar: true,
                webPreferences: {
                  devTools: false
                }
              })
              gpuWindow.loadURL('chrome://gpu')
            }
          },
          { type: 'separator' },
          {
            label: t('Actual size'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.RESET_ZOOM),
            click: (_menuItem, browserWindow) => handleZoom(browserWindow, 'reset')
          },
          {
            label: t('Zoom in'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.ZOOM_IN),
            click: (_menuItem, browserWindow) => handleZoom(browserWindow, 'in')
          },
          {
            label: t('Zoom out'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.ZOOM_OUT),
            click: (_menuItem, browserWindow) => handleZoom(browserWindow, 'out')
          },
          { type: 'separator' },
          {
            label: t('Toggle fullscreen'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.FULLSCREEN),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              browserWindow?.setFullScreen(!browserWindow.isFullScreen())
            }
          },
          { type: 'separator' },
          {
            label: t('Back'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.HISTORY_BACKWARD),
            click: (_menuItem, browserWindow, _event) => {
              if (browserWindow == null || appShortcutBlockedWindows.has(browserWindow)) { return }

              TabManager.getForWindow(browserWindow.id)?.navigateHistory(-1)
            },
            type: 'normal',
          },
          ...(process.platform === 'darwin'
            ? [
                {
                  label: t('Back'),
                  accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.HISTORY_BACKWARD_ALT_MAC),
                  click: (_menuItem, browserWindow, _event) => {
                    if (browserWindow == null || appShortcutBlockedWindows.has(browserWindow)) { return }

                    TabManager.getForWindow(browserWindow.id)?.navigateHistory(-1)
                  },
                  visible: false,
                },
              ]
            : []),
          {
            label: t('Forward'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.HISTORY_FORWARD),
            click: (_menuItem, browserWindow, _event) => {
              if (browserWindow == null || appShortcutBlockedWindows.has(browserWindow)) { return }

              TabManager.getForWindow(browserWindow.id)?.navigateHistory(1)
            },
            type: 'normal',
          },
          ...(process.platform === 'darwin'
            ? [
                {
                  label: t('Forward'),
                  accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.HISTORY_FORWARD_ALT_MAC),
                  click: (_menuItem, browserWindow, _event) => {
                    if (browserWindow == null || appShortcutBlockedWindows.has(browserWindow)) { return }

                    TabManager.getForWindow(browserWindow.id)?.navigateHistory(1)
                  },
                  visible: false,
                },
              ]
            : []),
        ]
      },
      {
        label: t('App Menu.Navigate'),
        submenu: [
          {
            label: t('Home Page.Home'),
            click: (_menuItem, browserWindow, _event) => {
              navigateTo('/home', browserWindow)
            },
            type: 'normal'
          },
          {
            label: t('Subscriptions.Subscriptions'),
            click: (_menuItem, browserWindow, _event) => {
              navigateTo('/subscriptions', browserWindow)
            },
            type: 'normal'
          },
          {
            label: t('Channels.Channels'),
            click: (_menuItem, browserWindow, _event) => {
              navigateTo('/subscribedchannels', browserWindow)
            },
            type: 'normal'
          },
          (backendFallback || backendPreference === 'local') && {
            label: t('Trending.Trending'),
            click: (_menuItem, browserWindow, _event) => {
              navigateTo('/trending', browserWindow)
            },
            type: 'normal'
          },
          (backendFallback || usesInvidiousApi(backendPreference)) && {
            label: t('Most Popular'),
            click: (_menuItem, browserWindow, _event) => {
              navigateTo('/popular', browserWindow)
            },
            type: 'normal'
          },
          {
            label: t('Playlists'),
            click: (_menuItem, browserWindow, _event) => {
              navigateTo('/userplaylists', browserWindow)
            },
            type: 'normal'
          },
          {
            label: t('Settings.Download Settings.Download Settings'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.NAVIGATE_TO_DOWNLOADS),
            click: (_menuItem, browserWindow, _event) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              showSettingsWindow(browserWindow, 'downloads')
            },
            type: 'normal'
          },
          {
            label: t('History.History'),
            accelerator: getElectronAccelerator(process.platform === 'darwin'
              ? keyboardShortcuts.APP.GENERAL.NAVIGATE_TO_HISTORY_MAC
              : keyboardShortcuts.APP.GENERAL.NAVIGATE_TO_HISTORY),
            click: (_menuItem, browserWindow, _event) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              navigateTo('/history', browserWindow)
            },
            type: 'normal'
          },
          {
            label: t('Profile.Profile Manager'),
            click: (_menuItem, browserWindow, _event) => {
              showSettingsWindow(browserWindow, 'profile')
            },
            type: 'normal'
          },
        ].filter((v) => v !== false),
      },
      {
        label: t('Settings.Theme Settings.Sections.Tabs'),
        submenu: [
          tabsEnabled && {
            label: t('New Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.NEW_TAB),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
                const tabManager = TabManager.getForWindow(browserWindow.id)
                if (tabManager) {
                  tabManager.createTabWithPreference({ makeActive: true }).catch(error => {
                    console.error('Failed to create a new tab from the app menu:', error)
                  })
                }
              }
            }
          },
          tabsEnabled && {
            label: t('New Incognito Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.NEW_INCOGNITO_TAB),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
                TabManager.getForWindow(browserWindow.id)?.createTabWithPreference({ makeActive: true, isIncognito: true }).catch(error => {
                  console.error('Failed to create an incognito tab from the app menu:', error)
                })
              }
            }
          },
          {
            label: t('Close Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.CLOSE_TAB),
            click: async (_menuItem, browserWindow) => {
              if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
                const tabManager = TabManager.getForWindow(browserWindow.id)
                if (tabManager && tabManager.activeTabId) {
                  const tabIds = tabManager.selectedTabIds.length > 1
                    ? [...tabManager.selectedTabIds]
                    : [tabManager.activeTabId]
                  // Confirm before closing the tabs, so canceling or hiding the window keeps them
                  if (await tabManager.closingTabsClosesWindow(tabIds.length)) {
                    if (!await confirmCloseWindow(browserWindow)) return
                  } else if (!await confirmMultipleTabsAction(tabManager, tabIds.length, 'close')) {
                    return
                  }
                  const hasRemainingTabs = await tabManager.closeTabs(tabIds)
                  if (!hasRemainingTabs) {
                    // confirmCloseWindow confirmed the quit if this became the last window
                    if (TabManager.getWindows().length === 1) closeConfirmedWindowIds.add(browserWindow.id)
                    browserWindow.close()
                  }
                } else {
                  browserWindow.close()
                }
              }
            }
          },
          {
            label: t('Context Menu.Reload Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.RELOAD_TAB),
            click: reloadTabs,
          },
          {
            label: t('Context Menu.Reload Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.RELOAD_TAB_ALT),
            click: reloadTabs,
            visible: false,
          },
          tabsEnabled && {
            label: t('Context Menu.Reopen Closed Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.RESTORE_CLOSED_TAB),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
                const tabManager = TabManager.getForWindow(browserWindow.id)
                if (tabManager) {
                  tabManager.restoreClosedTab()
                }
              }
            }
          },
          tabsEnabled && { type: 'separator' },
          tabsEnabled && {
            label: t('App Menu.Next Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.NEXT_TAB),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
                const tabManager = TabManager.getForWindow(browserWindow.id)
                if (tabManager && tabManager.tabs.size > 1) {
                  const tabIds = Array.from(tabManager.tabs.keys())
                  const currentIndex = tabIds.indexOf(tabManager.activeTabId)
                  const nextIndex = (currentIndex + 1) % tabIds.length
                  tabManager.activateTab(tabIds[nextIndex])
                }
              }
            }
          },
          tabsEnabled && {
            label: t('App Menu.Previous Tab'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.PREV_TAB),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && !appShortcutBlockedWindows.has(browserWindow)) {
                const tabManager = TabManager.getForWindow(browserWindow.id)
                if (tabManager && tabManager.tabs.size > 1) {
                  const tabIds = Array.from(tabManager.tabs.keys())
                  const currentIndex = tabIds.indexOf(tabManager.activeTabId)
                  const prevIndex = (currentIndex - 1 + tabIds.length) % tabIds.length
                  tabManager.activateTab(tabIds[prevIndex])
                }
              }
            }
          }
        ].filter((v) => v !== false)
      },
      {
        role: 'window',
        label: t('Window'),
        submenu: [
          {
            label: t('Minimize'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.MINIMIZE_WINDOW),
            click: (_menuItem, browserWindow) => {
              if (browserWindow && appShortcutBlockedWindows.has(browserWindow)) { return }
              browserWindow?.minimize()
            }
          },
          {
            label: t('Close Window Confirmation.Close Window'),
            accelerator: getElectronAccelerator(keyboardShortcuts.APP.GENERAL.CLOSE_WINDOW),
            click: (_menuItem, browserWindow) => browserWindow?.close()
          }
        ]
      },
      ...process.platform === 'darwin'
        ? [
            { role: 'window', label: t('Window') },
            { role: 'help', label: t('App Menu.Help') },
            { role: 'services', label: t('App Menu.Services') }
          ]
        : []
    ]

    const menu = Menu.buildFromTemplate(template)
    Menu.setApplicationMenu(menu)
  }
}
