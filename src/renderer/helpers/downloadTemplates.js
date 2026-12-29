import { parseDownloadTimestamp } from '../../ytDlpArguments.js'

/**
 * The download templates that ship with the app. Shared between the download
 * prompt, which applies them, and the downloads page, which names the one a
 * finished download was started with.
 *
 * @typedef DownloadTemplate
 * @property {string} value
 * @property {(t: (key: string, values?: object) => string) => string} label
 * @property {object} options the options that differ from the defaults
 */

/** @type {DownloadTemplate[]} */
export const DEFAULT_DOWNLOAD_TEMPLATES = [
  { value: 'video:best', label: t => t('Downloads.Templates.Video Best'), options: {} },
  { value: 'video:best:mp4', label: t => `${t('Downloads.Templates.Video Best')} (MP4)`, options: { videoFormat: 'mp4' } },
  { value: 'video:1080', label: t => t('Downloads.Templates.Video Resolution', { resolution: '1080p' }), options: { quality: '1080' } },
  { value: 'video:1080:mp4', label: t => `${t('Downloads.Templates.Video Resolution', { resolution: '1080p' })} (MP4)`, options: { quality: '1080', videoFormat: 'mp4' } },
  { value: 'video:720', label: t => t('Downloads.Templates.Video Resolution', { resolution: '720p' }), options: { quality: '720' } },
  { value: 'video:720:mp4', label: t => `${t('Downloads.Templates.Video Resolution', { resolution: '720p' })} (MP4)`, options: { quality: '720', videoFormat: 'mp4' } },
  { value: 'video:480', label: t => t('Downloads.Templates.Video Resolution', { resolution: '480p' }), options: { quality: '480' } },
  { value: 'video:480:mp4', label: t => `${t('Downloads.Templates.Video Resolution', { resolution: '480p' })} (MP4)`, options: { quality: '480', videoFormat: 'mp4' } },
  { value: 'audio:best', label: t => t('Downloads.Templates.Audio Best'), options: { mode: 'audio', embedThumbnail: true, embedMetadata: true } },
  { value: 'audio:mp3', label: t => t('Downloads.Templates.Audio Format', { format: 'MP3' }), options: { mode: 'audio', audioFormat: 'mp3', embedThumbnail: true, embedMetadata: true } },
  { value: 'subtitles:srt', label: t => t('Downloads.Templates.Subtitles Format', { format: 'SRT' }), options: { mode: 'subtitles', subtitleFormat: 'srt' } },
  { value: 'subtitles:vtt', label: t => t('Downloads.Templates.Subtitles Format', { format: 'VTT' }), options: { mode: 'subtitles', subtitleFormat: 'vtt' } }
]

export const DOWNLOAD_SPONSORBLOCK_CATEGORIES = Object.freeze(['sponsor', 'intro', 'outro', 'selfpromo', 'interaction', 'music_offtopic', 'preview', 'filler'])

/**
 * The options a download starts from before a template applies its own.
 * @param {string} locale the app's locale, whose language leads the subtitle languages
 */
export function baseDownloadOptions(locale) {
  return {
    mode: 'video',
    quality: '',
    videoFormat: '',
    videoCodec: '',
    audioFormat: '',
    filenameTemplate: '{title} [{id}].{ext}',
    // Empty for the download folder
    folder: '',
    startTime: '',
    endTime: '',
    preciseCuts: false,
    splitChapters: false,
    removeSponsorblock: false,
    sponsorBlockCategories: [...DOWNLOAD_SPONSORBLOCK_CATEGORIES],
    includeSubtitles: false,
    embedSubtitles: true,
    // YouTube offers a machine translation of every video into a few hundred languages,
    // and yt-dlp's "all" selector requests every single one of them, which its rate
    // limiting cuts short long before it finishes.
    subtitleLanguages: [...new Set([locale.split('-')[0], 'en'])].map(language => `${language}.*`).join(','),
    subtitleFormat: '',
    embedThumbnail: false,
    embedMetadata: false,
    // Twitch deletes its VODs with their chat, so it is saved unless turned off
    saveChat: true,
    customArgs: ''
  }
}

/**
 * Writes times such as `90` or `1:5`, which yt-dlp's arguments leave out, as `1:30` and `1:05`.
 * Times that can't be read stay as they are.
 * @param {string} value
 */
function normalizeDownloadTime(value) {
  if (typeof value !== 'string') return ''
  if (parseDownloadTimestamp(value) !== null || !/^\d+(?::\d+){0,2}$/.test(value)) return value
  const seconds = value.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  const hours = Math.floor(seconds / 3600)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (hours > 0) parts.unshift(hours)
  return parts.map((part, index) => index === 0 ? String(part) : String(part).padStart(2, '0')).join(':')
}

/**
 * The times of the range to download that can't be used, including an end before the start.
 * @param {{ mode: string, startTime: string, endTime: string }} options
 * @returns {{ start: boolean, end: boolean }}
 */
export function invalidDownloadTimes({ mode, startTime = '', endTime = '' }) {
  // Subtitles always download for the whole video
  if (mode === 'subtitles') return { start: false, end: false }
  const start = parseDownloadTimestamp(normalizeDownloadTime(startTime))
  const end = parseDownloadTimestamp(normalizeDownloadTime(endTime))
  return {
    start: startTime !== '' && start === null,
    end: endTime !== '' && (end === null || end <= (start ?? 0)),
  }
}

/**
 * Writes the time range the way yt-dlp's arguments take it. A range that can't be used stays as it
 * is, for the user to correct.
 * @template {{ mode?: string, startTime?: string, endTime?: string }} T
 * @param {T} options
 * @returns {T}
 */
function withDownloadTimes(options) {
  if (!options.startTime && !options.endTime) return options
  const { start, end } = invalidDownloadTimes(options)
  return start || end
    ? options
    : { ...options, startTime: normalizeDownloadTime(options.startTime), endTime: normalizeDownloadTime(options.endTime) }
}

/**
 * Fills in the options a source leaves out and sorts lists, so equal options compare equal.
 * @param {object} source
 * @param {object} base from {@link baseDownloadOptions}, which also names the options to keep
 */
export function normalizeDownloadOptions(source, base) {
  return withDownloadTimes(Object.fromEntries(Object.keys(base).map(key => {
    const value = source[key] ?? base[key]
    return [key, Array.isArray(value) ? [...value].sort() : value]
  })))
}

/**
 * @param {string} value the stored custom templates
 * @returns {{ name: string, options?: object, args?: string }[]}
 */
export function parseCustomDownloadTemplates(value) {
  try {
    const templates = JSON.parse(value || '[]')
    return Array.isArray(templates)
      ? templates.filter(template => typeof template?.name === 'string')
      : []
  } catch {
    return []
  }
}

/** @param {string} value */
export function filterDownloadTimeInput(value) {
  return value.replaceAll(/[^0-9:]/g, '')
}

/**
 * Resolves the options stored by a built-in or custom template. Automatic
 * downloads use the same templates as the download prompt, without needing to
 * duplicate their interpretation.
 * @param {string} value
 * @param {{ name?: string, options?: object, args?: string }[]} customTemplates
 * @returns {object | null}
 */
export function getDownloadTemplateOptions(value, customTemplates = []) {
  const defaultTemplate = DEFAULT_DOWNLOAD_TEMPLATES.find(template => template.value === value)
  if (defaultTemplate) {
    return { mode: 'video', ...defaultTemplate.options }
  }

  const customTemplate = customTemplates.find(template => `template:${template.name}` === value)
  if (customTemplate?.options && typeof customTemplate.options === 'object') {
    return withDownloadTimes({ mode: 'video', ...customTemplate.options })
  }
  if (typeof customTemplate?.args === 'string') {
    return { mode: 'video', customArgs: customTemplate.args }
  }

  return null
}

/**
 * Moves per-channel automatic download rules away from a renamed or deleted
 * custom template.
 * @param {string} rulesValue
 * @param {string} oldTemplate
 * @param {string} replacementTemplate
 * @returns {string}
 */
export function replaceAutomaticDownloadTemplateReferences(rulesValue, oldTemplate, replacementTemplate) {
  let rules
  try {
    rules = JSON.parse(rulesValue || '{}')
  } catch {
    return rulesValue
  }
  if (rules === null || typeof rules !== 'object' || Array.isArray(rules)) {
    return rulesValue
  }

  let changed = false
  for (const rule of Object.values(rules)) {
    if (rule?.template === oldTemplate) {
      rule.template = replacementTemplate
      changed = true
    }
  }

  return changed ? JSON.stringify(rules) : rulesValue
}

/**
 * @param {string} value
 * @param {(key: string, values?: object) => string} t
 * @returns {string} empty when the download wasn't started from a template
 */
export function downloadTemplateName(value, t) {
  if (typeof value !== 'string' || value === '') {
    return ''
  }

  const defaultTemplate = DEFAULT_DOWNLOAD_TEMPLATES.find(template => template.value === value)
  if (defaultTemplate) {
    return defaultTemplate.label(t)
  }

  // custom templates are stored as `template:<the name the user gave it>`
  return value.startsWith('template:') ? value.slice('template:'.length) : ''
}
