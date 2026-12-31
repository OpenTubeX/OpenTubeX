import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { IpcChannels } from '../../src/constants.js'
import { cleanOutputLine, downloadedStream } from '../../src/main/downloadQueue.js'
import { downloadActivityText } from '../../src/renderer/helpers/downloadActivity.js'
import { downloadErrorMessage } from '../../src/renderer/helpers/downloadErrors.js'
import { setUpComponent } from '../helpers/mount-component.mjs'
import { appEvent, loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

const folder = await mkdtemp(join(tmpdir(), 'opentubex-download-progress-'))
const updates = []
const { downloads, start } = await loadDownloads(folder, {
  settings: { ytDlpMaxConcurrentDownloads: 3 },
  stand: {
    sendToAppWindows: (channel, status) => {
      if (channel === IpcChannels.YT_DLP_DOWNLOAD_STATUS) updates.push(status)
    },
  },
})
test.after(async () => {
  await downloads.flushYtDlpDownloadRecords()
  await rm(folder, { recursive: true, force: true })
})

const TRANSFER = '[download]  97.3% of 10MiB at 1MiB/s ETA 00:00'
/** A playlist whose videos download at the same time */
const playlist = (...videoIds) => ({ videoId: undefined, isPlaylist: true, videoIds })

/**
 * Starts a download whose yt-dlp prints these lines, and returns what its row
 * shows then. A line for another part of a split playlist is given with that
 * part's index. What the row shows right away is in `updates`, as later
 * updates wait for the throttle.
 */
async function replay(lines, payload = {}) {
  updates.length = 0
  const download = await start(payload)
  for (const line of lines) {
    const [index, text] = Array.isArray(line) ? line : [0, line]
    download.children[index].print(text)
  }
  const result = { ...download, status: structuredClone(download.status), updates: [...updates] }
  for (const child of download.children) child.close()
  return result
}

test('preparation clears the previous playlist item progress and publishes immediately', async () => {
  const { status, updates } = await replay([TRANSFER, '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t3\t12\t"Caf\\u00e9\\tvideo"'])
  assert.equal(status.currentVideoId, 'aaaaaaaaaaa')
  assert.equal(status.currentTitle, 'Caf\u00e9\tvideo')
  assert.equal(status.playlistIndex, 3)
  assert.equal(status.playlistCount, 12)
  assert.equal(status.status, 'preparing')
  assert.equal(status.percent, 0)
  assert.equal(status.eta, null)
  assert.equal(updates.at(-1).status, 'preparing')
})

test('outside quiet mode, the temporary files yt-dlp names are not recorded as downloaded files', async () => {
  const { status } = await replay([
    `[download] Destination: ${folder}/.opentubex-download-1/Video.f137.mp4`,
    `[info] Writing video subtitles to: ${folder}/.opentubex-download-1/Video.en.vtt`,
    `[Merger] Merging formats into "${folder}/.opentubex-download-1/Video.mp4"`,
  ])
  assert.equal(status.destination, null)
  assert.equal(status.status, 'processing')
})

test('processing starts even when the final transfer percentage is below 100', async () => {
  const { status, updates } = await replay([TRANSFER, '__OPENTUBEX_PROCESSING__:Merger\tstarted'])
  assert.equal(status.status, 'processing')
  assert.equal(status.speed, null)
  assert.equal(status.eta, null)
  assert.equal(updates.at(-1).status, 'processing')
})

test('the next media stream returns to downloading immediately', async () => {
  const { status, updates } = await replay(['__OPENTUBEX_PROCESSING__:Merger\tstarted', '[download]  0.1% of 10MiB at 2MiB/s ETA 00:05'])
  assert.equal(status.status, 'downloading')
  assert.equal(status.percent, 0.1)
  assert.equal(status.eta, '00:05')
  assert.equal(updates.at(-1).status, 'downloading')
})

test('finished transfers clear stale ETA and publish processing without waiting for another log', async () => {
  const { status, updates } = await replay([TRANSFER, '[download] 100% of 10MiB in 00:05'])
  assert.equal(status.status, 'processing')
  assert.equal(status.eta, null)
  assert.equal(updates.at(-1).status, 'processing')
})

test('structured progress uses yt-dlp completion status rather than a rounded percentage', async () => {
  const downloading = await replay(['__OPENTUBEX_DOWNLOAD__:downloading\t100.0%\t 2MiB/s\t00:00'])
  assert.equal(downloading.status.status, 'downloading')
  const finished = await replay([TRANSFER, '__OPENTUBEX_DOWNLOAD__:finished\t97.3%\t 2MiB/s\t00:00'])
  assert.equal(finished.status.status, 'processing')
  assert.equal(finished.status.eta, null)
  assert.equal(finished.updates.at(-1).status, 'processing')
})

test('unknown transfer measurements do not leak yt-dlp placeholders', async () => {
  const { status } = await replay([TRANSFER, '__OPENTUBEX_DOWNLOAD__:downloading\tUnknown %\t Unknown B/s\tUnknown'])
  assert.equal(status.percent, 0)
  assert.equal(status.speed, null)
  assert.equal(status.eta, null)
})

test('only live lines with the download\'s token mark it live, so a media address cannot forge one', async () => {
  const { child, status } = await start()
  child.print('__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"Episode"')
  child.stdout.emit('data', '__OPENTUBEX_LIVE__:True\n')
  assert.notEqual(status.live, true)
  child.print('__OPENTUBEX_LIVE__:True')
  assert.equal(status.live, true)
  child.close()
})

test('live recordings show the recorded length and size that FFmpeg reports', async () => {
  updates.length = 0
  const { child, parts: [part], status } = await start()
  for (const line of [
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"Live stream"',
    '__OPENTUBEX_LIVE__:True',
    'total_size=N/A',
    'out_time_us=N/A',
    'progress=continue',
  ]) child.print(line)
  assert.equal(updates.at(-1).status, 'downloading')
  for (const line of [
    'total_size=10485760',
    'out_time_us=9648333',
    'out_time=00:00:09.648333',
    'speed=1.01x',
    'progress=continue',
  ]) child.print(line)
  assert.equal(status.status, 'downloading')
  assert.equal(status.live, true)
  assert.equal(status.recordedSeconds, 9.648333)
  assert.equal(status.recordedBytes, 10485760)
  assert.equal(status.percent, 0)

  // FFmpeg reports once more while it finishes the recording
  part.phase = 'processing'
  part.stopRequestedAt = Date.now()
  child.print('__OPENTUBEX_PROCESSING__:Merger\tstarted')
  child.print('progress=continue')
  assert.equal(status.status, 'processing')

  // A recording that ignored the stop request shows that it is still recording
  part.stopRequestedAt = Date.now() - 60_000
  child.print('progress=continue')
  assert.equal(status.status, 'downloading')
  assert.equal(part.stopRequestedAt, undefined)
  child.close()
})

test('FFmpeg progress updates non-live section downloads without marking them live', async () => {
  // A live video earlier in a playlist must not mark the next one as live
  const { status, updates } = await replay([
    '__OPENTUBEX_LIVE__:True',
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t2\t2\t"Clipped video"',
    '__OPENTUBEX_LIVE__:False\t600',
    'out_time_us=N/A',
    'speed=N/A',
    'progress=continue',
    'out_time_us=30000000',
    'speed= 0.5x',
    'progress=continue',
  ], { startTime: '00:01:00', endTime: '00:03:00' })
  assert.equal(status.status, 'downloading')
  assert.notEqual(status.live, true)
  assert.equal(status.recordedSeconds, undefined)
  assert.equal(status.percent, 25)
  assert.equal(status.speed, '0.5x')
  assert.equal(status.eta, '03:00')
  assert.equal(updates.at(-1).status, 'downloading')

  const finished = await replay([
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"HLS video"',
    '__OPENTUBEX_LIVE__:False\t200',
    'out_time_us=100000000',
    'speed=1.0e+01x',
    'progress=continue',
    'progress=end',
  ])
  const downloading = finished.updates.find(update => update.status === 'downloading')
  assert.equal(downloading.percent, 50)
  assert.equal(downloading.speed, '1.0e+01x')
  assert.equal(downloading.eta, '00:10')
  assert.equal(finished.status.status, 'processing')
  assert.equal(finished.status.speed, null)
  assert.equal(finished.status.eta, null)

  // Split playlists keep the shown part's multiplier speed when no byte-rate speed is reported
  const split = await replay([
    [0, '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t1\t2\t"First"'],
    [0, '__OPENTUBEX_LIVE__:False\t200'],
    [1, '__OPENTUBEX_PREPARING__:bbbbbbbbbbb\t2\t2\t"Second"'],
    [1, '__OPENTUBEX_LIVE__:False\t200'],
    [0, 'out_time_us=50000000'],
    [0, 'speed=0.5x'],
    [0, 'progress=continue'],
    [1, 'out_time_us=50000000'],
    [1, 'speed=2.0x'],
    [1, 'progress=continue'],
  ], playlist('aaaaaaaaaaa', 'bbbbbbbbbbb'))
  assert.equal(split.status.speed, '0.5x')
})

test('parts of a split playlist keep their own live state', async () => {
  const { status, updates, parts } = await replay([
    [0, '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t1\t3\t"Video"'],
    [0, '__OPENTUBEX_LIVE__:False'],
    [1, '__OPENTUBEX_PREPARING__:bbbbbbbbbbb\t2\t3\t"Live stream"'],
    [1, '__OPENTUBEX_LIVE__:True'],
    [2, '__OPENTUBEX_PREPARING__:ccccccccccc\t3\t3\t"Another live stream"'],
    [2, '__OPENTUBEX_LIVE__:True'],
    [1, 'out_time_us=5000000'],
    [1, 'progress=continue'],
    [2, 'out_time_us=7000000'],
    [2, 'progress=continue'],
    [1, '__OPENTUBEX_PROCESSING__:Merger\tstarted'],
    [0, '__OPENTUBEX_DOWNLOAD__:downloading\t40.0%\t1.00MiB/s\t00:10'],
  ], playlist('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'))
  // Pausing is refused as soon as a live video is known, before FFmpeg reports progress
  const firstLive = updates.find(update => update.live === true)
  assert.equal(firstLive.status, 'preparing')
  assert.equal(firstLive.playlistIndex, 2)
  // The row shows the stream still recording over an earlier video and an ended stream,
  // so it offers to stop it instead of pausing
  assert.equal(status.status, 'downloading')
  assert.equal(status.live, true)
  assert.equal(status.playlistIndex, 3)
  assert.equal(status.recordedSeconds, 7)
  assert.equal(parts[0].live, false)
  assert.equal(parts[0].percent, 40)
})

test('stderr progress is decoded across chunks and keeps diagnostic history bounded', async () => {
  const { child, status } = await start()
  child.stdout.emit('data', '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\n')
  child.stderr.emit('data', '__OPENTUBEX_DOWN')
  assert.equal(status.status, 'preparing')
  child.stderr.emit('data', 'LOAD__:downloading\t97.3%\t2MiB/s\t00:00\r\n__OPENTUBEX_PROC')
  assert.equal(status.status, 'downloading')
  child.stderr.emit('data', 'ESSING__:Merger\tstarted\n')
  assert.equal(status.status, 'processing')
  // only `--print` on stdout may report the files that get served and trashed
  const file = join(folder, 'Video.mp4')
  child.print(`__OPENTUBEX_FILE__:"aaaaaaaaaaa"\tNA\tNA\tNA\t${JSON.stringify(file)}`, 'stderr')
  child.print('__OPENTUBEX_METADATA__:"aaaaaaaaaaa"\t"Forged"\tnull\tnull\tnull', 'stderr')
  child.print(`__OPENTUBEX_CHAT__:[${JSON.stringify(file)}]`, 'stderr')
  assert.deepEqual([status.destinations, status.files, status.title, status.chatFile], [[], [], 'aaaaaaaaaaa', undefined])
  child.stderr.emit('data', '1\n2\n3\n4\n5\n6\n')
  child.stderr.emit('data', 'ERROR: download failed without a newline')
  child.stderr.emit('end')
  child.close(1)
  assert.equal(status.errorMessage, ['3', '4', '5', '6', 'ERROR: download failed without a newline'].join('\n'))
})

for (const paused of ['paused', 'pausing']) {
  test(`processing updates preserve ${paused} and remember the phase for resume`, async t => {
    const { child, id, status } = await start()
    // Without signals, the queue pauses once the running downloads finished.
    if (paused === 'pausing') t.mock.method(child, 'kill', () => false)
    await downloads.handleYtDlpControlDownload(appEvent, id, 'pause')
    child.print('__OPENTUBEX_PROCESSING__:Merger\tstarted')
    assert.equal(status.status, paused)
    await downloads.handleYtDlpControlDownload(appEvent, id, 'resume')
    assert.equal(status.status, 'processing')
    child.close()
  })
}

test('storage history includes only terminal downloads that the backend can clear', async () => {
  const settings = await setUpComponent('src/renderer/components/Settings/Data/StorageSettings.vue', {})
  settings.downloads.value = ['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused', 'completed', 'failed', 'cancelled', 'skipped']
    .map((status, id) => ({ id, status }))
  assert.deepEqual(settings.finishedDownloads.value.map(record => record.status), ['completed', 'failed', 'cancelled', 'skipped'])
})

/** Runs a download that saves these files, and ends with this error output and exit code. */
async function finish({ code, payload, saved = [], printed = [], stderr = [] }) {
  await Promise.all(saved.map(file => writeFile(join(folder, file), '')))
  const { child, children, status } = await start(payload)
  for (const line of printed) child.print(line)
  for (const line of stderr) child.print(line, 'stderr')
  for (const process of children) process.close(code)
  return status
}

const fileLine = file => `__OPENTUBEX_FILE__:"aaaaaaaaaaa"\tNA\tNA\tNA\t${JSON.stringify(join(folder, file))}`
const subtitleLine = file => `[info] Writing video subtitles to: ${join(folder, file)}`
const membersOnlyError = 'ERROR: [youtube] bbbbbbbbbbb: Join this channel to get access to members-only content like this video'
const twoVideos = playlist('aaaaaaaaaaa', 'bbbbbbbbbbb')

test('a playlist completes with the skipped videos when yt-dlp reports errors for some entries', async () => {
  const status = await finish({
    code: 1,
    payload: twoVideos,
    saved: ['001 - First.mp4'],
    printed: [fileLine('001 - First.mp4')],
    stderr: [membersOnlyError, ...Array(5).fill('[download]  50.0% of 10MiB at 2MiB/s ETA 00:01')],
  })
  assert.equal(status.status, 'completed')
  assert.equal(status.percent, 100)
  assert.equal(status.errorMessage, membersOnlyError)
})

test('a playlist without any saved file and a failed single video still fail', async () => {
  const playlist = await finish({ code: 1, payload: twoVideos, stderr: [membersOnlyError] })
  assert.equal(playlist.status, 'failed')
  const unwritten = await finish({
    code: 1,
    payload: { ...twoVideos, mode: 'subtitles' },
    printed: [subtitleLine('Unwritten.en.vtt')],
    stderr: ['ERROR: Unable to download video subtitles for \'en\': HTTP Error 429'],
  })
  assert.equal(unwritten.status, 'failed')
  const video = await finish({ code: 1, saved: ['Video.mp4'], printed: [fileLine('Video.mp4')], stderr: [membersOnlyError] })
  assert.equal(video.status, 'failed')
  assert.equal(video.errorMessage, membersOnlyError)
})

test('a killed download reports that it stopped instead of its progress sentinels', async () => {
  const status = await finish({
    code: null,
    payload: twoVideos,
    stderr: ['__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:01', '__OPENTUBEX_PROCESSING__:Merger\tstarted'],
  })
  assert.equal(status.status, 'failed')
  assert.equal(downloadErrorMessage(status.errorMessage, key => key), 'Downloads.Download Stopped Unexpectedly')
})

test('a playlist keeps the original subtitle when converting a skipped entry failed', async () => {
  const status = await finish({
    code: 1,
    payload: { ...twoVideos, mode: 'subtitles', subtitleFormat: 'srt' },
    saved: ['First.en.srt', 'Second.en.vtt'],
    printed: [subtitleLine('First.en.vtt'), subtitleLine('Second.en.vtt')],
    stderr: ['ERROR: Postprocessing: Conversion failed!'],
  })
  assert.equal(status.status, 'completed')
  assert.deepEqual(status.destinations, [join(folder, 'First.en.srt'), join(folder, 'Second.en.vtt')])
})

test('a Twitch VOD records the chat that its own download saved', async () => {
  const vod = { videoId: undefined, externalUrl: 'https://www.twitch.tv/videos/123', saveChat: true }
  const chatFile = async value => (await replay([`__OPENTUBEX_CHAT__:${value}`], vod)).status.chatFile
  // Numbered, as another download of the VOD saved one under the same name
  const saved = join(folder, 'Stream [v123] (2).chat.json')
  assert.equal(await chatFile(JSON.stringify([saved])), saved)
  // The video downloads also without its chat
  for (const value of ['NA', '[]', '["/home/user/.ssh/id_ed25519"]']) assert.equal(await chatFile(value), undefined)
})

test('saving a chat shows how far it is', async () => {
  const { status } = await replay(['__OPENTUBEX_PROCESSING__:OpenTubeXTwitchChat\tprocessing\t42.5'])
  assert.deepEqual([status.status, status.step, status.percent], ['processing', 'OpenTubeXTwitchChat', 42.5])
  assert.equal((await replay([TRANSFER, '__OPENTUBEX_PROCESSING__:Merger\tstarted\t'])).status.percent, 0)
})

test('a download that starts while FFmpeg is being validated waits for that installation', async () => {
  const installFolder = join(folder, 'install')
  await mkdir(installFolder)
  const install = Promise.withResolvers()
  let installs = 0
  const { downloads, processes } = await loadDownloads(installFolder, {
    stand: {
      resolveExecutable: async sourceKey => sourceKey === 'ytDlpSource'
        ? { source: 'system', executable: 'yt-dlp' }
        : { source: 'managed', executable: '/managed/ffmpeg' },
      resolveFfprobeExecutable: async () => ({ executable: '/managed/ffprobe' }),
      // the installation has already placed both files and is checking their versions
      existsSync: () => installs > 0,
      downloadManagedFfmpeg: () => {
        installs++
        return install.promise
      },
    },
  })
  const setups = ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map(videoId => downloads.handleYtDlpDownload(appEvent, { videoId, mode: 'video' }))
  const records = (await Promise.all(setups)).map(({ id }) => downloads.downloadRecords.get(id))
  while (records.some(record => record.step !== 'setup')) await new Promise(setImmediate)
  await new Promise(setImmediate)
  assert.deepEqual(records.map(record => record.status), ['queued', 'queued'], 'the second download must not use binaries that are still being validated')
  install.resolve({ error: 'rejected' })
  while (records.some(record => record.status === 'queued')) await new Promise(setImmediate)
  assert.deepEqual(records.map(record => record.errorMessage), ['rejected', 'rejected'])
  assert.equal(installs, 1)
  assert.equal(processes.length, 0)
  await downloads.flushYtDlpDownloadRecords()
})

test('the row names what yt-dlp does between and after transfers', async () => {
  const { status } = await replay([
    '[youtube] Extracting URL: https://www.youtube.com/watch?v=aaaaaaaaaaa',
    '[youtube] aaaaaaaaaaa: Downloading webpage',
  ])
  assert.equal(status.status, 'preparing')
  assert.equal(status.output, '[youtube] aaaaaaaaaaa: Downloading webpage')

  // A merged format downloads its video and then its audio stream
  const videoLine = '__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:05\tavc1.640028\tnone'
  const video = await replay(['[youtube] aaaaaaaaaaa: Downloading webpage', videoLine])
  assert.equal(video.status.step, 'video')
  assert.equal(video.status.output, undefined)
  const audio = await replay([videoLine, '__OPENTUBEX_DOWNLOAD__:downloading\t5.0%\t2MiB/s\t00:05\tnone\tmp4a.40.2'])
  assert.equal(audio.status.step, 'audio')
  assert.equal(audio.updates.at(-1).step, 'audio', 'the next stream shows without waiting for the throttle')
  const combined = await replay(['__OPENTUBEX_DOWNLOAD__:downloading\t5.0%\t2MiB/s\t00:05\tavc1\tmp4a.40.2'])
  assert.equal(combined.status.step, undefined)

  // A retry stops the progress reports, so its line shows until they resume
  const retry = await replay([
    '__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:05\tavc1\tnone',
    '[download] Got error: HTTP Error 403: Forbidden. Retrying (1/10)...',
  ])
  assert.equal(retry.status.output, '[download] Got error: HTTP Error 403: Forbidden. Retrying (1/10)...')

  const processing = await replay([
    '__OPENTUBEX_PROCESSING__:Merger\tstarted',
    '[Merger] Merging formats into "/downloads/Video.mp4"',
  ])
  assert.equal(processing.status.status, 'processing')
  assert.equal(processing.status.step, 'Merger')
  assert.equal(processing.status.output, '[Merger] Merging formats into "/downloads/Video.mp4"')
  // custom `--print` arguments cannot put arbitrary text into the step
  assert.equal((await replay(['__OPENTUBEX_PROCESSING__:<b>\tstarted'])).status.step, undefined)

  // The next video of a playlist is extracted after the previous one was processed
  const next = await replay([
    '__OPENTUBEX_PROCESSING__:MoveFiles\tfinished',
    '[youtube] Extracting URL: https://www.youtube.com/watch?v=bbbbbbbbbbb',
  ])
  assert.equal(next.status.status, 'preparing')
  assert.equal(next.status.step, undefined)
  assert.equal(next.status.stepStartedAt, next.parts[0].stepStartedAt)
})

test('output lines drop terminal control sequences and are shortened', () => {
  assert.equal(cleanOutputLine('\x1b[0;31mERROR:\x1b[0m failed\r', 300), 'ERROR: failed')
  assert.equal(cleanOutputLine('a'.repeat(400), 300).length, 300)
  assert.equal(downloadedStream('NA', 'NA'), undefined)
})

test('the row reads retries, waits and challenges from yt-dlp lines', () => {
  const t = (key, values) => values ? `${key} ${JSON.stringify(values)}` : key
  const text = (status, output, step) => downloadActivityText({ status, output, step }, t)
  assert.equal(text('preparing', '[youtube] [jsc:deno] Solving JS challenges using deno'), 'Downloads.Activity.Solving Challenge')
  assert.equal(text('preparing', 'WARNING: [youtube] aaaaaaaaaaa: HTTP Error 500. Retrying (2/3)...'), 'Downloads.Activity.Retrying {"attempt":2}')
  assert.equal(text('downloading', '[download] Got error: timed out. Retrying fragment 12 (3/inf)...', 'video'), 'Downloads.Activity.Retrying {"attempt":3}')
  assert.equal(text('preparing', '[download] Sleeping 4.50 seconds as required by the site...'), 'Downloads.Activity.Waiting {"seconds":5}')
  assert.equal(text('processing', '', 'FixupM3u8'), 'Downloads.Activity.Fixing File')
  // an unknown or forged post-processor name falls back to the plain status
  assert.equal(text('processing', '', 'toString'), 'Downloads.Processing')
  assert.equal(downloadActivityText({ status: 'queued', step: 'setup' }, t), 'Downloads.Activity.Setting Up Tools')
  assert.equal(downloadActivityText({ status: 'queued', waitingFor: 'unmetered' }, t), 'Downloads.Waiting for Unmetered Network')
  assert.equal(downloadActivityText({ status: 'downloading', live: true, output: 'Retrying (1/3)' }, t), '')
})
