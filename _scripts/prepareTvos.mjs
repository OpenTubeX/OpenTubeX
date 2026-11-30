// Prepares the Apple TV app (tvos/) for Xcode: copies the core script and the
// locales that `pnpm run pack:tvos` built into tvos/Generated, and writes the
// app's identity and version from package.json into tvos/Generated.xcconfig.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const core = new URL('dist/tvos/core.js', root)
if (!existsSync(core)) throw new Error('dist/tvos/core.js is missing. Run pnpm run pack:tvos first.')
const generated = new URL('tvos/Generated/', root)
rmSync(generated, { recursive: true, force: true })
mkdirSync(generated, { recursive: true })
cpSync(core, new URL('core.js', generated))
// The licenses of the libraries in the core, which the minifier moves out of it.
cpSync(new URL('dist/tvos/core.js.LICENSE.txt', root), new URL('core.js.LICENSE.txt', generated))
cpSync(new URL('dist/tvos/static/', root), new URL('static/', generated), { recursive: true })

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
  `// Written by _scripts/prepareTvos.mjs\n${Object.entries(settings).map(([key, value]) => `${key} = ${value}`).join('\n')}\n`)
