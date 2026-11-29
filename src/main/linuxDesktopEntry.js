// @ts-check
import { access, readFile, realpath, rm, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import { writeFileAtomic } from './writeFileAtomic.js'

const MAIN_GROUP = '[Desktop Entry]'
const MARKER = 'X-OpenTubeX-Icon-Override=true'

/**
 * @param {string} entry
 * @returns {string | null} the program the entry's Exec key starts
 */
export function getDesktopEntryProgram(entry) {
  let group = ''
  for (const line of entry.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) group = trimmed
    if (group !== MAIN_GROUP || !/^Exec\s*=/.test(trimmed)) continue
    const value = trimmed.slice(trimmed.indexOf('=') + 1).trim()
    if (!value.startsWith('"')) return value.split(/\s+/)[0] || null
    const match = /^"((?:[^"\\]|\\.)*)"/.exec(value)
    return match && match[1].replaceAll(/\\(.)/g, '$1')
  }
  return null
}

/**
 * Copies a desktop entry with another icon. TryExec hides the copy once the
 * program it starts is uninstalled.
 * @param {string} entry
 * @param {string} iconPath
 * @param {string} program
 */
export function createDesktopEntryOverride(entry, iconPath, program) {
  const lines = []
  let group = ''
  for (const line of entry.replaceAll('\r\n', '\n').split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) {
      group = trimmed
      lines.push(line)
      if (group === MAIN_GROUP) lines.push(MARKER, `Icon=${iconPath}`, `TryExec=${program}`)
      continue
    }
    if (group === MAIN_GROUP && /^(Icon|TryExec)(\[[^\]]*\])?\s*=/.test(trimmed)) continue
    lines.push(line)
  }
  return lines.join('\n')
}

/**
 * @param {string} file
 */
async function exists(file) {
  return access(file).then(() => true, () => false)
}

/**
 * @param {string} program
 * @param {NodeJS.ProcessEnv} environment
 * @returns {Promise<string | null>}
 */
async function resolveProgram(program, environment) {
  const candidates = program.includes('/')
    ? [program]
    : (environment.PATH ?? '').split(':').filter(Boolean).map(directory => path.join(directory, program))
  for (const candidate of candidates) {
    if (await exists(candidate)) return realpath(candidate).catch(() => null)
  }
  return null
}

/**
 * Desktop environments show the icon of the desktop entry that matches a
 * window's app ID, and Wayland offers apps no other way to change it. An entry
 * in the user's data directory replaces the installed one with the same name,
 * so this keeps a copy of the installed entry there with the selected icon.
 * Only entries that start this executable are copied, which leaves AppImage,
 * Flatpak and development builds, and other installations, alone, and a copy
 * that starts another existing executable belongs to another installation. A
 * copy without the marker belongs to the user. Neither is ever touched.
 *
 * @param {{ desktopName: string, executablePath: string, environment?: NodeJS.ProcessEnv }} options
 */
export function createLinuxDesktopEntry({ desktopName, executablePath, environment = process.env }) {
  const dataHome = environment.XDG_DATA_HOME || path.join(homedir(), '.local', 'share')
  const dataDirectories = (environment.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean)
  const target = path.join(dataHome, 'applications', desktopName)

  /** @param {string} executable */
  async function findInstalledEntry(executable) {
    for (const directory of dataDirectories) {
      const entry = await readFile(path.join(directory, 'applications', desktopName), 'utf8').catch(() => null)
      if (entry === null) continue
      const program = getDesktopEntryProgram(entry)
      const resolved = program === null ? null : await resolveProgram(program, environment)
      // The first entry found is the one desktop environments use.
      return resolved === executable && program !== null ? { entry, program } : null
    }
    return null
  }

  /**
   * @param {string | null} iconPath the icon to show, or null for the installed entry's
   */
  async function apply(iconPath) {
    const current = await readFile(target, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    // Leave the user's own entry alone, such as one from a menu editor.
    if (current !== null && !current.split('\n').some(line => line.trim() === MARKER)) return
    const executable = await realpath(executablePath).catch(() => null)
    if (executable === null) return
    if (current !== null) {
      // Leave another installation's copy alone, such as the installed app's
      // while a development build runs. A copy whose program is gone is stale.
      const program = getDesktopEntryProgram(current)
      const owner = program === null ? null : await resolveProgram(program, environment)
      if (owner !== null && owner !== executable) return
    }
    const installed = iconPath === null ? null : await findInstalledEntry(executable)
    if (iconPath === null || installed === null) {
      if (current !== null) await rm(target, { force: true })
      return
    }
    const override = createDesktopEntryOverride(installed.entry, iconPath, installed.program)
    if (override !== current) {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFileAtomic(target, override)
    }
  }

  return { apply }
}
