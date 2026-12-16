import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readBackupData } from '../../src/datastores/backupReaders.js'
import { PROFILE_DATASTORES, profileDatastorePrefix } from '../../src/datastores/profileDatastoreNames.js'
import { createDesktopDatastore } from '../../src/datastores/sqliteNode.js'
import { createBackupArchiveFactory } from '../../src/main/backupArchive.js'
import { BACKUP_SECTIONS, createUnifiedBackup, readUnifiedBackup } from '../../src/renderer/helpers/unifiedBackup.js'

const SEPARATE_PROFILE = 'kids'

test('Electron and web back up the same data, including playlists whose YouTube sync ended', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-backup-readers-'))
  const prefix = `${profileDatastorePrefix(SEPARATE_PROFILE)}-`
  const names = ['settings', 'profiles', 'recommendations', 'sync-snapshot', ...Object.values(PROFILE_DATASTORES).flatMap(kind => [kind, prefix + kind])]
  const databases = Object.fromEntries(names.map(name => [name, createDesktopDatastore(path.join(directory, `${name}.sqlite`), undefined,
    name.endsWith('playlists') ? { childField: 'videos' } : {})]))
  t.after(async () => {
    await Promise.all(Object.values(databases).map(database => database.driver.close()))
    await rm(directory, { recursive: true, force: true })
  })
  await Promise.all(Object.values(databases).map(database => database.loadDatabaseAsync()))
  for (const scope of ['', prefix]) {
    await databases[`${scope}history`].insertAsync([
      { _id: `${scope}new`, videoId: 'aaaaaaaaaaa', title: 'Newest', timeWatched: 300, lengthSeconds: 100, watchProgress: 100, isWatched: true, description: '' },
      // Older sync runs could store a video twice
      { _id: `${scope}old`, videoId: 'aaaaaaaaaaa', title: 'Older', timeWatched: 100, lengthSeconds: 100, watchProgress: 10, isWatched: false, description: '' },
      { _id: `${scope}legacy`, videoId: 'bbbbbbbbbbb', title: 'Legacy', timeWatched: 200, lengthSeconds: 100, watchProgress: 95, description: 'x'.repeat(600) },
    ])
    await databases[`${scope}playlists`].insertAsync([
      { _id: `${scope}local`, playlistName: 'Local', videos: [{ videoId: 'aaaaaaaaaaa', title: 'A', timeAdded: 1, playlistItemId: 'item', lengthSeconds: 1 }] },
      { _id: `${scope}synced`, playlistName: 'Synced', youTube: { playlistId: 'PLsynced' }, videos: [] },
      { _id: `${scope}unlinked`, playlistName: 'Unlinked', youTube: null, videos: [] },
    ])
    await databases[`${scope}search-history`].insertAsync([{ _id: 'first', query: 'first', lastUpdatedAt: 1 }, { _id: 'second', query: 'second', lastUpdatedAt: 2 }])
    await databases[`${scope}comment-pins`].insertAsync([
      { _id: `${scope}main:video:pinned`, commentIds: ['comment'], commentSnapshots: [], updatedAt: 2 },
      // Only tells sync that the last pin was removed
      { _id: `${scope}main:video:unpinned`, commentIds: [], commentSnapshots: [], updatedAt: 3 },
    ])
    await databases[`${scope}watch-stats`].insertAsync([
      { _id: 'day', date: '2026-01-01', seconds: 7 },
      { _id: 'history-watch-time-v1', completedAt: 1, adjustment: { seconds: 3 } },
    ])
  }
  await databases.profiles.insertAsync([
    { _id: 'allChannels', name: 'All Channels', bgColor: '#000000', textColor: '#ffffff', icon: { type: 'icon', value: 'circle-user' }, subscriptions: [] },
    { _id: SEPARATE_PROFILE, name: 'Kids', bgColor: '#000000', textColor: '#ffffff', icon: { type: 'icon', value: 'circle-user' }, subscriptions: [], separate: true },
  ])

  // The web and mobile handlers on the same datastores
  globalThis.__backupReaderDatastores = { databases, prefix, SEPARATE_PROFILE }
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '../index' && context.parentURL?.endsWith('/datastores/handlers/base.js')) {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(`
            const { databases, prefix, SEPARATE_PROFILE } = globalThis.__backupReaderDatastores;
            export const settings = databases.settings;
            export const profiles = databases.profiles;
            export const playlists = databases.playlists;
            export const history = databases.history;
            export const watchStats = databases['watch-stats'];
            export const searchHistory = databases['search-history'];
            export const commentPins = databases['comment-pins'];
            export const recommendations = databases.recommendations;
            export const syncSnapshot = databases['sync-snapshot'];
            export function profileDatastores(id) {
              if (id !== SEPARATE_PROFILE) throw new Error('Unknown profile ' + id);
              return Object.fromEntries(${JSON.stringify(Object.entries(PROFILE_DATASTORES))}.map(([key, kind]) => [key, databases[prefix + kind]]));
            }
          `)
        }
      }
      if (specifier.startsWith('.') && !/\.(?:m?js|json)$/.test(specifier)) {
        try {
          return nextResolve(`${specifier}.js`, context)
        } catch {
          return nextResolve(`${specifier}/index.js`, context)
        }
      }
      return nextResolve(specifier, context)
    },
  })
  let handlers
  try {
    handlers = await import('../../src/datastores/handlers/base.js')
  } finally {
    hooks.deregister()
    delete globalThis.__backupReaderDatastores
  }

  const settings = { backendPreference: 'local' }
  const createArchive = createBackupArchiveFactory(directory, new URL('../../src/main/backupArchiveWorker.js', import.meta.url), {
    waitForDatastores: async () => {}, settings: { migrate: async () => {} }, watchStats: { migrateHistory: async () => {} },
  })
  const electron = (await readUnifiedBackup(new Blob([await createArchive({ sections: BACKUP_SECTIONS, settings })]))).data
  const webData = await readBackupData({ ...handlers.backupLibrary, readSettings: () => settings }, BACKUP_SECTIONS)
  const web = (await readUnifiedBackup(createUnifiedBackup(webData))).data

  assert.deepEqual(web, electron)
  for (const data of [electron, electron.profileData[SEPARATE_PROFILE]]) {
    // A playlist whose YouTube sync ended is a regular playlist again
    assert.deepEqual(data.playlists.map(playlist => playlist.playlistName).sort(), ['Local', 'Unlinked'])
    assert.deepEqual(data.history.map(record => record.title), ['Newest', 'Legacy'])
    assert.deepEqual(data.watchStats.adjustment, { seconds: 3 })
    assert.deepEqual(data.commentPins.map(record => record.commentIds), [['comment']])
  }
})
