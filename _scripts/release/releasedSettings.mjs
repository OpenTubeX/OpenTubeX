import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Records the settings of the previous release, so a build marks the settings
// it doesn't have as new. Run by the Create Draft Release workflow with a
// checkout of that release: releasedSettings.mjs <directory>
const { createDefaultSettings } = await import(pathToFileURL(resolve(process.argv[2], 'src/settingsDefaults.js')).href)
const settings = Object.keys(createDefaultSettings({ supportsLocalApi: true, isElectron: true })).sort()

writeFileSync(
  join(import.meta.dirname, '../rspack/releasedSettings.json'),
  `${JSON.stringify(settings, null, 2)}\n`
)
console.log(`Recorded ${settings.length} settings of the previous release.`)
