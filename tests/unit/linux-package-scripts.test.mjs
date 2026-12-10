import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

import { linuxPackageScripts, prepareLinuxPackageScripts } from '../../_scripts/linux/packageScripts.mjs'

test('nightly deb and rpm packages add the nightly repositories', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-package-scripts-'))
  t.after(() => rm(directory, { force: true, recursive: true }))

  await prepareLinuxPackageScripts('0.39.0-nightly-2600', directory)

  for (const script of Object.values(linuxPackageScripts)) {
    await promisify(execFile)('sh', ['-n', join(directory, script)])
  }
  const debAfterInstall = await readFile(join(directory, linuxPackageScripts.debAfterInstall), 'utf8')
  const rpmAfterInstall = await readFile(join(directory, linuxPackageScripts.rpmAfterInstall), 'utf8')
  assert.match(debAfterInstall, /^Suites: nightly$/m)
  assert.match(debAfterInstall, /^-----END PGP PUBLIC KEY BLOCK-----$/m)
  assert.doesNotMatch(rpmAfterInstall, /baseurl=https:\/\/rpm\.opentubex\.org\/$/m)
  assert.match(rpmAfterInstall, /^baseurl=https:\/\/rpm\.opentubex\.org\/nightly\/$/m)
})
