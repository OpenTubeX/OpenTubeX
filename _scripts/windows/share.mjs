import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cachedBuild } from '../build/buildCache.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

export async function prepareWindowsShare(arch = process.arch, outputDirectory = 'dist') {
  const require = createRequire(import.meta.url)
  const directory = path.join(root, '_scripts/windows/share')
  await cachedBuild(`windows-share-${arch}`, {
    files: ['_scripts/windows/share/binding.gyp', '_scripts/windows/share/share.cpp', '_scripts/windows/share.mjs'],
    // The addon only uses Node-API, so it depends on the Node major version, not the exact headers.
    values: [require('node-gyp/package.json').version, process.versions.node.split('.')[0]]
  }, ['windows_share.node'], async target => {
    // Compile a private copy, so builds for other architectures running at the
    // same time cannot swap their outputs.
    const workspace = path.join(target, 'source')
    await mkdir(workspace)
    for (const file of ['binding.gyp', 'share.cpp']) await copyFile(path.join(directory, file), path.join(workspace, file))
    const result = spawnSync(process.execPath, [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild', `--arch=${arch}`], {
      cwd: workspace,
      stdio: 'inherit'
    })
    if (result.error || result.status !== 0) throw new Error('Could not build the Windows share integration', { cause: result.error })
    await copyFile(path.join(workspace, 'build/Release/windows_share.node'), path.join(target, 'windows_share.node'))
    await rm(workspace, { recursive: true, force: true })
  }, outputDirectory)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.platform === 'win32') {
  await prepareWindowsShare(process.arch, process.argv[2] || 'dist')
}
