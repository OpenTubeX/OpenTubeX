// A valid value other than the default for every setting that exports and
// backups hold, so that a test of them also covers settings added later.
import { readFileSync } from 'node:fs'
import { getTransferableSettings } from '../../src/nonTransferableSettings.js'
import { createDefaultSettings } from '../../src/settingsDefaults.js'

const tree = JSON.parse(readFileSync(new URL('../../android/app/src/nativeUi/res/raw/settings_tree.json', import.meta.url), 'utf8'))

/** The rows of the settings pages that change a single value. @type {Map<string, any>} */
const rows = new Map()
function collectRows(node) {
  if (node === null || typeof node !== 'object') return
  if (node.settingId && (node.options || node.max !== undefined) && node.jsonKey === undefined && !rows.has(node.settingId)) rows.set(node.settingId, node)
  Object.values(node).forEach(collectRows)
}
collectRows(tree)

export const CHANNEL = 'UCexamplechannel00000000'
export const OTHER_CHANNEL = 'UCexamplechannel00000001'
/** The profile that the backups of a test hold beside the main one. */
export const PROFILE = 'work'
export const PLAYLIST = 'examplePlaylist'

/** Settings whose values the rows and the defaults don't tell. */
const VALUES = {
  autoPictureInPictureTriggers: ['minimize'],
  scrollMiniPlayerSavedRect: '{"x":10,"y":20,"width":320,"height":180}',
  crossTabMiniPlayerSavedRect: '{"x":11,"y":21,"width":321,"height":181}',
  commentTranslationIgnoredLanguages: ['fr', 'de'],
  baseTheme: 'dark',
  materialSeedColor: '#ba416d',
  signalAccentColor: '#22c55e',
  systemLightTheme: 'catppuccinLatte',
  systemDarkTheme: 'dracula',
  mainColor: 'Teal',
  secColor: 'Amber',
  defaultCaptionSettings: '{"fontFamily":"DEFAULT","fontColor":"","fontOpacity":null,"fontScaleFactor":1.5,"backgroundColor":"#080808","backgroundOpacity":null,"characterEdgeStyle":"DEFAULT","positionArea":"DEFAULT"}',
  preferredCaptionLocale: 'de',
  autoTranslatedCaptionLocale: 'fr',
  secondaryCaptionLocale: 'es',
  defaultProfile: PROFILE,
  fallbackVideoCodec: 'vp9',
  defaultQuality: '720',
  statsWeekStartsOn: '0',
  contextMenuSearchEngines: '[{"id":"example","name":"Example","url":"https://search.example/?q=%s","enabled":true}]',
  ytDlpAutomaticDownloadRules: JSON.stringify({ [CHANNEL]: { template: 'video:best', maxAgeDays: 3 } }),
  ytDlpDownloadBandwidthLimit: '5',
  channelsHidden: JSON.stringify([{ name: CHANNEL, preferredName: 'Hidden', icon: '' }]),
  videosHidden: '[{"videoId":"abcdefghijk","title":"Hidden","author":"Someone","hiddenAt":1}]',
  forbiddenTitles: '["Spoiler","Trailer"]',
  videoCardAiSummaries: ['hover'],
  dailyWatchTimeLimit: 120,
  dailyShortsLimit: 30,
  breakReminderInterval: 45,
  bedtimeStart: '23:30',
  bedtimeEnd: '07:15',
  hideSavedInUpNext: 'allPlaylists',
  hideSavedRecommendations: 'allPlaylists',
  searchMinimumViews: 1000,
  recommendationMinimumViews: 10000,
  recommendationExploration: 0.4,
  watchPageLayout: { start: ['transcript'], below: ['summary', 'description', 'comments'], end: ['recommendations', 'chapters', 'sponsorBlock', 'liveChat', 'queue', 'playlist'] },
  liveChatFilter: 'LIVE_CHAT',
  landingPage: 'history',
  tabLoadingIndicator: 'dot',
  tabBarPosition: 'left',
  quickSettings: ['uiScale', 'baseTheme', 'fontSize'],
  controlBarButtons: ['screenshot', 'chapters', 'menu', 'fullscreen'],
  hiddenPlayerMenuControls: ['sleepTimer'],
  region: 'DE',
  contentLanguage: 'de',
  historyRetentionDays: '365',
  searchHistoryRetentionDays: '30',
  sponsorBlockUserId: 'example-user-id-of-more-than-30-characters',
  sponsorBlockGeneratedUserId: 'generated-user-id-of-more-than-30-characters',
  sponsorBlockDraftSegmentsByVideoId: { abcdefghijk: [{ startTime: 1, endTime: 5, category: 'sponsor' }] },
  sponsorBlockChannelWhitelist: [CHANNEL],
  sponsorBlockUrl: 'https://segments.example',
  thumbnailPreference: 'middle',
  modalBackdrop: 'dim',
  extraThumbnailAction: 'quickBookmark',
  thumbnailLeftSwipeAction: 'quickBookmark',
  thumbnailRightSwipeAction: 'addToPlaylist',
  playlistBookmarks: [{ playlist: { id: 'PLexample0000000000000000000000000', title: 'Saved' } }],
  playlistReverseStates: { [PLAYLIST]: true },
  userPlaylistSortOrder: 'date_added_ascending',
  inactiveChannelNotificationDays: 180,
  returnYouTubeDislikesUrl: 'https://dislikes.example',
  keyboardShortcuts: '{"VIDEO_PLAYER":{"PLAYBACK":{"PLAY":"x"}}}',
  channelPlaybackSpeeds: JSON.stringify({ [CHANNEL]: 1.5 }),
  quickPlaybackSpeedBarOptions: '[{"id":"fast","speed":2,"name":"Fast"},{"id":"normal","speed":1,"name":""}]',
  channelVideoQualities: JSON.stringify({ [CHANNEL]: '480' }),
  channelAudioTracks: JSON.stringify({ [CHANNEL]: 'de' }),
  channelSubtitlesStates: JSON.stringify({ [CHANNEL]: true }),
  channelVolumes: JSON.stringify({ [CHANNEL]: 0.5 }),
  channelVolumeBoosts: JSON.stringify({ [CHANNEL]: 2 }),
  screenshotFilenamePattern: '%Y-%M-%D',
  thumbnailFilenamePattern: '%v',
  timestampNotes: [{ id: 'note', videoId: 'abcdefghijk', title: 'Video', channelName: 'Channel', seconds: 5, text: 'Note', createdAt: 1, updatedAt: 1 }],
  followedRssFeeds: [{ url: 'https://feed.example/rss', name: 'Feed' }],
  followedChannels: [{ platform: 'twitch', id: 'example', name: 'Example' }],
  disabledPlatforms: ['rumble'],
  twitchAutoplayLiveChannels: ['example'],
  peerTubeSearchServer: 'https://peertube.example',
  searchExcludedSources: ['twitch'],
  rssHubInstance: 'https://rsshub.example',
  obsidianVault: 'Example',
  newSubscriptionFeedView: 'combined',
  newSubscriptionFeedSortBy: 'oldest',
  newSubscriptionFeedExcludedTypes: ['shorts'],
  subscriptionFeedsRefreshedTogether: ['shorts'],
  platformFeedView: 'combined',
  deArrowThumbnailGeneratorUrl: 'https://thumbnails.example',
  quickBookmarkTargetPlaylistId: PLAYLIST,
  sharePlaylistId: PLAYLIST,
  pinnedPlaylistIds: [PLAYLIST],
  pinnedChannels: [{ id: CHANNEL, name: 'Pinned', thumbnail: '' }],
  pinnedChannelMetadata: { [CHANNEL]: { name: 'Renamed', thumbnail: '' } },
  pinnedSubscriptionGroupIds: ['group'],
  subscriptionGroups: [{ id: 'group', name: 'Group', channelIds: [CHANNEL] }],
  subscribedChannelsSortBy: 'name_descending',
  subscribedChannelsCustomOrder: [OTHER_CHANNEL, CHANNEL],
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24-hour',
  currentLocale: 'de-DE',
  defaultInvidiousInstance: 'https://invidious.example',
  defaultVolume: 0.5,
  userPlaylistsSortBy: 'name_ascending',
  userPlaylistsCustomOrder: [PLAYLIST],
  userPlaylistsPinnedIds: [PLAYLIST],
  playlistGroups: [{ id: 'playlistGroup', name: 'Group', playlistIds: [PLAYLIST] }],
  userHistorySortBy: 'earliest_played_first',
  removedVideoRetentionDays: 30,
}

/** Orders whose members are hidden by another setting. */
const ALWAYS_COMPLETE = new Set(['subscriptionTabs', 'playerMenuControls'])

const isNameList = value => Array.isArray(value) && value.length > 1 && value.every(entry => typeof entry === 'string')

function changedValue(id, value) {
  if (Object.hasOwn(VALUES, id)) return structuredClone(VALUES[id])
  if (typeof value === 'boolean') return !value
  const row = rows.get(id)
  const options = row?.options?.map(option => option.value)
  // In another order, and without one if its order allows that
  if (isNameList(value)) return ALWAYS_COMPLETE.has(id) ? value.toReversed() : value.slice(1).reverse()
  if (Array.isArray(value) && options) return options.slice(-1)
  if (id.startsWith('sponsorBlock') && typeof value === 'object') return { color: 'Teal', skip: 'showInSeekBar' }
  if (id === 'homeSectionLayout') return value.toReversed().map((section, index) => ({ ...section, visible: index % 2 === 0 }))
  if (options?.length > 0) return options.findLast(option => option !== value && option !== '')
  if (typeof value === 'number') {
    const step = row?.step ?? 1
    return value + step <= (row?.max ?? Infinity) ? Math.max(value + step, row?.min ?? 0) : value - step
  }
  throw new Error(`tests/helpers/changed-settings.mjs needs a value of ${id} other than ${JSON.stringify(value)}`)
}

/** @returns {Record<string, any>} */
export function changedSettings() {
  const defaults = getTransferableSettings(createDefaultSettings({ supportsLocalApi: true, isElectron: false }))
  return Object.fromEntries(Object.entries(defaults).map(([id, value]) => [id, changedValue(id, value)]))
}
