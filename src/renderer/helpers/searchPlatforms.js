// @ts-check
import { findPlatformMetadata, PLATFORM_ICONS, PLATFORM_METADATA } from '../../platforms/routes.js'
import { ALL_PLATFORMS, fitSearchSettings, YOUTUBE } from '../../searchSettings.js'
import { supportsYtDlp } from './ytDlpCapabilities.js'

/** @typedef {import('../../searchSettings.js').SearchSettings} SearchSettings */

const STORAGE_KEY = 'searchPlatform'

/**
 * Searches start on the platform the user last chose.
 * @returns {string}
 */
export function loadLastSearchPlatform() {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? YOUTUBE
  } catch {
    return YOUTUBE
  }
}

/** @param {string} platform */
export function saveLastSearchPlatform(platform) {
  try {
    localStorage.setItem(STORAGE_KEY, platform)
  } catch {}
}

/**
 * The platforms besides YouTube that the user uses, without loading their
 * modules. Their media plays through yt-dlp, so builds without it have none.
 * @param {string[]} disabledPlatforms
 */
export function getUsedPlatforms(disabledPlatforms) {
  return supportsYtDlp ? PLATFORM_METADATA.filter(({ id }) => !disabledPlatforms.includes(id)) : []
}

/**
 * The platforms to choose from for a search. Without others, there is only YouTube.
 * @param {string[]} disabledPlatforms
 * @returns {string[]}
 */
export function getSearchPlatforms(disabledPlatforms) {
  const used = getUsedPlatforms(disabledPlatforms)
  return used.length === 0 ? [YOUTUBE] : [ALL_PLATFORMS, YOUTUBE, ...used.map(({ id }) => id)]
}

/** What a search of all platforms can include besides them */
export const PODCASTS_SOURCE = 'podcasts'
export const RSS_SOURCE = 'rss'

/**
 * What a search of all platforms can include. Podcasts and RSS feeds need the
 * RSS feeds turned on, as the app follows and plays podcasts as feeds.
 * @param {Record<string, any>} getters the store getters
 * @param {(key: string) => string} t
 * @returns {{ id: string, name: string, icon: string[] }[]}
 */
export function getSearchSources(getters, t) {
  const usesFeeds = supportsYtDlp && getters.getEnableRssFeeds
  return [
    ...[YOUTUBE, ...getUsedPlatforms(getters.getDisabledPlatforms).map(({ id }) => id)]
      .map(id => ({ id, name: getSearchPlatformName(id, t), icon: getSearchPlatformIcon(id) })),
    ...(usesFeeds ? [{ id: PODCASTS_SOURCE, name: t('Channel.Podcasts.Podcasts'), icon: ['fas', 'podcast'] }] : []),
    ...(usesFeeds && getters.getFollowedRssFeeds.length > 0 ? [{ id: RSS_SOURCE, name: t('Settings.Subscription Settings.RSS Feeds'), icon: ['fas', 'rss'] }] : [])
  ]
}

/**
 * The settings for a search, on YouTube when the user doesn't use its platform anymore.
 * @param {Partial<SearchSettings>} settings
 * @param {string[]} disabledPlatforms
 * @returns {SearchSettings}
 */
export function getAvailableSearchSettings(settings, disabledPlatforms) {
  const platform = settings.platform ?? YOUTUBE
  return fitSearchSettings(settings, platform === YOUTUBE || getSearchPlatforms(disabledPlatforms).includes(platform) ? platform : YOUTUBE)
}

/**
 * @param {string} platform
 * @param {(key: string) => string} t
 * @returns {string}
 */
export function getSearchPlatformName(platform, t) {
  if (platform === ALL_PLATFORMS) return t('Subscriptions.Platforms.All Platforms')
  return platform === YOUTUBE ? 'YouTube' : findPlatformMetadata(platform)?.name ?? platform
}

/**
 * @param {string} platform
 * @returns {string[]}
 */
export function getSearchPlatformIcon(platform) {
  if (platform === ALL_PLATFORMS) return ['fas', 'globe']
  return platform === YOUTUBE ? ['fab', 'youtube'] : PLATFORM_ICONS[platform] ?? ['fas', 'globe']
}
