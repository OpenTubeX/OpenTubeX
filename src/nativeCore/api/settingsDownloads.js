// @ts-check
// Download templates, the rules of automatic downloads and yt-dlp itself, like
// DownloadTemplateSettings.vue, AutomaticDownloadSettings.vue and
// ExternalSoftwareSettings.vue.
import { computed, ref, shallowRef } from 'vue'
import { YT_DLP_COOKIE_USES } from '../../ytDlpCookieUses.js'
import { isSafeDownloadFilenameTemplate } from '../../ytDlpArguments.js'
import { isOutdatedYtDlpVersion, minimumRecommendedYtDlpVersion } from '../../ytDlpVersion.js'
import {
  DEFAULT_AUTOMATIC_DOWNLOAD_RULE, NO_MEDIA_TEMPLATE, normalizeAutomaticDownloadRule, parseAutomaticDownloadRules,
} from '../../renderer/helpers/automaticDownloadRules.js'
import {
  baseDownloadOptions, DEFAULT_DOWNLOAD_TEMPLATES, getDownloadTemplateOptions, invalidDownloadTimes,
  normalizeDownloadOptions, parseCustomDownloadTemplates,
} from '../../renderer/helpers/downloadTemplates.js'
import { CHANNEL_SEARCH_FIELDS, filterBySearch } from '../../renderer/helpers/localSearch.js'
import { managedToolErrorMessage } from '../../renderer/helpers/managedToolErrors.js'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback.js'
import { deleteDownloadTemplate, saveDownloadTemplate } from '../../renderer/helpers/saveDownloadTemplates'
import { DEFAULT_THUMBNAIL_FILENAME_PATTERN, parseThumbnailFileName } from '../../renderer/helpers/thumbnailFileName.js'
import { ytDlp } from '../../renderer/helpers/ytDlp.js'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import store from '../../renderer/store/index'
import { saveSettingsTogether } from '../../renderer/store/modules/settings'
import { subscriptionsByName } from './settingsLists.js'
import { saveSetting } from './settingsSave.js'
import { errorText, locale, t, toastDone, toastError } from './settingsText.js'

// --- Templates

const customTemplates = () => parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates)

// --- Rules

/** @typedef {(rules: Record<string, any>) => Record<string, any>} RuleChange */

/** Changes that are not saved yet, so that background downloads use saved rules only. */
const pendingRuleChanges = shallowRef(/** @type {RuleChange[]} */ ([]))
const rules = computed(() => pendingRuleChanges.value.reduce(
  (current, change) => change(current),
  /** @type {Record<string, any>} */ (parseAutomaticDownloadRules(store.getters.getYtDlpAutomaticDownloadRules))
))

/** @param {RuleChange} change */
async function saveRules(change) {
  pendingRuleChanges.value = [...pendingRuleChanges.value, change]
  try {
    await saveSetting('ytDlpAutomaticDownloadRules', (/** @type {string} */ saved) => JSON.stringify(change(parseAutomaticDownloadRules(saved))))
  } finally {
    pendingRuleChanges.value = pendingRuleChanges.value.filter(pending => pending !== change)
  }
}

const downloadsMedia = () => supportsYtDlp && store.getters.getEnableDownloads === true

// --- yt-dlp

/** @typedef {{ available: boolean, version: string | null }} ToolInfo */
/** Null while it is being checked. */
const tools = shallowRef(/** @type {{ ytDlp: ToolInfo, ffmpeg: ToolInfo, ffprobe: ToolInfo } | null} */ (null))
const updatingYtDlp = ref(false)
/** How much of the update is loaded, null while its size is unknown. */
const updateProgress = ref(/** @type {number | null} */ (null))
let listensToProgress = false

async function checkTools() {
  if (!listensToProgress) {
    listensToProgress = true
    ytDlp.addYtDlpBinaryDownloadProgressListener((/** @type {{ percent: number | null, inProgress: boolean }} */ progress) => {
      updatingYtDlp.value = progress.inProgress
      // Never moves back, such as when a second part starts.
      updateProgress.value = !progress.inProgress || progress.percent === null ? null : Math.max(updateProgress.value ?? 0, progress.percent)
      if (!progress.inProgress) checkTools()
    })
  }
  if (tools.value?.ytDlp.available === false) tools.value = null
  try {
    tools.value = await ytDlp.ytDlpGetInfo({ ytDlpSource: 'managed', ffmpegSource: 'managed' })
  } catch (error) {
    console.error('Checking yt-dlp and FFmpeg failed', error)
    // A check without a result would keep the page waiting.
    const unavailable = { available: false, version: null }
    tools.value = { ytDlp: unavailable, ffmpeg: unavailable, ffprobe: unavailable }
  }
}

/** @param {{ ffmpeg: ToolInfo, ffprobe: ToolInfo }} info */
function ffmpegStatus({ ffmpeg, ffprobe }) {
  if (!ffmpeg.available && !ffprobe.available) {
    return [{ warning: true, text: t('Settings.External Software Settings.FFmpeg and FFprobe Managed Not Downloaded') }]
  }
  if (ffmpeg.available && ffprobe.available && ffmpeg.version === ffprobe.version) {
    return [{ warning: false, text: t('Settings.External Software Settings.Detected FFmpeg and FFprobe Version Template', { version: ffmpeg.version }) }]
  }
  return [
    ffmpeg.available
      ? { warning: false, text: t('Settings.External Software Settings.Detected FFmpeg Version Template', { version: ffmpeg.version }) }
      : { warning: true, text: t('Settings.External Software Settings.FFmpeg Managed Not Downloaded') },
    ffprobe.available
      ? { warning: false, text: t('Settings.External Software Settings.Detected FFprobe Version Template', { version: ffprobe.version }) }
      : { warning: true, text: t('Settings.External Software Settings.FFprobe Managed Not Downloaded') },
  ]
}

/** @param {{ ytDlp: ToolInfo }} info */
function ytDlpStatus({ ytDlp: { available, version } }) {
  if (!available) return { warning: true, text: t('Settings.External Software Settings.Managed Not Downloaded') }
  // Signed-in playback needs a newer yt-dlp.
  const signedIn = hasConfiguredRestrictedPlaybackAuthentication(store.getters)
  return isOutdatedYtDlpVersion(version, signedIn)
    ? { warning: true, text: t('Settings.External Software Settings.Outdated Managed yt-dlp Template', { version, minimum: minimumRecommendedYtDlpVersion(signedIn) }) }
    : { warning: false, text: t('Settings.External Software Settings.Detected Version Template', { version }) }
}

export const settingDownloadSlices = {
  /** The templates to choose from, `source` as the editor names them. */
  'settings.downloadTemplates': () => ({
    builtIn: DEFAULT_DOWNLOAD_TEMPLATES.map(template => ({ value: template.value, label: template.label(t) })),
    custom: customTemplates().map(({ name }) => name),
  }),
  /** Channels with their rules for automatic downloads. @param {{ query?: string, limit?: number }} input */
  'settings.automaticDownloads': ({ query = '', limit = 24 }) => {
    const channelRules = rules.value
    const subscriptions = subscriptionsByName.value
    const shown = filterBySearch(subscriptions, query, CHANNEL_SEARCH_FIELDS, { locale: locale() })
    return {
      count: subscriptions.length,
      shownCount: shown.length,
      enabledCount: subscriptions.filter((/** @type {any} */ { id }) => channelRules[id] !== undefined).length,
      downloadsMedia: downloadsMedia(),
      savesThumbnails: store.getters.getEnableThumbnailSaving === true,
      templates: [
        ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => ({ value: template.value, label: template.label(t) })),
        ...customTemplates().map(({ name }) => ({ value: `template:${name}`, label: name })),
        { value: NO_MEDIA_TEMPLATE, label: t('Settings.Download Settings.No Media Download') },
      ],
      noMediaTemplate: NO_MEDIA_TEMPLATE,
      channels: shown.slice(0, limit).map((/** @type {any} */ { id, name, thumbnail }) => ({
        id,
        name: name || id,
        thumbnail: thumbnail ?? '',
        rule: channelRules[id] === undefined ? null : normalizeAutomaticDownloadRule(channelRules[id]),
      })),
    }
  },
  'settings.externalTools': () => ({
    checked: tools.value !== null,
    ytDlp: tools.value === null
      ? { warning: false, text: t('Settings.External Software Settings.Checking yt-dlp') }
      : ytDlpStatus(tools.value),
    ytDlpNotice: t('Settings.Download Settings.Managed Tools Update Source Notice'),
    ytDlpAvailable: tools.value?.ytDlp.available === true,
    ffmpeg: tools.value === null
      ? [{ warning: false, text: t('Settings.External Software Settings.Checking FFmpeg and FFprobe') }]
      : ffmpegStatus(tools.value),
    updating: updatingYtDlp.value,
    progress: updateProgress.value,
  }),
}

export const settingDownloadsApi = {
  /**
   * The options of a template, complete with the defaults.
   * @param {{ source: string }} input `builtin:` or `custom:` with its name, or nothing for a new one
   */
  'settings.downloadTemplate': ({ source }) => {
    const base = baseDownloadOptions(locale())
    const [kind, name] = [source.slice(0, source.indexOf(':')), source.slice(source.indexOf(':') + 1)]
    const options = kind === 'builtin'
      ? getDownloadTemplateOptions(name, [])
      : kind === 'custom' ? getDownloadTemplateOptions(`template:${name}`, customTemplates()) : null
    return normalizeDownloadOptions(options ?? {}, base)
  },
  /** @param {{ template: string }} input */
  'settings.isSafeFileNameTemplate': ({ template }) => isSafeDownloadFilenameTemplate(template),
  /** @param {{ name: string, previousName: string, options: Record<string, any> }} input */
  'settings.saveDownloadTemplate': async ({ name, previousName, options }) => {
    // The page shows this error too, but only once it was answered.
    if (!isSafeDownloadFilenameTemplate(options.filenameTemplate)) return false
    if (Object.values(invalidDownloadTimes(/** @type {any} */ (options))).includes(true)) {
      toastError(t('Downloads.Time Range Invalid'))
      return false
    }
    const outcome = await saveDownloadTemplate({ name, options: normalizeDownloadOptions(options, baseDownloadOptions(locale())) }, previousName)
    if (outcome === 'taken') {
      toastError(t('Downloads.Template Name Exists', { name }))
      return false
    }
    if (outcome === 'failed') throw new Error('The download template could not be saved')
    toastDone(t('Downloads.Template Saved', { name }), 'floppy-disk')
    return true
  },
  /** @param {{ name: string }} input */
  'settings.deleteDownloadTemplate': async ({ name }) => {
    if (!await deleteDownloadTemplate(name)) throw new Error('The download template could not be deleted')
  },
  /** Uploads count from now on. @param {{ channel: string, enabled: boolean }} input */
  'settings.setAutomaticDownload': ({ channel, enabled }) => {
    const enabledAt = Date.now()
    return saveRules(current => {
      const { [channel]: _removed, ...others } = current
      return enabled ? { ...others, [channel]: { ...DEFAULT_AUTOMATIC_DOWNLOAD_RULE, enabledAt } } : others
    })
  },
  /** @param {{ channel: string, changes: Record<string, any> }} input */
  'settings.changeAutomaticDownload': ({ channel, changes }) => {
    // Thumbnails are saved for uploads from now on, like media from when the rule was enabled.
    const edits = changes.saveThumbnail === true ? { ...changes, saveThumbnailEnabledAt: Date.now() } : changes
    // An edit must not bring back a rule that something else removed meanwhile.
    return saveRules(current => current[channel] === undefined
      ? current
      : { ...current, [channel]: { ...normalizeAutomaticDownloadRule(current[channel]), ...edits } })
  },
  'settings.checkTools': checkTools,
  'settings.updateYtDlp': async () => {
    if (updatingYtDlp.value) return
    updatingYtDlp.value = true
    try {
      const result = await ytDlp.ytDlpDownloadBinary('yt-dlp')
      if (result != null && 'version' in result) {
        toastDone(result.updated
          ? t('Settings.External Software Settings.yt-dlp Downloaded Template', { version: result.version })
          : t('Settings.External Software Settings.Managed Tool Already Current Template', { tool: 'yt-dlp', version: result.version }),
        result.updated ? 'download' : 'check')
      } else {
        toastError(t('Settings.External Software Settings.yt-dlp Download Error Template', { error: managedToolErrorMessage(result, t) }))
      }
    } catch (error) {
      toastError(t('Settings.External Software Settings.yt-dlp Download Error Template', { error: errorText(error) }))
    } finally {
      updateProgress.value = null
      updatingYtDlp.value = false
      await checkTools()
    }
  },
  /** Uses the cookies of a YouTube session that the user signed in to. @param {{ path: string }} input */
  'settings.useYouTubeSession': async ({ path }) => {
    const saved = await saveSettingsTogether(store, ['ytDlpPlaybackCookiesPath', 'ytDlpPlaybackAuthMode', 'ytDlpCookieUses'], async () => {
      await saveSetting('ytDlpPlaybackCookiesPath', path)
      await saveSetting('ytDlpPlaybackAuthMode', 'file')
      const uses = store.getters.getYtDlpCookieUses
      if (!uses.includes('downloads')) {
        await saveSetting('ytDlpCookieUses', YT_DLP_COOKIE_USES.filter(use => use === 'downloads' || uses.includes(use)))
      }
    })
    if (!saved) throw new Error('The YouTube session could not be saved')
  },
  /**
   * What a pattern for screenshot names gives, or why it can't be used.
   * @param {{ pattern: string }} input
   */
  'settings.previewScreenshotName': async ({ pattern }) => {
    try {
      const name = await store.dispatch('parseScreenshotCustomFileName', {
        pattern: pattern.trim() || '%Y%M%D-%H%N%S', date: new Date(), playerTime: 123.456, videoId: 'dQw4w9WgXcQ',
      })
      return { valid: true, name: `${name}.${store.getters.getScreenshotFormat}` }
    } catch (error) {
      return { valid: false, name: `(!) ${errorText(error)}` }
    }
  },
  /** @param {{ pattern: string }} input */
  'settings.previewThumbnailName': ({ pattern }) => {
    try {
      return { valid: true, name: thumbnailNameExample(pattern.trim() || DEFAULT_THUMBNAIL_FILENAME_PATTERN) }
    } catch (error) {
      return { valid: false, name: `(!) ${errorText(error)}` }
    }
  },
}

/** @param {string} pattern */
function thumbnailNameExample(pattern) {
  return `${parseThumbnailFileName(pattern, {
    date: new Date(),
    videoId: 'dQw4w9WgXcQ',
    title: t('Settings.Thumbnail Saving.Example.Title'),
    channelName: t('Settings.Thumbnail Saving.Example.Channel'),
  }, t)}.jpg`
}
