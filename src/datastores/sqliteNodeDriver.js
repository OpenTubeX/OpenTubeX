// @ts-check
import { readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Refreshes and channel pages rebuild these, so their writes need not wait
// for the disk. In write-ahead-log mode a crash still keeps every committed
// transaction; only power loss can drop the last ones.
const REBUILDABLE_DATABASES = new Set(['subscription-cache', 'channel-index'])

/**
 * Electron's built-in SQLite. Statements run synchronously, so every batch is
 * a single uninterrupted step. The app runs this in sqliteNodeWorker.js.
 * @param {string} filename
 * @param {string} [backupDirectory] where backups go, beside the database by default
 * @param {string} [kind] the datastore's name, which a linked one's file name may not be
 * @returns {import('./sqlite.js').SqliteDriver}
 */
export function createNodeSqliteDriver(filename, backupDirectory = dirname(filename), kind = basename(filename, '.sqlite')) {
  /** @type {DatabaseSync | null} */
  let db = null
  const statements = new Map()

  function open() {
    if (db) return db
    const opened = new DatabaseSync(filename)
    // A connection whose setup failed, such as with syncs still off, must not
    // take the writes of a retry, so it is closed and the retry starts over.
    try {
      opened.exec('PRAGMA busy_timeout = 5000')
      // Persistent settings apply only to a database this version is creating,
      // so a newer version's database stays untouched until its schema is checked.
      if (/** @type {{ user_version: number }} */ (opened.prepare('PRAGMA user_version').get()).user_version === 0) {
        // Takes effect only before the first table exists. Compaction can then
        // release free pages without rewriting the whole database. Each sync is
        // slow on a busy disk, so this header write skips its own: switching to
        // the write-ahead log rewrites and syncs the header.
        opened.exec('PRAGMA synchronous = OFF')
        opened.exec('PRAGMA auto_vacuum = INCREMENTAL')
        opened.exec('PRAGMA synchronous = FULL')
        if (filename !== ':memory:') opened.exec('PRAGMA journal_mode = WAL')
      }
      // Every committed write survives power loss.
      opened.exec(`PRAGMA synchronous = ${REBUILDABLE_DATABASES.has(kind) ? 'NORMAL' : 'FULL'}`)
    } catch (error) {
      opened.close()
      throw error
    }
    db = opened
    return db
  }

  function prepare(sql) {
    let statement = statements.get(sql)
    if (!statement) {
      statement = open().prepare(sql)
      // Row objects cost several times more to create than parsing their JSON.
      statement.setReturnArrays(true)
      statements.set(sql, statement)
    }
    return statement
  }

  function close() {
    db?.close()
    db = null
    statements.clear()
  }

  return {
    async inspect() {
      const userVersion = Number(prepare('PRAGMA user_version').all()[0]?.[0] ?? 0)
      const schemaEntries = prepare(
        "SELECT type, name FROM sqlite_master WHERE (type = 'table' AND name = 'meta') OR (type = 'index' AND name LIKE 'docs_%')"
      ).all()
      const hasMeta = schemaEntries.some(([type, name]) => type === 'table' && name === 'meta')
      const meta = hasMeta ? prepare('SELECT key, value FROM meta').all() : []
      return { userVersion, schemaEntries, meta }
    },
    async execute(list, transaction = false) {
      const database = open()
      if (transaction) database.exec('BEGIN IMMEDIATE')
      try {
        const results = list.map(([sql, params = []]) => prepare(sql).all(...params))
        if (transaction) database.exec('COMMIT')
        return results
      } catch (error) {
        if (transaction && database.isTransaction) database.exec('ROLLBACK')
        throw error
      }
    },
    async backup() {
      const target = join(backupDirectory, `${basename(filename)}.backup-${Date.now()}`)
      open().exec(`VACUUM INTO '${target.replaceAll('\'', '\'\'')}'`)
      return target
    },
    async cleanBackups(list) {
      const prefix = `${basename(filename)}.backup-`
      /** @type {string[]} */
      let names = []
      try {
        names = readdirSync(backupDirectory).filter(name => name.startsWith(prefix))
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error
      }
      const failures = []
      for (const name of names) {
        let backup
        try {
          backup = new DatabaseSync(join(backupDirectory, name))
          // Overwrite the deleted rows, even if the rebuild below fails.
          backup.exec('PRAGMA secure_delete = ON')
          for (const [sql, params = []] of list) backup.prepare(sql).run(...(/** @type {import('node:sqlite').SQLInputValue[]} */ (params)))
          // Return the pages they freed. A rebuild that failed before runs now.
          if (Number(backup.prepare('PRAGMA freelist_count').get()?.freelist_count) > 0) backup.exec('VACUUM')
        } catch (error) {
          // The other backups still get cleaned.
          failures.push(error)
        } finally {
          backup?.close()
        }
      }
      if (failures.length > 0) throw new AggregateError(failures, 'Unable to clean every backup')
    },
    async drop() {
      close()
      for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(filename + suffix, { force: true })
    },
    close,
  }
}
