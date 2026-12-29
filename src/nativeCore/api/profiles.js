// @ts-check
// Profiles: switching, creating and editing them, and choosing their channels.
import { computed, ref, shallowRef, watch } from 'vue'
import { MAIN_PROFILE_ID, THEME_BG_COLOR, THEME_TEXT_COLOR } from '../../constants'
import { canHaveOwnSettings } from '../../profileSettings'
import store from '../../renderer/store/index'
import { areProfilesSearchable, searchProfiles } from '../../renderer/composables/useProfileSearch'
import { calculateColorLuminance, colors } from '../../renderer/helpers/colors'
import { CHANNEL_SEARCH_FIELDS, filterBySearch } from '../../renderer/helpers/localSearch'
import { DEFAULT_PROFILE_ICON, INITIAL_PROFILE_ICON, PROFILE_ICONS } from '../../renderer/helpers/profileIcons'
import { profileMenuDescription, translateProfileName } from '../../renderer/helpers/profileSwitching'
import { getCurrentYouTubeAccount } from '../../renderer/helpers/api/youtube-account'
import { deepCopy } from '../../renderer/helpers/utils'
import { mirrorYouTubeSubscription } from '../../renderer/helpers/youtube-sync'
import { ask } from '../actions/effects.js'
import { showError, showToast } from '../actions/toasts.js'
import { channelThumbnail } from '../format/channelThumbnail.js'
import { iconName } from '../format/icons.js'
import { compact } from '../format/items.js'
import { profileChip } from '../format/profiles.js'
import { locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { definePage } from '../pages/registry.js'

/** @typedef {{ type: 'icon' | 'emoji' | 'image', value: string } | { type: 'initial' } | null} ProfileIcon */

/** The source for the channels that only All Channels has */
const NOT_IN_ANY_PROFILE = 'notInAnyProfile'

/** @param {string} id */
const profileOf = id => store.getters.profileById(id)

/** @param {string} icon */
function iconLabel(icon) {
  switch (icon) {
    case 'users': return t('Profile.Icon Names.People')
    case 'headphones': return t('Profile.Icon Names.Headphones')
    case 'gamepad': return t('Profile.Icon Names.Gaming')
    case 'film': return t('Profile.Icon Names.Film')
    case 'palette': return t('Profile.Icon Names.Art')
    case 'flask': return t('Profile.Icon Names.Science')
    case 'globe': return t('Profile.Icon Names.Globe')
    case 'heart': return t('Profile.Icon Names.Heart')
    case 'sun': return t('Profile.Icon Names.Sun')
    case 'moon': return t('Profile.Icon Names.Moon')
    case 'trophy': return t('Profile.Icon Names.Trophy')
    default: return t('Profile.Icon Names.Person')
  }
}

/**
 * Channels to pick from, whose selection stays while searching, so that they
 * can be gathered from several searches.
 * @param {string} listId @param {() => any[]} channels @param {() => string} query
 */
function createPicker(listId, channels, query) {
  const selected = shallowRef(/** @type {Set<string>} */ (new Set()))
  const sorted = computed(() => {
    const collator = new Intl.Collator([locale(), 'en'], { sensitivity: 'base' })
    return channels().toSorted((a, b) => collator.compare(a.name ?? '', b.name ?? ''))
  })
  const shown = computed(() => filterBySearch(sorted.value, query(), CHANNEL_SEARCH_FIELDS, { locale: locale() }))
  watch(channels, current => {
    const ids = new Set(current.map(channel => channel.id))
    selected.value = new Set([...selected.value].filter(id => ids.has(id)))
  })
  const list = createList(listId, {
    items: () => shown.value,
    filter: false,
    details: false,
    key: channel => channel.id,
    format: (channel, _context, { key }) => compact({ key, type: 'channel', id: channel.id, title: channel.name ?? channel.id, description: channel.handle, thumbnail: channelThumbnail(channel.thumbnail), selected: selected.value.has(channel.id) }),
  })
  return {
    selected,
    state: () => ({
      list: listInfo(list),
      selectedCount: selected.value.size,
      selectedText: t('Profile.{number} selected', { number: selected.value.size }),
      allSelected: shown.value.length > 0 && shown.value.every(channel => selected.value.has(channel.id)),
    }),
    /** @param {'all' | 'none' | string[]} ids toggles the channels, unless all or none are meant */
    select(ids) {
      if (ids === 'none') {
        selected.value = new Set()
        return
      }
      const next = new Set(selected.value)
      if (ids === 'all') shown.value.forEach(channel => next.add(channel.id))
      else for (const id of ids) if (!next.delete(id)) next.add(id)
      selected.value = next
    },
  }
}

// The screen closes it. Until then, it keeps what the user selected while the app is out of view.
const channelsPage = definePage({
  name: 'profileChannels',
  identity: input => input.id,
  create(/** @type {{ id: string, query?: string }} */ { id }, page) {
    const query = ref('')
    const source = ref(MAIN_PROFILE_ID)
    const profile = () => profileOf(id)
    /** A separate profile's channels stay its own, so the others can't take them. */
    const sharedProfiles = computed(() => store.getters.getProfileList.filter((/** @type {any} */ other) => other.separate !== true))
    const sources = computed(() => {
      const options = sharedProfiles.value.filter((/** @type {any} */ other) => other._id !== id).map((/** @type {any} */ other) => ({ value: other._id, label: translateProfileName(other, t) }))
      // After All Channels, which is always the first profile
      options.splice(1, 0, { value: NOT_IN_ANY_PROFILE, label: t('Profile.Not In Any Profile') })
      return options
    })
    /** The selected profile can be deleted meanwhile, also by sync. */
    const activeSource = computed(() => sources.value.some((/** @type {{ value: string }} */ option) => option.value === source.value) ? source.value : MAIN_PROFILE_ID)
    const sourceProfile = () => profileOf(activeSource.value === NOT_IN_ANY_PROFILE ? MAIN_PROFILE_ID : activeSource.value)
    const own = createPicker(`${page.id}/own`, () => profile()?.subscriptions ?? [], () => query.value)
    const others = createPicker(`${page.id}/others`, () => {
      const excluding = activeSource.value === NOT_IN_ANY_PROFILE ? sharedProfiles.value.filter((/** @type {any} */ other) => other._id !== MAIN_PROFILE_ID) : [profile()]
      const excluded = new Set(excluding.flatMap((/** @type {any} */ other) => other?.subscriptions.map((/** @type {{ id: string }} */ channel) => channel.id) ?? []))
      return sourceProfile()?.subscriptions.filter((/** @type {{ id: string }} */ channel) => !excluded.has(channel.id)) ?? []
    }, () => query.value)
    const isMain = id === MAIN_PROFILE_ID

    return {
      state: () => ({
        query: query.value,
        canRemove: !store.getters.getHideUnsubscribeButton,
        own: own.state(),
        // The main profile has every channel, and a separate one takes none of other profiles.
        others: isMain || profile()?.separate === true
          ? null
          : {
              ...others.state(),
              source: activeSource.value,
              sources: sources.value,
              emptyText: activeSource.value === NOT_IN_ANY_PROFILE ? t('Profile.Every Channel Is In A Profile') : null,
            },
      }),
      /** @param {string} text */
      search(text) { query.value = text },
      /** @param {'own' | 'others'} list @param {'all' | 'none' | string[]} ids */
      select: (list, ids) => (list === 'own' ? own : others).select(ids),
      /** @param {string} value of one of the sources */
      setSource(value) {
        others.select('none')
        source.value = value
      },
      /** Asks before the selected channels are removed. */
      remove() {
        if (own.selected.value.size === 0) {
          showError(t('Profile.No channel(s) have been selected'))
          return null
        }
        return ask({
          title: t('Profile.Delete Selected'),
          message: isMain
            ? t('Profile["This is your primary profile.  Are you sure you want to delete the selected channels?  The same channels will be deleted in any profile they are found in."]')
            : t('Profile["Are you sure you want to delete the selected channels?  This will not delete the channel from any other profile."]'),
          confirm: t('Yes, Delete'),
          icon: 'trash',
          destructive: true,
          method: 'profiles.removeChannels',
          input: { id, channelIds: [...own.selected.value] },
        })
      },
      async add() {
        const ids = others.selected.value
        if (ids.size === 0) {
          showError(t('Profile.No channel(s) have been selected'))
          return
        }
        // Adds only the selected channels, in one write, so channels changed elsewhere stay.
        const subscriptions = deepCopy(sourceProfile().subscriptions.filter((/** @type {{ id: string }} */ channel) => ids.has(channel.id)))
        if (!await store.dispatch('mergeImportedProfile', { _id: id, subscriptions })) {
          showError(t('Channel.Failed to save subscription settings'))
          return
        }
        // The added channels leave the list, and with it the selection.
        showToast({ message: t('Profile.Profile has been updated'), icon: ['fas', 'user-check'] })
      },
    }
  },
})

/** Saves run one after another, so that each compares the settings with those the one before wrote. @type {Promise<unknown>} */
let saves = Promise.resolve()

/**
 * @typedef {object} ProfileInput
 * @property {string} [id] none for a new profile
 * @property {string} name
 * @property {string} background
 * @property {ProfileIcon} icon
 * @property {boolean} ownSettings
 * @property {boolean} [separate] whether a new profile keeps its own data, which can't change later
 * @property {boolean} [confirmed] whether the user agreed to delete the profile's own settings
 *
 * @param {ProfileInput} input
 * @returns {Promise<{ saved: boolean, effect?: import('../actions/effects.js').Effect }>}
 */
async function saveProfile(input) {
  const { id, name, background, icon, ownSettings, separate = false, confirmed = false } = input
  if (name === '') {
    showError(t('Profile.Your profile name cannot be empty'))
    return { saved: false }
  }
  const details = {
    name,
    bgColor: background,
    textColor: background === THEME_BG_COLOR ? THEME_TEXT_COLOR : calculateColorLuminance(background),
    icon: icon && { ...icon },
  }
  if (!id) {
    const created = await store.dispatch('createProfile', { ...details, ...(separate ? { separate: true } : {}), subscriptions: [], ownSettings })
    if (created) showToast({ message: t('Profile.Profile has been created'), icon: ['fas', 'user-plus'] })
    else showError(t('Profile.Profile Could Not Be Saved'))
    return { saved: Boolean(created) }
  }
  const saved = store.getters.getProfileOwnSettings(id)
  const changesSettings = canHaveOwnSettings(id) && ownSettings !== (saved !== null)
  if (changesSettings && !ownSettings && Object.keys(saved ?? {}).length > 0 && !confirmed) {
    return {
      saved: false,
      effect: ask({
        title: t('Profile.Use Shared Settings'),
        message: t('Profile.Use Shared Settings Warning', { profile: translateProfileName(profileOf(id), t) }),
        confirm: t('Profile.Use Shared Settings'),
        icon: 'users',
        destructive: true,
        method: 'profiles.save',
        input: { ...input, confirmed: true },
      }),
    }
  }
  // Without its subscriptions, so that channels added elsewhere meanwhile stay.
  const done = await store.dispatch('updateProfileDetails', { profileId: id, details }) &&
    (!changesSettings || await store.dispatch('setProfileOwnSettingsEnabled', { profileId: id, enabled: ownSettings }))
  if (done) showToast({ message: t('Profile.Profile has been updated'), icon: ['fas', 'user-check'] })
  else showError(t('Profile.Profile Could Not Be Saved'))
  return { saved: Boolean(done) }
}

export const profileSlices = {
  /** Its ID, which the app passes to `start` when this page of the core has to be replaced. */
  'profiles.active': () => store.state.profiles.activeProfile,
  /** All profiles, for the switcher and the manager. */
  'profiles.list': () => {
    const { getters } = store
    return {
      active: getters.getActiveProfile._id,
      default: getters.getDefaultProfile,
      description: profileMenuDescription(store, t),
      searchable: areProfilesSearchable(),
      profiles: getters.getProfileList.map((/** @type {any} */ profile) => ({
        ...profileChip(profile),
        isMain: profile._id === MAIN_PROFILE_ID,
        separate: profile.separate === true,
        ownSettings: getters.getProfileOwnSettings(profile._id) !== null,
        channels: profile.subscriptions.length,
      })),
    }
  },
  /** Input: `{ page, id }`, the channels of a profile and those it can take from others */
  'profiles.channels': channelsPage.slice,
}

/** @typedef {{ page: string }} PageInput */

export const profilesApi = {
  /** The IDs of the profiles whose name matches. @param {{ query: string }} input */
  'profiles.find': ({ query }) => searchProfiles(query).map(profile => profile._id),
  /** What the editor starts with, for a new profile without an ID. @param {{ id?: string }} input */
  'profiles.edit': ({ id }) => {
    const profile = id ? profileOf(id) : null
    return {
      id: profile?._id ?? null,
      name: profile?.name ?? '',
      background: profile?.bgColor ?? THEME_BG_COLOR,
      icon: profile ? profile.icon ?? null : { ...DEFAULT_PROFILE_ICON },
      ownSettings: profile ? store.getters.getProfileOwnSettings(profile._id) !== null : false,
      separate: profile?.separate === true,
      canHaveOwnSettings: !profile || canHaveOwnSettings(profile._id),
      isMain: profile?._id === MAIN_PROFILE_ID,
      isDefault: profile?._id === store.getters.getDefaultProfile,
      themeColor: THEME_BG_COLOR,
      colors: colors.map(color => color.value),
      icons: PROFILE_ICONS.map(icon => ({ icon, name: iconName({ type: 'icon', value: icon }) ?? icon, label: iconLabel(icon) })),
      /** Shown until the user picks an icon: without and with a name. */
      automaticIcons: { unnamed: DEFAULT_PROFILE_ICON, named: INITIAL_PROFILE_ICON },
    }
  },
  /**
   * Draws a vector image that the user picked, which Android can't read, as a
   * PNG data URL. Its icons in the color of the text around them become white.
   * @param {{ svg: string }} input
   */
  'profiles.drawSvg': async ({ svg }) => {
    const url = URL.createObjectURL(new Blob([svg.replaceAll(/\bcurrentColor\b/gi, '#FFFFFF')], { type: 'image/svg+xml' }))
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const { naturalWidth: width, naturalHeight: height } = image
      if (width === 0 || height === 0) throw new Error('SVG has no intrinsic dimensions')
      const scale = 1024 / Math.max(width, height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/png')
    } catch (error) {
      throw new Error(t('Profile.The selected image could not be loaded'), { cause: error })
    } finally {
      URL.revokeObjectURL(url)
    }
  },
  /** The color of text on a background, for the preview. @param {{ background: string }} input */
  'profiles.textColor': ({ background }) => background === THEME_BG_COLOR ? THEME_TEXT_COLOR : calculateColorLuminance(background),
  /** @param {ProfileInput} input */
  'profiles.save': input => {
    const save = saves.then(() => saveProfile(input))
    saves = save.catch(() => {})
    return save
  },
  /** @param {{ id: string }} input */
  'profiles.makeDefault': async ({ id }) => {
    const profile = profileOf(id)
    if (!profile) return
    if (!await store.dispatch('updateDefaultProfile', id)) {
      showError(t('Profile.Profile Could Not Be Saved'))
      return
    }
    showToast({ message: t('Profile.Your default profile has been set to {profile}', { profile: translateProfileName(profile, t) }), icon: ['fas', 'user-check'] })
  },
  /** Asks before deleting. @param {{ id: string }} input */
  'profiles.delete': ({ id }) => {
    const profile = profileOf(id)
    if (!profile || id === MAIN_PROFILE_ID) return null
    const lost = profile.separate === true ? t('Profile.Separate Profile Deletion Warning') : t('Profile["All subscriptions will also be deleted."]')
    return ask({
      title: t('Profile.Delete Profile'),
      message: `${t('Profile.Are you sure you want to delete this profile?')} ${lost}`,
      confirm: t('Yes, Delete'),
      icon: 'trash',
      destructive: true,
      method: 'profiles.remove',
      input: { id },
    })
  },
  /** Once the user confirmed it. @param {{ id: string }} input */
  'profiles.remove': async ({ id }) => {
    const profile = profileOf(id)
    if (!profile || id === MAIN_PROFILE_ID) return
    const name = translateProfileName(profile, t)
    if (store.getters.getActiveProfile._id === id) store.dispatch('updateActiveProfile', MAIN_PROFILE_ID)
    if (!await store.dispatch('removeProfile', id)) {
      showError(t('Profile.Profile Could Not Be Saved'))
      return
    }
    showToast({ message: t('Profile.Removed {profile} from your profiles', { profile: name }), icon: ['fas', 'trash'] })
    // Another device can have changed the default meanwhile.
    if (store.getters.getDefaultProfile !== id) return
    if (!await store.dispatch('updateDefaultProfile', MAIN_PROFILE_ID)) {
      showError(t('Profile.Profile Could Not Be Saved'))
      return
    }
    showToast({ message: t('Profile.Your default profile has been changed to your primary profile'), icon: ['fas', 'user-check'] })
  },

  /** @param {PageInput & { query: string }} input */
  'profiles.searchChannels': input => channelsPage.get(input).search(input.query),
  /** @param {PageInput & { list: 'own' | 'others', ids: 'all' | 'none' | string[] }} input */
  'profiles.selectChannels': input => channelsPage.get(input).select(input.list, input.ids),
  /** @param {PageInput & { id: string }} input */
  'profiles.setSource': input => channelsPage.get(input).setSource(input.id),
  /** @param {PageInput} input */
  'profiles.addSelected': input => channelsPage.get(input).add(),
  /** @param {PageInput} input */
  'profiles.removeSelected': input => channelsPage.get(input).remove(),
  /** Once the user confirmed it. @param {{ id: string, channelIds: string[] }} input */
  'profiles.removeChannels': async ({ id, channelIds }) => {
    const removed = new Set(channelIds)
    const isMain = id === MAIN_PROFILE_ID
    // Removing from the primary profile unsubscribes every profile that shares its data.
    const profileIds = isMain
      ? store.getters.getProfileList.filter((/** @type {any} */ profile) => profile.separate !== true && profile.subscriptions.some((/** @type {{ id: string }} */ channel) => removed.has(channel.id))).map((/** @type {any} */ profile) => profile._id)
      : [id]
    // The account can change before the removal is saved
    const account = getCurrentYouTubeAccount()
    if (await store.dispatch('removeChannelFromProfiles', { channelIds, profileIds }) === false) {
      showError(t('Channel.Failed to save subscription settings'))
      return
    }
    if (isMain) mirrorYouTubeSubscription(channelIds, false, account)
    showToast({ message: t('Profile.Profile has been updated'), icon: ['fas', 'user-check'] })
  },
}
