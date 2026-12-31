// @ts-check
// Settings search and the related settings of a section. Both use the index of
// the WebView interface; results also name the row they lead to, which that
// interface finds by its text on the page.
import { useWatchPageLayoutEditor } from '../../renderer/composables/useWatchPageLayout.js'
import { usesCapacitorTabletLayout } from '../../renderer/helpers/capacitorLayout.js'
import { isPlatformEnabled } from '../../renderer/helpers/enabledPlatforms'
import { RELATED_SETTINGS } from '../../renderer/helpers/relatedSettings.js'
import { getSettingsCategories, resolveSettingsSection } from '../../renderer/helpers/settingsCategories.js'
import { SETTINGS_SEARCH_SUBPAGE_TITLES } from '../../renderer/helpers/settings-search-config.js'
import {
  createSettingsSearchIndex, findSettingsSearchTarget, getSettingsSearchTags, normalizeSettingsSearchText, searchSettings, splitSettingsSearchLabel,
} from '../../renderer/helpers/settingsSearch.js'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { tmWithFallback } from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { iconName, locale, t } from './settingsText.js'
import { SETTING_TARGETS } from './settingsTargets.js'

/**
 * @typedef {object} SearchOptions
 * @property {boolean} phoneLayout
 * @property {boolean} tabletLayout
 */

function categories() {
  return getSettingsCategories({
    supportsDownloads: true,
    supportsYouTubeAccount: true,
    showTwitchAccount: supportsYtDlp && isPlatformEnabled('twitch'),
    showOdyseeAccount: supportsYtDlp && isPlatformEnabled('odysee'),
    supportsExternalSoftware: supportsYtDlp,
    supportsTabs: true,
  }).map(({ titleKey, descriptionKey, tabs, ...category }) => ({
    ...category,
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    title: t(titleKey),
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    description: t(descriptionKey),
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    tabs: tabs?.map(({ labelKey, ...tab }) => ({ ...tab, label: t(labelKey) })),
  }))
}

/**
 * @param {ReturnType<typeof categories>} sections
 * @param {SearchOptions} options
 */
function createIndex(sections, { phoneLayout, tabletLayout }) {
  return createSettingsSearchIndex(/** @type {any} */ ({
    sections,
    tm: tmWithFallback,
    tags: getSettingsSearchTags(store.getters.getUnseenNewSettings),
    store,
    usingElectron: false,
    isCapacitor: true,
    phoneLayout,
    capacitorTabletLayout: usesCapacitorTabletLayout(store.getters.getCapacitorLayoutMode, tabletLayout),
    isIos: false,
    supportsLocalApi: true,
    watchPageLayoutEditor: useWatchPageLayoutEditor().available.value,
    isMac: false,
    isLinuxWayland: false,
  }))
}

/** Where the index puts a label that the page shows under another one. */
const RENAMED_LABELS = {
  'Settings.Subscription Settings.Subscription Settings': 'subscription',
  'Settings.Privacy Settings.Clear Search History and Cache': 'searchHistoryData',
  'Settings.Password Settings.Set Password To Prevent Access': 'newPassword',
  // Each category has these, of which the first one stands for all.
  'Settings.SponsorBlock Settings.Skip Options.Skip Option': 'sponsorBlockSponsor',
  'Settings.SponsorBlock Settings.Category Color': 'sponsorBlockSponsor',
  'Settings.SponsorBlock Settings.Custom Color': 'sponsorBlockSponsor',
}

/** @type {{ locale: string, byLabel: Map<string, typeof SETTING_TARGETS> } | null} */
let targets = null

/** The rows and sections by the texts that name them, in the language of the interface. */
function targetsByLabel() {
  if (targets?.locale === locale()) return targets.byLabel
  /** @type {Map<string, typeof SETTING_TARGETS>} */
  const byLabel = new Map()
  /**
   * @param {string} key
   * @param {typeof SETTING_TARGETS[number]} target
   */
  const add = (key, target) => {
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the generator checks that the messages exist
    const label = normalizeSettingsSearchText(t(key), locale())
    const known = byLabel.get(label)
    if (known) known.push(target)
    else byLabel.set(label, [target])
  }
  // A row's own name comes before texts inside of other rows.
  for (const target of SETTING_TARGETS) if (target.row && target.labels.length > 0) add(target.labels[0], target)
  for (const target of SETTING_TARGETS) target.labels.slice(target.row ? 1 : 0).forEach(key => add(key, target))
  for (const target of SETTING_TARGETS) target.options?.forEach(key => add(key, target))
  targets = { locale: locale(), byLabel }
  return byLabel
}

/**
 * The rows of a setting. Its own comes before a choice that changes several, such as Data saver.
 * @param {string} setting
 */
const targetsOf = setting => SETTING_TARGETS.filter(({ settings }) => settings.includes(setting)).sort((a, b) => a.settings.length - b.settings.length)

/**
 * The row or section that a search result leads to.
 * @param {string} category
 * @param {any} match
 */
function findTarget(category, match) {
  const renamed = Object.entries(RENAMED_LABELS)
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys above
    .find(([key]) => t(key) === match.label)?.[1]
  const candidates = (renamed
    ? SETTING_TARGETS.filter(({ row, section }) => row === renamed || section === renamed)
    : match.settingKey
      ? targetsOf(match.settingKey)
      : targetsByLabel().get(normalizeSettingsSearchText(match.label, locale())) ?? [])
    .filter(target => target.category === category)
  /** @param {typeof SETTING_TARGETS[number]} target */
  const inSubpage = target => match.subpage ? target.subpages?.includes(match.subpage) : target.subpages === undefined
  /** @param {typeof SETTING_TARGETS[number]} target */
  const onTab = target => match.tab === undefined || target.tab === match.tab
  return candidates.find(target => onTab(target) && inSubpage(target)) ??
    candidates.find(onTab) ?? candidates[0]
}

/**
 * @param {string | undefined} text
 * @param {string} label
 */
const names = (text, label) => text !== undefined && normalizeSettingsSearchText(text, locale()) === normalizeSettingsSearchText(label, locale())

/**
 * @param {ReturnType<typeof categories>[number]} section
 * @param {any} match
 */
function describe(section, match) {
  const found = findTarget(section.type, match)
  const tabId = match.tab ?? found?.tab ??
    SETTING_TARGETS.find(({ category, subpages }) => category === section.type && match.subpage && subpages?.includes(match.subpage))?.tab
  const tab = section.tabs?.find(({ id }) => id === tabId)
  // The row that opens a page is not on that page.
  const target = match.subpage === undefined || found?.subpages?.includes(match.subpage) ? found : undefined
  const subpages = target?.subpages ?? (match.subpage ? [match.subpage] : [])
  const subpageKey = match.subpage ? /** @type {Record<string, string>} */ (SETTINGS_SEARCH_SUBPAGE_TITLES)[match.subpage] : undefined
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  const subpage = subpageKey ? t(subpageKey) : undefined
  // What names a place points out all of it, like openSearchResult() of the Settings view.
  const isPage = match.settingKey === undefined && (match.subpage
    ? match.targetsSubpage === true || names(subpage, match.label)
    : names(section.title, match.label) || names(tab?.label, match.label))
  const location = [section.title, match.tab ? tab?.label : undefined, subpage]
    .filter((name, index, names) => name !== undefined && name !== match.label && names.indexOf(name) === index)
  return {
    category: section.type,
    tab: tab?.id ?? tabId ?? null,
    subpages,
    subpageTab: match.subpageTab ?? null,
    previewMode: match.subpagePreviewMode ?? null,
    row: target?.parent ?? target?.row ?? null,
    section: target?.section ?? null,
    whole: match.targetsSubpageTab ? 'page tab' : isPage ? 'whole page' : null,
    label: match.label,
    // A category's own result describes it instead.
    location: location.join(' › ') || section.description,
    icon: found?.icon ?? iconName(tab?.icon) ?? iconName(section.icon),
    hue: section.hue,
  }
}

/**
 * Whether the app has what a match is about: a row, a page, or a whole tab or
 * category. The index also lists a few settings of other platforms.
 * @param {ReturnType<typeof categories>[number]} section
 * @param {any} match
 */
function exists(section, match) {
  return match.subpage !== undefined || match.label === section.title ||
    section.tabs?.some(({ label }) => label === match.label) || findTarget(section.type, match) !== undefined
}

/** @param {{ query: string, limit: number } & SearchOptions} input */
export function search({ query, limit, ...options }) {
  const sections = categories()
  const matches = searchSettings(createIndex(sections, options), sections, query, locale(), {
    performance: t('Settings.Performance Impact.Label'),
    new: t('Global.New'),
  })
    .filter((/** @type {any} */ { section, match }) => exists(section, match))
  return {
    total: matches.length,
    results: matches.slice(0, limit).map((/** @type {any} */ { section, match }) => ({
      ...describe(section, match),
      labelParts: splitSettingsSearchLabel(match.label, query, locale()),
      tags: match.tags,
    })),
  }
}

/**
 * The settings elsewhere that belong to a topic. Those that this device does
 * not have are left out.
 * @param {{ topic: string } & SearchOptions} input
 */
export function related({ topic, ...options }) {
  const sections = categories()
  const index = createIndex(sections, options)
  return (/** @type {any} */ (RELATED_SETTINGS)[topic] ?? []).flatMap((/** @type {any} */ entry) => {
    const { key, settingKey } = entry
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of relatedSettings.js
    const found = findSettingsSearchTarget(index, [t(key)], settingKey)
    const section = found && sections.find(({ type }) => type === found.section)
    return found && section ? [describe(section, found.match)] : []
  })
}

/** Where a match leads that the command palette found with the same search. @param {{ section: string, match: any }} input */
export function placeOf({ section, match }) {
  const category = categories().find(({ type }) => type === section)
  return category ? describe(category, match) : null
}

/** The row of a setting, such as one that the sync activity names. @param {{ setting: string }} input */
export function locate({ setting }) {
  const [target] = targetsOf(setting)
  if (!target) return null
  return { category: target.category, tab: target.tab, subpages: target.subpages ?? [], row: target.parent ?? target.row }
}

/** The category and tab of an ID that links, notifications and older versions use. @param {{ section: string, subpage?: string }} input */
export function resolve({ section, subpage }) {
  return resolveSettingsSection(section, subpage)
}
