import { dialog, ipcMain } from 'electron'

import { IpcChannels, MULTIPLE_TABS_CONFIRM_THRESHOLD } from '../constants'
import * as baseHandlers from '../datastores/handlers/base'
import { getMainTranslator } from './mainTranslator'
import { isOpenTubeXUrl } from './utils'

const DEFAULT_CONFIRM_CLOSE_APP = true
const DEFAULT_CONFIRM_CLOSE_WINDOW_WITH_MULTIPLE_TABS = true
const DEFAULT_CONFIRM_QUIT_WITH_RUNNING_DOWNLOADS = true
const MULTIPLE_TABS_CONFIRMATION_SETTING_KEYS = {
  close: 'confirmCloseMultipleTabs',
  load: 'confirmLoadMultipleTabs',
  unload: 'confirmUnloadMultipleTabs'
}

async function getConfirmCloseApp() {
  try {
    const value = (await baseHandlers.settings._findOne('confirmCloseApp'))?.value
    return typeof value === 'boolean' ? value : DEFAULT_CONFIRM_CLOSE_APP
  } catch (error) {
    console.error('Failed to load close confirmation preference:', error)
    return DEFAULT_CONFIRM_CLOSE_APP
  }
}

async function getConfirmQuitWithRunningDownloads() {
  try {
    const value = (await baseHandlers.settings._findOne('confirmQuitWithRunningDownloads'))?.value
    return typeof value === 'boolean' ? value : DEFAULT_CONFIRM_QUIT_WITH_RUNNING_DOWNLOADS
  } catch (error) {
    console.error('Failed to load running downloads quit confirmation preference:', error)
    return DEFAULT_CONFIRM_QUIT_WITH_RUNNING_DOWNLOADS
  }
}

async function getConfirmCloseWindowWithMultipleTabs() {
  try {
    const value = (await baseHandlers.settings._findOne('confirmCloseWindowWithMultipleTabs'))?.value
    return typeof value === 'boolean' ? value : DEFAULT_CONFIRM_CLOSE_WINDOW_WITH_MULTIPLE_TABS
  } catch (error) {
    console.error('Failed to load window close confirmation preference:', error)
    return DEFAULT_CONFIRM_CLOSE_WINDOW_WITH_MULTIPLE_TABS
  }
}

/**
 * @param {'close' | 'load' | 'unload'} action
 * @param {Record<string, unknown> | null | undefined} profileSettings the own
 *   settings of the window's active profile, which replace the saved ones
 * @returns {Promise<boolean>}
 */
async function getConfirmMultipleTabsAction(action, profileSettings) {
  const settingKey = MULTIPLE_TABS_CONFIRMATION_SETTING_KEYS[action]
  try {
    const value = profileSettings && Object.hasOwn(profileSettings, settingKey)
      ? profileSettings[settingKey]
      : (await baseHandlers.settings._findOne(settingKey))?.value
    return typeof value === 'boolean' ? value : true
  } catch (error) {
    console.error(`Failed to load ${action} tabs confirmation preference:`, error)
    return true
  }
}

/**
 * Native quit and window close prompts, and the renderer prompt for bulk tab
 * actions. Each prompt is shown once while it is open.
 * @param {object} options
 * @param {() => boolean} options.isQuitting
 * @param {() => boolean} options.isQuitConfirmed
 * @param {() => void} options.confirmQuit Skips later quit prompts.
 * @param {(browserWindow: import('electron').BrowserWindow | null | undefined) => void} options.hideWindowToTray
 * @param {(settingKey: string, value: unknown) => Promise<void>} options.updateSettingFromMain
 * @param {() => number} options.getRunningDownloadCount Downloads that quitting would restart.
 */
export function createConfirmations({ isQuitting, isQuitConfirmed, confirmQuit, hideWindowToTray, updateSettingFromMain, getRunningDownloadCount }) {
  let quitPromptInProgress = null
  const windowClosePromptsInProgress = new Map()
  let multipleTabsActionRequestCount = 0

  /**
   * @param {import('electron').BrowserWindow | null | undefined} browserWindow
   * @param {boolean} [allowHideWindow]
   * @param {boolean} [hideWithoutPrompt] Hide the window instead of quitting when the user skips the prompt.
   * @returns {Promise<boolean>}
   */
  async function confirmCloseApp(browserWindow, allowHideWindow = false, hideWithoutPrompt = false) {
    if (isQuitting() || isQuitConfirmed()) {
      return true
    }

    if (quitPromptInProgress) {
      return quitPromptInProgress
    }

    const confirmClose = await getConfirmCloseApp()
    // Hiding the window keeps downloads running, so only quitting warns about them.
    if (!confirmClose && hideWithoutPrompt) {
      hideWindowToTray(browserWindow)
      return false
    }

    const runningDownloadCount = getRunningDownloadCount()
    const confirmDownloads = runningDownloadCount > 0 && await getConfirmQuitWithRunningDownloads()
    if (!confirmClose && !confirmDownloads) return true

    // Another close may have started the prompt while the settings loaded.
    if (quitPromptInProgress) {
      return quitPromptInProgress
    }

    quitPromptInProgress = (async () => {
      const t = await getMainTranslator()
      const detail = [
        confirmDownloads && t('Close Confirmation.Running Downloads Warning'),
        allowHideWindow && t('Close Confirmation.Background Sync Warning'),
        t('Confirmations.Settings Hint')
      ].filter(Boolean).join('\n\n')
      const buttons = allowHideWindow
        ? [
            t('Close Confirmation.Quit'),
            t('Close Confirmation.Hide Window'),
            t('Cancel'),
            t('Close Confirmation.Never Ask Again')
          ]
        : [
            t('Close Confirmation.Quit'),
            t('Cancel'),
            t('Close Confirmation.Never Ask Again')
          ]
      const { response } = await dialog.showMessageBox(browserWindow ?? undefined, {
        type: 'question',
        title: t('Close Confirmation.Title'),
        message: confirmDownloads
          ? t('Close Confirmation.Running Downloads Message', { count: runningDownloadCount }, runningDownloadCount)
          : t('Close Confirmation.Message'),
        detail,
        buttons,
        defaultId: 1,
        cancelId: allowHideWindow ? 2 : 1,
        noLink: true
      })

      if (allowHideWindow && response === 1) {
        hideWindowToTray(browserWindow)
        return false
      }

      if (response === (allowHideWindow ? 3 : 2)) {
        // Stop asking for every reason this prompt appeared.
        const settingKeys = [
          confirmClose && 'confirmCloseApp',
          confirmDownloads && 'confirmQuitWithRunningDownloads'
        ].filter(key => typeof key === 'string')
        for (const settingKey of settingKeys) {
          try {
            await updateSettingFromMain(settingKey, false)
          } catch (error) {
            console.error(`Failed to disable the ${settingKey} confirmation:`, error)
          }
        }
        if (hideWithoutPrompt) {
          hideWindowToTray(browserWindow)
          return false
        }
        confirmQuit()
        return true
      }

      if (response === 0) {
        confirmQuit()
        return true
      }

      return false
    })().finally(() => {
      quitPromptInProgress = null
    })

    return quitPromptInProgress
  }

  /**
   * Restarting stops running downloads like quitting does. The setting that
   * asked for the restart is already saved, so cancelling only postpones it.
   * The caller asks once per restart request.
   * @param {import('electron').BrowserWindow | null | undefined} browserWindow
   * @returns {Promise<boolean>}
   */
  async function confirmRestartWithRunningDownloads(browserWindow) {
    if (isQuitting() || isQuitConfirmed()) return true

    const runningDownloadCount = getRunningDownloadCount()
    if (runningDownloadCount === 0 || !await getConfirmQuitWithRunningDownloads()) return true

    const t = await getMainTranslator()
    const { response } = await dialog.showMessageBox(browserWindow ?? undefined, {
      type: 'question',
      title: t('Restart Confirmation.Title'),
      message: t('Restart Confirmation.Message', { count: runningDownloadCount }, runningDownloadCount),
      detail: [
        t('Close Confirmation.Running Downloads Warning'),
        t('Restart Confirmation.Restart Later Hint'),
        t('Confirmations.Settings Hint')
      ].join('\n\n'),
      buttons: [
        t('Yes, Restart'),
        t('Cancel'),
        t('Confirmations.Never Ask Again')
      ],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })

    if (response === 2) {
      try {
        await updateSettingFromMain('confirmQuitWithRunningDownloads', false)
      } catch (error) {
        console.error('Failed to disable the running downloads quit confirmation:', error)
      }
      return true
    }

    return response === 0
  }

  /**
   * @param {import('electron').BrowserWindow} browserWindow
   * @param {number} count
   * @returns {Promise<boolean>}
   */
  async function confirmCloseWindowWithMultipleTabs(browserWindow, count) {
    if (isQuitting() || !await getConfirmCloseWindowWithMultipleTabs()) {
      return true
    }

    const existingPrompt = windowClosePromptsInProgress.get(browserWindow.id)
    if (existingPrompt) return existingPrompt

    const prompt = (async () => {
      const t = await getMainTranslator()
      const { response } = await dialog.showMessageBox(browserWindow, {
        type: 'question',
        title: t('Close Window Confirmation.Title'),
        message: t('Close Window Confirmation.Message', { count }, count),
        detail: t('Confirmations.Settings Hint'),
        buttons: [
          t('Close Window Confirmation.Close Window'),
          t('Cancel'),
          t('Confirmations.Never Ask Again')
        ],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      })

      if (response === 2) {
        try {
          await updateSettingFromMain('confirmCloseWindowWithMultipleTabs', false)
        } catch (error) {
          console.error('Failed to disable the multi-tab window close confirmation:', error)
        }
        return true
      }

      return response === 0
    })().finally(() => {
      windowClosePromptsInProgress.delete(browserWindow.id)
    })

    windowClosePromptsInProgress.set(browserWindow.id, prompt)
    return prompt
  }

  /**
   * Ask the renderer to confirm a bulk tab action.
   * @param {import('./tabs/TabManager').TabManager | null | undefined} manager
   * @param {number} count the number of tabs affected
   * @param {'close' | 'load' | 'unload'} action
   * @returns {Promise<boolean>}
   */
  async function confirmMultipleTabsAction(manager, count, action) {
    if (count < MULTIPLE_TABS_CONFIRM_THRESHOLD || !await getConfirmMultipleTabsAction(action, manager?.profileSettings)) {
      return true
    }

    const browserWindow = manager?.browserWindow
    if (!browserWindow || browserWindow.isDestroyed()) {
      return true
    }

    const requestId = `${action}-multiple-tabs-${++multipleTabsActionRequestCount}`
    return new Promise(resolve => {
      /**
       * @param {import('electron').IpcMainEvent} event
       * @param {{ requestId?: string, confirmed?: boolean }} response
       */
      const listener = (event, response) => {
        // Request IDs are sequential, so only the window that was asked may answer
        if (event.sender !== browserWindow.webContents || response?.requestId !== requestId) return

        finish(response.confirmed === true)
      }

      const handleWindowClosed = () => finish(false)
      const webContents = browserWindow.webContents
      // A crashed or reloaded renderer loses the prompt and never answers.
      const handleRendererGone = () => finish(false)
      /** @type {(event: unknown, url: string, isInPlace: boolean, isMainFrame: boolean) => void} */
      const handleNavigation = (_event, url, isInPlace, isMainFrame) => {
        // Other documents are blocked and keep the current renderer.
        if (isMainFrame && !isInPlace && isOpenTubeXUrl(url)) finish(false)
      }

      /**
       * @param {boolean} confirmed
       */
      function finish(confirmed) {
        ipcMain.removeListener(IpcChannels.TABS_CONFIRM_MULTIPLE_ACTION_RESPONSE, listener)
        browserWindow.removeListener('closed', handleWindowClosed)
        webContents.removeListener('render-process-gone', handleRendererGone)
        webContents.removeListener('did-start-navigation', handleNavigation)
        resolve(confirmed)
      }

      ipcMain.on(IpcChannels.TABS_CONFIRM_MULTIPLE_ACTION_RESPONSE, listener)
      browserWindow.once('closed', handleWindowClosed)
      webContents.once('render-process-gone', handleRendererGone)
      webContents.on('did-start-navigation', handleNavigation)
      manager.bridge.send(IpcChannels.TABS_CONFIRM_MULTIPLE_ACTION, { requestId, count, action })
    })
  }

  return { confirmCloseApp, confirmCloseWindowWithMultipleTabs, confirmMultipleTabsAction, confirmRestartWithRunningDownloads }
}
