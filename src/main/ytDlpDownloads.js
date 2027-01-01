import {
  buildYtDlpDownloadArguments, PLAYLIST_ID_REGEX, DOWNLOAD_TITLE_FILENAME_BYTE_LIMIT,
  SUBTITLE_FORMATS, MAX_LOCAL_PLAYLIST_VIDEOS, isDeniedCustomArgument,
  isSafeDownloadFilenameTemplate, DOT_FIELD_PATTERN, playlistDownloadPartLimit, splitDownloadArguments,
  expectedDownloadDuration, YT_DLP_UTF8_OUTPUT_ARGUMENTS, PROCESSING_PREFIX, withGlobalSectionsFlag,
  parseDownloadTimestamp, parseYtDlpPrintedField, savesTwitchChat, ytDlpImpersonationArguments
} from '../ytDlpArguments'
import { isYtDlpMediaUrl } from '../ytDlpMediaUrl'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { lstat, mkdtemp, readdir, readFile, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { app, powerMonitor, shell } from 'electron'
import splitArguments from 'string-argv'
import { readSetting } from './settings'
import { TEMPLATE_DOWNLOAD_FOLDERS_SETTING } from './settingWriteGuard'
import { isTrustedSender, sendToAppWindows } from './ipc'
import { IpcChannels } from '../constants'
import { createSerialQueue } from '../serialQueue.js'
import { readJsonState } from './readJsonState'
import { writeFileAtomic } from './writeFileAtomic'
import { interruptProcess, killProcessTreeSync, PROCESS_TREE_SPAWN_OPTIONS, signalProcessTree } from './processTree'
import {
  cleanOutputLine,
  combineDownloadSpeeds,
  compareQueuedDownloads,
  downloadedStream,
  formatDownloadEta,
  normalizeDownloadBandwidth,
  normalizeDownloadConcurrency,
  resumePendingDownload,
  updatePendingDownloadStatuses,
} from './downloadQueue'
import {
  downloadManagedFfmpeg,
  downloadManagedYtDlp,
  prependJsRuntimeArgument,
  prependPluginArguments,
  pushProxyArgument,
  resolveExecutable,
  resolveFfprobeExecutable,
  ytDlpEnvironment,
} from './ytDlpBinaries'
import { pushYtDlpPlaybackAuthenticationArguments } from './ytDlpPlayback'
import { checkOutYtDlpCookies } from './ytDlpCookieFile'
import { usesYtDlpCookiesFor } from '../ytDlpCookieUses'
import { authorizeAutomaticDownload, showAutomaticDownloadNotification } from './ytDlpAutomaticDownloads'
import { isVideoId } from '../sharedUtils'
import { isYouTubeHostname } from '../youTubeHostname'
import { TWITCH_ID_PATTERN } from '../twitchUrls.js'

const execFileAsync = promisify(execFile)

/**
 * @typedef YtDlpDownloadPayload
 * @property {string} videoId
 * @property {string} [externalUrl] web media URL to download instead of a YouTube video ID
 * @property {string[]} [videoIds]
 * @property {number[]} [playlistIndexes] position of each of videoIds in its playlist, defaults to their order
 * @property {string} [playlistId]
 * @property {string} [playlistKey] stable playlist identity used only by the renderer
 * @property {boolean} [isPlaylist]
 * @property {number} [videoCount] number of videos in a remote playlist, limits how many processes download it
 * @property {string} [title] only used for display purposes in the renderer
 * @property {string} [thumbnail] only used for display purposes in the renderer
 * @property {'video' | 'audio' | 'subtitles' | 'custom'} mode
 * @property {string} [quality] maximum video resolution e.g. '1080'
 * @property {string} [videoFormat] e.g. 'mp4'
 * @property {string} [audioFormat] e.g. 'mp3'
 * @property {string[]} [audioLanguages] languages of the audio tracks to download, e.g. ['de', 'en-US']; audio downloads use the first one
 * @property {string} [videoCodec]
 * @property {string} [filenameTemplate]
 * @property {string} [startTime]
 * @property {string} [endTime]
 * @property {boolean} [preciseCuts] whether to convert a time range to cut it exactly, instead of at the keyframes
 * @property {{ number: number, title: string }} [chapter] the chapter that the time range is, for the file name
 * @property {string} [folder] where to save the files instead of in the download folder, one that the user picked
 * @property {boolean} [splitChapters]
 * @property {boolean} [removeSponsorblock]
 * @property {string[]} [sponsorBlockCategories]
 * @property {boolean} [includeSubtitles]
 * @property {boolean} [embedSubtitles]
 * @property {string} [subtitleLanguages]
 * @property {string} [subtitleFormat] e.g. 'srt'
 * @property {boolean} [embedThumbnail]
 * @property {boolean} [embedMetadata]
 * @property {string} [customArgs] additional yt-dlp command line arguments
 * @property {boolean} [saveChat] whether to save the chat replay of a Twitch VOD next to it
 * @property {string[]} [chatImages] whose emote and badge images the saved chat holds, see TWITCH_CHAT_IMAGES
 * @property {boolean} [globalSections] whether the global custom arguments saved
 *   sections when the download started
 * @property {number} [estimatedSizeBytes] estimated output size when the caller has format metadata
 * @property {string} [template] the template the options came from, only used for display purposes
 * @property {boolean} [automatic] whether a subscription refresh started the download
 * @property {string} [channelId] channel whose persisted rule authorized the automatic download
 * @property {'video' | 'short' | 'livestream'} [automaticMediaType]
 * @property {string} [refreshOwnerTabId] logical tab that owns the subscription refresh
 * @property {number} [minDurationSeconds]
 * @property {number} [maxDurationSeconds]
 * @property {number} [minFileSizeMb]
 * @property {number} [maxFileSizeMb]
 * @property {number} [maxAgeDays]
 * @property {{ startedTitle?: string, startedBody?: string, completedTitle?: string, completedBody?: string, failedTitle?: string, failedBody?: string, thumbnail?: string }} [notification]
 */

/**
 * @typedef YtDlpDownloadStatus
 * @property {number} id
 * @property {string} videoId
 * @property {string} playlistId
 * @property {string} playlistKey
 * @property {string} title
 * @property {string} thumbnail
 * @property {'video' | 'audio' | 'subtitles' | 'custom'} mode
 * @property {string} template
 * @property {boolean} [automatic]
 * @property {YtDlpDownloadPayload} [retryPayload]
 * @property {'queued' | 'preparing' | 'downloading' | 'processing' | 'pausing' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'skipped'} status
 * @property {number} queuePosition
 * @property {'unmetered' | 'charging' | null} [waitingFor] unmet automatic download requirement
 * @property {boolean} [started]
 * @property {number} percent
 * @property {boolean} [live] whether the current video is a live stream, which yt-dlp records until it ends or is stopped
 * @property {number} [recordedSeconds] length of the live recording so far
 * @property {number} [recordedBytes] size of the live recording so far
 * @property {string} [currentVideoId] video yt-dlp is working on
 * @property {string} [currentTitle]
 * @property {number | null} [playlistIndex] position of the current video in a remote playlist download
 * @property {number | null} [playlistCount]
 * @property {{ videoId: string, title: string, playlistIndex: number | null, status: 'preparing' | 'downloading' | 'processing', step?: string, percent: number, live: boolean }[]} [activeVideos]
 *   videos the parts of a split playlist are working on, in playlist order
 * @property {string | null} speed
 * @property {string | null} eta
 * @property {string} [step] what the current phase does: `setup` while a queued download
 *   installs the managed tools, `video` or `audio` for the stream being downloaded, or the
 *   yt-dlp post-processor that is running, such as `Merger`
 * @property {string} [output] the latest line yt-dlp printed since its last progress report
 * @property {number} [stepStartedAt] Unix timestamp in milliseconds of the last phase or step change
 * @property {boolean} [hasLog] whether this app session keeps yt-dlp's log of the download, only in what the renderers get
 * @property {string | null} destination
 * @property {string[]} destinations
 * @property {string[]} [subtitleFiles] subtitle files saved next to the media files, which removing the download also deletes
 * @property {string} [chatFile] the saved chat replay of a Twitch VOD, which removing the download also deletes
 * @property {boolean} [imported] whether the user added files that the app didn't download, which it never deletes
 * @property {{ videoId: string, path: string, title?: string, author?: string, authorId?: string, duration?: number, width?: number, height?: number, available?: boolean }[]} [files]
 * @property {'available' | 'partial' | 'missing'} [availability]
 * @property {number} [availableDestinationCount]
 * @property {number} [destinationCount]
 * @property {number} [sizeBytes]
 * @property {number} [completedAt] Unix timestamp in milliseconds
 * @property {boolean} [titleTruncated]
 * @property {number} [estimatedSizeBytes]
 * @property {number} [availableSpaceBytes]
 * @property {'unknown-estimate' | 'space-check-unavailable' | null} [spaceWarning]
 * @property {string} [temporaryFolder] where yt-dlp keeps the partial files of a queued, paused,
 *   or running download, so a download stopped by quitting continues from them
 * @property {string | null} errorMessage
 */

const PROGRESS_REGEX = /^\[download\]\s+(\d+(?:\.\d+)?)%(?:.*?\bat\s+(\S+))?(?:.*?\bETA\s+(\S+))?/
// FFmpeg converts or merges after these lines, and the next transfer of the video, if any, follows
const POSTPROCESSING_START_REGEX = /^\[(?:ExtractAudio\] Destination|Merger\] Merging formats into) /
// yt-dlp doesn't include subtitle files in its `after_move:%(filepath)s` output
const SUBTITLE_DESTINATION_REGEX = /^\[info\] Writing video subtitles to: (.+)$/
const LIVE_PREFIX = '__OPENTUBEX_LIVE__:'
// The keys of FFmpeg's `-progress` output used for live recordings and FFmpeg-backed downloads
const FFMPEG_PROGRESS_REGEX = /^(out_time_us|total_size|speed|progress)=\s*(\S+)$/
// Every key of FFmpeg's `-progress` output, which only the progress handling reads
const FFMPEG_PROGRESS_LINE_REGEX = /^[a-z0-9_]+=/
// yt-dlp starts each video's extraction, also the next one of a playlist, with this line
const EXTRACTION_START_REGEX = /^\[[^\]]+\] Extracting URL: /
const POSTPROCESSOR_NAME_REGEX = /^[A-Za-z0-9]{1,40}$/
const MAX_OUTPUT_LINE_LENGTH = 300
const MAX_LOG_LINE_LENGTH = 2000
const MAX_LOG_LINES = 1000
// Logs stay in memory until the app quits, so only the latest downloads keep theirs
const MAX_LOGGED_DOWNLOADS = 50
const STOP_UNANSWERED_MS = 10_000
// How long quitting waits for a stopped live recording to finish its file
const SHUTDOWN_RECORDING_STOP_MS = 60_000
const DOWNLOAD_STOPPED_ERROR = 'DOWNLOAD_STOPPED_UNEXPECTEDLY'
const TEMPORARY_FOLDER_PREFIX = 'opentubex-download-'
// Names the process whose download uses a temporary folder
const TEMPORARY_FOLDER_OWNER_FILE = '.opentubex-owner'
const TEMPORARY_FOLDER_LEGACY_MAX_AGE_MS = 24 * 60 * 60 * 1000

/**
 * Whether a download may still use a temporary folder. Development and test
 * instances can run at the same time and share the downloads folder, so a
 * folder is in use while the process that made it runs.
 * @param {string} folder
 */
async function isTemporaryDownloadFolderInUse(folder) {
  const pid = Number.parseInt(await readFile(join(folder, TEMPORARY_FOLDER_OWNER_FILE), 'utf8').catch(() => ''), 10)
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    // Older versions wrote no owner file, and a new one is empty for a moment, so only folders
    // unchanged for a day are left over
    try {
      return Date.now() - (await stat(folder)).mtimeMs < TEMPORARY_FOLDER_LEGACY_MAX_AGE_MS
    } catch {
      return false
    }
  }
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/**
 * Removes the temporary folders of downloads that a crash or forced quit left
 * behind, which can hold gigabytes of partial media. Queued and paused
 * downloads keep theirs to continue from their partial files.
 * @param {string} folder
 * @param {string} prefix
 * @param {Set<string>} keptFolders
 * @param {boolean} [needsOwner] whether to leave folders without the owner file that older versions didn't write
 */
async function removeStaleTemporaryDownloadFolders(folder, prefix, keptFolders, needsOwner = false) {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    // Symbolic links are not directories here, so their targets stay untouched
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue
    const temporaryFolder = join(folder, entry.name)
    if (keptFolders.has(resolve(temporaryFolder)) || await isTemporaryDownloadFolderInUse(temporaryFolder)) continue
    if (needsOwner && !await isOwnedTemporaryDownloadFolder(temporaryFolder)) continue
    await rm(temporaryFolder, { recursive: true, force: true })
      .catch(error => console.warn('Could not remove a left over temporary download folder', error))
  }
}

/** The download folder setting, which is empty while downloads go to the system's downloads folder */
async function getDownloadFolder() {
  return await readSetting('ytDlpDownloadFolderPath') || app.getPath('downloads')
}

/**
 * The folders that the user picked for templates. The renderer names the
 * folder of a download, so only these are accepted.
 * @returns {Promise<string[]>}
 */
async function getTemplateDownloadFolders() {
  const folders = await readSetting(TEMPLATE_DOWNLOAD_FOLDERS_SETTING)
  return Array.isArray(folders) ? folders : []
}

/**
 * Whether a path names a temporary folder the app made for a download, in the
 * download folder or the app's temporary folder, so a corrupted download record
 * cannot reuse or remove another folder.
 * @param {unknown} folder
 * @param {string} downloadFolder
 * @returns {folder is string}
 */
function isTemporaryDownloadFolderPath(folder, downloadFolder) {
  // `..` after a symbolic link would resolve elsewhere than its lexical parent
  if (typeof folder !== 'string' || !isAbsolute(folder) || resolve(folder) !== folder) return false
  const parent = resolve(folder, '..')
  const name = basename(folder)
  return (parent === resolve(downloadFolder) && name.startsWith(`.${TEMPORARY_FOLDER_PREFIX}`)) ||
    (parent === resolve(app.getPath('temp')) && name.startsWith(TEMPORARY_FOLDER_PREFIX))
}

/**
 * The temporary folder an earlier run of a download left behind, which yt-dlp
 * continues the partial files in instead of starting over.
 * @param {unknown} folder
 * @param {string} downloadFolder
 * @returns {Promise<string | null>}
 */
async function findReusableTemporaryDownloadFolder(folder, downloadFolder) {
  if (!isTemporaryDownloadFolderPath(folder, downloadFolder)) return null
  try {
    // A symbolic link could point yt-dlp's partial files anywhere
    if (!(await lstat(folder)).isDirectory()) return null
  } catch {
    return null
  }
  // Another instance that shares the download folder may still use it
  const owner = await readFile(join(folder, TEMPORARY_FOLDER_OWNER_FILE), 'utf8').catch(() => '')
  if (Number.parseInt(owner, 10) !== process.pid && await isTemporaryDownloadFolderInUse(folder)) return null
  return folder
}

/**
 * How much of a download its kept temporary folder already holds.
 * @param {string} folder
 */
async function getTemporaryDownloadFolderSize(folder) {
  let size = 0
  try {
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) size += (await lstat(join(entry.parentPath, entry.name)).catch(() => null))?.size ?? 0
    }
  } catch {}
  return size
}

/**
 * Whether a path names a temporary folder with the file that the app writes
 * into each one it makes, which also proves it after the download folder changed.
 * @param {unknown} folder
 * @returns {Promise<boolean>}
 */
async function isOwnedTemporaryDownloadFolder(folder) {
  if (typeof folder !== 'string' || !isAbsolute(folder) || resolve(folder) !== folder ||
    !basename(folder).replace(/^\./, '').startsWith(TEMPORARY_FOLDER_PREFIX)) return false
  try {
    return (await lstat(folder)).isDirectory() && (await lstat(join(folder, TEMPORARY_FOLDER_OWNER_FILE))).isFile()
  } catch {
    return false
  }
}

/**
 * @param {string} folder
 * @returns {Promise<string | null>} the folder if it could not be deleted
 */
async function deleteTemporaryDownloadFolder(folder) {
  try {
    if (isTemporaryDownloadFolderPath(folder, await getDownloadFolder()) || await isOwnedTemporaryDownloadFolder(folder)) {
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
    return null
  } catch (error) {
    console.warn('Could not remove temporary download folder', error)
    return folder
  }
}

/**
 * Running and failed deletions, which a factory reset waits for and reports
 * @type {Set<Promise<string | null>>}
 */
const temporaryDownloadFolderDeletions = new Set()

/**
 * Deletes the partial files of a download that will not continue.
 * @param {YtDlpDownloadStatus} record
 */
function discardTemporaryDownloadFolder(record) {
  const folder = record.temporaryFolder
  delete record.temporaryFolder
  if (folder === undefined) return
  const deletion = deleteTemporaryDownloadFolder(folder)
  temporaryDownloadFolderDeletions.add(deletion)
  deletion.then(undeletedFolder => {
    if (undeletedFolder === null) temporaryDownloadFolderDeletions.delete(deletion)
  })
}

/**
 * Custom arguments can `--print` lines that look like yt-dlp's own output, so
 * only paths inside the folders of the download are recorded as its files.
 * @param {string} path
 * @param {string[]} folders
 */
function isPathInsideFolders(path, folders) {
  return folders.some((folder) => {
    const relativePath = relative(resolve(folder), resolve(path))
    return relativePath !== '' && relativePath !== '..' &&
      !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath)
  })
}

let downloadCounter = 0
let downloadQueuePositionCounter = 0
const enqueueDownloadRecordsSave = createSerialQueue()
// Imports, and what else changes finished entries, run one at a time, as an
// import whose list can't be saved brings back the entries it replaced
const enqueueRecordsChange = createSerialQueue()
const retryingDownloadIds = new Set()
let downloadQueueDrainRunning = false
let downloadQueueDrainRequested = false
let runningDownloadCount = 0
let persistedDownloadQueueRestorePromise = null
let shuttingDownDownloads = false
let downloadQueuePaused = false
let downloadQueuePauseAllRequested = false
let powerSourceListenersAdded = false
/** @type {ReturnType<typeof downloadManagedFfmpeg> | null} */
let missingFfmpegInstall = null
/** @type {NodeJS.Timeout | null} */
let powerSourcePollTimer = null

/**
 * A playlist download can run several yt-dlp processes, which `children` holds until they exit.
 * @type {Map<number, { children: Set<import('node:child_process').ChildProcess>, cancelled: boolean, paused: boolean, restarting: boolean, restartStatus: 'queued' | 'paused', resumeStatus?: string }>}
 */
const activeDownloads = new Map()
// Downloads run in their own process groups, so the terminal's SIGINT or
// SIGHUP no longer reaches them. Stop any that `shutdownYtDlpDownloads` did not.
process.on('exit', () => {
  for (const { children } of activeDownloads.values()) {
    for (const child of children) killProcessTreeSync(child)
  }
})

/**
 * @param {{ children: Set<import('node:child_process').ChildProcess> }} entry
 * @param {NodeJS.Signals} [signal]
 */
function signalDownload(entry, signal) {
  const signalled = []
  let failed = false
  for (const child of entry.children) {
    if (signalProcessTree(child, signal)) signalled.push(child)
    // A part that exited before its close event needs no signal.
    else if (child.exitCode === null && child.signalCode === null) failed = true
  }
  // A pause stops every part or none, so continue the parts it stopped.
  if (failed && signal === 'SIGSTOP') {
    for (const child of signalled) signalProcessTree(child, 'SIGCONT')
  }
  return !failed
}
/** @type {Map<number, YtDlpDownloadStatus>} */
const downloadRecords = new Map()
const MAX_SAVED_FILELESS_DOWNLOAD_RECORDS = 200
/** @param {YtDlpDownloadStatus} record */
const isFilelessDownload = record => ['failed', 'cancelled', 'skipped'].includes(record.status) && !(record.destinations?.length > 0)
/** @type {Map<number, (slots: number) => void>} */
const queuedDownloadWaiters = new Map()
/** @type {Map<number, number>} how many slots a queued download can use */
const queuedDownloadSlotDemands = new Map()
const individuallyResumedDownloadIds = new Set()
/**
 * Queued and paused downloads that will wait for a slot but have no waiter
 * yet: persisted ones until their restart registers one, and new ones while
 * their record is saved. Queue actions treat them like waiting downloads.
 * @type {Set<number>}
 */
const startingDownloadIds = new Set()
/**
 * Queued downloads that were granted a slot and prepare to start, so a
 * Resume after a Pause meanwhile lets them continue instead of restarting.
 * @type {Set<number>}
 */
const preparingDownloadIds = new Set()
/** @type {Promise<void> | null} */
let downloadRecordsLoadPromise = null

function getDownloadRecordsPath() {
  return join(app.getPath('userData'), 'downloads.json')
}

/** @type {((download: YtDlpDownloadStatus) => void) | null} */
let finishedDownloadListener = null

/**
 * @param {typeof finishedDownloadListener} listener called when a download the
 * user started completes or fails, as often as the renderers announce it
 */
export function setFinishedDownloadListener(listener) {
  finishedDownloadListener = listener
}

/** @type {((id: number) => unknown) | null} */
let endedDownloadListener = null

/**
 * @param {typeof endedDownloadListener} listener called when a download
 * completes, fails, is cancelled or skipped, also while no window is open
 */
export function setEndedDownloadListener(listener) {
  endedDownloadListener = listener
}

/**
 * The phase details only describe a running process, so saved and ended records drop them.
 * @template {Partial<YtDlpDownloadStatus>} T
 * @param {T} record
 * @returns {T}
 */
function withoutActivity(record) {
  if (record.step === undefined && record.output === undefined && record.stepStartedAt === undefined) return record
  const { step, output, stepStartedAt, ...rest } = record
  return /** @type {T} */ (rest)
}

/**
 * yt-dlp's output of the latest runs of each download, for the log the downloads page shows
 * @type {Map<number, string[]>}
 */
const downloadLogs = new Map()

/** @param {number} id */
function startDownloadLog(id) {
  downloadLogs.delete(id)
  downloadLogs.set(id, [])
  for (const loggedId of downloadLogs.keys()) {
    if (downloadLogs.size <= MAX_LOGGED_DOWNLOADS) break
    downloadLogs.delete(loggedId)
  }
}

/**
 * @param {number} id
 * @param {string} line
 */
function appendDownloadLog(id, line) {
  const log = downloadLogs.get(id)
  if (!log) return
  log.push(cleanOutputLine(line, MAX_LOG_LINE_LENGTH))
  if (log.length > MAX_LOG_LINES) log.splice(0, log.length - MAX_LOG_LINES)
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {number} id
 * @returns {string[] | null} null when this session has not run the download
 */
export function handleYtDlpGetDownloadLog(event, id) {
  if (!Number.isInteger(id)) return null
  const log = downloadLogs.get(id)
  return log ? [...log] : null
}

/**
 * A record as the renderers get it. Logs stay only until the app quits, so it says which have one.
 * @param {YtDlpDownloadStatus} record
 */
function sharedRecord(record) {
  return downloadLogs.has(record.id) ? { ...record, hasLog: true } : { ...record }
}

function broadcastDownloadStatus(record) {
  sendToAppWindows(IpcChannels.YT_DLP_DOWNLOAD_STATUS, sharedRecord(record))
  if (['completed', 'failed', 'cancelled', 'skipped'].includes(record.status) && endedDownloadListener) {
    Promise.resolve(endedDownloadListener(record.id))
      .catch(error => console.error('Failed to handle an ended download', error))
  }
  // Automatic downloads have notifications of their own.
  if (record.automatic !== true && (record.status === 'completed' || record.status === 'failed')) {
    finishedDownloadListener?.({ ...record })
  }
}

function setPendingDownloadStatus(status) {
  const waitingIds = [...queuedDownloadWaiters.keys(), ...startingDownloadIds]
  const pendingIds = status === 'paused'
    ? waitingIds.filter(id => !individuallyResumedDownloadIds.has(id))
    : waitingIds
  const updated = updatePendingDownloadStatuses(
    downloadRecords,
    pendingIds,
    status
  )
  for (const record of updated) {
    broadcastDownloadStatus(record)
  }
  return updated
}

async function getDownloadQueueSettings() {
  return {
    concurrency: normalizeDownloadConcurrency(await readSetting('ytDlpMaxConcurrentDownloads')),
  }
}

/**
 * Electron cannot detect metered connections, so charging is the only
 * automatic download requirement on desktop.
 * @returns {Promise<'charging' | null>}
 */
async function getAutomaticDownloadWaitingFor() {
  const conditions = await readSetting('ytDlpAutomaticDownloadConditions')
  return Array.isArray(conditions) && conditions.includes('charging') && powerMonitor.isOnBatteryPower() ? 'charging' : null
}

function watchPowerSource(waiting) {
  const drain = () => requestDownloadQueueDrain().catch(error => console.warn('Could not schedule downloads', error))
  if (waiting && !powerSourceListenersAdded) {
    powerSourceListenersAdded = true
    powerMonitor.on('on-ac', drain)
    powerMonitor.on('on-battery', drain)
  }
  // Power source events are not emitted on every platform.
  if (waiting && powerSourcePollTimer === null) {
    powerSourcePollTimer = setInterval(drain, 60_000)
    powerSourcePollTimer.unref()
  } else if (!waiting && powerSourcePollTimer !== null) {
    clearInterval(powerSourcePollTimer)
    powerSourcePollTimer = null
  }
}

async function drainDownloadQueue() {
  if (shuttingDownDownloads) return
  const queueSettings = await getDownloadQueueSettings()
  const automaticWaitingFor = await getAutomaticDownloadWaitingFor()

  let waiting = false
  for (const id of [...queuedDownloadWaiters.keys(), ...startingDownloadIds]) {
    const record = downloadRecords.get(id)
    if (record?.status !== 'queued') continue
    const waitingFor = record.automatic === true ? automaticWaitingFor : null
    waiting ||= waitingFor !== null
    if ((record.waitingFor ?? null) !== waitingFor) {
      record.waitingFor = waitingFor
      broadcastDownloadStatus(record)
    }
  }
  watchPowerSource(waiting)

  while (runningDownloadCount < queueSettings.concurrency) {
    const next = [...queuedDownloadWaiters.keys(), ...startingDownloadIds]
      .map(id => downloadRecords.get(id))
      .filter(record => record?.status === 'queued' && !record.waitingFor && (
        !downloadQueuePaused || individuallyResumedDownloadIds.has(record.id)
      ))
      .sort(compareQueuedDownloads)[0]
    // A download ahead in the queue that is still starting goes first, so
    // later ones wait until it registers its waiter.
    if (!next || !queuedDownloadWaiters.has(next.id)) return

    const resolve = queuedDownloadWaiters.get(next.id)
    // A playlist also takes the other free slots for parallel processes.
    const slots = Math.min(queuedDownloadSlotDemands.get(next.id) ?? 1, queueSettings.concurrency - runningDownloadCount)
    queuedDownloadWaiters.delete(next.id)
    queuedDownloadSlotDemands.delete(next.id)
    runningDownloadCount += slots
    resolve?.(slots)
  }
}

export async function requestDownloadQueueDrain() {
  downloadQueueDrainRequested = true
  if (downloadQueueDrainRunning) return
  downloadQueueDrainRunning = true
  try {
    while (downloadQueueDrainRequested) {
      downloadQueueDrainRequested = false
      await drainDownloadQueue()
    }
  } finally {
    downloadQueueDrainRunning = false
  }
}

/**
 * @param {number} id
 * @param {number} demand
 * @returns {Promise<number>} the number of slots granted, or 0 if the download was cancelled
 */
function waitForDownloadSlot(id, demand) {
  return new Promise(resolve => {
    queuedDownloadWaiters.set(id, resolve)
    queuedDownloadSlotDemands.set(id, demand)
    if (downloadQueuePaused && setPendingDownloadStatus('paused').length > 0) {
      saveDownloadRecords().catch(error => console.warn('Could not save download history', error))
    }
    requestDownloadQueueDrain().catch(error => console.warn('Could not schedule downloads', error))
  })
}

function cancelQueuedDownload(id) {
  individuallyResumedDownloadIds.delete(id)
  const resolve = queuedDownloadWaiters.get(id)
  if (!resolve) return false
  queuedDownloadWaiters.delete(id)
  queuedDownloadSlotDemands.delete(id)
  resolve(0)
  return true
}

function releaseDownloadSlot(count = 1) {
  runningDownloadCount = Math.max(0, runningDownloadCount - count)
  requestDownloadQueueDrain().catch(error => console.warn('Could not schedule downloads', error))
}

function loadDownloadRecords() {
  downloadRecordsLoadPromise ??= (async () => {
    // A failed read must not leave the history empty, as the next save would
    // replace it and automatic downloads would fetch every video again.
    const records = await readJsonState(getDownloadRecordsPath(), 'download history', Array.isArray) ?? []
    for (const record of records) {
      if (Number.isInteger(record?.id) && typeof record.title === 'string' &&
        ['queued', 'paused', 'completed', 'failed', 'cancelled', 'skipped'].includes(record.status)) {
        const normalizedRecord = {
          ...record,
          queuePosition: Number.isFinite(record.queuePosition) ? record.queuePosition : record.id,
          destinations: Array.isArray(record.destinations) && record.destinations.length > 0
            ? record.destinations
            : [record.destination].filter(destination => typeof destination === 'string'),
          subtitleFiles: Array.isArray(record.subtitleFiles) ? record.subtitleFiles.filter(path => typeof path === 'string') : [],
        }
        if (!downloadRecords.has(record.id)) downloadRecords.set(record.id, normalizedRecord)
        downloadCounter = Math.max(downloadCounter, record.id)
        downloadQueuePositionCounter = Math.max(downloadQueuePositionCounter, normalizedRecord.queuePosition)
      }
    }
  })().catch(error => {
    downloadRecordsLoadPromise = null
    throw error
  })
  return downloadRecordsLoadPromise
}

function hasAutomaticDownloadRecord(videoId, restartedId) {
  return [...downloadRecords.values()].some(record => (
    record.id !== restartedId && record.videoId === videoId && ['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused', 'completed', 'skipped'].includes(record.status)
  ))
}

/** @type {Promise<void> | null} */
let pendingDownloadRecordsSave = null

function saveDownloadRecords() {
  // A download changes status several times in a row, and each change asked for
  // a write of the whole history. Changes made before a queued write starts
  // share it, as it saves the records it finds when it runs.
  if (pendingDownloadRecordsSave !== null) return pendingDownloadRecordsSave
  const save = enqueueDownloadRecordsSave(async () => {
    if (pendingDownloadRecordsSave === save) pendingDownloadRecordsSave = null
    // Saved records the history could not read yet would be lost.
    await loadDownloadRecords()
    const records = [...downloadRecords.values()]
      .map(record => withoutActivity(['preparing', 'downloading', 'processing', 'pausing'].includes(record.status)
        ? { ...record, status: record.status === 'pausing' ? 'paused' : 'queued', speed: null, eta: null }
        : record))
    // Completed and unfinished downloads stay listed and playable. Records
    // without a file have their own limit, so recent failures stay retryable
    // however many downloads completed.
    // Downloads imported from another app stay until the user clears them.
    const isLimited = record => isFilelessDownload(record) && record.imported !== true
    let excessRecords = records.filter(isLimited).length - MAX_SAVED_FILELESS_DOWNLOAD_RECORDS
    const savedRecords = records.filter(record => {
      if (excessRecords <= 0 || !isLimited(record)) return true
      excessRecords--
      return false
    })
    // Write atomically so a crash mid-write cannot wipe the download history
    // and reset the id counter.
    return writeFileAtomic(getDownloadRecordsPath(), JSON.stringify(savedRecords))
  })
  pendingDownloadRecordsSave = save
  return save
}

export function flushYtDlpDownloadRecords() {
  return enqueueDownloadRecordsSave(() => {})
}

/**
 * Downloads that quitting would interrupt. Paused ones continue later just the same.
 * @returns {number}
 */
export function getRunningYtDlpDownloadCount() {
  if (shuttingDownDownloads) return 0
  return [...activeDownloads.values()].filter(entry => !entry.paused).length
}

/**
 * Stops live recordings like their Stop button, so yt-dlp keeps what they
 * recorded, and terminates a recording that ignores the interrupt or takes
 * too long to finish its file.
 * @param {{ child?: import('node:child_process').ChildProcess, phase: string, done?: boolean, stopRequestedAt?: number }[]} parts
 */
async function stopLiveRecordings(parts) {
  const requestedAt = Date.now()
  const deadline = requestedAt + SHUTDOWN_RECORDING_STOP_MS
  await Promise.all(parts.map(async (part) => {
    const child = /** @type {import('node:child_process').ChildProcess} */ (part.child)
    const closed = new Promise(resolve => child.once('close', resolve))
    // A recording that its Stop button or the stream's end already stops only finishes its file
    if (part.phase !== 'processing' && part.stopRequestedAt === undefined) {
      part.stopRequestedAt = requestedAt
      part.phase = 'processing'
      if (!await interruptProcess(child)) {
        signalProcessTree(child)
        return
      }
    }
    // The progress handling sets the phase back once FFmpeg keeps recording
    // past STOP_UNANSWERED_MS, while finishing the file reports no progress.
    while (!part.done && part.phase !== 'downloading' && Date.now() < deadline) {
      await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 250))])
    }
    if (!part.done) signalProcessTree(child)
  }))
}

export async function shutdownYtDlpDownloads() {
  shuttingDownDownloads = true
  const children = [...activeDownloads.values()].flatMap(({ children }) => [...children])
  const settled = children.map(child => new Promise((resolve) => {
    child.once('close', resolve)
    child.once('error', resolve)
  }))

  for (const [id, entry] of activeDownloads) {
    // A live recording ends with what it recorded instead of starting over,
    // unless other videos of its playlist download still run beside it.
    const unfinishedParts = (entry.parts ?? []).filter(part => !part.done)
    if (!entry.paused && unfinishedParts.length > 0 && unfinishedParts.every(part => part.live === true)) {
      stopLiveRecordings(unfinishedParts.filter(part => part.child))
        .catch(error => console.warn('Could not stop a live recording', error))
      continue
    }
    entry.restarting = true
    const record = downloadRecords.get(id)
    entry.restartStatus = record && ['paused', 'pausing'].includes(record.status) ? 'paused' : 'queued'
    if (entry.paused) signalDownload(entry, 'SIGCONT')
    signalDownload(entry)
  }

  await Promise.allSettled(settled)
  await saveDownloadRecords()
}

/**
 * The files of every listed download, including those the user added.
 * @returns {Promise<string[]>}
 */
export async function getYtDlpDownloadPaths() {
  await loadDownloadRecords()
  return [...downloadRecords.values()].flatMap(record => [
    record.destination, record.chatFile, ...record.destinations ?? [], ...record.subtitleFiles ?? []
  ].filter(path => typeof path === 'string'))
}

/**
 * Stops all downloads until the next start and deletes their partial files,
 * which no start could find anymore once the download history is gone.
 * @returns {Promise<string[]>} the folders that could not be deleted
 */
export async function discardUnfinishedYtDlpDownloads() {
  await loadDownloadRecords()
  await shutdownYtDlpDownloads()
    .catch(error => console.warn('Could not save download history', error))
  const undeletedFolders = await Promise.all([
    ...[...downloadRecords.values()].flatMap(({ temporaryFolder }) => temporaryFolder === undefined ? [] : deleteTemporaryDownloadFolder(temporaryFolder)),
    // Downloads that ended, whose records no longer name their folder
    ...temporaryDownloadFolderDeletions
  ])
  return undeletedFolders.filter(folder => folder !== null)
}

/** Continues the stopped downloads after all, without their deleted partial files. */
export function resumeYtDlpDownloads() {
  shuttingDownDownloads = false
  persistedDownloadQueueRestorePromise = null
  restoreYtDlpDownloadQueue()
    .then(() => requestDownloadQueueDrain())
    .catch(error => console.warn('Could not restore the download queue', error))
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {YtDlpDownloadPayload} incomingPayload
 * @param {boolean} automaticDownloadAuthorized
 * @param {boolean} [automaticDiscoveryPreviouslyAuthorized]
 * @param {(result: { id: number }) => void} onQueued
 * @param {YtDlpDownloadStatus} [restartedRecord] a persisted queued or paused
 * download this one replaces, keeping its id, status, and queue position. It
 * was accepted when it was added, so only the app itself may pass one.
 * @returns {Promise<{ id: number } | { error: string } | { skipped: string } | null>}
 */
async function startYtDlpDownload(
  event,
  incomingPayload,
  automaticDownloadAuthorized,
  automaticDiscoveryPreviouslyAuthorized = false,
  onQueued,
  restartedRecord
) {
  // Retries get here after awaiting other work, during which the frame can
  // navigate away, so the sender is checked again.
  if ((!restartedRecord && !isTrustedSender(event)) ||
    typeof incomingPayload !== 'object' || incomingPayload === null) {
    return null
  }

  const payload = restartedRecord
    ? incomingPayload
    : incomingPayload.automatic === true && automaticDownloadAuthorized
      ? await authorizeAutomaticDownload(incomingPayload, automaticDiscoveryPreviouslyAuthorized)
      : incomingPayload.automatic === true ? null : incomingPayload
  if (payload === null || (!restartedRecord && payload.automatic !== true && !event.sender.isFocused())) {
    return null
  }

  if (await readSetting('enableDownloads') === false) {
    return { error: 'downloads-disabled' }
  }

  if (!['video', 'audio', 'subtitles', 'custom'].includes(payload.mode)) {
    return null
  }

  const subtitlesOnly = payload.mode === 'subtitles'
  const subtitleFormat = typeof payload.subtitleFormat === 'string' && SUBTITLE_FORMATS.includes(payload.subtitleFormat)
    ? payload.subtitleFormat
    : ''

  const globalCustomArgsSetting = await readSetting('ytDlpDownloadCustomArgs')
  const globalCustomArgs = typeof globalCustomArgsSetting === 'string' && globalCustomArgsSetting.trim() !== ''
    ? splitArguments(globalCustomArgsSetting)
    : []
  const customArgs = typeof payload.customArgs === 'string' && payload.customArgs.trim() !== ''
    ? splitArguments(payload.customArgs)
    : []
  if ([...globalCustomArgs, ...customArgs].some(isDeniedCustomArgument)) {
    return { error: 'unsupported-custom-argument' }
  }
  if (!isSafeDownloadFilenameTemplate(payload.filenameTemplate)) {
    return { error: 'invalid-filename-template' }
  }
  if (payload.folder && !(await getTemplateDownloadFolders()).includes(payload.folder)) {
    return { error: 'download-folder-unavailable' }
  }

  if (payload.videoIds !== undefined && (!Array.isArray(payload.videoIds) ||
    payload.videoIds.some(videoId => !isVideoId(videoId)))) {
    return { error: 'invalid-video-ids' }
  }

  const videoIds = Array.isArray(payload.videoIds)
    ? payload.videoIds
    : []
  if (videoIds.length > MAX_LOCAL_PLAYLIST_VIDEOS) {
    return { error: 'too-many-videos' }
  }
  const isRemotePlaylist = payload.isPlaylist === true && typeof payload.playlistId === 'string' &&
    PLAYLIST_ID_REGEX.test(payload.playlistId) && videoIds.length === 0
  const isSingleVideo = isVideoId(payload.videoId)

  const isExternalMedia = payload.externalUrl !== undefined
  if (isExternalMedia && (!isYtDlpMediaUrl(payload.externalUrl) || payload.automatic === true || payload.isPlaylist === true || isSingleVideo || videoIds.length > 0)) {
    return { error: 'invalid-media-url' }
  }
  if (!isExternalMedia && !isRemotePlaylist && !isSingleVideo && videoIds.length === 0) {
    return null
  }

  await loadDownloadRecords()

  if (payload.automatic === true && isSingleVideo && hasAutomaticDownloadRecord(payload.videoId, restartedRecord?.id)) {
    return { skipped: 'already-downloaded' }
  }

  // yt-dlp's own lines show IDs unescaped, and those of a media file come from
  // its address, such as a feed's enclosure, where an encoded line break could
  // start a line of its own. Only the lines with this download's token record
  // files and their metadata, or mark the download live.
  const lineToken = randomBytes(16).toString('hex')
  const FINAL_PATH_PREFIX = `__OPENTUBEX_FILE_${lineToken}__:`
  const FINAL_METADATA_PREFIX = `__OPENTUBEX_METADATA_${lineToken}__:`
  const FINAL_SUBTITLES_PREFIX = `__OPENTUBEX_SUBTITLES_${lineToken}__:`
  const FINAL_CHAT_PREFIX = `__OPENTUBEX_CHAT_${lineToken}__:`
  const LIVE_LINE_PREFIX = `__OPENTUBEX_LIVE_${lineToken}__:`
  // yt-dlp would otherwise load a yt-dlp.conf from the download folder, which
  // anything that saves there can write, and run its `--exec` commands.
  const args = [
    '--ignore-config',
    ...YT_DLP_UTF8_OUTPUT_ARGUMENTS,
    '--newline',
    '--progress',
    '--print',
    // As JSON, so that the fields cannot add fields or lines of their own
    `after_move:${FINAL_PATH_PREFIX}%(id)j\t%(duration)j\t%(width)j\t%(height)j\t%(filepath)j`,
    '--print',
    `${subtitlesOnly ? 'video' : 'after_move'}:${FINAL_METADATA_PREFIX}%(id)j\t%(title)j\t%(thumbnail|null)j\t%(channel,uploader|null)j\t%(channel_id|null)j`,
    // The paths of the subtitle files yt-dlp wrote, in the temporary folder. Only the
    // paths, as the subtitles themselves can also be in `requested_subtitles`.
    ...subtitlesOnly ? [] : ['--print', `after_move:${FINAL_SUBTITLES_PREFIX}%(filepath)j\t%(requested_subtitles.:.filepath)j`],
    // Where opentubex_twitch_chat.py saved the chat, after the `after_move` prints. Another
    // download of the VOD can save one under the same name at the same time.
    ...savesTwitchChat(payload) ? ['--print', `after_video:${FINAL_CHAT_PREFIX}%(requested_downloads.:.opentubex_chat_file)j`] : [],
    // yt-dlp records live streams with FFmpeg, which reports no progress to yt-dlp.
    // Outside quiet mode, FFmpeg would also print its statistics, which end in carriage
    // returns instead of line breaks, and stream details among yt-dlp's errors.
    '--downloader-args',
    'ffmpeg:-progress pipe:1 -nostats -loglevel error'
  ]

  await pushProxyArgument(args)

  const ffmpeg = await resolveExecutable('ytDlpFfmpegSource', 'ytDlpFfmpegPath', 'ffmpeg')

  // Missing managed tools are installed once the download gets its turn, so it
  // is listed and shows the installation meanwhile.
  /** @type {{ missing: () => boolean, install: () => Promise<{ error: string } | null> }[]} */
  const toolInstalls = []
  if (ffmpeg.source === 'managed') {
    const ffprobe = await resolveFfprobeExecutable()
    // An installation places both files before it validates them, so wait for one in progress
    const missing = () => missingFfmpegInstall !== null || !existsSync(ffmpeg.executable) || !existsSync(ffprobe.executable)
    toolInstalls.push({
      missing,
      install: async () => {
        if (!missing()) return null
        // downloads that start together share one FFmpeg installation
        missingFfmpegInstall ??= downloadManagedFfmpeg().finally(() => {
          missingFfmpegInstall = null
        })
        const result = await missingFfmpegInstall
        return 'error' in result ? { error: result.error } : null
      }
    })

    args.push('--ffmpeg-location', ffmpeg.executable)
  } else if (ffmpeg.executable !== 'ffmpeg') {
    args.push('--ffmpeg-location', ffmpeg.executable)
  }

  /** @type {string} */
  const downloadFolder = payload.folder || await getDownloadFolder()
  // The global custom arguments lead these, so they can keep a playlist in one process.
  const { args: builtArgs, truncatesLongTitles, directoryFields } =
    buildYtDlpDownloadArguments(payload, typeof globalCustomArgsSetting === 'string' ? globalCustomArgsSetting : '')
  const commandArgs = builtArgs.map(arg => arg === `video:${LIVE_PREFIX}%(is_live)s\t%(duration|)s`
    ? `video:${LIVE_LINE_PREFIX}%(is_live)s\t%(duration|)s`
    : arg)
  // Before the custom arguments, which can pick another browser
  if (isExternalMedia) args.push(...ytDlpImpersonationArguments(payload.externalUrl))
  // Custom arguments follow the destination, so an option missing its value
  // cannot take `--paths` as its value. Each process appends its own URLs.
  args.push('--paths', downloadFolder, ...splitDownloadArguments(payload, commandArgs, 1).shared)

  if (!isExternalMedia && usesYtDlpCookiesFor(await readSetting('ytDlpCookieUses'), 'downloads') &&
    await readSetting('ytDlpPlaybackAuthMode') !== 'none') {
    const authenticationError = await pushYtDlpPlaybackAuthenticationArguments(args)
    if (authenticationError !== null) return { error: authenticationError }
  }

  const { source, executable } = await resolveExecutable('ytDlpSource', 'ytDlpPath', 'yt-dlp')

  if (source === 'managed') {
    toolInstalls.push({
      missing: () => !existsSync(executable),
      install: async () => {
        if (existsSync(executable)) return null
        const result = await downloadManagedYtDlp()
        return 'error' in result ? { error: result.error } : null
      }
    })
  }

  // Authorization and executable setup contain awaits, so another refresh can
  // start the same video after the initial fast-path check above.
  if (payload.automatic === true && isSingleVideo && hasAutomaticDownloadRecord(payload.videoId, restartedRecord?.id)) {
    return { skipped: 'already-downloaded' }
  }

  // The restarted record stays listed until now, so controls used meanwhile
  // reached it. One that was cancelled or removed must not start.
  if (restartedRecord && (downloadRecords.get(restartedRecord.id) !== restartedRecord ||
    !['queued', 'paused'].includes(restartedRecord.status))) {
    return null
  }
  const id = restartedRecord?.id ?? ++downloadCounter
  /** @type {YtDlpDownloadStatus} */
  const status = {
    id,
    videoId: isSingleVideo ? payload.videoId : '',
    playlistId: typeof payload.playlistId === 'string' ? payload.playlistId.slice(0, 128) : '',
    playlistKey: typeof payload.playlistKey === 'string' ? payload.playlistKey.slice(0, 255) : '',
    title: typeof payload.title === 'string'
      ? payload.title.slice(0, 255)
      : (isSingleVideo ? payload.videoId : isRemotePlaylist ? payload.playlistId : ''),
    thumbnail: typeof payload.thumbnail === 'string' ? payload.thumbnail.slice(0, 2048) : '',
    mode: payload.mode,
    template: typeof payload.template === 'string' ? payload.template.slice(0, 255) : '',
    automatic: payload.automatic === true,
    retryPayload: withGlobalSectionsFlag(structuredClone(payload), globalCustomArgsSetting),
    status: restartedRecord?.status ?? (downloadQueuePaused ? 'paused' : 'queued'),
    started: false,
    queuePosition: restartedRecord?.queuePosition ?? ++downloadQueuePositionCounter,
    percent: 0,
    speed: null,
    eta: null,
    destination: null,
    destinations: [],
    // A restarted playlist can reuse the subtitles of the videos it finished,
    // which keep the time they were first written.
    subtitleFiles: [...restartedRecord?.subtitleFiles ?? []],
    files: [],
    titleTruncated: false,
    estimatedSizeBytes: Number.isSafeInteger(payload.estimatedSizeBytes) && payload.estimatedSizeBytes > 0
      ? payload.estimatedSizeBytes
      : undefined,
    availableSpaceBytes: undefined,
    spaceWarning: null,
    // A live recording would join two parts of the stream, so it starts over in a new folder
    temporaryFolder: restartedRecord?.live === true ? undefined : restartedRecord?.temporaryFolder,
    errorMessage: null
  }
  downloadRecords.set(id, status)
  startingDownloadIds.add(id)

  let lastSent = 0
  /** @type {NodeJS.Timeout | null} */
  let pendingSend = null

  /**
   * @param {boolean} [force]
   */
  function sendStatus(force = false) {
    const now = Date.now()
    if (!force && now - lastSent < 500) {
      // A line that yt-dlp follows with a long silence, such as the start of a
      // conversion, still reaches the row.
      pendingSend ??= setTimeout(() => {
        pendingSend = null
        sendStatus(true)
      }, 500 - (now - lastSent))
      return
    }
    if (pendingSend !== null) {
      clearTimeout(pendingSend)
      pendingSend = null
    }
    lastSent = now

    broadcastDownloadStatus(status)
  }

  sendStatus(true)
  try {
    await saveDownloadRecords()
  } catch (error) {
    // Without a waiter, the download would stay queued forever
    if (status.status === 'queued' || status.status === 'paused') {
      individuallyResumedDownloadIds.delete(id)
      status.status = 'failed'
      status.errorMessage = 'download-queue-failed'
      sendStatus(true)
    }
    throw error
  } finally {
    // The waiter is registered without another await
    startingDownloadIds.delete(id)
  }
  if (status.automatic && isSingleVideo) {
    // Every feed refresh can try a failed one again, which would add a record
    // each time. The earlier one stays until the new one is saved, and for good
    // if it lists files.
    const replacedIds = [...downloadRecords.values()]
      .filter(record => record.id !== id && record.automatic === true && record.videoId === status.videoId &&
        isFilelessDownload(record))
      .map(record => record.id)
    for (const replacedId of replacedIds) {
      downloadRecords.delete(replacedId)
      downloadLogs.delete(replacedId)
    }
    if (replacedIds.length > 0) {
      sendToAppWindows(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, replacedIds)
      saveDownloadRecords().catch(error => console.warn('Could not save download history', error))
    }
  }
  onQueued({ id })
  // A cancel while saving found no waiter, so one registered now would never resolve
  if (status.status !== 'queued' && status.status !== 'paused') return { id }

  const slots = await waitForDownloadSlot(id, playlistDownloadPartLimit(payload, commandArgs))
  if (slots === 0) {
    return { id }
  }
  preparingDownloadIds.add(id)

  // Keep post-processing inputs away from completed files with the same title
  // and video ID. Put the isolated directory beside the completed files so a
  // sandbox's capacity-limited runtime directory does not hold the media data.
  // Audio extraction otherwise reuses and then deletes an existing video file
  // when both variants have the same source extension.
  // A download stopped by quitting continues in the folder of its earlier run
  let temporaryDownloadFolder = await findReusableTemporaryDownloadFolder(status.temporaryFolder, downloadFolder)
  // Partial files beside the destination become part of it, so they need no more space
  const continuedBytes = temporaryDownloadFolder !== null && resolve(temporaryDownloadFolder, '..') === resolve(downloadFolder)
    ? await getTemporaryDownloadFolderSize(temporaryDownloadFolder)
    : 0
  if (temporaryDownloadFolder === null) {
    try {
      temporaryDownloadFolder = await mkdtemp(join(downloadFolder, `.${TEMPORARY_FOLDER_PREFIX}`))
    } catch {
      try {
        temporaryDownloadFolder = await mkdtemp(join(app.getPath('temp'), TEMPORARY_FOLDER_PREFIX))
      } catch (error) {
        // Another running instance can still use the earlier folder, so it must not be deleted
        delete status.temporaryFolder
        return abortQueuedPreparation(error, error.code === 'ENOENT' ? 'ENOENT' : error.message)
      }
    }
    // An unused earlier folder is removed at the next launch, once no record keeps it
    status.temporaryFolder = temporaryDownloadFolder
    // Saved now, so a download that a crash or a system shutdown stops also continues
    saveDownloadRecords().catch(error => console.warn('Could not save download history', error))
  }
  // Without the owner, another instance would remove the folder only once it is a day old
  await writeFile(join(temporaryDownloadFolder, TEMPORARY_FOLDER_OWNER_FILE), String(process.pid))
    .catch(error => console.warn('Could not mark the temporary download folder', error))
  args.push('--paths', `temp:${temporaryDownloadFolder}`)
  if (directoryFields.length > 0) {
    // Restricted names apply Unicode normalization, which can join an ASCII
    // letter with a following mark into a character that sanitizing removes.
    // This also overrides a `--restrict-filenames` custom argument.
    args.push('--replace-in-metadata', directoryFields.join(','), DOT_FIELD_PATTERN, '_', '--no-restrict-filenames')
  }

  try {
    const fileSystem = await statfs(downloadFolder)
    status.availableSpaceBytes = fileSystem.bavail * fileSystem.bsize
    if (status.estimatedSizeBytes === undefined) {
      status.spaceWarning = 'unknown-estimate'
    } else if (status.availableSpaceBytes < status.estimatedSizeBytes - continuedBytes) {
      // The interruption check below ends the download
      status.status = 'failed'
      status.errorMessage = 'INSUFFICIENT_SPACE'
      sendStatus(true)
    }
  } catch {
    status.spaceWarning = 'space-check-unavailable'
  }

  /**
   * @param {unknown} [error]
   * @param {string} [errorMessage]
   */
  async function abortQueuedPreparation(error, errorMessage = 'download-queue-failed') {
    preparingDownloadIds.delete(id)
    individuallyResumedDownloadIds.delete(id)
    delete status.step
    delete status.stepStartedAt
    if (error) {
      console.error('Could not prepare queued download', error)
      status.status = 'failed'
      status.errorMessage = errorMessage
      sendStatus(true)
    }
    releaseDownloadSlot(slots)
    // A download that stays queued keeps the partial files of its earlier run
    if (!['queued', 'paused'].includes(status.status)) discardTemporaryDownloadFolder(status)
    await saveDownloadRecords()
    return { id }
  }

  function queuedPreparationWasInterrupted() {
    // Keep the download queued for the next launch instead of spawning during shutdown
    if (shuttingDownDownloads || status.status !== 'queued') return true
    if (!downloadQueuePaused || individuallyResumedDownloadIds.has(id)) return false
    status.status = 'paused'
    sendStatus(true)
    return true
  }

  if (queuedPreparationWasInterrupted()) return abortQueuedPreparation()

  if (toolInstalls.some(tool => tool.missing())) {
    status.step = 'setup'
    status.stepStartedAt = Date.now()
    sendStatus(true)
    let setupError = null
    try {
      for (const tool of toolInstalls) {
        setupError = await tool.install()
        if (setupError !== null) break
      }
    } catch (error) {
      setupError = { error: error instanceof Error ? error.message : String(error) }
    }
    // A download cancelled or paused meanwhile does not fail with the installation
    if (queuedPreparationWasInterrupted()) return abortQueuedPreparation()
    if (setupError !== null) {
      showAutomaticDownloadNotification(payload, 'failed', id)
      return abortQueuedPreparation(setupError.error, setupError.error)
    }
    delete status.step
    delete status.stepStartedAt
  }

  try {
    await prependJsRuntimeArgument(executable, args)
    await prependPluginArguments(executable, args)
    const bandwidthLimit = normalizeDownloadBandwidth(
      await readSetting('ytDlpDownloadBandwidthLimit')
    )
    if (bandwidthLimit > 0) {
      const bandwidthShare = Math.max(1, Math.floor(
        bandwidthLimit / (await getDownloadQueueSettings()).concurrency
      ))
      args.push('--limit-rate', `${bandwidthShare}K`)
    }
  } catch (error) {
    return abortQueuedPreparation(error)
  }
  if (queuedPreparationWasInterrupted()) return abortQueuedPreparation()

  preparingDownloadIds.delete(id)
  individuallyResumedDownloadIds.delete(id)
  status.status = 'preparing'
  status.started = true
  const startedAt = Date.now()
  status.stepStartedAt = startedAt
  delete status.step
  delete status.output
  startDownloadLog(id)
  const partArgs = splitDownloadArguments(payload, commandArgs, slots).parts
  // The limit only counts videos, so it cannot change between the request and the split.
  if (partArgs.length < slots) releaseDownloadSlot(slots - partArgs.length)
  /** @type {{ children: Set<import('node:child_process').ChildProcess>, cancelled: boolean, paused: boolean, restarting: boolean, restartStatus: 'queued' | 'paused', resumeStatus?: string, parts: DownloadPart[], showProgress: () => void }} */
  const entry = { children: new Set(), cancelled: false, paused: false, restarting: false, restartStatus: 'queued', parts: [], showProgress: () => {} }
  activeDownloads.set(id, entry)
  showAutomaticDownloadNotification(payload, 'started', id)
  sendStatus(true)

  /** @type {string[]} */
  const stderrLines = []
  // Progress lines also go to stderr, so a playlist's earlier per-video
  // errors do not stay among the last few lines.
  /** @type {string[]} */
  const errorLines = []
  /** @type {Set<string>} */
  const subtitleDestinations = new Set()
  const downloadStartedAt = Date.now()
  const downloadFolders = [downloadFolder, temporaryDownloadFolder]

  /**
   * Keeps what yt-dlp prints for the log, without the progress reports that the row shows.
   * @param {number} partIndex
   * @param {string} line
   */
  function logLine(partIndex, line) {
    if (line.trim() === '' || line.startsWith('__OPENTUBEX_') || FFMPEG_PROGRESS_LINE_REGEX.test(line) ||
      PROGRESS_REGEX.test(line)) return
    appendDownloadLog(id, parts.length > 1 ? `[${partIndex + 1}/${parts.length}] ${line}` : line)
  }

  /**
   * @typedef DownloadPart
   * @property {'preparing' | 'downloading' | 'processing'} phase
   * @property {string} [step] see {@link YtDlpDownloadStatus}
   * @property {string} [output] see {@link YtDlpDownloadStatus}
   * @property {string} stage the phase and step that `stepStartedAt` belongs to
   * @property {number} stepStartedAt
   * @property {number} percent
   * @property {string | null} speed
   * @property {string | null} eta
   * @property {string} [currentVideoId]
   * @property {string} [currentTitle]
   * @property {number | null} [playlistIndex]
   * @property {number | null} [playlistCount]
   * @property {boolean} [live] whether the current video is a live stream
   * @property {number | null} [videoDuration] duration of the current video in seconds, when reported by yt-dlp
   * @property {number} [ffmpegOutTimeSeconds] latest media timestamp emitted by FFmpeg for a non-live download
   * @property {number} [ffmpegSpeedFactor] latest realtime speed multiplier emitted by FFmpeg (e.g. 0.72 for `0.72x`)
   * @property {string | null} [ffmpegSpeed] formatted speed string emitted by FFmpeg (e.g. `0.72x`)
   * @property {number} [recordedSeconds]
   * @property {number} [recordedBytes]
   * @property {number} [stopRequestedAt] when the live recording was asked to stop
   * @property {import('node:child_process').ChildProcess} [child]
   * @property {boolean} done
   * @property {number | null} code
   * @property {Error | null} error
   */
  /** @type {DownloadPart[]} */
  const parts = partArgs.map(() => ({ phase: 'preparing', stage: 'preparing', stepStartedAt: startedAt, percent: 0, speed: null, eta: null, done: false, code: null, error: null }))
  entry.parts = parts
  entry.showProgress = showProgress

  /** @param {DownloadPart} part */
  function partPosition(part) {
    return part.playlistIndex || (videoIds.indexOf(part.currentVideoId ?? '') + 1) || Infinity
  }

  // The row shows the earliest video still in progress, with the speed of all processes.
  // A live recording comes first, so the row offers to stop it instead of pausing it.
  // 2: recording a live stream, 1: processing one, 0: a regular video
  /** @param {DownloadPart} part */
  const liveRank = part => part.live !== true ? 0 : part.phase === 'downloading' ? 2 : 1
  function showProgress() {
    for (const part of parts) {
      const stage = part.step === undefined ? part.phase : `${part.phase}:${part.step}`
      if (part.stage !== stage) {
        part.stage = stage
        part.stepStartedAt = Date.now()
      }
    }
    const unfinished = parts.filter(part => !part.done)
    const topRank = Math.max(...unfinished.map(liveRank))
    const active = unfinished.filter(part => liveRank(part) === topRank)
    const shown = active.reduce((earliest, part) => partPosition(part) < partPosition(earliest) ? part : earliest, active[0] ?? parts[0])
    if (status.status === 'paused' || status.status === 'pausing') {
      entry.resumeStatus = shown.phase
    } else {
      status.status = shown.phase
    }
    status.percent = shown.percent
    status.speed = parts.length === 1 ? shown.speed : (combineDownloadSpeeds(active.map(part => part.speed)) ?? shown.speed)
    status.eta = shown.eta
    status.live = shown.live === true
    status.stepStartedAt = shown.stepStartedAt
    for (const key of /** @type {const} */ (['step', 'output', 'recordedSeconds', 'recordedBytes'])) {
      if (shown[key] === undefined) delete status[key]
      else status[key] = shown[key]
    }
    if (shown.currentVideoId !== undefined) {
      status.currentVideoId = shown.currentVideoId
      status.currentTitle = shown.currentTitle
      status.playlistIndex = shown.playlistIndex
      status.playlistCount = shown.playlistCount
    }
    if (parts.length > 1) {
      status.activeVideos = unfinished.filter(part => part.currentVideoId !== undefined)
        .sort((first, second) => partPosition(first) - partPosition(second))
        .map(part => ({
          videoId: part.currentVideoId ?? '',
          title: part.currentTitle ?? '',
          playlistIndex: part.playlistIndex ?? null,
          status: part.phase,
          ...part.step === undefined ? {} : { step: part.step },
          percent: part.percent,
          live: part.live === true
        }))
    }
  }

  const metadataByVideoId = new Map()

  /**
   * Shows what a process does now, right away when the row's status or step changes.
   * @param {DownloadPart} part
   * @param {{ phase: DownloadPart['phase'], step?: string, percent?: number, speed?: string | null, eta?: string | null }} progress
   * @param {boolean} [immediate] shows other changes right away too
   */
  function setProgress(part, { phase, step, percent = 0, speed = null, eta = null }, immediate = false) {
    const { status: previousStatus, step: previousStep } = status
    Object.assign(part, { phase, step, percent, speed, eta, output: undefined })
    showProgress()
    sendStatus(immediate || previousStatus !== status.status || previousStep !== status.step)
  }

  /**
   * @param {DownloadPart} part
   * @param {string} line
   */
  function handleStdoutLine(part, line) {
    // What yt-dlp prints besides its progress shows what it is doing meanwhile,
    // such as extracting, solving a challenge, waiting, or retrying.
    const isOutput = line.trim() !== '' && !line.startsWith('__OPENTUBEX_') &&
      !FFMPEG_PROGRESS_LINE_REGEX.test(line) && !PROGRESS_REGEX.test(line)
    if (isOutput) {
      part.output = cleanOutputLine(line, MAX_OUTPUT_LINE_LENGTH)
      // The next video of a playlist starts while the row still shows the previous one's processing
      if (EXTRACTION_START_REGEX.test(line) && part.phase !== 'downloading') {
        part.phase = 'preparing'
        delete part.step
        part.percent = 0
        part.speed = null
        part.eta = null
      }
    }
    handleLineContent(part, line)
    if (isOutput) {
      showProgress()
      sendStatus()
    }
  }

  /**
   * @param {DownloadPart} part
   * @param {string} line
   */
  function handleLineContent(part, line) {
    if (line.startsWith('__OPENTUBEX_PREPARING__:')) {
      const [videoId, rawIndex, rawCount, rawTitle] = line.slice('__OPENTUBEX_PREPARING__:'.length).split('\t')
      let title = null
      try { title = JSON.parse(rawTitle) } catch {}
      const index = Number.parseInt(rawIndex, 10)
      const count = Number.parseInt(rawCount, 10)
      part.currentVideoId = isVideoId(videoId) ? videoId : ''
      part.currentTitle = typeof title === 'string' ? title.slice(0, 255) : ''
      part.playlistIndex = index > 0 ? index : null
      part.playlistCount = count > 0 ? count : null
      // The next line reports whether this video is live and its duration
      part.live = false
      delete part.videoDuration
      delete part.ffmpegOutTimeSeconds
      delete part.ffmpegSpeedFactor
      delete part.ffmpegSpeed
      delete part.recordedSeconds
      delete part.recordedBytes
      delete part.stopRequestedAt
    }
    if (line.startsWith(LIVE_LINE_PREFIX)) {
      const [rawLive, rawDuration] = line.slice(LIVE_LINE_PREFIX.length).split('\t')
      part.live = rawLive === 'True'
      const duration = Number(rawDuration)
      part.videoDuration = Number.isFinite(duration) && duration > 0 ? duration : null
      // Pausing checks the row, which has to show a live video before it reports progress
      showProgress()
      sendStatus(true)
      return
    }
    const ffmpegProgress = FFMPEG_PROGRESS_REGEX.exec(line)
    if (ffmpegProgress) {
      const [, key, value] = ffmpegProgress
      if (part.live === true) {
        if (part.stopRequestedAt !== undefined) {
          // FFmpeg ends its report within moments of a stop request. A process that
          // started with interrupts ignored keeps recording, so show that again.
          if (Date.now() - part.stopRequestedAt < STOP_UNANSWERED_MS) return
          delete part.stopRequestedAt
        }
        if (key === 'out_time_us' && /^\d+$/.test(value)) part.recordedSeconds = Number(value) / 1_000_000
        else if (key === 'total_size' && /^\d+$/.test(value)) part.recordedBytes = Number(value)
        else if (key === 'progress' && value === 'continue') {
          setProgress(part, { phase: 'downloading' })
        }
        return
      }
      if (key === 'out_time_us' && /^\d+$/.test(value)) part.ffmpegOutTimeSeconds = Number(value) / 1_000_000
      else if (key === 'speed') {
        const speedMatch = /^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)x$/.exec(value)
        const factor = speedMatch ? Number(speedMatch[1]) : 0
        const valid = Number.isFinite(factor) && factor > 0
        part.ffmpegSpeedFactor = valid ? factor : undefined
        part.ffmpegSpeed = valid ? value : null
      } else if (key === 'progress' && value === 'continue') {
        const duration = expectedDownloadDuration(payload, part.videoDuration)
        const hasPosition = duration !== null && part.ffmpegOutTimeSeconds !== undefined
        setProgress(part, {
          phase: 'downloading',
          percent: hasPosition ? Math.min(100, Math.max(0, (part.ffmpegOutTimeSeconds / duration) * 100)) : 0,
          speed: part.ffmpegSpeed,
          eta: hasPosition && part.ffmpegSpeedFactor !== undefined
            ? formatDownloadEta(Math.max(0, duration - part.ffmpegOutTimeSeconds) / part.ffmpegSpeedFactor)
            : null
        })
      } else if (key === 'progress' && value === 'end') {
        setProgress(part, { phase: 'processing' }, true)
      }
      return
    }
    if (line.startsWith('__OPENTUBEX_PREPARING__:') || line.startsWith(PROCESSING_PREFIX) || line.startsWith('__OPENTUBEX_DOWNLOAD__:finished')) {
      const [postprocessor, , percent] = line.startsWith(PROCESSING_PREFIX) ? line.slice(PROCESSING_PREFIX.length).split('\t') : ['']
      setProgress(part, {
        phase: line.startsWith('__OPENTUBEX_PREPARING__:') ? 'preparing' : 'processing',
        step: POSTPROCESSOR_NAME_REGEX.test(postprocessor) ? postprocessor : undefined,
        percent: Math.min(100, Math.max(0, Number.parseFloat(percent) || 0))
      }, true)
      return
    }
    if (line.startsWith('__OPENTUBEX_DOWNLOAD__:downloading\t')) {
      const [, percent, speed, eta, videoCodec, audioCodec] = line.split('\t')
      setProgress(part, {
        phase: 'downloading',
        step: downloadedStream(videoCodec, audioCodec),
        percent: Number.parseFloat(percent) || 0,
        speed: !speed || /^(Unknown|NA)/.test(speed.trim()) ? null : speed.trim(),
        eta: !eta || /^(Unknown|NA)/.test(eta.trim()) ? null : eta.trim()
      })
      return
    }
    if (line.startsWith(FINAL_METADATA_PREFIX)) {
      const [rawVideoId, rawTitle, rawThumbnail, rawAuthor, rawAuthorId] = line.slice(FINAL_METADATA_PREFIX.length).split('\t')
      try {
        const videoId = JSON.parse(rawVideoId)
        const title = JSON.parse(rawTitle)
        const thumbnail = JSON.parse(rawThumbnail)
        const author = JSON.parse(rawAuthor)
        const authorId = JSON.parse(rawAuthorId)
        const metadata = {
          // yt-dlp only knows the title of the whole video
          title: payload.chapter !== undefined && status.title ? status.title : typeof title === 'string' ? title.slice(0, 255) : '',
          author: typeof author === 'string' ? author.slice(0, 255) : '',
          authorId: typeof authorId === 'string' ? authorId.slice(0, 128) : ''
        }
        metadataByVideoId.set(videoId, metadata)
        for (const file of status.files) {
          if (file.videoId === videoId) Object.assign(file, metadata)
        }
        if (typeof title === 'string' && title !== '') {
          status.titleTruncated ||= truncatesLongTitles &&
            Buffer.byteLength(title, 'utf8') > DOWNLOAD_TITLE_FILENAME_BYTE_LIMIT
        }
        // yt-dlp names media files, such as podcast episodes, after their file,
        // while the feed or page that started the download knows their title and image
        // The title of a chapter's download names the chapter too
        const keepsPayload = field => (isExternalMedia || payload.chapter !== undefined) && typeof payload[field] === 'string' && payload[field] !== ''
        if (videoId === status.videoId || (isExternalMedia && status.videoId === '')) {
          if (!keepsPayload('title') && typeof title === 'string' && title !== '') {
            status.title = title.slice(0, 255)
          }
          if (!keepsPayload('thumbnail')) {
            if (typeof thumbnail === 'string') status.thumbnail = thumbnail.slice(0, 2048)
            else if (thumbnail === null) status.thumbnail = ''
          }
        }
        sendStatus(true)
      } catch {
        // A malformed metadata line must not interfere with the download itself.
      }
      return
    }

    if (line.startsWith(FINAL_PATH_PREFIX)) {
      const fields = line.slice(FINAL_PATH_PREFIX.length).split('\t')
      if (fields.length !== 5) return
      const [videoId, duration, width, height, destination] = fields.map(parseYtDlpPrintedField)
      if (typeof destination !== 'string' || !isPathInsideFolders(destination, downloadFolders)) return
      status.destination = destination
      if (status.destination !== '' && !status.destinations.includes(status.destination)) {
        status.destinations.push(status.destination)
      }
      // Other sites have their own IDs, which only identify the file within its download
      if (typeof videoId === 'string' && (isVideoId(videoId) || isExternalMedia) && status.destination !== '' &&
        !status.files.some(file => file.path === status.destination)) {
        status.files.push({
          ...metadataByVideoId.get(videoId),
          videoId: videoId.slice(0, 256),
          path: status.destination,
          ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
          ...(Number.isInteger(width) && width > 0 ? { width } : {}),
          ...(Number.isInteger(height) && height > 0 ? { height } : {})
        })
      }
      sendStatus(true)
      return
    }

    if (line.startsWith(FINAL_SUBTITLES_PREFIX)) {
      const fields = line.slice(FINAL_SUBTITLES_PREFIX.length).split('\t')
      if (fields.length !== 2) return
      const [destination, subtitlePaths] = fields.map(parseYtDlpPrintedField)
      if (typeof destination !== 'string' || !isPathInsideFolders(destination, downloadFolders) ||
        !Array.isArray(subtitlePaths)) return
      // yt-dlp moves them next to the media file under the same names. Those it
      // embedded are gone, while an older download's file of the same name may
      // remain, so only the ones it changed during this download are recorded.
      for (const subtitlePath of subtitlePaths) {
        if (typeof subtitlePath !== 'string') continue
        const name = basename(subtitlePath)
        if (name === '' || name === '.' || name === '..') continue
        const path = join(dirname(destination), name)
        if (status.subtitleFiles.includes(path) || status.destinations.includes(path)) continue
        try {
          // File systems such as FAT round times down by up to two seconds. A file
          // written right at the start is left behind then, but no older file is taken.
          if (statSync(path).ctimeMs >= downloadStartedAt) status.subtitleFiles.push(path)
        } catch {
          // Embedded subtitles leave no file
        }
      }
      return
    }

    if (line.startsWith(FINAL_CHAT_PREFIX)) {
      const chatFiles = parseYtDlpPrintedField(line.slice(FINAL_CHAT_PREFIX.length))
      const chatFile = Array.isArray(chatFiles) ? chatFiles[0] : undefined
      if (typeof chatFile === 'string' && isPathInsideFolders(chatFile, downloadFolders)) status.chatFile = chatFile
      return
    }

    // Other downloads can embed and delete their subtitle files, so they only record
    // what their `after_move` lines name.
    const subtitleMatch = subtitlesOnly ? SUBTITLE_DESTINATION_REGEX.exec(line) : null
    if (subtitleMatch) {
      const subtitlePath = subtitleMatch[1]
      if (!isPathInsideFolders(subtitlePath, downloadFolders)) return
      subtitleDestinations.add(subtitlePath)
      status.destination = subtitlePath
      if (!status.destinations.includes(subtitlePath)) status.destinations.push(subtitlePath)
      sendStatus(true)
      return
    }
    const progressMatch = PROGRESS_REGEX.exec(line)
    if (progressMatch) {
      setProgress(part, {
        phase: /\bin\s/.test(line) && Number(progressMatch[1]) === 100 ? 'processing' : 'downloading',
        percent: parseFloat(progressMatch[1]),
        speed: progressMatch[2],
        eta: progressMatch[3]
      })
      return
    }

    // The files these lines name are temporary, so only the `after_move` lines record files
    if (POSTPROCESSING_START_REGEX.test(line)) {
      part.phase = 'processing'
      showProgress()
      sendStatus(true)
    }
  }

  /**
   * @param {DownloadPart} part
   * @param {string} line
   */
  function handleStderrLine(part, line) {
    // `--print` writes the file and metadata sentinels to stdout. Extractor and
    // server text can reach stderr, so sentinels found there are ignored.
    if (!line.startsWith(FINAL_PATH_PREFIX) && !line.startsWith(FINAL_METADATA_PREFIX) &&
      !line.startsWith(FINAL_SUBTITLES_PREFIX) && !line.startsWith(FINAL_CHAT_PREFIX)) {
      handleStdoutLine(part, line)
    }
    // Progress sentinels would hide the actual error, and yt-dlp prints none
    // when it is killed.
    if (line.length > 0 && !line.startsWith('__OPENTUBEX_')) stderrLines.push(line)
    // only keep the last few lines for error reporting
    if (stderrLines.length > 5) {
      stderrLines.splice(0, stderrLines.length - 5)
    }
    if (line.startsWith('ERROR:')) {
      errorLines.push(line)
      if (errorLines.length > 5) errorLines.shift()
    }
  }

  function finishDownload() {
    activeDownloads.delete(id)
    delete status.activeVideos
    delete status.step
    delete status.output
    delete status.stepStartedAt
    // yt-dlp continues the partial files of a download stopped by quitting on
    // the next launch. A live recording would join two parts of the stream.
    if (!entry.restarting || parts.some(part => part.live === true)) discardTemporaryDownloadFolder(status)

    if (entry.restarting) {
      status.status = entry.restartStatus
      status.speed = null
      status.eta = null
    } else if (entry.cancelled) {
      status.status = 'cancelled'
    } else {
      const succeeded = parts.every(part => part.code === 0)
      if (subtitleFormat !== '') {
        const convertedSubtitleDestinations = new Map([...subtitleDestinations]
          .map((subtitlePath) => [subtitlePath, subtitlePath.replace(/\.[^.]+$/, `.${subtitleFormat}`)])
          // A failed download may have stopped before converting some subtitles
          .filter(([, convertedPath]) => succeeded || existsSync(convertedPath)))
        status.destinations = status.destinations.map((destination) => (
          convertedSubtitleDestinations.get(destination) ?? destination
        ))
        status.destination = convertedSubtitleDestinations.get(status.destination) ?? status.destination
      }
      // yt-dlp skips playlist entries it cannot download, such as members-only
      // videos, but still exits with an error after downloading the others.
      const skippedPlaylistVideos = !succeeded && payload.isPlaylist === true &&
        status.destinations.some(destination => existsSync(destination))
      const spawnError = parts.find(part => part.error !== null)?.error
      if (succeeded || skippedPlaylistVideos) {
        if (skippedPlaylistVideos) status.errorMessage = errorLines.join('\n') || stderrLines.join('\n') || DOWNLOAD_STOPPED_ERROR
        status.status = payload.automatic === true && status.destinations.length === 0
          ? 'skipped'
          : 'completed'
        if (status.status === 'completed') {
          status.percent = 100
          status.completedAt = Date.now()
        }
      } else {
        status.status = 'failed'
        status.errorMessage = stderrLines.join('\n') || (spawnError
          ? (/** @type {NodeJS.ErrnoException} */ (spawnError).code === 'ENOENT' ? 'ENOENT' : spawnError.message)
          : DOWNLOAD_STOPPED_ERROR)
      }
    }

    if (status.status === 'completed') {
      showAutomaticDownloadNotification(payload, 'completed', id)
    } else if (status.status === 'failed') {
      showAutomaticDownloadNotification(payload, 'failed', id)
    }

    sendStatus(true)
    saveDownloadRecords().catch(error => console.warn('Could not save download history', error))
  }

  for (const [index, part] of parts.entries()) {
    /** @type {import('node:child_process').ChildProcess | undefined} */
    let child
    // Parts run at the same time, so each needs its own copy of the cookie file.
    const cookies = checkOutYtDlpCookies(args)
    /**
     * @param {number | null} code
     * @param {Error | null} error
     */
    function finishPart(code, error) {
      if (part.done) {
        return
      }
      part.done = true
      part.code = code
      part.error = error
      cookies.release()
      if (child) entry.children.delete(child)
      releaseDownloadSlot()
      if (parts.every(other => other.done)) {
        finishDownload()
      } else {
        showProgress()
        sendStatus(true)
      }
    }

    try {
      child = spawn(executable, [...cookies.args, ...partArgs[index]], { ...PROCESS_TREE_SPAWN_OPTIONS, windowsHide: true, env: ytDlpEnvironment() })
    } catch (error) {
      // Some spawn errors are thrown instead of emitted, and the other parts keep running.
      finishPart(null, error)
      continue
    }
    entry.children.add(child)
    part.child = child

    let stdoutBuffer = ''
    child.stdout.setEncoding('utf-8')
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk
      const lines = stdoutBuffer.split(/\r?\n/)
      stdoutBuffer = lines.pop()
      lines.forEach(line => {
        logLine(index, line)
        handleStdoutLine(part, line)
      })
    })

    let stderrBuffer = ''
    child.stderr.setEncoding('utf-8')
    child.stderr.on('data', (chunk) => {
      stderrBuffer += chunk
      const lines = stderrBuffer.split(/\r?\n/)
      stderrBuffer = lines.pop()
      lines.forEach(line => {
        logLine(index, line)
        handleStderrLine(part, line)
      })
    })
    child.stderr.on('end', () => {
      if (stderrBuffer) {
        logLine(index, stderrBuffer)
        handleStderrLine(part, stderrBuffer)
      }
    })

    child.on('error', error => finishPart(null, error))
    child.on('close', code => finishPart(code, null))
  }

  return { id }
}

function queueYtDlpDownload(
  event,
  payload,
  automaticDownloadAuthorized,
  automaticDiscoveryPreviouslyAuthorized = false,
  restartedRecord
) {
  // Answers once the download is queued, or when it is refused before that
  return new Promise(resolve => {
    startYtDlpDownload(
      event,
      payload,
      automaticDownloadAuthorized,
      automaticDiscoveryPreviouslyAuthorized,
      resolve,
      restartedRecord
    ).then(resolve).catch(error => {
      console.error('Could not queue download', error)
      resolve({ error: 'download-queue-failed' })
    })
  })
}

/**
 * Starts a persisted queued or paused download again under the same id. The
 * caller adds the id to `startingDownloadIds`, so queue actions reach the
 * record while the restart sets up, and the restart keeps their changes.
 * @param {YtDlpDownloadStatus} record
 * @param {'paused'} [statusBeforeResume] the status to return to when downloads are disabled
 */
async function restartPersistedDownload(record, statusBeforeResume) {
  /** @type {Awaited<ReturnType<typeof queueYtDlpDownload>>} */
  let result
  try {
    if (!record?.retryPayload) return { error: 'download-not-resumable' }
    // Callers iterate over snapshots, so the record may have been restarted,
    // cancelled, or removed while an earlier restart was awaited
    if (downloadRecords.get(record.id) !== record || !['queued', 'paused'].includes(record.status) ||
      queuedDownloadWaiters.has(record.id) || activeDownloads.has(record.id) || preparingDownloadIds.has(record.id)) {
      return { error: 'download-not-resumable' }
    }
    result = await queueYtDlpDownload(null, record.retryPayload, true, true, record)
  } finally {
    if (startingDownloadIds.delete(record.id)) {
      requestDownloadQueueDrain().catch(error => console.warn('Could not schedule downloads', error))
    }
  }
  if (result && 'id' in result) return result
  // Cancelled or removed while the restart set up
  if (downloadRecords.get(record.id) !== record || !['queued', 'paused'].includes(record.status)) {
    return { error: 'download-not-resumable' }
  }
  if (result?.error === 'downloads-disabled') {
    if (statusBeforeResume && record.status !== statusBeforeResume) {
      record.status = statusBeforeResume
      individuallyResumedDownloadIds.delete(record.id)
      broadcastDownloadStatus(record)
      await saveDownloadRecords()
    }
    return result
  }
  individuallyResumedDownloadIds.delete(record.id)
  record.status = 'failed'
  record.errorMessage = result && 'error' in result ? result.error : 'download-queue-failed'
  discardTemporaryDownloadFolder(record)
  broadcastDownloadStatus(record)
  await saveDownloadRecords()
  return result
}

/**
 * Restarts the records one at a time, each time the one first in the queue,
 * as the user can reorder them meanwhile.
 * @param {YtDlpDownloadStatus[]} records already in `startingDownloadIds`
 * @param {'paused'} [statusBeforeResume]
 */
async function restartPersistedDownloadsInOrder(records, statusBeforeResume) {
  const remaining = new Set(records)
  try {
    while (remaining.size > 0) {
      const record = [...remaining].sort(compareQueuedDownloads)[0]
      remaining.delete(record)
      await restartPersistedDownload(record, statusBeforeResume)
    }
  } finally {
    for (const record of remaining) startingDownloadIds.delete(record.id)
    if (remaining.size > 0) {
      requestDownloadQueueDrain().catch(error => console.warn('Could not schedule downloads', error))
    }
  }
}

export async function restoreYtDlpDownloadQueue() {
  persistedDownloadQueueRestorePromise ??= (async () => {
    await loadDownloadRecords()
    const persisted = [...downloadRecords.values()]
      .filter(record => record.status === 'queued' && !startingDownloadIds.has(record.id) &&
        !queuedDownloadWaiters.has(record.id) && !activeDownloads.has(record.id))
      .sort(compareQueuedDownloads)
    // Each restart takes a while, so queue actions must reach the later ones
    // while they wait for their turn.
    for (const record of persisted) startingDownloadIds.add(record.id)
    try {
      const keptFolders = new Set([...downloadRecords.values()]
        .filter(record => ['queued', 'paused'].includes(record.status) && typeof record.temporaryFolder === 'string')
        .map(record => resolve(record.temporaryFolder)))
      const hiddenPrefix = `.${TEMPORARY_FOLDER_PREFIX}`
      await removeStaleTemporaryDownloadFolders(await getDownloadFolder(), hiddenPrefix, keptFolders)
      await removeStaleTemporaryDownloadFolders(app.getPath('temp'), TEMPORARY_FOLDER_PREFIX, keptFolders)
      // Not awaited, as one can be on a network drive that doesn't answer, and one at a time, as each
      // that hangs occupies one of the few threads for file access. No older version used these folders.
      const queueCleanup = createSerialQueue()
      for (const folder of await getTemplateDownloadFolders()) {
        queueCleanup(() => removeStaleTemporaryDownloadFolders(folder, hiddenPrefix, keptFolders, true))
      }
    } catch (error) {
      console.warn('Could not remove left over temporary download folders', error)
    }
    await restartPersistedDownloadsInOrder(persisted)
  })().catch(error => {
    persistedDownloadQueueRestorePromise = null
    throw error
  })
  return persistedDownloadQueueRestorePromise
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {YtDlpDownloadPayload} payload
 * @param {number} [retryDownloadId]
 * @param {boolean} [automaticDownloadAuthorized]
 * @returns {Promise<{ id: number } | { error: string } | { skipped: string } | null>}
 */
export async function handleYtDlpDownload(event, payload, retryDownloadId, automaticDownloadAuthorized = false) {
  if (retryDownloadId === undefined) {
    return queueYtDlpDownload(event, payload, automaticDownloadAuthorized)
  }

  // Retrying all failed downloads calls this for each one, after the earlier
  // ones were awaited, so the sender is checked again.
  if (!isTrustedSender(event) || !event.sender.isFocused() ||
    !Number.isInteger(retryDownloadId)) {
    return null
  }
  if (retryingDownloadIds.has(retryDownloadId)) {
    return { error: 'download-already-retrying' }
  }

  retryingDownloadIds.add(retryDownloadId)
  try {
    await loadDownloadRecords()
    const retryRecord = downloadRecords.get(retryDownloadId)
    if (!['failed', 'cancelled'].includes(retryRecord?.status)) {
      return { error: 'download-not-retryable' }
    }

    const retryPayload = retryRecord.automatic === true ? retryRecord.retryPayload : payload
    const result = await queueYtDlpDownload(event, retryPayload, true, retryRecord.automatic === true)
    if (result && 'id' in result) {
      await enqueueRecordsChange(() => {
        downloadRecords.delete(retryDownloadId)
        sendToAppWindows(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, [retryDownloadId])
        return saveDownloadRecords()
      }).catch(error => console.warn('Could not save download history', error))
    }
    return result
  } finally {
    retryingDownloadIds.delete(retryDownloadId)
  }
}

/**
 * @param {import('electron').IpcMainEvent} event
 * @param {number} id
 */
export function handleYtDlpCancelDownload(event, id) {
  const entry = activeDownloads.get(id)
  if (entry) {
    entry.cancelled = true
    if (entry.paused) signalDownload(entry, 'SIGCONT')
    signalDownload(entry)
    return
  }

  const record = downloadRecords.get(id)
  if (record && ['queued', 'paused'].includes(record.status)) {
    cancelQueuedDownload(id)
    record.status = 'cancelled'
    record.speed = null
    record.eta = null
    discardTemporaryDownloadFolder(record)
    broadcastDownloadStatus(record)
    saveDownloadRecords().catch(error => console.warn('Could not save download history', error))
    requestDownloadQueueDrain().catch(error => console.warn('Could not schedule downloads', error))
  }
}

function clearQueuePauseAfterLastIndividualResume() {
  if (!downloadQueuePauseAllRequested || [...downloadRecords.values()]
    .some(download => ['paused', 'pausing'].includes(download.status))) return

  downloadQueuePaused = false
  downloadQueuePauseAllRequested = false
  individuallyResumedDownloadIds.clear()
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {number} id
 * @param {'pause' | 'resume' | 'stop' | 'move'} action
 * @param {number} [value]
 */
export async function handleYtDlpControlDownload(event, id, action, value) {
  if (!Number.isInteger(id)) return false
  await loadDownloadRecords()
  const record = downloadRecords.get(id)
  if (!record) return false

  const entry = activeDownloads.get(id)
  if (action === 'pause') {
    if (record.status === 'queued') {
      individuallyResumedDownloadIds.delete(id)
      record.status = 'paused'
    } else if (entry && ['preparing', 'downloading', 'processing'].includes(record.status) && record.live !== true) {
      entry.resumeStatus = record.status
      if (process.platform !== 'win32' && signalDownload(entry, 'SIGSTOP')) {
        entry.paused = true
        record.status = 'paused'
      } else {
        downloadQueuePaused = true
        record.status = 'pausing'
        setPendingDownloadStatus('paused')
      }
    } else {
      return false
    }
  } else if (action === 'resume') {
    if (entry?.paused && record.status === 'paused') {
      signalDownload(entry, 'SIGCONT')
      entry.paused = false
      record.status = entry.resumeStatus ?? 'preparing'
    } else if (record.status === 'paused') {
      resumePendingDownload(record, individuallyResumedDownloadIds, downloadQueuePaused)
      if (!queuedDownloadWaiters.has(id) && !startingDownloadIds.has(id) && !preparingDownloadIds.has(id)) {
        startingDownloadIds.add(id)
        broadcastDownloadStatus(record)
        const result = await restartPersistedDownload(record, 'paused')
        const resumed = Boolean(result && 'id' in result)
        if (resumed) clearQueuePauseAfterLastIndividualResume()
        return resumed
      }
    } else if (record.status === 'pausing') {
      record.status = entry.resumeStatus ?? 'preparing'
      const anotherDownloadIsPausing = [...downloadRecords.values()]
        .some(download => download.id !== id && download.status === 'pausing')
      if (!downloadQueuePauseAllRequested && !anotherDownloadIsPausing) {
        downloadQueuePaused = false
        individuallyResumedDownloadIds.clear()
        setPendingDownloadStatus('queued')
      }
    } else {
      return false
    }
    clearQueuePauseAfterLastIndividualResume()
  } else if (action === 'stop') {
    // Interrupted, yt-dlp keeps and processes what it has recorded of a live stream.
    // Other parts of a playlist download or process its other videos, which an interrupt would stop.
    const recordingParts = entry?.paused === false
      ? entry.parts.filter(part => part.live === true && part.phase === 'downloading' && !part.done &&
        part.stopRequestedAt === undefined && part.child)
      : []
    if (recordingParts.length === 0) return false
    const requestedAt = Date.now()
    for (const part of recordingParts) {
      part.stopRequestedAt = requestedAt
      part.phase = 'processing'
    }
    entry.showProgress()
    broadcastDownloadStatus(record)
    const interrupted = await Promise.all(recordingParts.map(part => interruptProcess(part.child)))
    if (!interrupted.includes(true)) {
      // A part that moved on to the next video while waiting is no longer this request's
      for (const part of recordingParts) {
        if (part.stopRequestedAt !== requestedAt || part.done) continue
        delete part.stopRequestedAt
        part.phase = 'downloading'
      }
      if (activeDownloads.get(id) === entry && !entry.cancelled) {
        entry.showProgress()
        broadcastDownloadStatus(record)
      }
      return false
    }
  } else if (action === 'move' && ['queued', 'paused'].includes(record.status) && !entry && (value === -1 || value === 1)) {
    const peers = [...downloadRecords.values()]
      .filter(download => ['queued', 'paused'].includes(download.status) && !activeDownloads.has(download.id))
      .sort(compareQueuedDownloads)
    const index = peers.findIndex(download => download.id === id)
    const other = peers[index + value]
    if (!other) return false
    const position = record.queuePosition
    record.queuePosition = other.queuePosition
    other.queuePosition = position
    broadcastDownloadStatus(other)
  } else {
    return false
  }

  broadcastDownloadStatus(record)
  await saveDownloadRecords()
  await requestDownloadQueueDrain()
  return true
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {'pause-all' | 'resume-all' | 'retry-all'} action
 */
export async function handleYtDlpQueueAction(event, action) {
  await loadDownloadRecords()
  if (action === 'pause-all') {
    downloadQueuePaused = true
    downloadQueuePauseAllRequested = true
    individuallyResumedDownloadIds.clear()
    setPendingDownloadStatus('paused')
    for (const [id, entry] of activeDownloads) {
      const record = downloadRecords.get(id)
      // A paused live recording would miss the stream in the meantime, and one
      // waiting to pause on Windows would keep recording until the stream ends.
      if (!record || entry.paused || record.live === true) continue
      if (record.status !== 'pausing') entry.resumeStatus = record.status
      if (process.platform !== 'win32' && signalDownload(entry, 'SIGSTOP')) {
        entry.paused = true
        record.status = 'paused'
      } else {
        record.status = 'pausing'
      }
      broadcastDownloadStatus(record)
    }
  } else if (action === 'resume-all') {
    downloadQueuePaused = false
    downloadQueuePauseAllRequested = false
    individuallyResumedDownloadIds.clear()
    setPendingDownloadStatus('queued')
    const persistedPaused = []
    for (const record of downloadRecords.values()) {
      const entry = activeDownloads.get(record.id)
      if (entry?.paused) {
        signalDownload(entry, 'SIGCONT')
        entry.paused = false
        record.status = entry.resumeStatus ?? 'preparing'
        broadcastDownloadStatus(record)
      } else if (entry && record.status === 'pausing') {
        record.status = entry.resumeStatus ?? 'preparing'
        broadcastDownloadStatus(record)
      } else if (record.status === 'paused' && preparingDownloadIds.has(record.id)) {
        // Paused after it was granted a slot, so it can still start
        record.status = 'queued'
        broadcastDownloadStatus(record)
      } else if (record.status === 'paused') {
        // Not waiting or starting, as those were queued above
        record.status = 'queued'
        startingDownloadIds.add(record.id)
        broadcastDownloadStatus(record)
        persistedPaused.push(record)
      }
    }
    await restartPersistedDownloadsInOrder(persistedPaused, 'paused')
  } else if (action === 'retry-all') {
    const failed = [...downloadRecords.values()].filter(record => record.status === 'failed')
    for (const record of failed) {
      await handleYtDlpDownload(event, record.retryPayload ?? {
        videoId: record.videoId,
        playlistId: record.playlistId,
        isPlaylist: Boolean(record.playlistId),
        title: record.title,
        thumbnail: record.thumbnail,
        mode: record.mode,
        template: record.template,
      }, record.id, true)
    }
  } else {
    return false
  }

  await saveDownloadRecords()
  await requestDownloadQueueDrain()
  return true
}

/**
 * Moves a file to the operating system trash.
 * Electron does not use the Trash portal for document portal paths, so let
 * GIO handle the operation when running inside Flatpak.
 * @param {string} destination
 */
async function moveToTrash(destination) {
  if (process.platform === 'linux' && existsSync('/.flatpak-info')) {
    await execFileAsync('gio', ['trash', destination])
  } else {
    await shell.trashItem(destination)
  }
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {number} id
 */
export async function handleYtDlpOpenDownload(event, id) {
  if (!Number.isInteger(id)) {
    return false
  }

  await loadDownloadRecords()
  const record = downloadRecords.get(id)
  const destination = record?.destinations.find(existsSync)
  if (destination === undefined) {
    return false
  }

  shell.showItemInFolder(destination)
  return true
}

/**
 * Moves the files of a completed download to the operating system trash, or
 * deletes them permanently.
 * @param {number} id
 * @param {boolean} permanent
 * @returns {Promise<boolean>} whether none of its media files remain
 */
async function removeDownloadFiles(id, permanent) {
  const record = downloadRecords.get(id)
  const destinations = record?.destinations ?? []
  // The files the user added are theirs, so the list only forgets them
  if (record?.status !== 'completed' || record.imported === true || destinations.length === 0 || !destinations.some(existsSync)) {
    return false
  }

  const chatFiles = typeof record.chatFile === 'string' ? [record.chatFile] : []
  for (const destination of [...destinations, ...record.subtitleFiles ?? [], ...chatFiles]) {
    if (!existsSync(destination)) continue
    try {
      // A download saves files, so a folder that took a recorded path since, or a
      // corrupted record, cannot make removing it trash a folder. A link is
      // removed itself, without what it points to.
      if ((await lstat(destination)).isDirectory()) continue
      await (permanent ? unlink(destination) : moveToTrash(destination))
    } catch (error) {
      console.warn(permanent ? 'Could not delete download' : 'Could not move download to trash', destination, error)
    }
  }
  return !destinations.some(existsSync)
}

/**
 * Removes completed downloads with their files.
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {number[]} ids
 * @param {boolean} [permanent]
 * @returns {Promise<number[]>} those that were removed
 */
export async function handleYtDlpRemoveDownloads(event, ids, permanent = false) {
  if (!Array.isArray(ids) || ids.some(id => !Number.isInteger(id)) || typeof permanent !== 'boolean') {
    return []
  }

  await loadDownloadRecords()
  const removedIds = []
  for (const id of ids) {
    // Keep the record while any of its media files remain, so removing it can be tried again
    if (await removeDownloadFiles(id, permanent) && downloadRecords.delete(id)) removedIds.push(id)
  }
  if (removedIds.length === 0) return removedIds
  await saveDownloadRecords()
  sendToAppWindows(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, removedIds)
  return removedIds
}

/**
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {number[]} [ids] the only downloads to list, as checking the files of
 *   every download can take a while. All by default.
 */
export async function handleYtDlpListDownloads(event, ids) {
  await loadDownloadRecords()
  // Restarting every queued download takes a while. The list shows them
  // meanwhile, and their controls reach them throughout.
  restoreYtDlpDownloadQueue().catch(error => {
    console.warn('Could not restore the download queue', error)
  })
  const listed = Array.isArray(ids)
    ? [...new Set(ids)].flatMap(id => downloadRecords.get(id) ?? [])
    : [...downloadRecords.values()]
  const records = await Promise.all(listed.map(async record => {
    if (record.status !== 'completed') return record

    const { destinations } = record
    const destinationStats = await Promise.all(destinations.map(async destination => {
      try {
        return await stat(destination)
      } catch {
        return null
      }
    }))
    const availableDestinationCount = destinationStats.filter(Boolean).length
    const sizeBytes = destinationStats.reduce((total, destinationStat) => (
      total + (destinationStat?.isFile() ? destinationStat.size : 0)
    ), 0)
    const availability = availableDestinationCount === 0
      ? 'missing'
      : availableDestinationCount === destinations.length
        ? 'available'
        : 'partial'
    const legacyCompletedAt = Math.max(0, ...destinationStats.map(destinationStat => (
      destinationStat?.birthtimeMs > 0 ? destinationStat.birthtimeMs : (destinationStat?.ctimeMs ?? 0)
    )))

    return {
      ...record,
      availability,
      availableDestinationCount,
      destinationCount: destinations.length,
      sizeBytes,
      completedAt: record.completedAt ?? (legacyCompletedAt || undefined),
      chatFile: typeof record.chatFile === 'string' && await stat(record.chatFile).then(() => true, () => false)
        ? record.chatFile
        : undefined,
      // Asynchronous, as the list can hold thousands of files.
      files: await Promise.all(getDownloadFiles(record).map(async file => ({
        ...file,
        available: await stat(file.path).then(() => true, () => false)
      })))
    }
  }))
  // The renderer applies the list after the events sent while files were
  // checked. Downloads removed meanwhile would come back, and a queued one
  // restarted meanwhile has a newer record under the same id.
  return records.flatMap(record => {
    const current = downloadRecords.get(record.id)
    if (current === undefined) return []
    return [sharedRecord(record.status === 'completed' && current.status === 'completed' ? record : current)]
  })
}

/**
 * Returns the playable files recorded for a video download. Older single-video
 * records can be identified without guessing from their user-customizable path.
 * @param {YtDlpDownloadStatus} record
 */
function getDownloadFiles(record) {
  // The files of other sites have the extractor's IDs
  const external = typeof record.retryPayload?.externalUrl === 'string'
  if (Array.isArray(record.files) && record.files.length > 0) {
    return record.files.filter(file => (external ? typeof file?.videoId === 'string' : isVideoId(file?.videoId)) &&
      typeof file.path === 'string')
  }
  if (['video', 'audio'].includes(record.mode) && isVideoId(record.videoId) && typeof record.destination === 'string') {
    return [{ videoId: record.videoId, path: record.destination }]
  }
  // Earlier versions recorded no files for the downloads of other sites, which download a single file
  if (['video', 'audio'].includes(record.mode) && external && record.destinations?.length === 1 &&
    typeof record.destination === 'string') {
    return [{ videoId: '', path: record.destination }]
  }
  return []
}

/**
 * Resolves a local media request without exposing arbitrary filesystem access
 * through the custom protocol.
 * @param {number} id
 * @param {string} videoId
 * @param {string | null} [filePath] an exact path from this download's recorded files
 */
export async function getYtDlpDownloadFile(id, videoId, filePath = null) {
  if (!Number.isInteger(id) || typeof videoId !== 'string' || (filePath !== null && typeof filePath !== 'string')) return null
  await loadDownloadRecords()
  const record = downloadRecords.get(id)
  if (record?.status !== 'completed' || !['video', 'audio'].includes(record.mode)) return null
  // The files of other sites are named by their path, as their IDs are the
  // extractor's. YouTube addresses that a feed links to download YouTube videos.
  const externalUrl = record.retryPayload?.externalUrl
  const external = isYtDlpMediaUrl(externalUrl) && !isYouTubeHostname(new URL(externalUrl).hostname)
  if (external ? filePath === null : !isVideoId(videoId)) return null
  const file = getDownloadFiles(record).find(file => (external || file.videoId === videoId) &&
    (filePath === null || file.path === filePath) && existsSync(file.path))
  return file === undefined ? null : { path: file.path, mode: record.mode }
}

/**
 * The saved chat replay of a download, by the download alone, so that the
 * renderer can't name another file.
 * @param {number} id
 * @returns {Promise<string | null>}
 */
export async function getYtDlpDownloadChatFile(id) {
  await loadDownloadRecords()
  const record = downloadRecords.get(id)
  return record?.status === 'completed' && typeof record.chatFile === 'string' ? record.chatFile : null
}

/**
 * Lists a Twitch VOD that the user has on the disk already, with its chat, as
 * a completed download. Its files stay where they are.
 * @param {{ path: string, chatFile: string }} files which the user picked
 * @param {any} details what the chat file and the player know about the video
 * @returns {Promise<{ id: number } | { error: string }>}
 */
export async function addLocalTwitchVod({ path, chatFile }, details) {
  if (typeof details?.videoId !== 'string' || !TWITCH_ID_PATTERN.test(details.videoId)) return { error: 'invalid-media-url' }
  return enqueueRecordsChange(async () => {
    await loadDownloadRecords()
    const time = value => parseDownloadTimestamp(value) === null ? '' : value
    // Adding the same file again updates it, such as with another chat
    const previous = [...downloadRecords.values()].find(record => record.imported === true && record.destination === path)
    const record = importedRecord({
      title: details.title,
      author: details.author,
      mode: details.audioOnly === true ? 'audio' : 'video',
      paths: [path],
      fileVideoId: details.videoId,
      metadata: details,
      source: {
        externalUrl: `https://www.twitch.tv/videos/${details.videoId}`,
        // A part of the video, such as a clip, whose chat starts later
        startTime: time(details.startTime),
        endTime: time(details.endTime),
      },
    }, previous)
    record.chatFile = chatFile
    downloadRecords.set(record.id, record)
    await saveDownloadRecords()
    const { size } = await stat(path).catch(() => ({ size: 0 }))
    sendToAppWindows(IpcChannels.YT_DLP_DOWNLOAD_STATUS, {
      ...record,
      availability: 'available',
      availableDestinationCount: 1,
      destinationCount: 1,
      sizeBytes: size,
      files: record.files.map(file => ({ ...file, available: true })),
    })
    return { id: record.id }
  })
}

/**
 * Lists the downloads of another app. Those without a file are canceled ones,
 * so that the user can download them again.
 * @param {any[]} downloads the renderer's, with the `paths` that the user gave access to
 * @param {number[]} replacedIds entries of earlier imports that the new ones replace
 * @returns {Promise<{ ids: number[] }>}
 */
export function addImportedDownloads(downloads, replacedIds) {
  return enqueueRecordsChange(async () => {
    await loadDownloadRecords()
    const records = downloads.flatMap(({ videoId, externalUrl, title, author, mode, thumbnail, completedAt, duration, paths }) => {
      if (!isVideoId(videoId) && !isYtDlpMediaUrl(externalUrl)) return []
      const youTubeId = isVideoId(videoId) ? videoId : ''
      return importedRecord({
        title,
        author,
        mode: mode === 'audio' ? 'audio' : 'video',
        thumbnail,
        completedAt,
        paths,
        fileVideoId: youTubeId,
        metadata: { duration },
        source: youTubeId === '' ? { externalUrl } : { videoId: youTubeId },
      })
    })
    // One that was retried meanwhile is gone, and one that got a chat is now a saved Twitch VOD
    const replaced = replacedIds.map(id => downloadRecords.get(id)).filter(record => record?.imported === true && !record.chatFile)
    for (const { id } of replaced) downloadRecords.delete(id)
    for (const record of records) downloadRecords.set(record.id, record)
    try {
      await saveDownloadRecords()
    } catch (error) {
      for (const { id } of records) downloadRecords.delete(id)
      for (const record of replaced) downloadRecords.set(record.id, record)
      throw error
    }
    if (replaced.length > 0) sendToAppWindows(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, replaced.map(record => record.id))
    for (const record of records) sendToAppWindows(IpcChannels.YT_DLP_DOWNLOAD_STATUS, record)
    return { ids: records.map(record => record.id) }
  })
}

/**
 * The record of a download whose files the app didn't save. They stay where they are.
 * @param {object} download
 * @param {unknown} download.title
 * @param {unknown} download.author
 * @param {'video' | 'audio'} download.mode
 * @param {unknown} [download.thumbnail]
 * @param {unknown} [download.completedAt]
 * @param {string[]} download.paths its media files, none for a download that has to run first
 * @param {string} download.fileVideoId
 * @param {any} download.metadata the length and size of the media
 * @param {Partial<YtDlpDownloadPayload>} download.source
 * @param {YtDlpDownloadStatus} [previous] the record it replaces
 * @returns {YtDlpDownloadStatus}
 */
function importedRecord({ title: rawTitle, author, mode, thumbnail, completedAt, paths, fileVideoId, metadata, source }, previous) {
  const text = (value, length) => typeof value === 'string' ? value.slice(0, length) : ''
  const positive = (key, valid) => valid(metadata[key]) && metadata[key] > 0 ? { [key]: metadata[key] } : {}
  const title = text(rawTitle, 255) || (paths.length > 0 ? basename(paths[0]).replace(/\.[^.]+$/, '') : '')
  const media = { videoId: source.videoId ?? '', title, thumbnail: text(thumbnail, 2048), mode }
  const hasFiles = paths.length > 0
  return {
    id: previous?.id ?? ++downloadCounter,
    ...media,
    playlistId: '',
    playlistKey: '',
    template: '',
    automatic: false,
    imported: true,
    retryPayload: { ...media, ...source },
    status: hasFiles ? 'completed' : 'cancelled',
    started: hasFiles,
    queuePosition: previous?.queuePosition ?? ++downloadQueuePositionCounter,
    percent: hasFiles ? 100 : 0,
    speed: null,
    eta: null,
    destination: paths[0] ?? null,
    destinations: paths,
    files: paths.map(path => ({
      videoId: fileVideoId,
      path,
      title,
      author: text(author, 255),
      ...positive('duration', Number.isFinite),
      ...positive('width', Number.isInteger),
      ...positive('height', Number.isInteger),
    })),
    ...hasFiles ? { completedAt: Number.isFinite(completedAt) && completedAt > 0 ? completedAt : Date.now() } : {},
    errorMessage: null,
  }
}

/**
 * Removes download history entries without touching their files.
 * @param {import('electron').IpcMainInvokeEvent} event
 * @param {number[]} ids
 */
export async function handleYtDlpClearDownloads(event, ids) {
  if (!Array.isArray(ids) || ids.some(id => !Number.isInteger(id))) {
    return false
  }
  return enqueueRecordsChange(async () => {
    await loadDownloadRecords()
    const removedIds = []
    for (const id of ids) {
      const record = downloadRecords.get(id)
      if (!activeDownloads.has(id) && !queuedDownloadWaiters.has(id) &&
        ['completed', 'failed', 'cancelled', 'skipped'].includes(record?.status) &&
        downloadRecords.delete(id)) {
        removedIds.push(id)
        downloadLogs.delete(id)
      }
    }
    await saveDownloadRecords()
    if (removedIds.length > 0) sendToAppWindows(IpcChannels.YT_DLP_DOWNLOADS_REMOVED, removedIds)
    return true
  })
}
