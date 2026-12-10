import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { cachedBuild } from '../build/buildCache.mjs'

const execFileAsync = promisify(execFile)
const root = fileURLToPath(new URL('../../', import.meta.url))

/** Repository-relative files that determine the desktop Cast sender build. */
export async function getCastSenderInputs() {
  const files = (await readdir(resolve(root, '_scripts/go/cast-sender')))
    .filter(file => /\.(go|mod|sum|pem|LICENSE)$/.test(file))
    .sort()
    .map(file => `_scripts/go/cast-sender/${file}`)
  return [...files, '_scripts/go/castSender.mjs', '_scripts/go/build.mjs']
}

export async function prepareCastSender(output = 'dist', platform = process.platform, arch = process.arch) {
  const goPlatform = { linux: 'linux', darwin: 'darwin', win32: 'windows' }[platform]
  const goArch = { x64: 'amd64', arm64: 'arm64' }[arch]
  if (!goPlatform || !goArch) throw new Error(`Unsupported Cast sender platform: ${platform}/${arch}`)
  const executable = platform === 'win32' ? 'opentubex-cast.exe' : 'opentubex-cast'
  const outputs = [executable, 'cast-sender-licenses.txt']
  // go.mod pins the Go toolchain, so the inputs cover the compiler version too.
  // Inherited Go settings that change the binary are part of the key.
  const values = ['GOAMD64', 'GOARM64', 'GOEXPERIMENT', 'GOFLAGS'].map(name => `${name}=${process.env[name] ?? ''}`)
  await cachedBuild(`cast-sender-${goPlatform}-${goArch}`, { files: await getCastSenderInputs(), values }, outputs, async target => {
    const options = {
      cwd: resolve(root, '_scripts/go/cast-sender'),
      env: { ...process.env, CGO_ENABLED: '0', GOOS: goPlatform, GOARCH: goArch },
      timeout: 180_000
    }
    await execFileAsync('go', ['build', '-mod=readonly', '-trimpath', '-ldflags=-s -w',
      '-o', resolve(target, executable), '.'], options)
    await writeCastSenderLicenses(target, options)
  }, output)
}

export async function writeCastSenderLicenses(directory, options) {
  await mkdir(directory, { recursive: true })
  const helper = new URL('./build.mjs', import.meta.url)
  helper.search = new URL(import.meta.url).search
  const { readGoDependencyLicenses } = await import(helper.href)
  const licenses = await readGoDependencyLicenses(options)
  licenses.push(`Chromium Cast protocol definitions\n${await readFile(resolve(root, '_scripts/go/cast-sender/CastProtocol.LICENSE'), 'utf8')}`)
  licenses.push(`OpenScreen Cast trust roots\n${await readFile(resolve(root, '_scripts/go/cast-sender/OpenScreen.LICENSE'), 'utf8')}`)
  await writeFile(join(directory, 'cast-sender-licenses.txt'), licenses.join('\n\n'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await prepareCastSender(process.argv[2])
}
