import { MAIN_PROFILE_ID } from '../../constants'
import { gamepadInputLast } from './gamepadInput'
import { showToast } from './utils'

export function translateProfileName(profile, t) {
  return profile._id === MAIN_PROFILE_ID ? t('Profile.All Channels') : profile.name
}

export function profileMenuDescription(store, t, { compact = false } = {}) {
  const profilesFirst = store.getters.getOpenProfileListFirst
  if (gamepadInputLast.value) {
    return t('Tutorial.Profile Menu.Gamepad Description', {
      profiles: profilesFirst ? 'A / ✕' : 'Y / △',
      settings: profilesFirst ? 'Y / △' : 'A / ✕'
    })
  }
  if (profilesFirst) {
    if (process.env.IS_CAPACITOR && !store.getters.getTelevision) {
      return compact ? t('Settings.General Settings.Open Profile List First.Touch Description') : t('Tutorial.Profile Menu.Profile First Touch Description')
    }
    return compact ? t('Settings.General Settings.Open Profile List First.Description') : t('Tutorial.Profile Menu.Profile First Description')
  }
  if (store.getters.getTelevision) return t('Tutorial.Profile Menu.Remote Description')
  return process.env.IS_CAPACITOR ? t('Tutorial.Profile Menu.Touch Description') : t('Tutorial.Profile Menu.Description')
}

export function switchActiveProfile(store, profile, t) {
  if (profile._id === store.getters.getActiveProfile._id) return false

  store.commit('setActiveProfile', profile._id)
  showToast({
    message: t('Profile.{profile} is now the active profile', {
      profile: translateProfileName(profile, t)
    }),
    icon: ['fas', 'user-check']
  })
  return true
}
