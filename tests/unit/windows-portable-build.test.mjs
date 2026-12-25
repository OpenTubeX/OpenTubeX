import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { load } from 'js-yaml'
import { withWindowsPortable } from '../../_scripts/windows/portable.mjs'

test('portable archives add scoped registry isolation to the extra files without changing the installer', async () => {
  const installedConfig = { files: ['dist/**/*'], extraFiles: [{ from: 'LICENSE', to: 'shared.txt' }] }
  const portableConfig = withWindowsPortable(installedConfig)

  assert.equal(installedConfig.extraFiles.length, 1)
  assert.notEqual(portableConfig.files, installedConfig.files)
  assert.deepEqual(portableConfig.files, installedConfig.files)
  assert.deepEqual(portableConfig.extraFiles.map(file => file.to), [
    'shared.txt', 'version.dll', '.interposer/Config.yml', 'LANCommander.Interposer.LICENSE.txt', 'portable.marker'
  ])
  for (const file of portableConfig.extraFiles.filter(file => file.to !== 'version.dll')) {
    await access(file.from)
  }
})

test('ARM64 archive artifacts and release uploads use the packaged filenames', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-arm64-assets-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const version = '0.35.1'
  await mkdir(join(directory, 'build'))
  const buildWorkflow = load(await readFile('.github/workflows/build.yml', 'utf8'))
  const { suffix } = buildWorkflow.jobs.build.strategy.matrix.include.find(entry => entry.runtime === 'win-arm64')
  const uploads = Object.values(buildWorkflow.jobs).flatMap(job => job.steps ?? [])
    .filter(step => step.uses?.startsWith('actions/upload-artifact@') && step.if?.includes("'windows'"))
  assert.equal(uploads.length, 3)
  for (const upload of uploads) {
    // eslint-disable-next-line no-template-curly-in-string -- GitHub Actions expressions
    const file = upload.with.path.replace('${{ steps.versionNumber.outputs.version }}', version).replace('${{ matrix.suffix }}', suffix)
    await writeFile(join(directory, file), 'packaged asset')
    if (/\.(zip|7z)$/.test(file)) assert.equal(upload.with['if-no-files-found'], 'error')
  }
  const releaseWorkflow = load(await readFile('.github/workflows/release.yml', 'utf8'))
  const prepare = Object.values(releaseWorkflow.jobs).flatMap(job => job.steps ?? [])
    .find(step => step.name === 'Prepare release assets')
  const result = spawnSync('bash', ['-c', prepare.run], {
    cwd: directory,
    env: { ...process.env, RUNTIME: 'win-arm64', VERSION: version },
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual((await readdir(join(directory, 'release-assets'))).sort(), [
    `opentubex-${version}-beta-setup-arm64.exe`,
    `opentubex-${version}-beta-win-arm64-portable.7z`,
    `opentubex-${version}-beta-win-arm64-portable.zip`
  ])
})
