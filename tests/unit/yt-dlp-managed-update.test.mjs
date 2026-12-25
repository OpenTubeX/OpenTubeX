import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { getPinnedFfmpegBuild, verifyPinnedFfmpegArchive } from '../../src/main/ffmpegBuilds.js'
import { createSerialQueue } from '../../src/serialQueue.js'
import { loadModule } from '../helpers/load-module.mjs'

/** `stand` replaces the parts of the file that download, install, and run programs. */
const loadBinaries = stand => loadModule('src/main/ytDlpBinaries.js', {
  createSerialQueue, getPinnedFfmpegBuild, verifyPinnedFfmpegArchive, ...stand,
}, { shallow: true })

/** `stand` provides the downloaded release and its installation. */
const loadManagedYtDlp = stand => loadBinaries({
  readSetting: async () => 'stable',
  getLatestReleaseDownloadUrl: async () => 'https://example.invalid/release',
  fetchBuffer: async () => Buffer.alloc(0),
  sendToAppWindows: () => {},
  ...stand,
})

test('concurrent managed yt-dlp updates verify against the baseline the previous update committed', async () => {
  let installed = { signedAt: 100 }
  const releases = [
    { signedAt: 300, delay: 0 },
    // an older signed release that arrives late must be compared with 300
    { signedAt: 200, delay: 20 }
  ]
  const installs = []
  const { downloadManagedYtDlp } = await loadManagedYtDlp({
    getYtDlpAssetName: () => 'yt-dlp_linux',
    getManagedBinaryPath: () => '/managed/yt-dlp',
    readDownloadValidators: async () => ({ ...installed }),
    downloadFile: async () => {
      const release = releases.shift()
      await new Promise(resolve => setTimeout(resolve, release.delay))
      return { data: Buffer.from(String(release.signedAt)), validators: {} }
    },
    verifyYtDlpReleaseAsset: (data, assetName, checksums, signature, minimumSignedAt) => {
      const signedAt = Number(data.toString())
      if (minimumSignedAt !== undefined && signedAt < minimumSignedAt) throw new Error('rollback')
      return signedAt
    },
    installBinariesAtomically: async ([binary], validate) => {
      installs.push(Number(binary.data.toString()))
      return validate()
    },
    getYtDlpVersion: async () => '2026.10.21',
    writeDownloadValidators: async (path, validators) => { installed = { ...validators } },
    process: { platform: 'linux', arch: 'x64', env: {} },
  })

  const results = await Promise.all([downloadManagedYtDlp(), downloadManagedYtDlp()])
  assert.deepEqual(installs, [300])
  assert.equal(installed.signedAt, 300)
  assert.match(results[1].error, /rollback/)
})

/**
 * @param {boolean} binaryExists
 */
async function downloadUnusableYtDlp(binaryExists) {
  const { downloadManagedYtDlp } = await loadManagedYtDlp({
    getYtDlpAssetName: () => 'yt-dlp.exe',
    getManagedBinaryPath: () => 'C:\\managed\\yt-dlp.exe',
    readDownloadValidators: async () => null,
    downloadFile: async () => ({ data: Buffer.from('yt-dlp'), validators: {} }),
    verifyYtDlpReleaseAsset: () => 100,
    // the version check must run inside the transaction, so a failure restores the previous binary
    installBinariesAtomically: async (binaries, validate) => validate(),
    getYtDlpVersion: async () => null,
    existsSync: () => binaryExists,
    writeDownloadValidators: async () => {},
    process: { platform: 'win32', arch: 'x64', env: {} },
  })
  return downloadManagedYtDlp()
}

test('a downloaded yt-dlp that antivirus software removed is reported as removed', async () => {
  assert.deepEqual(await downloadUnusableYtDlp(false), {
    error: 'The downloaded yt-dlp binary was removed',
    errorCode: 'MANAGED_TOOL_REMOVED'
  })
})

test('a downloaded yt-dlp that cannot run is reported as unusable', async () => {
  assert.deepEqual(await downloadUnusableYtDlp(true), {
    error: 'The downloaded yt-dlp binary could not be run',
    errorCode: 'MANAGED_TOOL_UNUSABLE'
  })
})

test('a download that goes silent ends, and one that keeps receiving data does not', async () => {
  // Node's mocked timers do not support refresh()
  let now = 0
  let timer
  const tick = (ms) => {
    now += ms
    if (now >= timer.due) timer.callback()
  }
  let stream
  const { downloadFile } = await loadBinaries({
    setTimeout(callback, delay) {
      timer = { callback, due: now + delay, refresh() { this.due = now + delay } }
      return timer
    },
    net: {
      fetch: async (_url, { signal }) => new Response(new ReadableStream({
        start (controller) {
          stream = controller
          signal.addEventListener('abort', () => controller.error(signal.reason))
        }
      }))
    }
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const receiveByte = async () => {
    stream.enqueue(new Uint8Array(1))
    await settle()
  }

  const receiving = downloadFile('https://example.invalid/yt-dlp')
  await settle()
  for (let index = 0; index < 8; index++) {
    tick(59_000)
    await receiveByte()
  }
  stream.close()
  assert.equal((await receiving).data.length, 8)

  const silent = assert.rejects(downloadFile('https://example.invalid/yt-dlp'), { name: 'AbortError' })
  await settle()
  await receiveByte()
  tick(60_000)
  await silent
})

/**
 * @param {{ platform: string, arch: string, pins: object, installed: string[], archives: Record<string, string> }} options
 */
async function downloadPinnedFfmpeg({ platform, arch, pins, installed, archives }) {
  const downloads = []
  const installs = []
  const { downloadManagedFfmpeg } = await loadBinaries({
    ffmpegBuilds: pins,
    getManagedBinaryPath: name => `/managed/${name}`,
    isPinnedFfmpegArchiveInstalled: async path => installed.includes(path),
    downloadFile: async (url) => {
      downloads.push(url)
      return { data: Buffer.from(archives[url]), validators: {} }
    },
    extractZipEntry: async (data, matches) => Buffer.from(['ffmpeg', 'ffprobe', 'dir/bin/ffmpeg.exe', 'dir/bin/ffprobe.exe'].find(matches)),
    installBinariesAtomically: async (binaries, validate) => {
      installs.push(...binaries.map(({ path, data }) => `${path}=${data}`))
      return validate()
    },
    getFfmpegVersion: async () => '9.0',
    getFfprobeVersion: async () => '9.0',
    writeFile: async () => {},
    process: { platform, arch, env: {} }
  })
  return { result: await downloadManagedFfmpeg(), downloads, installs }
}

const sha256 = data => createHash('sha256').update(data).digest('hex')

test('managed FFmpeg downloads that do not match their pinned checksum are not installed', async () => {
  const pins = {
    'linux-x64': {
      ffmpeg: { url: 'https://example.invalid/ffmpeg.zip', sha256: sha256('ffmpeg') },
      ffprobe: { url: 'https://example.invalid/ffprobe.zip', sha256: sha256('ffprobe') }
    }
  }
  const { result, downloads, installs } = await downloadPinnedFfmpeg({
    platform: 'linux',
    arch: 'x64',
    pins,
    // FFmpeg is up to date, while the FFprobe archive was tampered with
    installed: ['/managed/ffmpeg'],
    archives: { 'https://example.invalid/ffprobe.zip': 'tampered' }
  })

  assert.equal(result.errorCode, 'MANAGED_TOOL_VERIFICATION_FAILED')
  assert.deepEqual(downloads, ['https://example.invalid/ffprobe.zip'])
  assert.deepEqual(installs, [])
})

test('Windows on Arm installs both binaries from one download of the pinned x64 archive', async () => {
  const archive = { url: 'https://example.invalid/win64.zip', sha256: sha256('win64') }
  const { result, downloads, installs } = await downloadPinnedFfmpeg({
    platform: 'win32',
    arch: 'arm64',
    pins: { 'win32-x64': { ffmpeg: archive, ffprobe: archive } },
    installed: [],
    archives: { [archive.url]: 'win64' }
  })

  assert.deepEqual(result, { version: '9.0', updated: true })
  assert.deepEqual(downloads, [archive.url])
  assert.deepEqual(installs, ['/managed/ffmpeg=dir/bin/ffmpeg.exe', '/managed/ffprobe=dir/bin/ffprobe.exe'])
})

test('systems without a pinned FFmpeg build download nothing', async () => {
  const { result, downloads, installs } = await downloadPinnedFfmpeg({
    platform: 'linux',
    arch: 'ia32',
    pins: { 'linux-x64': {} },
    installed: [],
    archives: {}
  })

  assert.deepEqual(result, { error: 'No FFmpeg build is available for linux ia32' })
  assert.deepEqual(downloads, [])
  assert.deepEqual(installs, [])
})

test('every desktop platform has a pinned FFmpeg build from its trusted host', () => {
  const pins = JSON.parse(readFileSync(new URL('../../src/main/ffmpegBuilds.json', import.meta.url), 'utf8'))
  const hosts = {
    darwin: 'https://ffmpeg.martin-riedl.de/download/',
    linux: 'https://ffmpeg.martin-riedl.de/download/',
    win32: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/'
  }

  for (const platform of ['darwin', 'linux', 'win32']) {
    for (const arch of ['x64', 'arm64']) {
      for (const { url, sha256 } of Object.values(getPinnedFfmpegBuild(pins, platform, arch))) {
        assert.ok(url.startsWith(hosts[platform]), url)
        assert.match(sha256, /^[\da-f]{64}$/)
      }
    }
  }
})
