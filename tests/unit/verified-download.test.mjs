import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { downloadVerifiedFile } from '../../src/main/verifiedDownload.js'

const CONTENT = Buffer.from('a release asset')
const DIGEST = `sha256:${createHash('sha256').update(CONTENT).digest('hex')}`

test('app updates are only accepted with the published size and checksum', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-download-'))
  t.after(() => rm(directory, { recursive: true }))
  const file = path.join(directory, 'setup.exe')
  const download = (content, { signal = new AbortController().signal, size = CONTENT.length, status = 200 } = {}) => downloadVerifiedFile('https://example.com/setup.exe', file, {
    digest: DIGEST,
    size,
    signal,
    onProgress() {},
    fetch: async (_url, init) => {
      init.signal.throwIfAborted()
      return new Response(content, { status })
    }
  })

  await download(CONTENT)
  assert.deepEqual(await readFile(file), CONTENT)

  const tampered = Buffer.from(CONTENT)
  tampered[0]++
  await assert.rejects(download(tampered), { code: 'verification' })
  await assert.rejects(download(CONTENT.subarray(1)), { code: 'verification' })
  await assert.rejects(download(Buffer.concat([CONTENT, CONTENT])), { code: 'verification' })
  await assert.rejects(download(CONTENT, { status: 404 }), { code: 'download' })
  await assert.rejects(download(CONTENT, { signal: AbortSignal.abort() }), { code: 'canceled' })
})
