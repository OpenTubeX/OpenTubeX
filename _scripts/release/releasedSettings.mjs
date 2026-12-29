import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Records the settings of the previous release, which a build of this release
// compares its settings with to mark new ones, and the settings this release
// adds, which later nightlies no longer mark. Run by the Create Draft Release
// workflow with a checkout of the previous release: releasedSettings.mjs <directory>
const settingsOf = async (directory) => {
  const { createDefaultSettings } = await import(pathToFileURL(resolve(directory, 'src/settingsDefaults.js')).href)
  return Object.keys(createDefaultSettings({ supportsLocalApi: true, isElectron: true })).sort()
}
const previousRelease = await settingsOf(process.argv[2])
const added = (await settingsOf(join(import.meta.dirname, '../..'))).filter(key => !previousRelease.includes(key))

writeFileSync(
  join(import.meta.dirname, '../rspack/releasedSettings.json'),
  `${JSON.stringify({ previousRelease, added }, null, 2)}\n`
)
console.log(`Recorded ${previousRelease.length} settings of the previous release and ${added.length} new ones.`)
