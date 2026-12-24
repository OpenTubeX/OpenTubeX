import { TWITCH_CHAT_POSTPROCESSOR } from '../../ytDlpArguments.js'

/**
 * Whether the app still has yt-dlp's log of a download. The apps keep logs in memory, so
 * downloads from before they started have none.
 * @param {{ status: string, hasLog?: boolean }} download
 */
export function hasDownloadLog(download) {
  return download.hasLog === true
}

/** @param {{ status: string, live?: boolean }} download */
function isRecording(download) {
  return download.live === true && download.status === 'downloading'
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
  [TWITCH_CHAT_POSTPROCESSOR]: t => t('Downloads.Activity.Saving Chat'),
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
  // A recording shows its own length and size, but not once it was stopped and is processed
  if (!['preparing', 'downloading', 'processing'].includes(download.status) || isRecording(download)) return ''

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
  if (!hasDownloadDetailLine(download)) return ''
  return typeof download.output === 'string' ? download.output : ''
}

/**
 * Whether a download shows a second line for yt-dlp's output or its transfer. The line keeps its
 * space while it is empty, such as between a step starting and yt-dlp's next line.
 * @param {{ status: string, live?: boolean }} download
 */
export function hasDownloadDetailLine(download) {
  return ['preparing', 'downloading', 'processing'].includes(download.status) && !isRecording(download)
}

/**
 * Whether a running download reports how far it is, which besides its
 * transfers only saving the chat of a Twitch VOD does.
 * @param {{ status: string, step?: string, percent?: number, live?: boolean }} download
 */
export function hasDownloadPercent(download) {
  if (download.live) return false
  return download.status === 'downloading' ||
    (download.status === 'processing' && download.step === TWITCH_CHAT_POSTPROCESSOR && download.percent > 0)
}

/** @type {Map<string, Intl.NumberFormat>} */
const percentFormats = new Map()

/**
 * A download's progress with one decimal, such as `42.0%`, in the app's locale.
 * @param {number} percent from 0 to 100
 * @param {string} locale
 */
export function formatDownloadPercent(percent, locale) {
  let format = percentFormats.get(locale)
  if (!format) {
    format = new Intl.NumberFormat([locale, 'en'], { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
    percentFormats.set(locale, format)
  }
  return format.format(percent / 100)
}

/**
 * A transfer's progress, speed, and remaining time. They take the line of yt-dlp's output,
 * which shows nothing while yt-dlp reports progress, so that a download keeps its layout through
 * all phases and the changing numbers cannot rewrap its status.
 * @param {{ status: string, step?: string, percent?: number, speed?: string | null, eta?: string | null, live?: boolean }} download
 * @param {(key: string, values?: Record<string, unknown>) => string} t
 * @param {string} locale the app's locale, for the percentage
 * @returns {string}
 */
export function downloadTransferText(download, t, locale) {
  if (!hasDownloadPercent(download)) return ''
  const percent = Number.isFinite(download.percent) ? Math.min(100, Math.max(0, download.percent)) : 0
  return [formatDownloadPercent(percent, locale), download.speed, download.eta ? t('Downloads.Activity.Time Left', { time: download.eta }) : null]
    .filter(Boolean).join(' • ')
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
  return timed && !isRecording(download) && Number.isFinite(download.stepStartedAt) ? download.stepStartedAt : null
}
