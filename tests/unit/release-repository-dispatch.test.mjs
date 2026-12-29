import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const repositories = ['apt', 'arch', 'aur', 'fdroid', 'flatpak', 'homebrew-tap', 'rpm', 'scoop-bucket', 'sidestore', 'snap']

async function notify (t, tag, env = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'release-dispatch-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const requests = join(directory, 'requests')
  const version = tag.slice(1)
  const stable = version.endsWith('-beta')
  const names = [
    ...['amd64', 'arm64'].map(arch => `opentubex_${version.replace('-beta', '_beta')}_${arch}.deb`),
    ...['amd64', 'arm64'].map(arch => `opentubex-${version}.${arch}.rpm`),
    ...['x64', 'arm64'].flatMap(arch => [
      `opentubex-${version}-linux-${arch}-portable.zip`,
      `opentubex-${version}-mac-${arch}.zip`,
      `opentubex-${version}-win-${arch}-portable.zip`,
      `opentubex-${version}-setup-${arch}.exe`,
    ]),
    ...['', '-lite'].flatMap(lite => ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64', 'universal'].map(arch => stable
      ? `org.opentubex.app-${version}${lite}${arch === 'universal' ? '' : `-${arch}`}.apk`
      : `opentubex-${version}-android${lite}-${arch}.apk`)),
    `opentubex-${version.replace(/-beta$/, '')}-ios-unsigned.ipa`,
    // No package repository uses the alpha.
    ...(stable ? [] : ['opentubex-local-api-extension.zip', `opentubex-alpha-${version}-arm64-v8a.apk`, `opentubex-alpha-${version}-armeabi-v7a.apk`]),
  ]
  // Fakes that record their arguments. RELEASE_FAIL_ONCE fails the first
  // request for each download, and leaves the IPA out of the first release metadata.
  for (const name of ['gh', 'wget']) {
    const path = join(directory, name)
    await writeFile(path, `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.REQUESTS_FILE, JSON.stringify(['${name}', process.env.GH_TOKEN, ...args]) + '\\n')
const first = key => {
  try { return !fs.closeSync(fs.openSync(process.env.REQUESTS_FILE + key, 'wx')) } catch { return false }
}
if ('${name}' === 'gh' && args[1].includes('/releases/')) {
  const incomplete = process.env.RELEASE_FAIL_ONCE && first('.metadata')
  const assets = JSON.parse(process.env.RELEASE_ASSETS).filter(name => !incomplete || !name.endsWith('.ipa'))
  process.stdout.write(JSON.stringify({ assets: assets.map(name => ({ name, browser_download_url: 'https://example.com/' + name })) }))
}
if ('${name}' === 'wget') {
  if (process.env.RELEASE_MISSING && args.at(-1).endsWith(process.env.RELEASE_MISSING)) process.exit(1)
  if (process.env.RELEASE_FAIL_ONCE && first('.' + args.at(-1).split('/').at(-1))) process.exit(1)
}
`)
    await chmod(path, 0o755)
  }
  const result = spawnSync('bash', ['_scripts/release/notify-package-repositories.sh', tag], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DISPATCH_TOKEN: 'dispatch',
      GH_TOKEN: 'read',
      GITHUB_REPOSITORY: 'OpenTubeX/OpenTubeX',
      RELEASE_ASSETS: JSON.stringify(names),
      RELEASE_ASSET_MAX_ATTEMPTS: '3',
      RELEASE_ASSET_RETRY_DELAY: '0',
      REQUESTS_FILE: requests,
      PATH: `${directory}:${process.env.PATH}`,
      ...env,
    },
  })
  const calls = (await readFile(requests, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  return {
    result,
    probed: new Set(calls.filter(([name]) => name === 'wget').map(call => call.at(-1).split('/').at(-1))),
    dispatches: calls.filter(call => call.includes('POST')).sort((a, b) => a[3].localeCompare(b[3])),
    names,
  }
}

test('package repositories hear about a release after retried downloads', async (t) => {
  const tag = 'v0.35.2-beta'
  const { result, probed, dispatches, names } = await notify(t, tag, { RELEASE_FAIL_ONCE: '1' })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.deepEqual([...probed].sort(), names.filter(name => !name.endsWith('.exe')).sort())
  assert.deepEqual(dispatches, [...repositories, 'nix'].sort().map(repository => [
    'gh', 'dispatch', 'api', `repos/OpenTubeX/${repository}/dispatches`, '--method', 'POST',
    '-f', 'event_type=opentubex-release', '-f', `client_payload[tag]=${tag}`,
  ]))
})

test('a missing file holds back only the repositories that use it and fails the job', async (t) => {
  const tag = 'v0.35.2-nightly-1758'
  const { result, dispatches } = await notify(t, tag, { RELEASE_MISSING: '.ipa' })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /::error::Could not notify sidestore\.\n[^]*did not become available before dispatch/)
  assert.deepEqual(dispatches, [...repositories, 'nightly'].filter(repository => repository !== 'sidestore').sort().map(repository => [
    'gh', 'dispatch', 'api', `repos/OpenTubeX/${repository}/dispatches`, '--method', 'POST',
    '-f', 'event_type=opentubex-nightly', '-f', 'client_payload[version]=0.35.2-nightly-1758', '-f', `client_payload[tag]=${tag}`,
  ]))
})

test('incomplete release metadata notifies nobody and fails the job', async (t) => {
  const { result, dispatches } = await notify(t, 'v0.35.2-beta', { RELEASE_ASSETS: '[]' })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /Expected 10 release assets/)
  assert.deepEqual(dispatches, [])
})
