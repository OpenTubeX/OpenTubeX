// @ts-check
import { randomUUID } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'

import { createSerialQueue } from '../serialQueue.js'
import { getSubtitleSuffix, isHiddenFileName, isLocalMediaFileName, isLocalSubtitleFileName } from '../localFiles.js'
import { walkFolder } from './folderFiles.js'
import { readJsonState } from './readJsonState.js'
import { writeFileAtomic } from './writeFileAtomic.js'

/** Enough for the recent files and some opened folders */
const MAX_SAVED_FILES = 1000
/** A folder such as a whole disk opens the first of its files only */
const MAX_FOLDER_FILES = 1000
const MAX_SUBTITLES = 50

/**
 * @typedef {object} LocalFile
 * @property {string} id
 * @property {string} name
 * @property {number} size
 * @property {string} folder where in the opened folder it is, such as `/Season 1/`, to sort by
 * @property {boolean} [blocked] whether the sandbox hides it, so that it can't open
 */

/**
 * The files the user opened, by the random IDs that the renderer names them
 * with. Only those opened outside incognito tabs, with the history on, are
 * saved, so that restored tabs, the queue and the recent files find them.
 * @param {string} file where to save them
 * @param {boolean} [sandboxed] whether files that the app has no access to look like missing ones
 */
export function createLocalFileRegistry(file, sandboxed = false) {
  /** @type {Map<string, string>} the paths by ID */
  const paths = new Map()
  /** @type {Map<string, string>} the IDs by path */
  const ids = new Map()
  /** @type {Set<string>} the IDs that are saved, the latest last */
  let saved = new Set()

  const loaded = readJsonState(file, 'list of local files', Array.isArray).then(files => {
    for (const { id, path } of /** @type {{ id: string, path: string }[]} */ (files ?? [])) {
      paths.set(id, path)
      ids.set(path, id)
      saved.add(id)
    }
  }).catch(error => {
    // Error messages name paths, which logs must not
    console.error('Could not read the saved list of local files', error.code)
  })

  const enqueue = createSerialQueue()
  const save = () => enqueue(() => writeFileAtomic(file, JSON.stringify([...saved].map(id => ({ id, path: paths.get(id) })))))

  /** @param {string} path @param {string} [folder] @returns {Promise<LocalFile | null>} */
  async function register(path, folder = '') {
    const stats = await stat(path).catch(() => null)
    if (!stats?.isFile()) return null
    let id = ids.get(path)
    if (id === undefined) {
      id = randomUUID()
      ids.set(path, id)
      paths.set(id, path)
    }
    return { id, name: basename(path), size: stats.size, folder }
  }

  return {
    /**
     * @param {string[]} openedPaths files, and folders to open the media files of
     * @returns {Promise<LocalFile[]>} in no order, only media and the subtitles that were opened with it, and what the sandbox blocks
     */
    async add(openedPaths) {
      await loaded
      const files = []
      for (const openedPath of openedPaths) {
        const path = resolve(openedPath)
        const stats = await stat(path).catch(() => null)
        if (stats === null && sandboxed) {
          files.push({ id: '', name: basename(path), size: 0, folder: '', blocked: true })
        } else if (stats?.isDirectory()) {
          let count = 0
          try {
            for await (const entry of walkFolder(path, isHiddenFileName)) {
              if (!isLocalMediaFileName(entry.name)) continue
              files.push(await register(entry.path, entry.path.slice(path.length, -entry.name.length).replaceAll(sep, '/')))
              if (++count === MAX_FOLDER_FILES) break
            }
          } catch (error) {
            // The other files still open
            console.error('Could not read an opened folder', error.code)
          }
        } else if (isLocalMediaFileName(path) || isLocalSubtitleFileName(path)) {
          files.push(await register(path))
        }
      }
      return files.filter(file => file !== null)
    },
    /**
     * @param {unknown} id
     * @returns {Promise<string | null>} null for a file that isn't known or is gone
     */
    async getPath(id) {
      await loaded
      const path = typeof id === 'string' ? paths.get(id) : undefined
      return path !== undefined && (await stat(path).catch(() => null))?.isFile() ? path : null
    },
    /** @param {unknown} id @returns {Promise<LocalFile & { subtitles: LocalFile[] } | null>} with the subtitle files beside it */
    async get(id) {
      const path = await this.getPath(id)
      const file = path === null ? null : await register(path)
      if (path === null || file === null) return null
      const folder = dirname(path)
      const names = await readdir(folder).catch(() => [])
      const subtitles = await Promise.all(names.filter(name => getSubtitleSuffix(file.name, name) !== null)
        .slice(0, MAX_SUBTITLES).map(name => register(join(folder, name))))
      return { ...file, subtitles: subtitles.filter(subtitle => subtitle !== null) }
    },
    /**
     * @param {unknown} remembered the IDs of files to find again after a restart
     * @param {unknown} [kept] those of other files that must not make room for them, such as queued ones
     */
    async remember(remembered, kept) {
      await loaded
      const known = Array.isArray(remembered) ? remembered.filter(id => paths.has(id)) : []
      if (known.length === 0) return
      for (const id of known) {
        saved.delete(id)
        saved.add(id)
      }
      const needed = new Set([...known, ...(Array.isArray(kept) ? kept : [])])
      for (const id of saved) {
        if (saved.size <= MAX_SAVED_FILES) break
        if (!needed.has(id)) saved.delete(id)
      }
      await save()
    },
    /**
     * Forgets the other files, which open tabs can still play until the app closes.
     * @param {unknown} kept
     */
    async keepOnly(kept) {
      await loaded
      const keptIds = new Set(Array.isArray(kept) ? kept : [])
      saved = new Set([...saved].filter(id => keptIds.has(id)))
      await save()
    },
  }
}
