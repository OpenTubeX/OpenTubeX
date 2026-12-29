// @ts-check
// The choices of the download prompt and of the editor for its templates.
import store from '../../renderer/store/index'
import { isSafeDownloadFilenameTemplate } from '../../ytDlpArguments'
import {
  DEFAULT_DOWNLOAD_TEMPLATES,
  DOWNLOAD_SPONSORBLOCK_CATEGORIES,
  invalidDownloadTimes,
  parseCustomDownloadTemplates,
} from '../../renderer/helpers/downloadTemplates'
import { t } from './text.js'

/** @typedef {{ value: string, label: string, detail?: string, size?: string, icon?: string }} Choice */

export const QUALITIES = ['', '2160', '1440', '1080', '720', '480', '360']

/** @returns {{ name: string, options?: any, args?: string }[]} */
export const customTemplates = () => parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates)

/** The templates of the app and of the user. @returns {Choice[]} */
export function templateChoices() {
  return [
    ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => ({ value: template.value, label: template.label(t) })),
    ...customTemplates().map(({ name }) => ({ value: `template:${name}`, label: name })),
  ]
}

/** The codec select doubles as the one for subtitle formats, as neither codec applies to them. @param {any} options */
export function formatKey({ mode }) {
  if (mode === 'subtitles') return 'subtitleFormat'
  return mode === 'video' ? 'videoCodec' : 'audioFormat'
}

/** @param {any} options @returns {Choice[]} */
export function formatChoices({ mode }) {
  if (mode === 'subtitles') {
    return [{ value: '', label: t('Downloads.Automatic') }, ...['srt', 'vtt', 'ass', 'lrc'].map(value => ({ value, label: value.toUpperCase() }))]
  }
  return mode === 'video'
    ? [
        { value: '', label: t('Downloads.Automatic') },
        { value: 'h264', label: 'H.264' },
        { value: 'h265', label: 'H.265 / HEVC' },
        { value: 'vp9', label: 'VP9' },
        { value: 'av1', label: 'AV1' },
      ]
    : [
        { value: '', label: t('Downloads.Best Available') },
        { value: 'mp3', label: 'MP3' },
        { value: 'm4a', label: 'M4A' },
        { value: 'opus', label: 'Opus' },
        { value: 'flac', label: 'FLAC' },
      ]
}

/** @param {string} category */
function categoryLabel(category) {
  switch (category) {
    case 'intro': return t('Video.Sponsor Block category.intro')
    case 'outro': return t('Video.Sponsor Block category.outro')
    case 'selfpromo': return t('Video.Sponsor Block category.self-promotion')
    case 'interaction': return t('Video.Sponsor Block category.interaction')
    case 'music_offtopic': return t('Video.Sponsor Block category.music offtopic')
    case 'preview': return t('Video.Sponsor Block category.recap')
    case 'filler': return t('Video.Sponsor Block category.filler')
    default: return t('Video.Sponsor Block category.sponsor')
  }
}

/**
 * What keeps options from being used, by the field to correct.
 * @param {any} options
 * @returns {{ filename: string | null, startTime: string | null, endTime: string | null }}
 */
export function downloadOptionErrors(options) {
  const { start, end } = invalidDownloadTimes(options)
  return {
    filename: isSafeDownloadFilenameTemplate(options.filenameTemplate) ? null : t('Downloads.File Name Template Invalid'),
    startTime: start ? t('Downloads.Time Range Invalid') : null,
    endTime: end ? t('Downloads.Time Range Invalid') : null,
  }
}

/** @param {any} options */
export const areDownloadOptionsValid = options => Object.values(downloadOptionErrors(options)).every(error => error === null)

/** The choices that don't depend on the media, with what is chosen. @param {any} options */
export function describeDownloadOptions(options) {
  const subtitlesOnly = options.mode === 'subtitles'
  return {
    values: { ...options },
    subtitlesOnly,
    modes: [
      { value: 'video', label: t('Downloads.Video'), icon: 'film' },
      { value: 'audio', label: t('Downloads.Audio'), icon: 'headphones' },
      { value: 'subtitles', label: t('Search Listing.Label.Subtitles'), icon: 'closed-captioning' },
    ],
    qualities: QUALITIES.map(value => ({ value, label: value ? `${value}p` : t('Downloads.Best Available') })),
    containers: [
      { value: '', label: t('Downloads.Automatic') },
      { value: 'mp4', label: 'MP4' },
      { value: 'mkv', label: 'MKV' },
      { value: 'webm', label: 'WebM' },
    ],
    format: {
      key: formatKey(options),
      label: subtitlesOnly ? t('Downloads.Subtitle Format') : options.mode === 'video' ? t('Downloads.Video Codec') : t('Downloads.Audio Codec'),
      choices: formatChoices(options),
    },
    sponsorBlockCategories: DOWNLOAD_SPONSORBLOCK_CATEGORIES.map(value => ({ value, label: categoryLabel(value) })),
    errors: downloadOptionErrors(options),
    filenameHelp: t('Downloads.File Name Template Help', {
      title: '{title}',
      author: '{author}',
      upload_date: '{upload_date}',
      id: '{id}',
      playlist: '{playlist}',
      playlist_index: '{playlist_index}',
      ext: '{ext}',
    }),
  }
}
