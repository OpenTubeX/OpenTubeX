// Prepares the Apple TV app (tvos/) for Xcode: copies the core script and the
// locales that `pnpm run pack:tvos` built into tvos/Generated, and writes the
// app's identity and version from package.json into tvos/Generated.xcconfig.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
// The build that `pnpm run pack:tvos` just made, see _scripts/rspack/tvos.config.js.
const dist = new URL('dist/tvos/', root)
if (process.env.TVOS_CORE_OUTPUT) throw new Error('TVOS_CORE_OUTPUT is for tests. Unset it to prepare the app.')
const core = new URL('core.js', dist)
if (!existsSync(core)) throw new Error('dist/tvos/core.js is missing. Run pnpm run pack:tvos first.')
// The minifier moves the licenses of the core's libraries into this file. A
// debug core (TVOS_CORE_DEBUG=1) keeps them in its comments.
const licenses = new URL('core.js.LICENSE.txt', dist)
const generated = new URL('tvos/Generated/', root)
rmSync(generated, { recursive: true, force: true })
mkdirSync(generated, { recursive: true })
cpSync(core, new URL('core.js', generated))
if (existsSync(licenses)) {
  cpSync(licenses, new URL('core.js.LICENSE.txt', generated))
} else {
  writeFileSync(new URL('core.js.LICENSE.txt', generated), 'The licenses of the libraries in this debug build are in the comments of core.js.\n')
}
cpSync(new URL('static/', dist), new URL('static/', generated), { recursive: true })

const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const nightly = /-nightly-(\d+)$/.exec(version)
const settings = {
  APP_DISPLAY_NAME: nightly ? 'OpenTubeX Nightly' : 'OpenTubeX',
  APP_BUNDLE_IDENTIFIER: nightly ? 'org.opentubex.tv.nightly' : 'org.opentubex.tv',
  MARKETING_VERSION: version.split('-')[0],
  // Nightlies of one version need increasing build numbers.
  CURRENT_PROJECT_VERSION: nightly ? nightly[1] : '1',
}
writeFileSync(new URL('tvos/Generated.xcconfig', root),
  `// Written by _scripts/tvos/prepare.mjs\n${Object.entries(settings).map(([key, value]) => `${key} = ${value}`).join('\n')}\n`)
