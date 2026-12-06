// @ts-check
import { access, lstat, readFile, realpath, rm, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import { writeFileAtomic } from './writeFileAtomic.js'

const MAIN_GROUP = '[Desktop Entry]'
// Names the executable whose copy it is, since PATH can resolve Exec to
// another installation's program.
const MARKER_KEY = 'X-OpenTubeX-Icon-Override'

/**
 * @param {string} entry
 * @returns {string | null} the executable that made the copy, or null for an entry it did not make
 */
function getOverrideOwner(entry) {
  for (const line of entry.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith(`${MARKER_KEY}=`)) return trimmed.slice(MARKER_KEY.length + 1)
  }
  return null
}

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
 * @param {string} owner the executable making the copy
 */
export function createDesktopEntryOverride(entry, iconPath, program, owner) {
  const lines = []
  let group = ''
  for (const line of entry.replaceAll('\r\n', '\n').split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) {
      group = trimmed
      lines.push(line)
      if (group === MAIN_GROUP) lines.push(`${MARKER_KEY}=${owner}`, `Icon=${iconPath}`, `TryExec=${program}`)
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
 * Distribution packages that use a shared Electron start the app with a
 * script, such as `exec electron45 /usr/lib/app/app.asar "$@"`.
 * @param {string} file
 * @param {string} appPath
 */
async function isLauncherScript(file, appPath) {
  const content = await readFile(file).catch(() => null)
  if (content === null || content.length > 64 * 1024 || content.subarray(0, 2).toString() !== '#!') return false
  return content.toString('utf8').includes(appPath)
}

/**
 * Desktop environments show the icon of the desktop entry that matches a
 * window's app ID, and Wayland offers apps no other way to change it. An entry
 * in the user's data directory replaces the installed one with the same name,
 * so this keeps a copy of the installed entry there with the selected icon.
 * Only entries that start this executable, or a launcher script that starts
 * this app with it, are copied, which leaves AppImage,
 * Flatpak and development builds, and other installations, alone, and a copy
 * that starts another existing executable belongs to another installation. A
 * copy without the marker belongs to the user. Neither is ever touched.
 *
 * @param {{ desktopName: string, executablePath: string, appPath?: string, environment?: NodeJS.ProcessEnv }} options
 */
export function createLinuxDesktopEntry({ desktopName, executablePath, appPath, environment = process.env }) {
  const dataHome = environment.XDG_DATA_HOME || path.join(homedir(), '.local', 'share')
  const dataDirectories = (environment.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean)
  const target = path.join(dataHome, 'applications', desktopName)

  /** @param {string} executable */
  async function findInstalledEntry(executable) {
    for (const directory of dataDirectories) {
      // Stop on other errors, which would otherwise remove the copy.
      const entry = await readFile(path.join(directory, 'applications', desktopName), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (entry === null) continue
      const program = getDesktopEntryProgram(entry)
      const resolved = program === null ? null : await resolveProgram(program, environment)
      const launchesApp = resolved !== null &&
        (resolved === executable || (appPath !== undefined && await isLauncherScript(resolved, appPath)))
      // The first entry found is the one desktop environments use.
      return launchesApp && program !== null ? { entry, program } : null
    }
    return null
  }

  /**
   * @returns {Promise<{ current: string | null, executable: string } | null>}
   *   null when the copy belongs to the user or another installation
   */
  async function getOwnState() {
    const current = await readFile(target, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    // A symlink to a missing file is the user's too.
    if (current === null && await lstat(target).then(() => true, () => false)) return null
    const owner = current === null ? null : getOverrideOwner(current)
    // Leave the user's own entry alone, such as one from a menu editor.
    if (current !== null && owner === null) return null
    const executable = await realpath(executablePath).catch(() => null)
    if (executable === null) return null
    // Leave another installation's copy alone, such as the installed app's
    // while a development build runs. A copy whose executable is gone is stale.
    if (owner !== null && owner !== executable && await exists(owner)) return null
    return { current, executable }
  }

  /**
   * @param {string | null} iconPath the icon to show, or null for the installed entry's
   */
  async function apply(iconPath) {
    const state = await getOwnState()
    if (state === null) return
    const { current, executable } = state
    const installed = iconPath === null ? null : await findInstalledEntry(executable)
    if (iconPath === null || installed === null) {
      if (current !== null) await rm(target, { force: true })
      return
    }
    const override = createDesktopEntryOverride(installed.entry, iconPath, installed.program, executable)
    if (override !== current) {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFileAtomic(target, override)
    }
  }

  /**
   * @returns {Promise<boolean>} whether apply can change the icon app menus and taskbars show
   */
  async function isAvailable() {
    const state = await getOwnState().catch(() => null)
    return state !== null && await findInstalledEntry(state.executable).then(installed => installed !== null, () => false)
  }

  return { apply, isAvailable }
}
