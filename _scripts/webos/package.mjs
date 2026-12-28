// Packages the app that `pnpm run pack:webos` built as dist/webos/*.ipk, with
// the identity and version from package.json.
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const APP_ID = 'org.opentubex.app'
const SERVICE_ID = `${APP_ID}.service`

const root = new URL('../../', import.meta.url)
const dist = new URL('dist/webos/', root)
const writeJson = (path, value) => writeFileSync(new URL(path, dist), `${JSON.stringify(value, null, 2)}\n`)

const { version, productName } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
// webOS only takes three numbers.
const webosVersion = version.split('-')[0]

writeJson('app/appinfo.json', {
  id: APP_ID,
  version: webosVersion,
  vendor: productName,
  type: 'web',
  main: 'index.html',
  title: productName,
  icon: 'icon.png',
  largeIcon: 'largeIcon.png',
  bgColor: '#050505',
  resolution: '1920x1080',
  // Sends Back to the app as a key.
  disableBackHistoryAPI: true,
})
writeJson('service/package.json', { name: SERVICE_ID, version: webosVersion, main: 'service.js' })
writeJson('service/services.json', {
  id: SERVICE_ID,
  description: `${productName} service`,
  services: [{ name: SERVICE_ID, description: `${productName} service` }],
})
copyFileSync(new URL('LICENSE', root), new URL('app/LICENSE.txt', dist))

// LG's packaging tool. It would minify the code again.
execFileSync('pnpm', ['--package=@webos-tools/cli@3.2.6', 'dlx', 'ares-package', '--no-minify', '--outdir', '.', 'app', 'service'], {
  cwd: fileURLToPath(dist),
  stdio: 'inherit',
  // pnpm is a script on Windows.
  shell: process.platform === 'win32',
})
