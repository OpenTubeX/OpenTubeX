import { spawnSync } from 'node:child_process'
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { cachedBuild } from '../build/buildCache.mjs'

const version = '1.1.0'
const commit = '374aa10a904532acc7bb72f656cea1dcf1eefa14'
const repository = 'https://github.com/LANCommander/LANCommander.Interposer.git'
const sourceDirectory = path.join(import.meta.dirname, 'interposer')
const outputDirectory = path.join(import.meta.dirname, '../../.cache/windows-interposer')

function run(command, args, cwd, stdio = 'inherit') {
  const result = spawnSync(command, args, { cwd, stdio, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`Could not build LANCommander Interposer with ${command}: ${result.error?.message ?? `exit code ${result.status}`}`)
  }
  return result.stdout
}

export async function prepareWindowsInterposer() {
  await cachedBuild('interposer', {
    files: ['interposer.mjs', 'interposer/native-registry.patch', 'interposer/registry.cpp', 'interposer/registry.h'].map(file => `_scripts/windows/${file}`)
  }, ['version.dll'], async target => {
    // Keep the checkout's path short enough for Windows build tools without long-path support.
    const checkout = path.join(target, 'source')
    run('git', ['clone', '--branch', `v${version}`, '--depth', '1', '--single-branch', repository, checkout])
    const actualCommit = run('git', ['rev-parse', 'HEAD'], checkout, 'pipe').trim()
    if (actualCommit !== commit) throw new Error(`LANCommander Interposer resolved to ${actualCommit}; expected ${commit}`)

    // A Windows checkout can give the patch CRLF line endings, which Git doesn't apply.
    const patch = path.join(target, 'native-registry.patch')
    await writeFile(patch, (await readFile(path.join(sourceDirectory, 'native-registry.patch'), 'utf8')).replaceAll('\r\n', '\n'))
    run('git', ['apply', patch], checkout)
    for (const file of ['registry.cpp', 'registry.h']) {
      await copyFile(path.join(sourceDirectory, file), path.join(checkout, 'LANCommander.Interposer/dll/src', file))
    }

    run('vcpkg', [
      'install', '--triplet', 'x64-windows-static-md',
      '--overlay-triplets', path.join(checkout, 'triplets'),
      '--x-install-root', path.join(checkout, 'vcpkg_installed')
    ], checkout)
    run('msbuild', [
      'LANCommander.Interposer.slnx',
      '/t:LANCommander_Interposer',
      '/p:Configuration=Release',
      '/p:Platform=x64',
      // Build processes that stay running would keep files of the checkout open.
      '/nodeReuse:false'
    ], checkout)
    await copyFile(path.join(checkout, 'Release/Injector/x64/LANCommander.Interposer.dll'), path.join(target, 'version.dll'))
    await rm(checkout, { recursive: true, maxRetries: 10, retryDelay: 500 })
  }, outputDirectory)
}

export const windowsPortableFiles = [
  { from: path.join(outputDirectory, 'version.dll'), to: 'version.dll' },
  { from: path.join(sourceDirectory, 'Config.yml'), to: '.interposer/Config.yml' },
  { from: path.join(sourceDirectory, 'LICENSE.txt'), to: 'LANCommander.Interposer.LICENSE.txt' }
]
