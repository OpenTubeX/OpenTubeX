import { spawnSync } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cachedBuild } from './buildCache.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

export async function prepareWindowsShare(arch = process.arch, outputDirectory = 'dist') {
  const require = createRequire(import.meta.url)
  const directory = path.join(root, '_scripts/windows-share')
  const cache = await cachedBuild(`windows-share-${arch}`, {
    files: ['_scripts/windows-share/binding.gyp', '_scripts/windows-share/share.cpp', '_scripts/windowsShare.mjs'],
    // The addon only uses Node-API, so it depends on the Node major version, not the exact headers.
    values: [require('node-gyp/package.json').version, process.versions.node.split('.')[0]]
  }, ['windows_share.node'], async target => {
    const result = spawnSync(process.execPath, [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild', `--arch=${arch}`], {
      cwd: directory,
      stdio: 'inherit'
    })
    if (result.error || result.status !== 0) throw new Error('Could not build the Windows share integration', { cause: result.error })
    await copyFile(path.join(directory, 'build/Release/windows_share.node'), path.join(target, 'windows_share.node'))
  })
  await mkdir(path.join(root, outputDirectory), { recursive: true })
  await copyFile(path.join(cache, 'windows_share.node'), path.join(root, outputDirectory, 'windows_share.node'))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.platform === 'win32') {
  await prepareWindowsShare(process.arch, process.argv[2] || 'dist')
}
