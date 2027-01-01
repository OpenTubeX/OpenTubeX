// @ts-check
// What the interface customizer orders: the navigation, quick settings, the
// player's buttons, the tabs of the subscriptions page and the watch page.
import { DEFAULT_NAVIGATION_ITEMS, NAVIGATION_ITEM_DEFINITIONS } from '../../navigationItems.js'
import { moveItemToRenderedOrder } from '../../orderedItems.js'
import { useWatchPageLayoutEditor } from '../../renderer/composables/useWatchPageLayout.js'
import { getControlBarButtonDefinitions, replaceShownControlBarButtons } from '../../renderer/helpers/controlBarButtons.js'
import { DEFAULT_FULLSCREEN_ACTIONS, FULLSCREEN_ACTION_DEFINITIONS, getDisabledFullscreenActions } from '../../renderer/helpers/fullscreenActions.js'
import { DEFAULT_MEDIA_NOTIFICATION_BUTTONS, MEDIA_NOTIFICATION_BUTTON_DEFINITIONS } from '../../renderer/helpers/mediaNotificationButtons.js'
import {
  DEFAULT_FLOATING_MINI_PLAYER_CONTROLS, DEFAULT_PHONE_MINI_PLAYER_CONTROLS, getMiniPlayerButtons,
  MINI_PLAYER_BUTTON_DEFINITIONS, MINI_PLAYER_SWITCH_DEFINITIONS,
} from '../../renderer/helpers/miniPlayerControls.js'
import { getFollowedChannels } from '../../renderer/helpers/platformFeed'
import { getPlayerMenuControlDefinitions, normalizeHiddenPlayerMenuControls } from '../../renderer/helpers/playerMenuControls.js'
import { createQuickSettingCatalog, createQuickSettingSections, DEFAULT_QUICK_SETTINGS } from '../../renderer/helpers/quickSettings.js'
import { DEFAULT_SUBSCRIPTION_TABS, getVisibleSubscriptionTabs, SUBSCRIPTION_TAB_DEFINITIONS } from '../../renderer/helpers/subscriptionTabs.js'
import {
  getHiddenWatchPagePanels, isDefaultWatchPageLayout, mergeWatchPageColumns, moveWatchPagePanel,
  DEFAULT_WATCH_PAGE_LAYOUT, WATCH_PAGE_PANELS, WATCH_PAGE_PLACES, watchPageLayoutFromList, watchPageLayoutToList,
} from '../../renderer/helpers/watchPageLayout.js'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import store from '../../renderer/store/index'
import { DEFAULT_SETTINGS } from '../../renderer/store/modules/settings'
import { saveSetting } from './settingsSave.js'
import { iconName, locale, t } from './settingsText.js'

/** @type {any} */
const getters = store.getters

/** @typedef {{ id: string, labelKey: string, icon: string[], required?: boolean }} Definition */

/**
 * @typedef {object} OrderedList
 * @property {() => string[]} items the chosen ones in their order, also those that this device can't show
 * @property {readonly string[]} defaults
 * @property {() => readonly Definition[]} definitions
 * @property {(items: string[]) => Promise<any>} save
 * @property {() => Iterable<string>} [turnedOff] chosen ones that another setting turns off
 */

/** @type {Record<string, OrderedList>} */
const LISTS = {
  navigationItems: {
    items: () => getters.getNavigationItems,
    defaults: DEFAULT_NAVIGATION_ITEMS,
    definitions: () => /** @type {any[]} */ ([...NAVIGATION_ITEM_DEFINITIONS]).filter((/** @type {any} */ item) => (
      (!item.requiresYtDlp || supportsYtDlp) &&
      (item.id !== 'twitch' || getters.getEnableTwitchPage) && (item.id !== 'notes' || getters.getEnableTimestampNotes)
    )),
    save: items => saveSetting('navigationItems', items),
  },
  fullscreenActions: {
    items: () => getters.getFullscreenActions,
    defaults: DEFAULT_FULLSCREEN_ACTIONS,
    definitions: () => FULLSCREEN_ACTION_DEFINITIONS,
    save: items => saveSetting('fullscreenActions', items),
    turnedOff: () => getDisabledFullscreenActions(getters, supportsYtDlp),
  },
  phoneMiniPlayerControls: miniPlayerList('phone', () => getters.getPhoneMiniPlayerControls, DEFAULT_PHONE_MINI_PLAYER_CONTROLS, 'phoneMiniPlayerControls'),
  floatingMiniPlayerControls: miniPlayerList('floating', () => getters.getFloatingMiniPlayerControls, DEFAULT_FLOATING_MINI_PLAYER_CONTROLS, 'floatingMiniPlayerControls'),
  mediaNotificationControls: {
    items: () => getters.getMediaNotificationControls,
    defaults: DEFAULT_MEDIA_NOTIFICATION_BUTTONS,
    definitions: () => MEDIA_NOTIFICATION_BUTTON_DEFINITIONS,
    save: items => saveSetting('mediaNotificationControls', items),
    turnedOff: () => getters.getEnableTimestampNotes ? [] : ['mark'],
  },
  subscriptionTabs: {
    items: () => getters.getSubscriptionTabs,
    defaults: DEFAULT_SUBSCRIPTION_TABS,
    definitions: () => SUBSCRIPTION_TAB_DEFINITIONS.filter(({ id }) => supportsYtDlp || !['feeds', 'platforms'].includes(id)),
    save: items => saveSetting('subscriptionTabs', items),
    turnedOff: () => {
      const visible = visibleSubscriptionTabs()
      return DEFAULT_SUBSCRIPTION_TABS.filter(id => !visible.includes(id))
    },
  },
}

/** The mini players' title, volume and seek bar have a fixed place, so only the buttons are in the list. */
function miniPlayerList(/** @type {'phone' | 'floating'} */ kind, /** @type {() => string[]} */ controls, /** @type {readonly string[]} */ defaults, /** @type {string} */ setting) {
  const switches = MINI_PLAYER_SWITCH_DEFINITIONS[kind].map(({ id }) => id)
  return {
    items: () => getMiniPlayerButtons(controls()),
    defaults: getMiniPlayerButtons([...defaults]),
    definitions: () => MINI_PLAYER_BUTTON_DEFINITIONS,
    save: (/** @type {string[]} */ items) => saveSetting(setting, [...switches.filter(id => controls().includes(id)), ...items]),
  }
}

/** Like useVisibleSubscriptionTabs. */
function visibleSubscriptionTabs() {
  return getVisibleSubscriptionTabs(getters.getSubscriptionTabs, {
    hideVideos: getters.getHideSubscriptionsVideos,
    hideShorts: getters.getHideSubscriptionsShorts,
    hideLive: getters.getHideSubscriptionsLive || getters.getHideLiveStreams,
    hideCommunity: getters.getHideSubscriptionsCommunity,
    showNewFeed: getters.getShowNewSubscriptionFeed,
    newFeedExcludedTypes: getters.getNewSubscriptionFeedExcludedTypes,
    useRssFeeds: getters.getUseRssFeeds,
    hasFollowedChannels: supportsYtDlp && getFollowedChannels().length > 0,
    enableRssFeeds: supportsYtDlp && getters.getEnableRssFeeds,
  })
}

/** @param {readonly string[]} a @param {readonly string[]} b */
const sameItems = (a, b) => a.length === b.length && a.every((id, index) => id === b[index])

/** @param {{ label: string }[]} entries */
const sortByLabel = entries => entries.sort((a, b) => a.label.localeCompare(b.label, locale()))

/** @param {Definition} definition */
function toItem({ id, labelKey, icon, required }) {
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of the definitions
  return { id, label: t(labelKey), icon: iconName(icon), required: required === true }
}

// --- Player control placement

const barDefinitions = new Map(getControlBarButtonDefinitions().map(control => [control.id, /** @type {any} */ (control)]))
const menuDefinitions = new Map(getPlayerMenuControlDefinitions().map(control => [control.id, /** @type {any} */ (control)]))

/** The saved list, as the getter leaves out controls on the bar, which keep where they go when they leave it. */
const hiddenControls = () => /** @type {string[]} */ (normalizeHiddenPlayerMenuControls(store.state.settings.hiddenPlayerMenuControls))

/** Controls of features that are turned off have nothing to place. @param {string} id */
function isPlaceable(id) {
  const definition = menuDefinitions.get(id)
  if (definition?.settingKey) return store.state.settings[definition.settingKey] !== Boolean(definition.inverted)
  return id !== 'voiceOverTranslation' || getters.getUseVoiceOverTranslation
}

/** @param {string} id */
const isInMenu = id => menuDefinitions.has(id) && isPlaceable(id) && !getters.getControlBarButtons.includes(id)

/** @typedef {'bar' | 'menu' | 'hidden'} Placement */

/**
 * A control moves one group up or down and skips the groups it has no place
 * in: fullscreen has no menu entry, and most menu controls have no button.
 * @param {string} id
 * @param {Placement} placement
 */
function placedControl(id, placement) {
  const definition = barDefinitions.get(id) ?? menuDefinitions.get(id)
  const places = /** @type {Placement[]} */ (['bar', 'menu', 'hidden']).filter(place => place === placement ||
    (place === 'bar' && barDefinitions.has(id)) || (place === 'menu' && menuDefinitions.has(id)) || (place === 'hidden' && !definition.required))
  const index = places.indexOf(placement)
  return { ...toItem(definition), higher: places[index - 1] ?? null, lower: places[index + 1] ?? null }
}

/** What the example video of the preview has set, as in PlayerPreview.vue. @type {Record<string, () => string>} */
const PREVIEW_VALUES = {
  audioTracks: () => new Intl.DisplayNames([locale()], { type: 'language' }).of(new Intl.Locale(locale()).language) ?? '',
  playbackRate: () => '1x',
  quality: () => '1080p',
  seekHistory: () => t('Video.Player.Seek History.Positions', { count: 2 }, 2),
  voiceOverTranslation: () => t('Video.Player.Voice-over Translation.Start'),
  rotateVideo: () => t('Video.Player.Rotate Video.Off'),
}
const WITHOUT_PREVIEW_VALUE = new Set(['chapters', 'lockControls', 'rotateScreen', 'pictureInPicture', 'screenshot', 'timestampNote', 'timestampMarker'])

/** The menu of a video that offers everything. That of a phone also has what is on the bar. */
function previewMenu() {
  const bar = /** @type {string[]} */ (getters.getControlBarButtons)
  const hidden = /** @type {string[]} */ (getters.getHiddenPlayerMenuControls)
  return /** @type {string[]} */ (getters.getPlayerMenuControls).filter(id => menuDefinitions.has(id) && isPlaceable(id) && !hidden.includes(id)).map(id => ({
    ...toItem(menuDefinitions.get(id)),
    value: PREVIEW_VALUES[id]?.() ?? (WITHOUT_PREVIEW_VALUE.has(id) ? null : t('Settings.Interface Customizer.Off')),
    phoneOnly: bar.includes(id) && id !== 'captions',
  }))
}

/** @param {string[]} shown */
const saveBar = shown => saveSetting('controlBarButtons', replaceShownControlBarButtons(store.state.settings.controlBarButtons, shown))

const PLACEMENT_SETTINGS = ['controlBarButtons', 'playerMenuControls', 'hiddenPlayerMenuControls']

// --- Quick settings

const quickSettingCatalog = () => createQuickSettingCatalog(t, false, true, false, true)

// --- Watch page

const { mergesColumns } = useWatchPageLayoutEditor()

/** @param {string} id of a panel */
const watchPagePanel = id => toItem({ id, ...WATCH_PAGE_PANELS[id] })

/**
 * @param {string} id the moved panel
 * @param {import('../../renderer/helpers/watchPageLayout.js').WatchPageLayout} layout
 * @returns {Promise<{ place: string, position: number, total: number } | null>} where it is now, null if it stayed
 */
async function saveWatchPageLayout(id, layout) {
  if (sameItems(watchPageLayoutToList(layout), watchPageLayoutToList(getters.getWatchPageLayout))) return null
  await saveSetting('watchPageLayout', layout)
  const place = /** @type {'start' | 'below' | 'end'} */ (WATCH_PAGE_PLACES.find(place => layout[place].includes(id)))
  return { place, position: layout[place].indexOf(id) + 1, total: layout[place].length }
}

export const settingLayoutSlices = {
  'settings.watchPageLayout': () => {
    const layout = getters.getWatchPageLayout
    const hidden = getHiddenWatchPagePanels(getters)
    const shown = mergesColumns.value ? mergeWatchPageColumns(layout) : layout
    return {
      items: watchPageLayoutToList(layout).map(id => Object.hasOwn(WATCH_PAGE_PANELS, id)
        ? {
            ...watchPagePanel(id),
            isHidden: hidden.includes(id),
            staysLast: id === 'comments' && layout.below.includes(id) && layout.below.length > 1,
            canMoveUp: moveWatchPagePanel(layout, id, -1) !== layout,
            canMoveDown: moveWatchPagePanel(layout, id, 1) !== layout,
          }
        : { id, place: id.slice(id.indexOf(':') + 1) }),
      preview: Object.fromEntries(WATCH_PAGE_PLACES.map(place => [place, shown[place].filter(id => !hidden.includes(id)).map(watchPagePanel)])),
      isDefault: isDefaultWatchPageLayout(layout),
    }
  },
  /** @param {{ list: string }} input */
  'settings.orderedList': ({ list }) => {
    const { items, defaults, definitions, turnedOff } = LISTS[list]
    const chosen = items()
    const offered = definitions()
    const off = new Set(turnedOff?.() ?? [])
    return {
      items: chosen.map(id => offered.find(definition => definition.id === id)).filter(definition => definition !== undefined)
        .map(definition => ({ ...toItem(definition), turnedOff: off.has(definition.id) })),
      available: sortByLabel(offered.filter(({ id }) => !chosen.includes(id)).map(toItem)),
      isDefault: sameItems(chosen, defaults),
    }
  },
  'settings.playerControls': () => {
    const bar = /** @type {string[]} */ (getters.getControlBarButtons)
    const order = /** @type {string[]} */ (getters.getPlayerMenuControls)
    const hidden = hiddenControls()
    return {
      bar: bar.filter(isPlaceable).map(id => placedControl(id, 'bar')),
      menu: order.filter(id => isInMenu(id) && !hidden.includes(id)).map(id => placedControl(id, 'menu')),
      hidden: [
        ...order.filter(id => isInMenu(id) && hidden.includes(id)),
        ...[...barDefinitions.keys()].filter(id => !menuDefinitions.has(id) && !bar.includes(id)),
      ].map(id => placedControl(id, 'hidden')),
      preview: previewMenu(),
      isDefault: PLACEMENT_SETTINGS.every(key => JSON.stringify(store.state.settings[key]) === JSON.stringify(DEFAULT_SETTINGS[key])),
    }
  },
  /** The mini players' parts with a fixed place. @param {{ kind: 'phone' | 'floating' }} input */
  'settings.miniPlayerParts': ({ kind }) => {
    const controls = kind === 'phone' ? getters.getPhoneMiniPlayerControls : getters.getFloatingMiniPlayerControls
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- the keys of the definitions
    return MINI_PLAYER_SWITCH_DEFINITIONS[kind].map(({ id, labelKey }) => ({ id, label: t(labelKey), shown: controls.includes(id) }))
  },
  /** The quick settings by section, and those that can be added. */
  'settings.quickSettings': () => {
    const chosen = /** @type {string[]} */ (getters.getQuickSettings)
    const catalog = /** @type {any[]} */ (quickSettingCatalog())
    const sections = createQuickSettingSections(t)
    const shown = chosen.map(id => catalog.find(setting => setting.id === id)).filter(Boolean)
    /** @param {any} setting */
    const entry = setting => ({ id: setting.id, label: setting.label, icon: iconName(setting.icon) })
    return {
      sections: [...new Set(shown.map(({ section }) => section))].map(id => {
        const section = sections.get(id)
        return { id, label: section?.label ?? id, icon: iconName(section?.icon), settings: shown.filter(setting => setting.section === id).map(entry) }
      }),
      available: sortByLabel(catalog.filter(({ id }) => !chosen.includes(id)).map(entry)),
      isDefault: sameItems(chosen, DEFAULT_QUICK_SETTINGS),
    }
  },
}

export const settingLayoutApi = {
  /** @param {{ list: string, id: string }} input */
  'settings.addItem': ({ list, id }) => {
    const { items, definitions, save } = LISTS[list]
    if (items().includes(id) || !definitions().some(definition => definition.id === id)) return
    return save([...items(), id])
  },
  /** @param {{ list: string, id: string }} input */
  'settings.removeItem': ({ list, id }) => LISTS[list].save(LISTS[list].items().filter(item => item !== id)),
  /**
   * Puts an item next to its new neighbors. Items that the interface does not list keep their place.
   * @param {{ list: string, id: string, order: string[] }} input the listed items in their new order
   */
  'settings.moveItem': ({ list, id, order }) => {
    if (list === 'controlBar') return saveBar(moveItemToRenderedOrder(getters.getControlBarButtons, (/** @type {string} */ item) => item, id, order))
    if (list === 'playerMenu') return saveSetting('playerMenuControls', moveItemToRenderedOrder(getters.getPlayerMenuControls, (/** @type {string} */ item) => item, id, order))
    return LISTS[list].save(moveItemToRenderedOrder(LISTS[list].items(), item => item, id, order))
  },
  /** @param {{ list: string }} input */
  'settings.resetItems': ({ list }) => LISTS[list].save([...LISTS[list].defaults]),
  /** @param {{ id: string, placement: Placement }} input */
  'settings.placeControl': async ({ id, placement }) => {
    const bar = /** @type {string[]} */ (getters.getControlBarButtons)
    const hidden = hiddenControls()
    const hides = placement === 'hidden'
    // At once, as another profile can be active when the first one is saved.
    await Promise.all([
      placement === 'bar' ? saveBar([...bar, id]) : bar.includes(id) && saveBar(bar.filter(button => button !== id)),
      // A control that leaves the bar returns to the menu.
      menuDefinitions.has(id) && hidden.includes(id) !== hides &&
        saveSetting('hiddenPlayerMenuControls', hides ? [...hidden, id] : hidden.filter(control => control !== id)),
    ])
  },
  'settings.resetControls': () => Promise.all(PLACEMENT_SETTINGS.map(key => saveSetting(key, structuredClone(DEFAULT_SETTINGS[key])))),
  /** @param {{ kind: 'phone' | 'floating', id: string, shown: boolean }} input */
  'settings.showMiniPlayerPart': ({ kind, id, shown }) => {
    const controls = /** @type {string[]} */ (kind === 'phone' ? getters.getPhoneMiniPlayerControls : getters.getFloatingMiniPlayerControls)
    const others = controls.filter(control => control !== id)
    return saveSetting(kind === 'phone' ? 'phoneMiniPlayerControls' : 'floatingMiniPlayerControls', shown ? [id, ...others] : others)
  },
  /** @param {{ id: string }} input */
  'settings.addQuickSetting': ({ id }) => saveSetting('quickSettings', [...getters.getQuickSettings, id]),
  /** @param {{ id: string }} input */
  'settings.removeQuickSetting': ({ id }) => saveSetting('quickSettings', getters.getQuickSettings.filter((/** @type {string} */ other) => other !== id)),
  /** @param {{ id: string, order: string[] }} input the settings of its section in their new order */
  'settings.moveQuickSetting': ({ id, order }) => saveSetting('quickSettings',
    moveItemToRenderedOrder(getters.getQuickSettings, (/** @type {string} */ item) => item, id, order)),
  /** @param {{ order: string[] }} input the listed sections in their new order */
  'settings.moveQuickSection': ({ order }) => {
    const chosen = /** @type {string[]} */ (getters.getQuickSettings)
    // Settings that only other platforms have keep their place too.
    const sections = new Map(/** @type {any[]} */ (createQuickSettingCatalog(t, true)).map(({ id, section }) => [id, section]))
    const remaining = [...order]
    const reordered = [...new Set(chosen.map(id => sections.get(id)))].map(id => order.includes(id) ? remaining.shift() : id)
    return saveSetting('quickSettings', reordered.flatMap(section => chosen.filter(id => sections.get(id) === section)))
  },
  'settings.resetQuickSettings': () => saveSetting('quickSettings', [...DEFAULT_QUICK_SETTINGS]),
  /** @param {{ id: string, order: string[] }} input the panels and places in their new order */
  'settings.moveWatchPagePanel': ({ id, order }) => saveWatchPageLayout(id, watchPageLayoutFromList(order)),
  /** Moves a panel up or down, also into the next place. @param {{ id: string, step: 1 | -1 }} input */
  'settings.stepWatchPagePanel': ({ id, step }) => saveWatchPageLayout(id, moveWatchPagePanel(getters.getWatchPageLayout, id, step)),
  'settings.resetWatchPageLayout': () => saveSetting('watchPageLayout', structuredClone(DEFAULT_WATCH_PAGE_LAYOUT)),
}
