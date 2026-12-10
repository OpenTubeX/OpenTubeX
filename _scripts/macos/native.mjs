import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cachedBuild } from '../build/buildCache.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

export async function prepareMacosNative(arch = process.arch, outputDirectory = 'dist') {
  const require = createRequire(import.meta.url)
  const directory = path.join(root, '_scripts/macos/native')
  await cachedBuild(`macos-native-${arch}`, {
    files: ['_scripts/macos/native/binding.gyp', '_scripts/macos/native/window.mm', '_scripts/macos/native.mjs'],
    // The addon only uses Node-API, so it depends on the Node major version, not the exact headers.
    values: [require('node-gyp/package.json').version, process.versions.node.split('.')[0]]
  }, ['macos_native.node'], async target => {
    // Compile a private copy, so builds for other architectures running at the
    // same time cannot swap their outputs.
    const workspace = path.join(target, 'source')
    await mkdir(workspace)
    for (const file of ['binding.gyp', 'window.mm']) await copyFile(path.join(directory, file), path.join(workspace, file))
    const nodeDir = path.dirname(path.dirname(process.execPath))
    const args = [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild', `--arch=${arch}`]
    // Use the local Node headers when present so builds do not fail on transient
    // nodejs.org timeouts.
    if (existsSync(path.join(nodeDir, 'include/node/node_api.h'))) {
      args.push(`--nodedir=${nodeDir}`)
    }
    const result = spawnSync(process.execPath, args, {
      cwd: workspace,
      stdio: 'inherit'
    })
    if (result.error || result.status !== 0) throw new Error('Could not build the macOS window integration', { cause: result.error })
    await copyFile(path.join(workspace, 'build/Release/macos_native.node'), path.join(target, 'macos_native.node'))
    await rm(workspace, { recursive: true, force: true })
  }, outputDirectory)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.platform === 'darwin') {
  await prepareMacosNative(process.arch, process.argv[2] || 'dist')
}
