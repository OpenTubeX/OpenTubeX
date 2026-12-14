import { app } from 'electron'
import path from 'path'
import asyncFs from 'fs/promises'
import { randomUUID } from 'crypto'

import { DEFAULT_SYSTEM_THEMES, IpcChannels } from '../constants'
import {
  CUSTOM_THEMES_DIRECTORY,
  customThemeIdFromValue,
  customThemeValue,
  normalizeCustomTheme,
  normalizeCustomThemes,
} from '../customTheme'
import { resolveSystemTheme, resolveSystemThemeSettings } from '../appearanceSettings'
import * as baseHandlers from '../datastores/handlers/base'
import { createSerialQueue } from './serialQueue'
import { handleTrusted, sendToAppWindows } from './ipc'
import { writeFileAtomic } from './writeFileAtomic'

/**
 * Stores each custom theme as its own JSON file in the profile and registers
 * the IPC handlers that edit them.
 * @param {object} options
 * @param {(settingKey: string, value: unknown, expectedValue?: unknown) => Promise<void>} options.updateSettingFromMain
 * @param {() => Promise<void>} options.refreshThemeSource sets the native theme
 *   source from the base themes the windows show, which can be custom ones
 */
export function setupCustomThemes({ updateSettingFromMain, refreshThemeSource }) {
  const CUSTOM_THEMES_PATH = path.join(app.getPath('userData'), CUSTOM_THEMES_DIRECTORY)
  // A replacement deletes the files it does not list, so it must not interleave with saves.
  const runThemeChange = createSerialQueue()

  function getCustomThemePath(id) {
    if (!/^[\w-]{1,80}$/.test(id)) throw new TypeError('Invalid custom theme ID')
    return path.join(CUSTOM_THEMES_PATH, `${id}.json`)
  }

  async function writeCustomThemeFile(theme) {
    const themePath = getCustomThemePath(theme.id)
    await writeFileAtomic(themePath, `${JSON.stringify(theme, null, 2)}\n`, { temporaryFile: `${themePath}.${randomUUID()}.tmp` })
  }

  async function loadCustomThemes() {
    await asyncFs.mkdir(CUSTOM_THEMES_PATH, { recursive: true })
    const entries = await asyncFs.readdir(CUSTOM_THEMES_PATH, { withFileTypes: true })
    const themes = []
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.isFile() || path.extname(entry.name) !== '.json') continue
      try {
        themes.push(normalizeCustomTheme(
          JSON.parse(await asyncFs.readFile(path.join(CUSTOM_THEMES_PATH, entry.name), 'utf8'))
        ))
      } catch (error) {
        console.error(`Failed to load custom theme ${entry.name}:`, error)
      }
    }
    return themes.sort((left, right) =>
      left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
  }

  async function saveCustomTheme(theme) {
    getCustomThemePath(theme?.id)
    const normalizedTheme = normalizeCustomTheme(theme)
    await asyncFs.mkdir(CUSTOM_THEMES_PATH, { recursive: true })
    await writeCustomThemeFile(normalizedTheme)
    return await loadCustomThemes()
  }

  async function deleteCustomTheme(id) {
    await asyncFs.unlink(getCustomThemePath(id))
    return await loadCustomThemes()
  }

  /** Sorted by ID, so lists compare equal regardless of their order */
  function themesById(themes) {
    return JSON.stringify(normalizeCustomThemes(themes).toSorted((left, right) => left.id.localeCompare(right.id)))
  }

  /**
   * @param {unknown} themes
   * @param {unknown} [expected] the themes the caller merged against. If they changed
   *   meanwhile, nothing is replaced and the result is `null`.
   */
  async function replaceCustomThemes(themes, expected) {
    const normalizedThemes = normalizeCustomThemes(themes)
    if (expected !== undefined && themesById(await loadCustomThemes()) !== themesById(expected)) return null
    const themeIds = new Set()
    for (const theme of normalizedThemes) {
      if (themeIds.has(theme.id)) throw new TypeError(`Duplicate custom theme ID: ${theme.id}`)
      themeIds.add(theme.id)
    }

    await asyncFs.mkdir(CUSTOM_THEMES_PATH, { recursive: true })
    await Promise.all(normalizedThemes.map(writeCustomThemeFile))

    const entries = await asyncFs.readdir(CUSTOM_THEMES_PATH, { withFileTypes: true })
    await Promise.all(entries.map(async entry => {
      if (!entry.isFile() || path.extname(entry.name) !== '.json') return
      const id = path.basename(entry.name, '.json')
      if (!themeIds.has(id)) await asyncFs.unlink(path.join(CUSTOM_THEMES_PATH, entry.name))
    }))

    return await loadCustomThemes()
  }

  async function publishCustomThemes(themes) {
    await refreshThemeSource().catch(error => console.error('Failed to apply the custom theme source', error))
    sendToAppWindows(IpcChannels.CUSTOM_THEME_UPDATED, themes)
  }

  async function getSelectedCustomTheme(value) {
    const id = customThemeIdFromValue(value)
    const themes = await loadCustomThemes()
    return id === null ? themes[0] ?? null : themes.find(theme => theme.id === id) ?? null
  }

  async function repairSystemThemeSettingsFromMain(themes) {
    const [systemLightTheme, systemDarkTheme] = await Promise.all([
      baseHandlers.settings._findOne('systemLightTheme'),
      baseHandlers.settings._findOne('systemDarkTheme')
    ])
    const currentSettings = {
      systemLightTheme: systemLightTheme?.value ?? DEFAULT_SYSTEM_THEMES.light,
      systemDarkTheme: systemDarkTheme?.value ?? DEFAULT_SYSTEM_THEMES.dark,
    }
    const resolvedSettings = resolveSystemThemeSettings(currentSettings, themes)

    await Promise.all(Object.entries(resolvedSettings).map(([key, value]) => (
      value === currentSettings[key] ? null : updateSettingFromMain(key, value, currentSettings[key])
    )))
  }

  handleTrusted(IpcChannels.CUSTOM_THEME_LOAD, () => loadCustomThemes())

  handleTrusted(IpcChannels.CUSTOM_THEME_SAVE, async (_event, theme) => {
    return runThemeChange(async () => {
      const themes = await saveCustomTheme(theme)
      await repairSystemThemeSettingsFromMain(themes)
      await publishCustomThemes(themes)
      return themes
    })
  })

  handleTrusted(IpcChannels.CUSTOM_THEME_REPLACE, async (_event, themes, expected) => {
    return runThemeChange(async () => {
      const normalizedThemes = await replaceCustomThemes(themes, expected)
      if (normalizedThemes === null) return null
      await repairSystemThemeSettingsFromMain(normalizedThemes)
      await publishCustomThemes(normalizedThemes)
      return normalizedThemes
    })
  })

  handleTrusted(IpcChannels.CUSTOM_THEME_DELETE, async (_event, themeId) => {
    return runThemeChange(async () => {
      const deletedTheme = (await loadCustomThemes()).find(({ id }) => id === themeId)
      const themes = await deleteCustomTheme(themeId)
      if (deletedTheme) {
        const deletedThemeValue = customThemeValue(themeId)
        const [baseTheme, systemLightTheme, systemDarkTheme] = await Promise.all([
          baseHandlers.settings._findOne('baseTheme'),
          baseHandlers.settings._findOne('systemLightTheme'),
          baseHandlers.settings._findOne('systemDarkTheme')
        ])
        if (systemLightTheme?.value === deletedThemeValue) {
          await updateSettingFromMain(
            'systemLightTheme',
            resolveSystemTheme(deletedTheme.basedOn, 'light'),
            deletedThemeValue
          )
        }
        if (systemDarkTheme?.value === deletedThemeValue) {
          await updateSettingFromMain(
            'systemDarkTheme',
            resolveSystemTheme(deletedTheme.basedOn, 'dark'),
            deletedThemeValue
          )
        }
        if (baseTheme?.value === deletedThemeValue) {
          await updateSettingFromMain('mainColor', deletedTheme.mainColor)
          await updateSettingFromMain('secColor', deletedTheme.secondaryColor)
          await updateSettingFromMain('baseTheme', deletedTheme.basedOn)
        }
      }
      await repairSystemThemeSettingsFromMain(themes)
      await publishCustomThemes(themes)
      return themes
    })
  })

  return { loadCustomThemes, getSelectedCustomTheme }
}
