// @ts-check
// The categories and tabs of Settings, shared by the settings window, its
// search, and the command palette. Labels are message keys.

/**
 * @typedef {object} SettingsTabDefinition
 * @property {string} id
 * @property {string} labelKey
 * @property {string[]} icon
 */

/**
 * @typedef {object} SettingsCategoryDefinition
 * @property {string} type
 * @property {string} titleKey
 * @property {string} descriptionKey
 * @property {string[]} icon
 * @property {number} hue
 * @property {number} group
 * @property {string[]} aliases extra command palette search terms
 * @property {SettingsTabDefinition[]} [tabs]
 */

/**
 * What the build and the user's choices make available.
 * @typedef {object} SettingsCategoryOptions
 * @property {boolean} supportsDownloads whether the build saves media or thumbnails
 * @property {boolean} supportsYouTubeAccount
 * @property {boolean} showTwitchAccount whether Twitch accounts are supported and Twitch is used
 * @property {boolean} showOdyseeAccount whether Odysee accounts are supported and Odysee is used
 * @property {boolean} supportsExternalSoftware whether the build runs external players or tools
 * @property {boolean} supportsTabs whether the build has app tabs, unlike the web build, which uses the browser's
 */

/**
 * @param {SettingsCategoryOptions} options
 * @returns {SettingsCategoryDefinition[]}
 */
export function getSettingsCategories({
  supportsDownloads,
  supportsYouTubeAccount,
  showTwitchAccount,
  showOdyseeAccount,
  supportsExternalSoftware,
  supportsTabs,
}) {
  return [
    {
      type: 'general',
      titleKey: 'Settings.General Settings.General Settings',
      descriptionKey: 'Settings.Categories.General Description',
      icon: ['fas', 'border-all'],
      hue: 250,
      group: 1,
      aliases: ['preferences', 'options', 'startup', ...(supportsTabs ? ['tabs'] : []), 'notifications', 'language'],
      tabs: [
        { id: 'behavior', labelKey: 'Settings.Categories.Behavior', icon: ['fas', 'sliders'] },
        ...(supportsTabs
          ? [{ id: 'tabs', labelKey: 'Settings.Theme Settings.Sections.Tabs', icon: ['fas', 'horizontal-tabs'] }]
          : []),
        { id: 'notifications', labelKey: 'Settings.Theme Settings.Sections.Notifications', icon: ['fas', 'bell'] },
        { id: 'language', labelKey: 'Settings.General Settings.Sections.Language and Region', icon: ['fas', 'language'] },
      ],
    },
    {
      type: 'appearance',
      titleKey: 'Settings.Categories.Appearance',
      descriptionKey: 'Settings.Categories.Appearance Description',
      icon: ['fas', 'display'],
      hue: 300,
      group: 1,
      aliases: ['theme', 'display', 'layout', 'navigation', 'side bar', 'thumbnails'],
      tabs: [
        { id: 'theme', labelKey: 'Settings.Theme Settings.Theme Settings', icon: ['fas', 'palette'] },
        { id: 'layout', labelKey: 'Settings.Categories.Layout', icon: ['fas', 'table-columns'] },
        { id: 'navigation', labelKey: 'Settings.General Settings.Navigation.Navigation', icon: ['fas', 'compass'] },
        { id: 'video-lists', labelKey: 'Settings.Distraction Free Settings.Rows.Video Lists', icon: ['fas', 'photo-film'] },
      ],
    },
    {
      type: 'playback',
      // Still has the id of its old Playback title, which links and saved sections name
      titleKey: 'Settings.Player Settings.Player Settings',
      descriptionKey: 'Settings.Categories.Playback Description',
      icon: ['fas', 'circle-play'],
      hue: 25,
      group: 1,
      aliases: ['player', 'playback', 'video', 'controls', 'gestures', 'captions', 'subtitles'],
      tabs: [
        { id: 'playback', labelKey: 'Settings.Player Settings.Sections.Playback', icon: ['fas', 'circle-play'] },
        { id: 'controls', labelKey: 'Settings.Categories.Controls', icon: ['fas', 'control-bar'] },
        { id: 'viewing', labelKey: 'Settings.Categories.Viewing', icon: ['fas', 'expand'] },
        { id: 'captions', labelKey: 'Settings.Player Settings.Caption Appearance.Captions', icon: ['fas', 'closed-captioning'] },
      ],
    },
    {
      type: 'add-ons',
      titleKey: 'Settings.Categories.Add-ons',
      descriptionKey: 'Settings.Categories.Add-ons Description',
      icon: ['fas', 'puzzle-piece'],
      hue: 145,
      group: 1,
      aliases: ['addons', 'extensions', 'sponsorblock'],
    },
    {
      type: 'subscriptions',
      titleKey: 'Subscriptions.Subscriptions',
      descriptionKey: 'Settings.Categories.Subscriptions Description',
      icon: ['fas', 'users'],
      hue: 60,
      group: 2,
      aliases: ['feeds', 'channels', 'rss'],
      tabs: [
        { id: 'feeds', labelKey: 'Settings.Categories.Feeds', icon: ['fas', 'rss'] },
        { id: 'channels', labelKey: 'Settings.Channel Settings.Channel Settings', icon: ['fas', 'users'] },
      ],
    },
    ...(supportsDownloads
      ? [{
          type: 'download',
          titleKey: 'Settings.Download Settings.Download Settings',
          descriptionKey: 'Settings.Categories.Downloads Description',
          icon: ['fas', 'download'],
          hue: 195,
          group: 2,
          aliases: ['yt-dlp', 'files'],
        }]
      : []),
    {
      type: 'focus',
      titleKey: 'Settings.Categories.Focus',
      descriptionKey: 'Settings.Categories.Focus Description',
      icon: ['fas', 'bullseye'],
      hue: 275,
      group: 2,
      aliases: ['distraction free', 'hide', 'wellbeing', 'parental control'],
      tabs: [
        { id: 'distraction', labelKey: 'Settings.Distraction Free Settings.Distraction Free Settings', icon: ['fas', 'eye-slash'] },
        { id: 'wellbeing', labelKey: 'Settings.Distraction Free Settings.Sections.Digital Wellbeing', icon: ['fas', 'heart'] },
        { id: 'parental', labelKey: 'Settings.Parental Control Settings.Parental Control Settings', icon: ['fas', 'shield-halved'] },
      ],
    },
    {
      type: 'privacy',
      titleKey: 'Settings.Privacy Settings.Privacy Settings',
      descriptionKey: 'Settings.Categories.Privacy Description',
      icon: ['fas', 'lock'],
      hue: 95,
      group: 3,
      aliases: ['history', 'security'],
    },
    {
      type: 'data',
      titleKey: 'Settings.Data Settings.Data And Storage',
      descriptionKey: 'Settings.Categories.Data And Storage Description',
      icon: ['fas', 'box-archive'],
      hue: 220,
      group: 3,
      aliases: ['import', 'export', 'backup'],
      tabs: [
        { id: 'data', labelKey: 'Settings.Data Settings.Data Settings', icon: ['fas', 'layer-group'] },
        { id: 'storage', labelKey: 'Settings.Storage Settings.Storage', icon: ['fas', 'database'] },
      ],
    },
    {
      type: 'sync',
      titleKey: supportsYouTubeAccount ? 'Settings.Categories.Accounts and Sync' : 'Settings.Sync Settings.Sync Settings',
      descriptionKey: supportsYouTubeAccount
        ? 'Settings.Categories.Accounts and Sync Description'
        : 'Settings.Categories.Sync Description',
      icon: ['fas', 'arrows-rotate'],
      hue: 170,
      group: 3,
      aliases: supportsYouTubeAccount ? ['account', 'server', 'youtube', 'twitch', 'odysee'] : ['account', 'server'],
      ...(supportsYouTubeAccount && {
        tabs: [
          { id: 'sync', labelKey: 'Settings.Sync Settings.Sync Settings', icon: ['fas', 'arrows-rotate'] },
          { id: 'youtube-account', labelKey: 'Settings.YouTube Account Settings.YouTube Account Settings', icon: ['fab', 'youtube'] },
          ...(showTwitchAccount
            ? [{ id: 'twitch-account', labelKey: 'Settings.Twitch Account Settings.Twitch Account Settings', icon: ['fab', 'twitch'] }]
            : []),
          ...(showOdyseeAccount
            ? [{ id: 'odysee-account', labelKey: 'Settings.Odysee Account Settings.Odysee Account Settings', icon: ['fab', 'odysee'] }]
            : []),
        ],
      }),
    },
    {
      type: 'advanced',
      titleKey: 'Settings.Categories.Advanced',
      descriptionKey: 'Settings.Categories.Advanced Description',
      icon: ['fas', 'flask'],
      hue: 345,
      group: 3,
      aliases: ['proxy', 'experimental', 'diagnostics', 'troubleshooting', 'external player', 'providers', 'logs'],
      tabs: [
        { id: 'providers', labelKey: 'Settings.Categories.Providers', icon: ['fas', 'server'] },
        ...(supportsExternalSoftware
          ? [{ id: 'external', labelKey: 'Settings.External Software Settings.External Software Settings', icon: ['fas', 'cube'] }]
          : []),
        { id: 'troubleshooting', labelKey: 'Settings.Categories.Troubleshooting', icon: ['fas', 'wrench'] },
      ],
    },
  ]
}

/**
 * Where section ids that are not category ids open, as [category, tab].
 * Old releases saved and linked these ids, and notifications in the history
 * still name them, so ids stay here after their settings move.
 * @type {Record<string, [string, string?]>}
 */
const SECTION_LOCATIONS = {
  theme: ['appearance', 'theme'],
  layout: ['appearance', 'layout'],
  'appearance-navigation': ['appearance', 'navigation'],
  'content-appearance': ['appearance', 'video-lists'],
  player: ['playback', 'controls'],
  'player-viewing': ['playback', 'viewing'],
  'caption-appearance': ['playback', 'captions'],
  channel: ['subscriptions', 'channels'],
  subscription: ['subscriptions', 'feeds'],
  distraction: ['focus', 'distraction'],
  wellbeing: ['focus', 'wellbeing'],
  'parental-control': ['focus', 'parental'],
  'sponsor-block': ['add-ons'],
  'return-youtube-dislike': ['add-ons'],
  'external-player': ['advanced', 'external'],
  'external-software': ['advanced', 'external'],
  proxy: ['advanced', 'providers'],
  'tab-unloading': ['general', 'tabs'],
  experimental: ['advanced', 'troubleshooting'],
  diagnostics: ['advanced', 'troubleshooting'],
  'context-menu-search': ['general', 'behavior'],
  'general-behavior': ['general', 'behavior'],
  'general-tabs': ['general', 'tabs'],
  'general-notifications': ['general', 'notifications'],
  'general-language': ['general', 'language'],
  'general-system': ['general', 'behavior'],
  storage: ['data', 'storage'],
  sync: ['sync', 'sync'],
  'youtube-account': ['sync', 'youtube-account'],
  'twitch-account': ['sync', 'twitch-account'],
  'odysee-account': ['sync', 'odysee-account'],
}

/**
 * The tabs of subpages that requests open without naming a tab, such as
 * notifications in the history from before their category had tabs.
 * @type {Record<string, string>}
 */
const SUBPAGE_TABS = {
  'rss-feeds': 'feeds',
}

/**
 * Resolves a section id, such as a category, or a legacy section that is now
 * part of one, to the category and tab it opens. Without a tab, the category
 * keeps the tab it showed last.
 * @param {string} section
 * @param {string} [subpage] the subpage to open there, whose tab it opens
 * @returns {{ category: string, tab: string | null }}
 */
export function resolveSettingsSection(section, subpage) {
  const [category = section, tab = null] = SECTION_LOCATIONS[section] ?? []
  return { category, tab: tab ?? (subpage ? SUBPAGE_TABS[subpage] : undefined) ?? null }
}
