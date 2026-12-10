import { reactive } from 'vue'

/**
 * Downloads that ran while this window was open. The apps keep their logs until they quit,
 * so finished ones from earlier sessions have none.
 * @type {Set<number>}
 */
const downloadsRunThisSession = reactive(new Set())

/** @param {{ id: number, status: string }} download */
export function noteDownloadStatus(download) {
  if (['preparing', 'downloading', 'processing'].includes(download.status)) downloadsRunThisSession.add(download.id)
}

/**
 * Whether the app can still have yt-dlp's log of a download.
 * @param {{ id: number, status: string, started?: boolean }} download
 */
export function hasDownloadLog(download) {
  if (download.started !== true) return false
  if (['preparing', 'downloading', 'processing', 'pausing', 'paused', 'failed'].includes(download.status)) return true
  return ['completed', 'cancelled', 'skipped'].includes(download.status) && downloadsRunThisSession.has(download.id)
}

// yt-dlp reports retries of requests, downloads and fragments as `… Retrying (2/10)...`
const RETRY_REGEX = /\bRetrying(?: fragment \d+)? \((\d+)\/(?:\d+|inf)\)/
// as required by a site, between retries, or with --sleep-requests
const SLEEP_REGEX = /\bSleeping (\d+(?:\.\d+)?) seconds\b/
const CHALLENGE_REGEX = /\bSolving JS challenges\b/

// yt-dlp's post-processors, named like their `PostProcessor.pp_key()`
/** @type {Record<string, (t: (key: string) => string) => string>} */
const POSTPROCESSOR_TEXT = {
  Merger: t => t('Downloads.Activity.Merging'),
  ExtractAudio: t => t('Downloads.Activity.Converting Audio'),
  VideoConvertor: t => t('Downloads.Activity.Converting Video'),
  VideoRemuxer: t => t('Downloads.Activity.Converting Video'),
  EmbedSubtitle: t => t('Downloads.Activity.Embedding Subtitles'),
  EmbedThumbnail: t => t('Downloads.Activity.Embedding Cover Art'),
  Metadata: t => t('Downloads.Activity.Adding Metadata'),
  SponsorBlock: t => t('Downloads.Activity.Fetching Segments'),
  ModifyChapters: t => t('Downloads.Activity.Removing Segments'),
  SplitChapters: t => t('Downloads.Activity.Splitting Chapters'),
  SubtitlesConvertor: t => t('Downloads.Activity.Converting Subtitles'),
  ThumbnailsConvertor: t => t('Downloads.Activity.Converting Cover Art'),
  Concat: t => t('Downloads.Activity.Joining Files'),
  MoveFiles: t => t('Downloads.Activity.Moving Files'),
  // Android and iOS copy the finished files into the chosen folder
  Save: t => t('Downloads.Activity.Saving'),
}

/**
 * Describes what a running download does, more precisely than its status.
 * @param {{ status: string, step?: string, output?: string, live?: boolean }} download
 * @param {(key: string, values?: object, plural?: number) => string} t
 * @returns {string} empty when the status says enough, such as for a transfer of a format with video and audio
 */
export function downloadActivityText(download, t) {
  if (download.status === 'queued') return download.step === 'setup' ? t('Downloads.Activity.Setting Up Tools') : ''
  if (!['preparing', 'downloading', 'processing'].includes(download.status) || download.live === true) return ''

  const output = download.output ?? ''
  const retry = RETRY_REGEX.exec(output)
  if (retry) return t('Downloads.Activity.Retrying', { attempt: Number(retry[1]) })
  const sleep = SLEEP_REGEX.exec(output)
  if (sleep) {
    const seconds = Math.max(1, Math.round(Number(sleep[1])))
    return t('Downloads.Activity.Waiting', { seconds }, seconds)
  }

  switch (download.status) {
    case 'preparing':
      return CHALLENGE_REGEX.test(output) ? t('Downloads.Activity.Solving Challenge') : t('Downloads.Activity.Fetching Info')
    case 'downloading':
      if (download.step === 'video') return t('Downloads.Activity.Downloading Video')
      if (download.step === 'audio') return t('Downloads.Activity.Downloading Audio')
      return ''
    default: {
      if (download.step?.startsWith('Fixup')) return t('Downloads.Activity.Fixing File')
      return Object.hasOwn(POSTPROCESSOR_TEXT, download.step ?? '') ? POSTPROCESSOR_TEXT[download.step](t) : t('Downloads.Processing')
    }
  }
}

/**
 * The line yt-dlp printed last, while the progress does not show that it is working.
 * @param {{ status: string, step?: string, output?: string, live?: boolean }} download
 * @returns {string}
 */
export function downloadOutputLine(download) {
  if (!['preparing', 'downloading', 'processing'].includes(download.status) || download.live === true) return ''
  return typeof download.output === 'string' ? download.output : ''
}

/**
 * When the current phase or step started, for the time the row shows next to it. Transfers
 * show their own progress and remaining time instead.
 * @param {{ status: string, step?: string, stepStartedAt?: number, live?: boolean }} download
 * @returns {number | null}
 */
export function downloadActivityStart(download) {
  const timed = download.status === 'preparing' || download.status === 'processing' ||
    (download.status === 'queued' && download.step === 'setup')
  return timed && download.live !== true && Number.isFinite(download.stepStartedAt) ? download.stepStartedAt : null
}
