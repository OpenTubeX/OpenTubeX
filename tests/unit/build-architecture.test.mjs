import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { withWindowsPortable } from '../../_scripts/windows/portable.mjs'

const source = (await readFile('_scripts/build/build.mjs', 'utf8')).replace(/^import .*\n/gm, '')
const { scripts } = JSON.parse(await readFile('package.json', 'utf8'))

async function runBuild(platform, hostArch, targetArch) {
  const requests = []
  const castTargets = []
  const shareArchitectures = []
  const macosNativeArchitectures = []
  const linuxPackageScriptVersions = []
  let interposerPreparations = 0
  const createTarget = (formats, arch) => ({ formats: Array.from(formats), arch })
  const argv = ['node', 'build.mjs']
  if (targetArch !== undefined) argv.push(targetArch)

  await runInNewContext(`(async () => { ${source} })()`, {
    process: { platform, arch: hostArch, argv },
    Arch: { x64: 'x64', arm64: 'arm64' },
    Platform: {
      MAC: { createTarget },
      WINDOWS: { createTarget },
      LINUX: { createTarget }
    },
    config: {},
    prepareCastSender: async (...args) => castTargets.push(args),
    prepareWindowsShare: async arch => shareArchitectures.push(arch),
    prepareMacosNative: async arch => macosNativeArchitectures.push(arch),
    prepareWindowsInterposer: async () => { interposerPreparations++ },
    prepareLinuxPackageScripts: async version => linuxPackageScriptVersions.push(version),
    packageDetails: { version: '1.2.3' },
    withWindowsPortable,
    build: async request => { requests.push(request); return [] },
    console: { log () {} }
  })

  return { requests, castTargets, shareArchitectures, macosNativeArchitectures, interposerPreparations, linuxPackageScriptVersions }
}

for (const [platform, hostArch, buildScript] of [
  ['win32', 'arm64', 'build:x64'],
  ['win32', 'x64', 'build:arm64'],
  ['linux', 'arm64', 'build'],
]) {
  const expectedArch = buildScript.split(':')[1] ?? hostArch
  test(`${buildScript} on ${platform}/${hostArch} selects ${expectedArch}`, async () => {
    const releaseScript = scripts[buildScript].split(' && ').at(-1).replace(/^pnpm run /, '')
    const targetArch = scripts[releaseScript].split(' ')[2]
    const result = await runBuild(platform, hostArch, targetArch)

    assert.deepEqual(result.castTargets, [['dist', platform, expectedArch]])
    assert.equal(result.requests.length, platform === 'win32' ? 2 : 1)
    assert.ok(result.requests.every(request => request.targets.arch === expectedArch))
    assert.ok(result.requests.every(request => request.publish === 'never'))
    assert.deepEqual(result.macosNativeArchitectures, platform === 'darwin' ? [expectedArch] : [])
    assert.deepEqual(result.linuxPackageScriptVersions, platform === 'linux' ? ['1.2.3'] : [])
    if (platform === 'win32') {
      assert.deepEqual(result.shareArchitectures, [expectedArch])
      assert.equal(result.interposerPreparations, expectedArch === 'x64' ? 1 : 0)
      const [installer, portable] = result.requests
      assert.deepEqual(installer.targets.formats, ['nsis'])
      assert.deepEqual(portable.targets.formats, ['zip', '7z'])
      assert.equal(installer.config.extraFiles, undefined)
      const files = portable.config.extraFiles.map(file => file.to)
      assert.ok(files.includes('portable.marker'))
      assert.equal(files.includes('version.dll'), expectedArch === 'x64')
    }
  })
}

test('unsupported host architectures require an explicit supported target', async () => {
  await assert.rejects(runBuild('linux', 'arm'), /Unsupported build architecture: arm/)
})

test('unsupported explicit targets are rejected', async () => {
  await assert.rejects(runBuild('linux', 'x64', 'armv7l'), /Unsupported build architecture: armv7l/)
})
