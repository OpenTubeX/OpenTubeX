// @ts-check
import { readJsonState } from '../readJsonState.js'
import { createSerialQueue } from '../../serialQueue.js'
import { writeFileAtomic } from '../writeFileAtomic.js'

const MAX_CLOSED_WINDOWS = 10

/**
 * @param {unknown} value
 * @returns {value is { tabs: Array<{ url: string }> }}
 */
function isClosedWindowSession(value) {
  if (value === null || typeof value !== 'object') return false
  const { tabs } = /** @type {{ tabs?: unknown }} */ (value)
  return Array.isArray(tabs) && tabs.length > 0 &&
    tabs.every(tab => tab !== null && typeof tab === 'object' && typeof tab.url === 'string')
}

/**
 * The most recently closed windows, newest last. Closing one of several
 * windows forgets its tab session, so they are kept in a file to reopen
 * windows closed before the app quit after it starts again.
 */
export class ClosedWindowHistory {
  /** @type {any[]} */
  sessions = []
  enqueueRestore = createSerialQueue()
  enqueueWrite = createSerialQueue()

  /** @param {string} [file] keeps the history in memory only when omitted */
  constructor(file) {
    this.file = file
    /** Whether the saved history was read, so saving cannot replace a file that failed to read */
    this.loaded = file == null
      ? Promise.resolve(false)
      : readJsonState(file, 'closed windows', Array.isArray).then(saved => {
          const savedSessions = Array.isArray(saved) ? saved.filter(isClosedWindowSession) : []
          // Windows closed while the file loaded are newer than the saved ones.
          this.sessions = [...savedSessions, ...this.sessions].slice(-MAX_CLOSED_WINDOWS)
          return true
        }, error => {
          console.error('Failed to read the closed windows', error)
          return false
        })
  }

  /** @param {{ tabs: any[] }} session */
  remember(session) {
    if (session.tabs.length === 0) return
    const snapshot = structuredClone(session)
    // Closing a window removes its cached images from disk.
    for (const tab of snapshot.tabs) {
      delete tab.previewFileName
      delete tab.previewCapturedAt
      delete tab.previewFilter
      delete tab.avatarFileName
    }
    this.sessions.push(snapshot)
    if (this.sessions.length > MAX_CLOSED_WINDOWS) this.sessions.shift()
    this._save()
  }

  /** @param {(session: any) => Promise<unknown>} createWindow */
  restore(createWindow) {
    return this.enqueueRestore(async () => {
      await this.loaded
      const session = this.sessions.at(-1)
      if (!session) return
      await createWindow(session)
      // Keep failed entries in place even if another window closes while the
      // restore is running. Successful restores consume only their own entry.
      const index = this.sessions.indexOf(session)
      if (index !== -1) {
        this.sessions.splice(index, 1)
        this._save()
      }
    })
  }

  /**
   * Resolves once every change so far is saved, including the removal of
   * windows that are reopening, so quitting meanwhile cannot leave them in
   * the history to reopen a second time.
   */
  async settled() {
    await this.enqueueRestore(() => {})
    await this.enqueueWrite(() => {})
  }

  _save() {
    const { file } = this
    if (file == null) return
    this.enqueueWrite(async () => {
      if (!await this.loaded) return
      await writeFileAtomic(file, JSON.stringify(this.sessions))
    }).catch(error => console.error('Failed to save the closed windows', error))
  }
}
