// @ts-check
// The YouTube, Twitch and Odysee accounts, like YouTubeAccountSettings.vue,
// TwitchAccountSettings.vue, OdyseeAccountSettings.vue and DeviceSignInPrompt.vue.
import { ref, shallowRef, watch } from 'vue'
import { DeviceSignInError } from '../../deviceSignIn.js'
import { useYouTubeProfileSwitch } from '../../renderer/composables/useYouTubeProfileSwitch.js'
import {
  completeYouTubeSignIn, isYouTubeWatchHistoryPaused, refreshYouTubeProfiles, requestYouTubeSignInCode,
  setYouTubeWatchHistoryPaused, signOutOfYouTubeAccount,
} from '../../renderer/helpers/api/youtube-account'
import { completeOdyseeSignIn, getOdyseeAccount, requestOdyseeAccountSignInCode, signOutOfOdyseeAccountWithFeedback } from '../../renderer/helpers/odyseeAccount.js'
import { syncWithOdysee } from '../../renderer/helpers/odyseeFollowSync.js'
import { completeTwitchSignIn, getTwitchAccount, requestTwitchAccountSignInCode, signOutOfTwitchAccountWithFeedback } from '../../renderer/helpers/twitchAccount.js'
import { syncWithTwitch } from '../../renderer/helpers/twitchFollowSync.js'
import { showToast } from '../../renderer/helpers/utils'
import { getSelectedYouTubeProfile, getYouTubeSyncKey } from '../../renderer/helpers/youtube-account-state.js'
import {
  enableYouTubePlaylistSync, hasYouTubePlaylists, importYouTubeWatchHistory, keepYouTubePlaylists, syncWithYouTube,
} from '../../renderer/helpers/youtube-sync'
import store from '../../renderer/store/index'
import { selectYouTubeChannel } from './accounts.js'
import { saveSetting } from './settingsSave.js'
import { errorText, t, toastDone, toastError } from './settingsText.js'

/** @typedef {'youtube' | 'twitch' | 'odysee'} Service */

const youTubeAccount = () => store.getters.getYouTubeAccount
const syncing = ref(/** @type {readonly Service[]} */ ([]))
const { switching } = useYouTubeProfileSwitch()
const importingHistory = ref(false)

/** Whether the channel in use has its YouTube watch history paused, on every device. Null until known. */
const historyPaused = ref(/** @type {boolean | null} */ (null))
const changingHistory = ref(false)
/** Counts reads and changes, so that an older read can't replace a newer result. */
let historyReads = 0
let watchesHistory = false

/** Reads the state once something shows it, and again for another channel. */
function watchHistoryPause() {
  if (watchesHistory) return
  watchesHistory = true
  watch(() => getYouTubeSyncKey(youTubeAccount()), async key => {
    const read = ++historyReads
    historyPaused.value = null
    if (!key) return
    try {
      const paused = await isYouTubeWatchHistoryPaused()
      if (read === historyReads) historyPaused.value = paused
    } catch (error) {
      console.warn('Could not read whether the YouTube watch history is paused', error)
    }
  }, { immediate: true })
}

/** @type {Record<Service, { requestCode: () => Promise<any>, complete: (code: any, signal: AbortSignal) => Promise<void>, signedIn: () => { message: string, icon: string[] }, sync: () => Promise<boolean>, synced: () => string }>} */
const SERVICES = {
  youtube: {
    requestCode: requestYouTubeSignInCode,
    complete: completeYouTubeSignIn,
    signedIn: () => ({
      message: t('Settings.YouTube Account Settings.Signed In As', { name: getSelectedYouTubeProfile(youTubeAccount())?.name ?? '' }),
      icon: ['fas', 'circle-user'],
    }),
    sync: () => syncWithYouTube({ manual: true }),
    synced: () => t('Settings.YouTube Account Settings.Synced'),
  },
  twitch: {
    requestCode: requestTwitchAccountSignInCode,
    complete: completeTwitchSignIn,
    signedIn: () => ({ message: t('Settings.Twitch Account Settings.Signed In As', { name: getTwitchAccount()?.name ?? '' }), icon: ['fab', 'twitch'] }),
    sync: () => syncWithTwitch({ manual: true }),
    synced: () => t('Settings.Twitch Account Settings.Synced'),
  },
  odysee: {
    requestCode: requestOdyseeAccountSignInCode,
    complete: completeOdyseeSignIn,
    signedIn: () => ({ message: t('Settings.Odysee Account Settings.Signed In As', { name: getOdyseeAccount()?.email ?? '' }), icon: ['fab', 'odysee'] }),
    sync: () => syncWithOdysee({ manual: true }),
    synced: () => t('Settings.Odysee Account Settings.Synced'),
  },
}

/** The code each running sign-in waits for, which holds secrets that the interface does not need. */
const signInCode = shallowRef(/** @type {{ service: Service, code: any } | null} */ (null))

/** @param {any} error */
function signInError(error) {
  if (error instanceof DeviceSignInError) {
    return error.reason === 'denied'
      ? t('Settings.YouTube Account Settings.Sign-In Denied')
      : t('Settings.YouTube Account Settings.Sign-In Code Expired')
  }
  return t('Settings.YouTube Account Settings.Sign-In Failed', { error: errorText(error) })
}

/** @returns {Promise<boolean>} whether the account was removed from this device */
async function signOutOfYouTube() {
  try {
    const revoked = await signOutOfYouTubeAccount()
    toastDone(revoked ? t('Settings.YouTube Account Settings.Signed Out') : t('Settings.YouTube Account Settings.Revoke Failed'), 'right-from-bracket')
    return true
  } catch (error) {
    console.error(error)
    toastError(t('Settings.YouTube Account Settings.Sign Out Failed', { error: errorText(error) }))
    return false
  }
}

/** What ends the playlist sync, which removes the synced playlists from this device unless the user keeps them. */
const PLAYLIST_SYNC_ENDS = {
  signOut: signOutOfYouTube,
  turnOff: async () => {
    await saveSetting('youTubeAccountSyncPlaylists', false)
    return true
  },
}

export const settingAccountSlices = {
  /** Every account without its tokens. An account is null while signed out. */
  'settings.accounts': () => {
    const youtube = youTubeAccount()
    if (youtube) watchHistoryPause()
    const selected = getSelectedYouTubeProfile(youtube)
    const twitch = getTwitchAccount()
    const odysee = getOdyseeAccount()
    return {
      syncing: syncing.value,
      switching: switching.value,
      importingHistory: importingHistory.value,
      youtube: youtube && {
        profiles: (youtube.profiles ?? []).map((/** @type {any} */ profile) => ({
          id: profile.pageId ?? '', name: profile.name, handle: profile.handle ?? '', thumbnail: profile.thumbnail ?? '', selected: profile === selected,
        })),
        historyPaused: historyPaused.value,
        changingHistory: changingHistory.value,
      },
      twitch: twitch && { name: twitch.name, login: twitch.login === twitch.name.toLowerCase() ? '' : twitch.login, avatar: twitch.avatar ?? '' },
      odysee: odysee && { name: odysee.email },
    }
  },
}

export const settingAccountsApi = {
  /** Picks up channels created or removed since signing in. */
  'settings.refreshYouTubeProfiles': async () => {
    if (!youTubeAccount()) return
    await refreshYouTubeProfiles().catch((/** @type {unknown} */ error) => console.warn('Could not refresh the YouTube channels', error))
  },
  /** A code that the user enters on a page of the service, like on a TV. @param {{ service: Service }} input */
  'settings.requestSignInCode': async ({ service }) => {
    try {
      const code = await SERVICES[service].requestCode()
      signInCode.value = { service, code }
      return { userCode: code.userCode, verificationUrl: code.verificationUrl, signInUrl: code.signInUrl ?? code.verificationUrl }
    } catch (error) {
      throw new Error(signInError(error), { cause: error })
    }
  },
  /** Waits until the user approved the code. @param {{ service: Service }} input @param {{ signal: AbortSignal }} context */
  'settings.completeSignIn': async ({ service }, { signal }) => {
    const pending = signInCode.value
    if (pending?.service !== service) throw new Error(signInError(new DeviceSignInError('expired')))
    try {
      await SERVICES[service].complete(pending.code, signal)
    } catch (error) {
      throw signal.aborted ? error : new Error(signInError(error), { cause: error })
    } finally {
      if (signInCode.value === pending) signInCode.value = null
    }
    showToast(/** @type {any} */ (SERVICES[service].signedIn()))
  },
  /** @param {{ service: Service }} input */
  'settings.syncAccount': async ({ service }) => {
    if (syncing.value.includes(service)) return
    syncing.value = [...syncing.value, service]
    try {
      if (await SERVICES[service].sync()) toastDone(SERVICES[service].synced(), 'arrows-rotate')
    } finally {
      syncing.value = syncing.value.filter(other => other !== service)
    }
  },
  /** @param {{ service: 'twitch' | 'odysee' }} input */
  'settings.signOut': ({ service }) => service === 'twitch' ? signOutOfTwitchAccountWithFeedback() : signOutOfOdyseeAccountWithFeedback(),
  /** @param {{ id: string }} input */
  'settings.selectYouTubeProfile': ({ id }) => selectYouTubeChannel(id || null),
  /** Changes the setting of the YouTube account, on every device. @param {{ paused: boolean }} input */
  'settings.pauseYouTubeHistory': async ({ paused }) => {
    const key = getYouTubeSyncKey(youTubeAccount())
    changingHistory.value = true
    try {
      await setYouTubeWatchHistoryPaused(paused)
      // Holds for this channel, even when a read for it started meanwhile.
      if (getYouTubeSyncKey(youTubeAccount()) === key) {
        historyReads++
        historyPaused.value = paused
      }
    } catch (error) {
      console.error(error)
      toastError(t('Settings.YouTube Account Settings.Watch History Change Failed', { error: errorText(error) }))
    } finally {
      changingHistory.value = false
    }
  },
  'settings.importYouTubeHistory': async () => {
    if (importingHistory.value) return
    importingHistory.value = true
    try {
      const count = await importYouTubeWatchHistory()
      toastDone(t('Settings.YouTube Account Settings.Watch History Imported', { count }, count), 'clock-rotate-left')
    } catch (error) {
      console.error(error)
      toastError(t('Settings.YouTube Account Settings.Import Watch History Failed', { error: errorText(error) }))
    } finally {
      importingHistory.value = false
    }
  },
  'settings.enableYouTubePlaylistSync': async () => {
    if (await enableYouTubePlaylistSync() === false) throw new Error('youTubeAccountSyncPlaylists could not be saved')
  },
  /** Whether ending the playlist sync removes playlists, which the app then asks about. */
  'settings.hasYouTubePlaylists': () => hasYouTubePlaylists().catch((/** @type {unknown} */ error) => {
    console.error(error)
    // Asks when unsure, as ending the sync without asking removes the playlists.
    return true
  }),
  /** @param {{ by: keyof typeof PLAYLIST_SYNC_ENDS, keepPlaylists: boolean }} input */
  'settings.endYouTubePlaylistSync': async ({ by, keepPlaylists }) => {
    if (!keepPlaylists) {
      await PLAYLIST_SYNC_ENDS[by]()
      return
    }
    try {
      await keepYouTubePlaylists(PLAYLIST_SYNC_ENDS[by])
    } catch (error) {
      console.error(error)
      toastError(t('Settings.YouTube Account Settings.Keep Playlists Failed', { error: errorText(error) }))
    }
  },
}
