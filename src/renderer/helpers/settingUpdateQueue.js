/**
 * Runs setting writes in order while dropping queued values that have already
 * been superseded. The callback can check whether an in-flight write is still
 * current before committing its result.
 */
export function createSettingUpdateQueue() {
  const latestUpdates = new Map()
  const pendingUpdates = new Map()

  return (settingId, update) => {
    const token = {}
    latestUpdates.set(settingId, token)

    const previousUpdate = pendingUpdates.get(settingId) ?? Promise.resolve()
    const pendingUpdate = previousUpdate
      .catch(() => {})
      .then(() => latestUpdates.get(settingId) === token
        ? update(() => latestUpdates.get(settingId) === token)
        : undefined)

    pendingUpdates.set(settingId, pendingUpdate)

    return pendingUpdate.finally(() => {
      if (pendingUpdates.get(settingId) === pendingUpdate) {
        pendingUpdates.delete(settingId)
      }
      if (latestUpdates.get(settingId) === token) {
        latestUpdates.delete(settingId)
      }
    })
  }
}

/**
 * Saves settings in order and shows each value once it is saved. A value that
 * a newer one replaced while it saved shows only if that one fails.
 */
export function createSettingSaver() {
  const runUpdate = createSettingUpdateQueue()
  /** @type {Map<string, () => void>} */
  const replaced = new Map()

  /**
   * @param {string} settingId
   * @param {() => Promise<unknown>} save
   * @param {() => void} show
   */
  return (settingId, save, show) => runUpdate(settingId, async isLatest => {
    try {
      await save()
    } catch (error) {
      if (isLatest()) {
        replaced.get(settingId)?.()
        replaced.delete(settingId)
      }
      throw error
    }
    if (isLatest()) {
      replaced.delete(settingId)
      show()
    } else {
      replaced.set(settingId, show)
    }
  })
}

/**
 * Publishes list edits immediately so the next edit starts from the intended
 * value. Failed writes restore the last persisted value, unless superseded.
 */
export function createOptimisticSettingUpdater() {
  const runUpdate = createSettingUpdateQueue()
  const pending = new Map()

  return (settingId, value, { read, commit, persist }) => {
    const currentValue = read()
    const previous = pending.get(settingId)
    const saved = previous && previous.optimisticValue === currentValue ? previous : { value: currentValue }
    const token = {}
    saved.latest = token
    pending.set(settingId, saved)
    commit(value)
    const optimisticValue = read()
    saved.optimisticValue = optimisticValue

    return runUpdate(settingId, async isLatest => {
      try {
        await persist(value)
        saved.value = value
      } catch (error) {
        if (isLatest() && read() === optimisticValue) commit(saved.value)
        throw error
      }
    }).finally(() => {
      if (pending.get(settingId) === saved && saved.latest === token) pending.delete(settingId)
    })
  }
}

/**
 * Applies edits to a setting that several windows can change at once, such as
 * adding to or removing from a list. Each edit shows right away, so the next
 * one builds on it, and applies again to the saved value inside `lock`, so
 * edits other windows saved meanwhile are kept. Once this window's last edit of
 * the setting finishes, it shows the saved value.
 */
export function createSavedSettingEditor() {
  const pending = new Map()

  /**
   * @template T
   * @param {string} settingId
   * @param {(value: T) => T} edit
   * @param {{
   *   read: () => T,
   *   commit: (value: T) => void,
   *   readSaved: () => Promise<T>,
   *   write: (value: T) => Promise<void>,
   *   lock: (run: () => Promise<void>) => Promise<void>,
   * }} options
   */
  return (settingId, edit, { read, commit, readSaved, write, lock }) => {
    // The edits in flight share the last value known to be saved, which a
    // failed edit shows when it can't read the saved value. Each edit's own
    // predecessor can be another edit's value that never got saved.
    const group = pending.get(settingId) ?? { count: 0, confirmed: read() }
    // Counted once the edit applies, so one that throws leaves no edit pending
    commit(edit(read()))
    pending.set(settingId, group)
    group.count++
    // Commits inside the lock, before another window can save a newer value.
    const isLast = () => group.count === 1
    return lock(async () => {
      try {
        const saved = await readSaved()
        group.confirmed = saved
        const value = edit(saved)
        // An edit that returns the saved value has nothing to save
        if (value !== saved) {
          await write(value)
          group.confirmed = value
        }
        if (isLast()) commit(value)
      } catch (error) {
        group.confirmed = await readSaved().catch(() => group.confirmed)
        if (isLast()) commit(group.confirmed)
        throw error
      }
    }).finally(() => {
      if (--group.count === 0) pending.delete(settingId)
    })
  }
}

/**
 * Tracks this window's setting writes:
 * - Another window can save a setting while this window writes it, and either
 *   save can end up last. Once this window's last write of the setting
 *   finishes, it shows the saved value. Windows receive saves in the order the
 *   database applied them, so a later one is newer than that value.
 * - Sync waits for `settled`, so it reads each value with its edit time.
 * @param {(settingId: string) => Promise<unknown>} readSaved
 */
export function createSettingWriteTracker(readSaved) {
  const writes = new Map()
  const running = new Set()

  return {
    /**
     * Runs `write` for `settingId`.
     * @template T
     * @param {string} settingId
     * @param {() => Promise<T>} write
     * @returns {Promise<T>}
     */
    track(settingId, write) {
      const entry = writes.get(settingId) ?? { count: 0, apply: null }
      writes.set(settingId, entry)
      entry.count++
      const run = (async () => {
        try {
          return await write()
        } finally {
          try {
            const apply = entry.count === 1 ? entry.apply : null
            if (apply) {
              const saved = await readSaved(settingId)
              // Otherwise a newer write started and shows the saved value when
              // it finishes, or a newer save arrived and was already shown.
              if (entry.count === 1 && entry.apply === apply) {
                entry.apply = null
                apply(saved)
              }
            }
          } catch (error) {
            console.error(`Failed to show the saved ${settingId} setting`, error)
          }
          if (--entry.count === 0) writes.delete(settingId)
        }
      })()
      const settle = () => running.delete(run)
      running.add(run)
      run.then(settle, settle)
      return run
    },

    /**
     * Records that another window saved `settingId`. If this window is
     * writing it, `apply` receives the saved value after the writes finish.
     * @param {string} settingId
     * @param {(saved: unknown) => void} apply
     */
    savedElsewhere(settingId, apply) {
      const entry = writes.get(settingId)
      if (entry) entry.apply = apply
    },

    /** A promise for the writes in flight, or `null` if there are none */
    settled: () => running.size > 0 ? Promise.allSettled(running) : null,
  }
}
