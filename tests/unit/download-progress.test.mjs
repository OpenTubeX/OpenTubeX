import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

import { downloadErrorMessage } from '../../src/renderer/helpers/downloadErrors.js'
import { downloadActivityText } from '../../src/renderer/helpers/downloadActivity.js'
import { expectedDownloadDuration, parseYtDlpPrintedField, savesTwitchChat } from '../../src/ytDlpArguments.js'
import { cleanOutputLine, downloadedStream, formatDownloadEta } from '../../src/main/downloadQueue.js'
import { isVideoId } from '../../src/sharedUtils.js'

const source = readFileSync(new URL('../../src/main/ytDlpDownloads.js', import.meta.url), 'utf8')
const DOWNLOAD_STOPPED_ERROR = /^const DOWNLOAD_STOPPED_ERROR = '([^']+)'$/m.exec(source)[1]
const stderrHandlerStart = source.indexOf('  /**\n   * @param {DownloadPart} part\n   * @param {string} line\n   */\n  function handleStderrLine(part, line) {')
const stderrHandler = source.slice(stderrHandlerStart, source.indexOf('  function finishDownload() {', stderrHandlerStart))
const handler = source.slice(source.indexOf('  /** @param {DownloadPart} part */\n  function partPosition(part) {'), stderrHandlerStart)
const liveConstants = ['LIVE_PREFIX', 'FFMPEG_PROGRESS_REGEX', 'STOP_UNANSWERED_MS', 'FFMPEG_PROGRESS_LINE_REGEX',
  'EXTRACTION_START_REGEX', 'POSTPROCESSOR_NAME_REGEX', 'MAX_OUTPUT_LINE_LENGTH']
  .map(name => new RegExp(`^const ${name} = .+$`, 'm').exec(source)[0]).join('\n')

function replay(lines, initialStatus = 'downloading', overrides = {}) {
  const status = { status: initialStatus, percent: 97.3, speed: '1MiB/s', eta: '00:00' }
  const part = { phase: ['paused', 'pausing'].includes(initialStatus) ? 'downloading' : initialStatus, percent: 97.3, speed: '1MiB/s', eta: '00:00', done: false }
  const entry = {}
  const updates = []
  const context = vm.createContext({
    status,
    entry,
    parts: [part],
    payload: {},
    videoIds: [],
    combineDownloadSpeeds: () => null,
    expectedDownloadDuration,
    formatDownloadEta,
    cleanOutputLine,
    downloadedStream,
    PROCESSING_PREFIX: '__OPENTUBEX_PROCESSING__:',
    sendStatus: force => updates.push({ ...status, force }),
    FINAL_METADATA_PREFIX: '__OPENTUBEX_METADATA__:',
    FINAL_PATH_PREFIX: '__OPENTUBEX_FILE__:',
    FINAL_SUBTITLES_PREFIX: '__OPENTUBEX_SUBTITLES__:',
    LIVE_LINE_PREFIX: '__OPENTUBEX_LIVE__:',
    SUBTITLE_DESTINATION_REGEX: /^never$/,
    PROGRESS_REGEX: /^\[download\]\s+(\d+(?:\.\d+)?)%(?:.*?\bat\s+(\S+))?(?:.*?\bETA\s+(\S+))?/,
    POSTPROCESSING_START_REGEX: /^never$/,
    subtitlesOnly: false,
    isVideoId,
    parseYtDlpPrintedField,
    downloadFolders: ['/downloads'],
    isPathInsideFolders: () => true,
    ...overrides,
  })
  vm.runInContext(`${liveConstants}\n${handler}\nglobalThis.handleLine = (index, line) => handleStdoutLine(parts[index], line)`, context)
  // A line for another part of a split playlist is given with that part's index
  for (const line of lines) context.handleLine(...(Array.isArray(line) ? line : [0, line]))
  return { status: context.status, updates, entry, parts: context.parts }
}

test('preparation clears the previous playlist item progress and publishes immediately', () => {
  const { status, updates } = replay(['__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t3\t12\t"Caf\\u00e9\\tvideo"'])
  assert.equal(status.currentVideoId, 'aaaaaaaaaaa')
  assert.equal(status.currentTitle, 'Caf\u00e9\tvideo')
  assert.equal(status.playlistIndex, 3)
  assert.equal(status.playlistCount, 12)
  assert.equal(status.status, 'preparing')
  assert.equal(status.percent, 0)
  assert.equal(status.eta, null)
  assert.equal(updates.at(-1).force, true)
})

test('outside quiet mode, the temporary files yt-dlp names are not recorded as downloaded files', () => {
  const { status } = replay([
    '[download] Destination: /downloads/.opentubex-download-1/Video.f137.mp4',
    '[info] Writing video subtitles to: /downloads/.opentubex-download-1/Video.en.vtt',
    '[Merger] Merging formats into "/downloads/.opentubex-download-1/Video.mp4"',
  ], 'downloading', {
    POSTPROCESSING_START_REGEX: new RegExp(/^const POSTPROCESSING_START_REGEX = \/(.+)\/$/m.exec(source)[1]),
    SUBTITLE_DESTINATION_REGEX: /^\[info\] Writing video subtitles to: (.+)$/,
  })
  assert.equal(status.destination, undefined)
  assert.equal(status.status, 'processing')
})

test('processing starts even when the final transfer percentage is below 100', () => {
  const { status, updates } = replay(['__OPENTUBEX_PROCESSING__:Merger\tstarted'])
  assert.equal(status.status, 'processing')
  assert.equal(status.speed, null)
  assert.equal(status.eta, null)
  assert.equal(updates.at(-1).force, true)
})

test('the next media stream returns to downloading immediately', () => {
  const { status, updates } = replay(['__OPENTUBEX_PROCESSING__:Merger\tstarted', '[download]  0.1% of 10MiB at 2MiB/s ETA 00:05'])
  assert.equal(status.status, 'downloading')
  assert.equal(status.percent, 0.1)
  assert.equal(status.eta, '00:05')
  assert.equal(updates.at(-1).force, true)
})

test('finished transfers clear stale ETA and publish processing without waiting for another log', () => {
  const { status, updates } = replay(['[download] 100% of 10MiB in 00:05'])
  assert.equal(status.status, 'processing')
  assert.equal(status.eta, null)
  assert.equal(updates.at(-1).force, true)
})

test('structured progress uses yt-dlp completion status rather than a rounded percentage', () => {
  const downloading = replay(['__OPENTUBEX_DOWNLOAD__:downloading\t100.0%\t 2MiB/s\t00:00'])
  assert.equal(downloading.status.status, 'downloading')
  const finished = replay(['__OPENTUBEX_DOWNLOAD__:finished\t97.3%\t 2MiB/s\t00:00'])
  assert.equal(finished.status.status, 'processing')
  assert.equal(finished.status.eta, null)
  assert.equal(finished.updates.at(-1).force, true)
})

test('unknown transfer measurements do not leak yt-dlp placeholders', () => {
  const { status } = replay(['__OPENTUBEX_DOWNLOAD__:downloading\tUnknown %\t Unknown B/s\tUnknown'])
  assert.equal(status.percent, 0)
  assert.equal(status.speed, null)
  assert.equal(status.eta, null)
})

test('only live lines with the download\'s token mark it live, so a media address cannot forge one', () => {
  const { status } = replay([
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"Episode"',
    '__OPENTUBEX_LIVE__:True',
  ], 'preparing', { LIVE_LINE_PREFIX: '__OPENTUBEX_LIVE_token__:' })
  assert.notEqual(status.live, true)
})

test('live recordings show the recorded length and size that FFmpeg reports', () => {
  const { status, updates, parts: [part] } = replay([
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"Live stream"',
    '__OPENTUBEX_LIVE__:True',
    'total_size=N/A',
    'out_time_us=N/A',
    'progress=continue',
    'total_size=10485760',
    'out_time_us=9648333',
    'out_time=00:00:09.648333',
    'speed=1.01x',
    'progress=continue',
  ], 'preparing')
  assert.equal(status.status, 'downloading')
  assert.equal(status.live, true)
  assert.equal(status.recordedSeconds, 9.648333)
  assert.equal(status.recordedBytes, 10485760)
  assert.equal(status.percent, 0)
  assert.equal(updates.find(update => update.status === 'downloading').force, true)

  // FFmpeg reports once more while it finishes the recording
  status.status = 'processing'
  part.phase = 'processing'
  part.stopRequestedAt = Date.now()
  replay(['progress=continue'], 'processing', { status, parts: [part] })
  assert.equal(status.status, 'processing')

  // A recording that ignored the stop request shows that it is still recording
  part.stopRequestedAt = Date.now() - 60_000
  replay(['progress=continue'], 'processing', { status, parts: [part] })
  assert.equal(status.status, 'downloading')
  assert.equal(part.stopRequestedAt, undefined)
})

test('FFmpeg progress updates non-live section downloads without marking them live', () => {
  // A live video earlier in a playlist must not mark the next one as live
  const { status, updates } = replay([
    '__OPENTUBEX_LIVE__:True',
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t2\t2\t"Clipped video"',
    '__OPENTUBEX_LIVE__:False\t600',
    'out_time_us=N/A',
    'speed=N/A',
    'progress=continue',
    'out_time_us=30000000',
    'speed= 0.5x',
    'progress=continue',
  ], 'preparing', { payload: { mode: 'video', startTime: '00:01:00', endTime: '00:03:00' } })
  assert.equal(status.status, 'downloading')
  assert.notEqual(status.live, true)
  assert.equal(status.recordedSeconds, undefined)
  assert.equal(status.percent, 25)
  assert.equal(status.speed, '0.5x')
  assert.equal(status.eta, '03:00')
  assert.equal(updates.find(update => update.status === 'downloading').force, true)

  const finished = replay([
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"HLS video"',
    '__OPENTUBEX_LIVE__:False\t200',
    'out_time_us=100000000',
    'speed=1.0e+01x',
    'progress=continue',
    'progress=end',
  ], 'preparing')
  assert.equal(finished.updates.find(update => update.status === 'downloading').percent, 50)
  assert.equal(finished.updates.find(update => update.status === 'downloading').speed, '1.0e+01x')
  assert.equal(finished.updates.find(update => update.status === 'downloading').eta, '00:10')
  assert.equal(finished.status.status, 'processing')
  assert.equal(finished.status.speed, null)
  assert.equal(finished.status.eta, null)

  // Split playlists keep the shown part's multiplier speed when no byte-rate speed is reported
  const splitParts = [0, 1].map(() => ({ phase: 'preparing', percent: 0, speed: null, eta: null, done: false }))
  const split = replay([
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
  ], 'preparing', { parts: splitParts })
  assert.equal(split.status.speed, '0.5x')
})

test('parts of a split playlist keep their own live state', () => {
  const parts = [0, 1, 2].map(() => ({ phase: 'preparing', percent: 0, speed: null, eta: null, done: false }))
  const { status, updates } = replay([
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
  ], 'preparing', { parts })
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

test('stderr progress is decoded across chunks and keeps diagnostic history bounded', () => {
  const listeners = {}
  const lines = []
  const stderrLines = []
  const stream = name => ({
    setEncoding() {},
    on(event, callback) { listeners[`${name}:${event}`] = callback },
  })
  const wiring = source.slice(source.indexOf("    let stdoutBuffer = ''"), source.indexOf("    child.on('error'", source.indexOf("    let stdoutBuffer = ''")))
  vm.runInNewContext(`${stderrHandler}${wiring}`, {
    child: { stdout: stream('stdout'), stderr: stream('stderr') },
    part: {},
    index: 0,
    logLine() {},
    handleStdoutLine: (_, line) => lines.push(line),
    stderrLines,
    errorLines: [],
    FINAL_METADATA_PREFIX: '__OPENTUBEX_METADATA__:',
    FINAL_PATH_PREFIX: '__OPENTUBEX_FILE__:',
    FINAL_SUBTITLES_PREFIX: '__OPENTUBEX_SUBTITLES__:',
    LIVE_LINE_PREFIX: '__OPENTUBEX_LIVE__:',
  })
  listeners['stdout:data']('__OPENTUBEX_PREPARING__:aaaaaaaaaaa\n')
  listeners['stderr:data']('__OPENTUBEX_DOWN')
  assert.equal(lines.length, 1)
  listeners['stderr:data']('LOAD__:finished\t97.3%\t2MiB/s\t00:00\r\n__OPENTUBEX_PROCESSING__\n')
  // only `--print` on stdout may report the files that get served and trashed
  listeners['stderr:data']('__OPENTUBEX_FILE__:"aaaaaaaaaaa"\tNA\tNA\tNA\t"/home/user/.ssh/id_ed25519"\n__OPENTUBEX_METADATA__:"aaaaaaaaaaa"\t"Title"\n__OPENTUBEX_SUBTITLES__:"/home/user/.ssh/a.mp4"\t["/tmp/id_ed25519"]\n')
  assert.deepEqual(lines, [
    '__OPENTUBEX_PREPARING__:aaaaaaaaaaa',
    '__OPENTUBEX_DOWNLOAD__:finished\t97.3%\t2MiB/s\t00:00',
    '__OPENTUBEX_PROCESSING__',
  ])
  listeners['stderr:data']('1\n2\n3\n4\n5\n6\n')
  assert.deepEqual(stderrLines, ['2', '3', '4', '5', '6'])
  listeners['stderr:data']('ERROR: download failed without a newline')
  listeners['stderr:end']()
  assert.equal(lines.at(-1), 'ERROR: download failed without a newline')
  assert.deepEqual(stderrLines, ['3', '4', '5', '6', 'ERROR: download failed without a newline'])
})

for (const initialStatus of ['paused', 'pausing']) {
  test(`processing updates preserve ${initialStatus} and remember the phase for resume`, () => {
    const { status, entry } = replay(['__OPENTUBEX_PROCESSING__:Merger\tstarted'], initialStatus)
    assert.equal(status.status, initialStatus)
    assert.equal(entry.resumeStatus, 'processing')
  })
}

test('storage history includes only terminal downloads that the backend can clear', () => {
  const storageSource = readFileSync(new URL('../../src/renderer/components/Settings/Data/StorageSettings.vue', import.meta.url), 'utf8')
  const start = storageSource.indexOf('const finishedDownloads = computed(')
  const end = storageSource.indexOf('\nconst downloadedMediaBytes', start)
  const records = ['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused', 'completed', 'failed', 'cancelled', 'skipped']
    .map((status, id) => ({ id, status }))
  const result = vm.runInNewContext(`${storageSource.slice(start, end)}\nfinishedDownloads.value`, {
    computed: getter => ({ value: getter() }), downloads: { value: records },
  })
  assert.deepEqual(Array.from(result, record => record.status), ['completed', 'failed', 'cancelled', 'skipped'])
})

function finishDownload({ code, payload, destinations, stderr, subtitleFormat = '', existingFiles = [], files = [], otherChats = [] }) {
  const finishStart = source.indexOf('  function finishDownload() {')
  const finish = source.slice(finishStart, source.indexOf('\n  }\n', finishStart) + 4)
  const findChatStart = source.indexOf('  function findSavedChat() {')
  const findChat = source.slice(findChatStart, source.indexOf('\n  }\n', findChatStart) + 4)
  const status = { status: 'downloading', percent: 40, files, destinations, destination: destinations.at(-1) ?? null, errorMessage: null }
  const notifications = []
  vm.runInNewContext(`${stderrHandler}${findChat}${finish}
    for (const line of stderr) handleStderrLine(parts[0], line)
    finishDownload()`, {
    id: 1,
    stderr,
    stderrLines: [],
    errorLines: [],
    status,
    payload,
    subtitleFormat,
    parts: [{ done: true, code, error: null }],
    subtitleDestinations: new Set(destinations),
    existsSync: file => existingFiles.includes(file),
    isWrittenByDownload: file => existingFiles.includes(file),
    savesTwitchChat,
    downloadRecords: new Map(otherChats.map((chatFile, id) => [id, { chatFile }])),
    CHAT_FILE_SUFFIX: '.chat.json',
    entry: { cancelled: false, restarting: false },
    activeDownloads: new Map(),
    handleStdoutLine() {},
    discardTemporaryDownloadFolder() {},
    sendStatus() {},
    saveDownloadRecords: async () => {},
    showAutomaticDownloadNotification: (_, state) => notifications.push(state),
    FINAL_METADATA_PREFIX: '__OPENTUBEX_METADATA__:',
    FINAL_PATH_PREFIX: '__OPENTUBEX_FILE__:',
    FINAL_SUBTITLES_PREFIX: '__OPENTUBEX_SUBTITLES__:',
    LIVE_LINE_PREFIX: '__OPENTUBEX_LIVE__:',
    DOWNLOAD_STOPPED_ERROR,
    Date,
  })
  return { status, notifications }
}

const membersOnlyError = 'ERROR: [youtube] bbbbbbbbbbb: Join this channel to get access to members-only content like this video'

test('a playlist completes with the skipped videos when yt-dlp reports errors for some entries', () => {
  const { status } = finishDownload({
    code: 1,
    payload: { isPlaylist: true },
    destinations: ['/downloads/Playlist/001 - First [aaaaaaaaaaa].mp4'],
    stderr: [membersOnlyError, ...Array(5).fill('__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:01')],
    existingFiles: ['/downloads/Playlist/001 - First [aaaaaaaaaaa].mp4'],
  })
  assert.equal(status.status, 'completed')
  assert.equal(status.percent, 100)
  assert.equal(status.errorMessage, membersOnlyError)
})

test('a playlist without any saved file and a failed single video still fail', () => {
  const playlist = finishDownload({ code: 1, payload: { isPlaylist: true }, destinations: [], stderr: [membersOnlyError] })
  assert.equal(playlist.status.status, 'failed')
  const unwritten = finishDownload({ code: 1, payload: { isPlaylist: true }, destinations: ['/downloads/First.en.vtt'], stderr: ['ERROR: Unable to download video subtitles for \'en\': HTTP Error 429'] })
  assert.equal(unwritten.status.status, 'failed')
  const video = finishDownload({ code: 1, payload: {}, destinations: ['/downloads/Video [aaaaaaaaaaa].mp4'], stderr: [membersOnlyError] })
  assert.equal(video.status.status, 'failed')
  assert.equal(video.status.errorMessage, membersOnlyError)
})

test('a killed download reports that it stopped instead of its progress sentinels', () => {
  const { status } = finishDownload({
    code: null,
    payload: { isPlaylist: true },
    destinations: [],
    stderr: ['__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:01', '__OPENTUBEX_PROCESSING__'],
  })
  assert.equal(status.status, 'failed')
  assert.equal(downloadErrorMessage(status.errorMessage, key => key), 'Downloads.Download Stopped Unexpectedly')
})

test('a playlist keeps the original subtitle when converting a skipped entry failed', () => {
  const { status } = finishDownload({
    code: 1,
    payload: { isPlaylist: true },
    destinations: ['/downloads/First.en.vtt', '/downloads/Second.en.vtt'],
    stderr: ['ERROR: Postprocessing: Conversion failed!'],
    subtitleFormat: 'srt',
    existingFiles: ['/downloads/First.en.srt', '/downloads/Second.en.vtt'],
  })
  assert.equal(status.status, 'completed')
  assert.deepEqual(status.destinations, ['/downloads/First.en.srt', '/downloads/Second.en.vtt'])
})

test('a Twitch VOD records the chat saved next to it, only when it saved one', () => {
  const vod = { externalUrl: 'https://www.twitch.tv/videos/123', mode: 'video', saveChat: true }
  const finish = (payload, existingFiles, otherChats) => finishDownload({
    otherChats,
    code: 0,
    payload,
    destinations: ['/downloads/Stream v1.5 [v123].mp4'],
    files: [{ path: '/downloads/Stream v1.5 [v123].mp4' }],
    stderr: [],
    existingFiles
  }).status
  const chat = '/downloads/Stream v1.5 [v123].chat.json'
  assert.equal(finish(vod, [chat]).chatFile, chat)
  assert.equal(finish({ ...vod, saveChat: false }, [chat]).chatFile, undefined)
  // The first one is of another download, such as of the audio, which finished meanwhile
  const second = '/downloads/Stream v1.5 [v123] (2).chat.json'
  assert.equal(finish(vod, [chat, second], [chat]).chatFile, second)
  // The download keeps its video without the chat
  const without = finish(vod, [])
  assert.deepEqual([without.status, without.chatFile], ['completed', undefined])
})

test('saving a chat shows how far it is', () => {
  const { status } = replay(['__OPENTUBEX_PROCESSING__:OpenTubeXTwitchChat\tprocessing\t42.5'], 'preparing')
  assert.deepEqual([status.status, status.step, status.percent], ['processing', 'OpenTubeXTwitchChat', 42.5])
  assert.equal(replay(['__OPENTUBEX_PROCESSING__:Merger\tstarted\t']).status.percent, 0)
})

test('a download that starts while FFmpeg is being validated waits for that installation', async () => {
  const start = source.indexOf("  if (ffmpeg.source === 'managed') {")
  const block = source.slice(start, source.indexOf("  } else if (ffmpeg.executable !== 'ffmpeg')", start))
  let finishInstall
  let installs = 0
  const context = vm.createContext({
    missingFfmpegInstall: null,
    // the installation has already placed both files and is checking their versions
    existsSync: () => installs > 0,
    resolveFfprobeExecutable: async () => ({ executable: '/managed/ffprobe' }),
    downloadManagedFfmpeg: () => {
      installs++
      return new Promise(resolve => { finishInstall = resolve })
    },
  })
  // Each download installs the missing tools once it gets its turn
  vm.runInContext(`globalThis.prepare = async () => { const ffmpeg = { source: 'managed', executable: '/managed/ffmpeg' }; const args = []; const toolInstalls = []
${block}  }
  return toolInstalls[0].install()
}`, context)
  const first = context.prepare()
  await new Promise(setImmediate)
  let secondDone = false
  const second = context.prepare().then(result => { secondDone = true; return result })
  await new Promise(setImmediate)
  assert.equal(secondDone, false, 'the second download must not use binaries that are still being validated')
  finishInstall({ error: 'rejected' })
  assert.equal((await first).error, 'rejected')
  assert.equal((await second).error, 'rejected')
  assert.equal(installs, 1)
})

test('the row names what yt-dlp does between and after transfers', () => {
  const { status, parts: [part] } = replay([
    '[youtube] Extracting URL: https://www.youtube.com/watch?v=aaaaaaaaaaa',
    '[youtube] aaaaaaaaaaa: Downloading webpage',
  ], 'preparing')
  assert.equal(status.status, 'preparing')
  assert.equal(status.output, '[youtube] aaaaaaaaaaa: Downloading webpage')
  const started = part.stepStartedAt

  // A merged format downloads its video and then its audio stream
  const video = replay(['__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:05\tavc1.640028\tnone'], 'preparing')
  assert.equal(video.status.step, 'video')
  assert.equal(video.status.output, undefined)
  const audio = replay(['__OPENTUBEX_DOWNLOAD__:downloading\t5.0%\t2MiB/s\t00:05\tnone\tmp4a.40.2'])
  assert.equal(audio.status.step, 'audio')
  assert.equal(audio.updates.at(-1).force, true, 'the next stream shows without waiting for the throttle')
  const combined = replay(['__OPENTUBEX_DOWNLOAD__:downloading\t5.0%\t2MiB/s\t00:05\tavc1\tmp4a.40.2'])
  assert.equal(combined.status.step, undefined)

  // A retry stops the progress reports, so its line shows until they resume
  const retry = replay([
    '__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:05\tavc1\tnone',
    '[download] Got error: HTTP Error 403: Forbidden. Retrying (1/10)...',
  ])
  assert.equal(retry.status.output, '[download] Got error: HTTP Error 403: Forbidden. Retrying (1/10)...')

  const processing = replay([
    '__OPENTUBEX_PROCESSING__:Merger\tstarted',
    '[Merger] Merging formats into "/downloads/Video.mp4"',
  ])
  assert.equal(processing.status.status, 'processing')
  assert.equal(processing.status.step, 'Merger')
  assert.equal(processing.status.output, '[Merger] Merging formats into "/downloads/Video.mp4"')
  // custom `--print` arguments cannot put arbitrary text into the step
  assert.equal(replay(['__OPENTUBEX_PROCESSING__:<b>\tstarted']).status.step, undefined)

  // The next video of a playlist is extracted after the previous one was processed
  const next = replay([
    '__OPENTUBEX_PROCESSING__:MoveFiles\tfinished',
    '[youtube] Extracting URL: https://www.youtube.com/watch?v=bbbbbbbbbbb',
  ])
  assert.equal(next.status.status, 'preparing')
  assert.equal(next.status.step, undefined)
  assert.ok(next.parts[0].stepStartedAt >= started)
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
  assert.equal(downloadActivityText({ status: 'downloading', live: true, output: 'Retrying (1/3)' }, t), '')
})
