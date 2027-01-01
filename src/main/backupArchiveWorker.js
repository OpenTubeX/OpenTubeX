import { parentPort, workerData } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { readBackupData } from '../datastores/backupReaders.js'
import { PROFILE_DATASTORES, profileDatastorePrefix } from '../datastores/profileDatastoreNames.js'
import { SqliteDatastore } from '../datastores/sqlite.js'
import { desktopDatastorePaths } from '../datastores/sqliteNode.js'
import { getTransferableSettings } from '../nonTransferableSettings.js'
import { collectProfileSettings } from '../profileSettings.js'
import { createDefaultSettings, resolveDefaultLandingPage } from '../settingsDefaults.js'
import { BACKUP_SECTIONS, createUnifiedBackup } from '../renderer/helpers/unifiedBackup.js'
import { migrateLegacySettings, withSplitOutProfileSettings } from '../datastores/settingsMigrations.js'

const { profileDirectory, sections = BACKUP_SECTIONS, settings: currentSettings } = workerData

/** Reads like a datastore without documents */
const emptyDatastore = {
  findAsync: () => Object.assign(Promise.resolve([]), { sort() { return this } }),
  findOneAsync: async () => null,
}

async function prepareArchive() {
  const databases = new Map()
  function open(name, childField) {
    if (databases.has(name)) return databases.get(name).datastore
    const { filename } = desktopDatastorePaths(profileDirectory, name)
    // A separate profile's datastore only exists once the profile used it,
    // and the comment pins' once the app started with them.
    if ((name.startsWith('profile-') || name === PROFILE_DATASTORES.commentPins) && !existsSync(filename)) return emptyDatastore
    const database = new DatabaseSync(filename, { readOnly: true })
    // Keep each collection, including playlist children, in one read snapshot.
    database.exec('PRAGMA busy_timeout = 5000; BEGIN')
    const datastore = new SqliteDatastore({
      childField,
      driver: {
        async execute(statements) {
          return statements.map(([sql, parameters = []]) => {
            const statement = database.prepare(sql)
            statement.setReturnArrays(true)
            return statement.all(...parameters)
          })
        },
      },
    })
    databases.set(name, { database, datastore })
    return datastore
  }
  /** @type {import('../datastores/backupReaders.js').BackupLibrary} */
  const library = {
    openDatastore: (scope, collection) => open(
      `${scope === null ? '' : `${profileDatastorePrefix(scope)}-`}${PROFILE_DATASTORES[collection]}`,
      collection === 'playlists' ? 'videos' : undefined
    ),
    findProfiles: () => open('profiles').findAsync({}),
    findSetting: async id => (await open('settings').findOneAsync({ _id: id }))?.value,
    // Windows send the settings they show. Scheduled backups resolve the saved ones like the app does.
    async readSettings() {
      if (currentSettings) return currentSettings
      const [savedSettings, savedProfiles] = await Promise.all([
        open('settings').findAsync({ _id: { $ne: 'bounds' } }), open('profiles').findAsync({}),
      ])
      const isFreshInstallation = savedSettings.length === 0 && savedProfiles.length === 0
      const defaults = createDefaultSettings({ supportsLocalApi: true, isElectron: true })
      const savedValues = Object.fromEntries(savedSettings.map(setting => [setting._id, setting.value]))
      const saved = migrateLegacySettings(savedValues)
      // Like the app's settings, without other saved values such as the tutorial's state,
      // which a restore would report as unknown settings
      const resolvedSettings = {
        ...defaults,
        landingPage: resolveDefaultLandingPage(isFreshInstallation),
        ...Object.fromEntries(Object.entries(saved).filter(([key]) => Object.hasOwn(defaults, key))),
      }
      // The own settings of each profile, which the app checks when it restores them
      const profileIds = new Set(savedProfiles.map(profile => profile._id))
      const profileSettings = Object.entries(collectProfileSettings(savedSettings))
        .filter(([id]) => profileIds.has(id))
        .map(([id, settings]) => [id, withSplitOutProfileSettings(settings, savedValues)])
      return {
        ...getTransferableSettings(resolvedSettings),
        ...(profileSettings.length > 0 ? { profileSettings: Object.fromEntries(profileSettings) } : {}),
      }
    },
  }
  let data
  try {
    data = await readBackupData(library, sections)
  } finally {
    for (const { database } of databases.values()) database.close()
  }
  const archive = createUnifiedBackup(data)
  const buffer = await archive.arrayBuffer()
  parentPort.postMessage(new Uint8Array(buffer), [buffer])
}

prepareArchive()
