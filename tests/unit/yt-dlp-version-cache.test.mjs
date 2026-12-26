import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

async function createProbe() {
  const calls = []
  const files = new Map()
  const process = { platform: 'linux', env: { PATH: '' } }
  const { getYtDlpVersion } = await loadModule('src/main/ytDlpBinaries.js', {
    stat: async (path) => {
      const info = files.get(path)
      if (!info) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return info
    },
    execFileAsync: async (executable, args) => {
      calls.push([executable, ...args])
      const info = files.get(executable) ?? files.get(`/usr/bin/${executable}`) ?? files.get(`/usr/bin/${executable}.exe`)
      if (info?.broken) throw new Error('spawn failed')
      return { stdout: `${info?.version ?? 'path-version'}\n` }
    },
    process,
  }, { shallow: true })
  return { calls, files, process, getYtDlpVersion }
}

test('reuses the yt-dlp version while the binary file is unchanged', async () => {
  const { calls, files, getYtDlpVersion } = await createProbe()
  files.set('/bin/yt-dlp', { mtimeMs: 1, size: 100, version: '2026.01.01' })

  assert.equal(await getYtDlpVersion('/bin/yt-dlp'), '2026.01.01')
  assert.equal(await getYtDlpVersion('/bin/yt-dlp'), '2026.01.01')
  assert.equal(calls.length, 1, 'the second lookup must not spawn yt-dlp again')

  files.set('/bin/yt-dlp', { mtimeMs: 2, size: 120, version: '2026.02.02' })
  assert.equal(await getYtDlpVersion('/bin/yt-dlp'), '2026.02.02', 'an updated binary is probed again')
  assert.equal(calls.length, 2)
})

test('does not cache failures or executables that cannot be stat-ed', async () => {
  const { calls, files, getYtDlpVersion } = await createProbe()
  files.set('/bin/yt-dlp', { mtimeMs: 1, size: 100, broken: true })

  assert.equal(await getYtDlpVersion('/bin/yt-dlp'), null)
  files.set('/bin/yt-dlp', { mtimeMs: 1, size: 100, version: '2026.01.01' })
  assert.equal(await getYtDlpVersion('/bin/yt-dlp'), '2026.01.01', 'a failed probe is retried')

  assert.equal(await getYtDlpVersion('yt-dlp'), 'path-version')
  assert.equal(await getYtDlpVersion('yt-dlp'), 'path-version')
  assert.equal(calls.filter(([executable]) => executable === 'yt-dlp').length, 2,
    'a bare name that PATH cannot resolve has no file identity, so it is probed each time')
})

test('resolves a bare executable name through PATH so the system binary is cached too', async () => {
  const { calls, process, files, getYtDlpVersion } = await createProbe()
  process.env.PATH = '/opt/none:/usr/bin'
  files.set('/usr/bin/yt-dlp', { mtimeMs: 1, size: 100, version: '2026.03.03' })

  assert.equal(await getYtDlpVersion('yt-dlp'), '2026.03.03')
  assert.equal(await getYtDlpVersion('yt-dlp'), '2026.03.03')
  assert.equal(calls.length, 1, 'the PATH-resolved binary keys the cache')
})

test('finds an already suffixed Windows executable name before appending extensions', async () => {
  const { calls, process, files, getYtDlpVersion } = await createProbe()
  process.platform = 'win32'
  process.env.PATH = '/usr/bin'
  files.set('/usr/bin/yt-dlp.exe', { mtimeMs: 1, size: 100, version: '2026.04.04' })

  assert.equal(await getYtDlpVersion('yt-dlp.exe'), '2026.04.04')
  assert.equal(await getYtDlpVersion('yt-dlp.exe'), '2026.04.04')
  assert.equal(await getYtDlpVersion('yt-dlp'), '2026.04.04', 'a bare name still resolves to the .exe')
  assert.equal(calls.length, 2, 'both spellings are cached after their first probe')
})

test('a tool check only cancels an earlier one of the same window', async () => {
  const { promise: answered, resolve: answer } = Promise.withResolvers()
  const { handleYtDlpGetInfo } = await loadModule('src/main/ytDlpBinaries.js', {
    __dirname: '/app',
    BrowserWindow: { fromWebContents: () => ({ isDestroyed: () => false, isVisible: () => true }) },
    existsSync: () => true,
    resolveExecutable: async (_sourceSetting, _pathSetting, name) => ({ source: 'managed', executable: `/managed/${name}` }),
    resolveFfprobeExecutable: async () => ({ source: 'managed', executable: '/managed/ffprobe' }),
    execFileAsync: async (executable, _args, { signal }) => {
      await answered
      signal.throwIfAborted()
      return { stdout: `${executable.replace('/managed/', '')} version 8.0` }
    }
  }, { shallow: true })
  const check = id => handleYtDlpGetInfo({ sender: { id } }, { ytDlpSource: 'managed', ffmpegSource: 'managed' })

  const checks = [check(1), check(2), check(2)]
  await new Promise(resolve => setImmediate(resolve))
  answer()
  const [otherWindow, superseded, latest] = await Promise.all(checks)
  assert.equal(otherWindow?.ffprobe.version, '8.0')
  assert.equal(superseded, null)
  assert.equal(latest?.ffprobe.version, '8.0')
})
