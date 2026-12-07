import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cachedBuild } from './buildCache.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

export async function prepareMacosNative(arch = process.arch, outputDirectory = 'dist') {
  const require = createRequire(import.meta.url)
  const directory = path.join(root, '_scripts/macos-native')
  const cache = await cachedBuild(`macos-native-${arch}`, {
    files: ['_scripts/macos-native/binding.gyp', '_scripts/macos-native/window.mm', '_scripts/macosNative.mjs'],
    // The addon only uses Node-API, so it depends on the Node major version, not the exact headers.
    values: [require('node-gyp/package.json').version, process.versions.node.split('.')[0]]
  }, ['macos_native.node'], async target => {
    const nodeDir = path.dirname(path.dirname(process.execPath))
    const args = [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild', `--arch=${arch}`]
    // Use the local Node headers when present so builds do not fail on transient
    // nodejs.org timeouts.
    if (existsSync(path.join(nodeDir, 'include/node/node_api.h'))) {
      args.push(`--nodedir=${nodeDir}`)
    }
    const result = spawnSync(process.execPath, args, {
      cwd: directory,
      stdio: 'inherit'
    })
    if (result.error || result.status !== 0) throw new Error('Could not build the macOS window integration', { cause: result.error })
    await copyFile(path.join(directory, 'build/Release/macos_native.node'), path.join(target, 'macos_native.node'))
  })
  await mkdir(path.join(root, outputDirectory), { recursive: true })
  await copyFile(path.join(cache, 'macos_native.node'), path.join(root, outputDirectory, 'macos_native.node'))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.platform === 'darwin') {
  await prepareMacosNative(process.arch, process.argv[2] || 'dist')
}
