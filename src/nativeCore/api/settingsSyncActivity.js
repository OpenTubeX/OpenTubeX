// @ts-check
// Says what synced devices changed, like SyncActivity.vue.
import {
  CAPTION_EDGE_STYLES, CAPTION_FONT_FAMILIES, CAPTION_POSITION_AREAS, LEGACY_ANCHORS, LEGACY_EDGE_STYLES,
} from '../../renderer/helpers/player/caption-settings.js'
import {
  getCaptionColorName, getCaptionEdgeStyleName, getCaptionFontFamilyName, getCaptionPositionName,
} from '../../renderer/helpers/player/caption-setting-names.js'
import { formatDate, formatMediumDateTime } from '../../renderer/helpers/dateFormat.js'
import { getKeyboardShortcutLabelMappings } from '../../renderer/helpers/keyboardShortcutLabels.js'
import { PLAYLIST_PREFERENCES_SYNC_KEYS } from '../../renderer/helpers/playlist-preferences-sync.js'
import { SYNC_SETTING_LABELS, SYNC_SETTING_VALUE_LABELS } from '../../renderer/helpers/sync-setting-labels.js'
import { SyncServerCancelledError } from '../../renderer/helpers/sync-server-errors.js'
import { formatNumber, getLocalizedShortcut, getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { errorText, locale, t } from './settingsText.js'

const hasMessage = /** @type {(key: string) => boolean} */ (/** @type {any} */ (i18n.global.te))

const COLLECTION_LABELS = /** @type {Record<string, string>} */ ({
  subscriptions: 'Subscriptions.Subscriptions',
  playlists: 'Playlists',
  profiles: 'Settings.Sync Settings.Profiles',
  playlistBookmarks: 'Settings.Sync Settings.Saved Playlists',
  settings: 'Settings.Settings',
})
const DETAIL_LABELS = /** @type {Record<string, string>} */ ({
  feedTypes: 'Channel.Show in subscription feed',
  notificationFeedTypes: 'Channel.Notify about new uploads',
  dailyVideoLimit: 'Channel.Videos per day',
  showMembersOnly: 'Search Listing.Label.Members Only',
  showRefreshErrors: 'Channel.Show refresh errors',
  trackRemovedVideos: 'Channel.Track removed videos',
  addVideosToTop: 'User Playlists.Add new videos to the top (custom order)',
  shuffleByDefault: 'User Playlists.Shuffle videos by default',
  removeWatchedVideos: 'User Playlists.Remove videos once watched',
  removeWatchedVideosElsewhere: 'User Playlists.Also remove videos watched elsewhere',
  removeWatchedVideosThreshold: 'User Playlists.Removal threshold',
  audioOnly: 'User Playlists.Play audio only',
  musicMode: 'Video.Player.Music Mode',
})
const FEED_TYPE_LABELS = /** @type {Record<string, string>} */ ({
  videos: 'Global.Videos', shorts: 'Global.Shorts', live: 'Global.Live', posts: 'Global.Posts',
})
const REFRESH_INTERVALS = [
  'subscriptionFeedAutoRefreshInterval', 'subscriptionShortsAutoRefreshInterval', 'subscriptionLiveAutoRefreshInterval',
  'subscriptionPostsAutoRefreshInterval', 'rssFeedsAutoRefreshInterval', 'platformFeedAutoRefreshInterval',
]
const IMAGE_FORMATS = /** @type {Record<string, string>} */ ({ png: 'PNG', jpeg: 'JPEG', webp: 'WebP', jxl: 'JPEG XL' })
const MESSAGE_ICONS = /** @type {Record<string, string>} */ ({ added: 'plus', removed: 'minus', renamed: 'pencil' })

/** @param {string} value @param {'language' | 'region'} type */
function displayName(value, type) {
  try {
    return new Intl.DisplayNames(locale(), { type }).of(value) || value
  } catch {
    return value
  }
}

/** @param {any} entry @returns {string | undefined} */
function captionValue({ detail, value }) {
  if (['Background Opacity', 'Text Opacity', 'Font Size', 'Vertical Position'].includes(detail)) {
    if (typeof value === 'number') return `${Math.round(value * 100)}%`
    if (value === null) return t('Settings.Player Settings.Caption Appearance.Default')
  }
  if (['Text Color', 'Background Color'].includes(detail) && typeof value === 'string') return getCaptionColorName(value, t)
  // Older versions saved other values for these.
  if (detail === 'Edge Style.Edge Style') {
    const style = value === 'none' ? 'NONE' : /** @type {any} */ (LEGACY_EDGE_STYLES)[value] ?? value
    if (CAPTION_EDGE_STYLES.includes(style)) return getCaptionEdgeStyleName(style, t)
  }
  if (detail === 'Anchor.Anchor') {
    const area = /** @type {any} */ (LEGACY_ANCHORS)[value] ?? value
    if (CAPTION_POSITION_AREAS.includes(area)) return getCaptionPositionName(area, t)
  }
  return detail === 'Font Family.Font Family' && value in CAPTION_FONT_FAMILIES ? getCaptionFontFamilyName(value, t) : undefined
}

/** @param {any} entry @returns {string | undefined} */
function textValue({ key, value }) {
  if (key === 'statsWeekStartsOn' && /^[0-6]$/.test(value)) {
    // January 1, 2023 was a Sunday.
    return formatDate(new Date(Date.UTC(2023, 0, Number(value) + 1)), locale(), undefined, { weekday: 'long', timeZone: 'UTC' })
  }
  if (REFRESH_INTERVALS.includes(key)) {
    if (value === '0') return t('Settings.General Settings.Avoid translation.Disabled')
    const minutes = Number(value) / 60_000
    if ([30, 60, 120, 240, 360, 480].includes(minutes)) {
      return minutes === 30
        ? formatNumber(minutes, { style: 'unit', unit: 'minute', unitDisplay: 'short' })
        : formatNumber(minutes / 60, { style: 'unit', unit: 'hour', unitDisplay: 'short' })
    }
  }
  if (key === 'screenshotFormat') return IMAGE_FORMATS[value]
  if (key === 'currentLocale' && value) return displayName(value, 'language')
  if (key === 'region' && value) return displayName(value, 'region')
  if (['baseTheme', 'systemLightTheme', 'systemDarkTheme'].includes(key) && value.startsWith('custom:')) {
    return store.getters.getCustomThemes.find((/** @type {any} */ { id }) => `custom:${id}` === value)?.name ?? t('Settings.Theme Settings.Base Theme.Custom')
  }
  return undefined
}

/** @param {any} entry */
function describeValue(entry) {
  const { key, detail, value } = entry
  if (key === 'keyboardShortcuts' && detail && typeof value === 'string') {
    return value ? getLocalizedShortcut(value) : t('KeyboardShortcutPrompt.Unassigned')
  }
  if (detail === 'feedTypes' || detail === 'notificationFeedTypes') {
    return typeof value === 'string' && value
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys above
      ? value.split(',').map(type => FEED_TYPE_LABELS[type] ? t(FEED_TYPE_LABELS[type]) : type).join(', ')
      : t('Settings.Sync Settings.No Feed Types')
  }
  if (detail === 'removeWatchedVideosThreshold') return value === null ? t('Channel.Use global setting') : `${value}%`
  if (detail === 'dailyVideoLimit' && value === 'global') return t('Channel.Use global setting')
  if (detail === 'dailyVideoLimit' && value === 'unlimited') return t('Channel.Unlimited')
  const caption = key === 'defaultCaptionSettings' ? captionValue(entry) : undefined
  if (caption !== undefined) return caption
  if (typeof value === 'string' || typeof value === 'number') {
    const label = /** @type {any} */ (SYNC_SETTING_VALUE_LABELS)[key]?.[value]
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of sync-setting-labels.js
    if (label && hasMessage(label)) return t(label)
  }
  const text = typeof value === 'string' ? textValue(entry) : undefined
  if (text !== undefined) return text
  return typeof value === 'boolean' ? (value ? t('Yes') : t('No')) : String(value)
}

/** @param {any} entry */
function describeSetting({ key, collection, detail, item, action, parent }) {
  if (parent) return parent
  const labelKey = key ? /** @type {any} */ (SYNC_SETTING_LABELS)[key] : COLLECTION_LABELS[collection]
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of sync-setting-labels.js
  const labels = [labelKey].flat().filter(label => label && hasMessage(label)).map(label => t(label))
  if (key === 'keyboardShortcuts') {
    const shortcut = getKeyboardShortcutLabelMappings(t).find(([, codes]) => codes.includes(detail))
    if (shortcut) labels.push(shortcut[0])
  }
  if (item && key && (key !== 'customThemes' || action === 'updated')) labels.push(item)
  const detailKey = ['subscriptionChannelSettings', ...PLAYLIST_PREFERENCES_SYNC_KEYS].includes(key)
    ? DETAIL_LABELS[detail]
    : key === 'defaultCaptionSettings' && detail ? `Settings.Player Settings.Caption Appearance.${detail}` : null
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys above
  if (detailKey && hasMessage(detailKey)) labels.push(t(detailKey))
  if (action === 'updated' && !key && item) labels.push(item)
  return labels.join(' · ') || key || collection
}

/** @param {any} entry */
function describeActivity(entry) {
  const { id, key, detail, value, action, deviceName, item, createdAt } = entry
  // Caption opacities are null by default, and null removal thresholds use the global one.
  const hasValue = Boolean(key) && (key !== 'keyboardShortcuts' || Boolean(detail)) &&
    (['string', 'number', 'boolean'].includes(typeof value) ||
      ((key === 'defaultCaptionSettings' || detail === 'removeWatchedVideosThreshold') && value === null))
  const values = { device: deviceName, setting: describeSetting(entry), item, value: hasValue || action === 'renamed' ? describeValue(entry) : '' }
  const message = action === 'added'
    ? t('Settings.Sync Settings.Item Added', values)
    : action === 'removed'
      ? t('Settings.Sync Settings.Item Removed', values)
      : action === 'renamed'
        ? t('Settings.Sync Settings.Item Renamed', values)
        : hasValue ? t('Settings.Sync Settings.Setting Changed', values) : t('Settings.Sync Settings.Item Updated', values)
  return {
    id,
    message,
    icon: MESSAGE_ICONS[action] ?? (hasValue ? 'sliders' : 'arrows-rotate'),
    setting: key ?? null,
    settingName: values.setting,
    time: getRelativeTimeFromDate(createdAt, true, true),
    date: formatMediumDateTime(createdAt, locale(), store.getters.getDateFormat, store.getters.getTimeFormat, 'medium'),
  }
}

export const settingSyncActivitySlices = {
  /** What synced devices changed, the latest first. @param {{ limit?: number }} input */
  'settings.syncActivity': ({ limit = 100 }) => {
    const entries = store.getters.getSyncServerActivity ?? []
    return { count: entries.length, entries: entries.slice(0, limit).map(describeActivity) }
  },
}

export const settingSyncActivityApi = {
  'settings.refreshSyncActivity': async () => {
    try {
      await store.dispatch('refreshSyncServerEvents')
    } catch (error) {
      // A lost connection cancels it quietly.
      if (!(error instanceof SyncServerCancelledError)) throw new Error(errorText(error), { cause: error })
    }
  },
  'settings.clearSyncActivity': () => store.dispatch('clearSyncServerActivity'),
}
