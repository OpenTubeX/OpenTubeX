import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'

const sqliteDist = new URL('../../../node_modules/@sqlite.org/sqlite-wasm/dist/', import.meta.url)
const workerSource = await readFile(new URL('../../../src/datastores/sqliteWorker.js', import.meta.url), 'utf8')
// The pool options the web build opens the library with
const poolOptions = workerSource.match(/installOpfsSAHPoolVfs\((\{[\s\S]*?\})\)/)[1]

// Opens the pool in a fresh worker, like a tab or a reload does, then runs `phase`.
const worker = `import sqlite3InitModule from './sqlite/index.mjs'
self.onmessage = async ({ data: phase }) => {
  try {
    if (phase === 'fail') {
      // Like the pool's files still held by the worker of a reloading tab.
      // SQLite's own check for OPFS support opens a file of its own first.
      const open = FileSystemFileHandle.prototype.createSyncAccessHandle
      FileSystemFileHandle.prototype.createSyncAccessHandle = function () {
        return this.name.startsWith('.opfs-sahpool-sync-check') ? open.call(this) : Promise.reject(new DOMException('Held elsewhere', 'NoModificationAllowedError'))
      }
    }
    const sqlite3 = await sqlite3InitModule()
    const pool = await sqlite3.installOpfsSAHPoolVfs(${poolOptions})
    const db = new pool.OpfsSAHPoolDb('/history')
    if (phase === 'write') db.exec("CREATE TABLE history (videoId TEXT); INSERT INTO history VALUES ('watched')")
    const rows = db.selectValues('SELECT videoId FROM history')
    db.close()
    // Releases the files before the next worker opens them
    pool.pauseVfs()
    self.postMessage({ rows })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}`

test.beforeEach(async ({ page }) => {
  await page.route('http://localhost/**', async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/worker.mjs') {
      await route.fulfill({ contentType: 'text/javascript', body: worker })
    } else if (pathname.startsWith('/sqlite/')) {
      const name = pathname.slice('/sqlite/'.length)
      await route.fulfill({
        contentType: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        body: await readFile(new URL(name, sqliteDist)),
      })
    } else {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Library pool</title>' })
    }
  })
  await page.goto('http://localhost/')
})

const run = (page, phase) => page.evaluate(phase => new Promise(resolve => {
  const worker = new Worker('/worker.mjs', { type: 'module' })
  worker.onmessage = ({ data }) => {
    worker.terminate()
    resolve(data)
  }
  worker.postMessage(phase)
}), phase)

test('a library that fails to open keeps its databases', async ({ page }) => {
  // Each phase starts a new worker that ends before the next one opens the pool.
  expect(await run(page, 'write')).toEqual({ rows: ['watched'] })
  expect((await run(page, 'fail')).error).toContain('Held elsewhere')
  expect(await run(page, 'read')).toEqual({ rows: ['watched'] })
})
