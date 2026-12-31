// @ts-check
import { app, shell } from 'electron'
import asyncFs from 'node:fs/promises'
import path from 'node:path'
import packageDetails from '../../package.json'
import { isPortableBuild } from './applicationDataPaths.js'

// The installer gives its shortcuts the `appId` from ebuilder.config.mjs.
const APP_ID = `io.opentubex.${packageDetails.name}`
// Electron's ID for apps that set none, which older versions gave to windows,
// and so to the shortcuts that Windows and Electron created from them.
const ELECTRON_APP_ID = `electron.app.${packageDetails.productName}`

function getMicrosoftDirectory() {
  return path.join(process.env.APPDATA ?? app.getPath('appData'), 'Microsoft')
}

export function getPinnedShortcutsDirectory() {
  return path.join(getMicrosoftDirectory(), 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar')
}

export function getStartMenuDirectory() {
  return path.join(getMicrosoftDirectory(), 'Windows', 'Start Menu', 'Programs')
}

/**
 * @param {string} file
 * @returns {string}
 */
export function normalizeWindowsPath(file) {
  const expanded = file.replaceAll(/%([^%]+)%/g, (match, name) => process.env[name] ?? match)
  return path.win32.resolve(expanded).toLowerCase()
}

/** @param {string} directory */
async function listShortcuts(directory) {
  const names = await asyncFs.readdir(directory, { recursive: true }).catch(() => [])
  return names.filter(name => name.toLowerCase().endsWith('.lnk')).map(name => path.join(directory, name))
}

async function updateShortcutAppIds() {
  const target = normalizeWindowsPath(process.execPath)
  const files = [
    ...await listShortcuts(getPinnedShortcutsDirectory()),
    // Reading a shortcut blocks the app, and the Start menu can hold hundreds.
    ...(await listShortcuts(getStartMenuDirectory())).filter(file => path.basename(file).startsWith(packageDetails.productName))
  ]
  for (const file of files) {
    try {
      const details = shell.readShortcutLink(file)
      if (details.appUserModelId !== ELECTRON_APP_ID || normalizeWindowsPath(details.target) !== target) continue
      if (!shell.writeShortcutLink(file, 'update', { target: details.target, appUserModelId: APP_ID })) {
        throw new Error('Windows rejected the change')
      }
    } catch (error) {
      console.error(`Unable to update the app ID of ${file}`, error)
    }
  }
}

/**
 * Gives the installed app the ID of the installer's shortcuts. With another ID,
 * Windows lists the Start menu shortcut that Electron creates for notifications
 * as a second app. Call this before anything uses the ID, such as the jump list.
 */
export function setupWindowsAppId() {
  if (process.platform !== 'win32' || !app.isPackaged || isPortableBuild()) return

  app.setAppUserModelId(APP_ID)
  app.whenReady().then(updateShortcutAppIds)
}
