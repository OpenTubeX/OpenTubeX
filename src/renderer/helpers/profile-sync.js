import { toRaw } from 'vue'
import { MAIN_PROFILE_ID, THEME_BG_COLOR, THEME_TEXT_COLOR } from '../../constants.js'

const DEFAULT_PROFILE_BACKGROUND = '#000000'
const DEFAULT_PROFILE_TEXT = '#FFFFFF'

// Channel names, avatars and profile icons are local metadata. Existing remote
// subscriptions are merged by membership, not updated by metadata refreshes.
// Separate profiles sync their colors and icons as they are.
export function getProfileSyncSignature(profiles) {
  return JSON.stringify(toRaw(profiles).map(rawProfile => {
    const profile = toRaw(rawProfile)
    const channels = toRaw(profile.subscriptions).map(channel => toRaw(channel).id).sort()
    if (profile.separate === true) {
      return [profile._id, profile.name, profile.bgColor, profile.textColor, profile.icon ?? null, channels, true]
    }
    return profile._id === MAIN_PROFILE_ID
      ? [profile._id, channels]
      : [profile._id, profile.name,
          isLocalOnlyBackground(profile.bgColor) ? null : getSyncProfileBackground(profile.bgColor),
          profile.textColor === THEME_TEXT_COLOR ? null : profile.textColor, channels]
  }).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
}

/** Backgrounds that only make sense locally, so they can't be sent to the sync server */
function isLocalOnlyBackground(color) {
  return color === 'transparent' || color === THEME_BG_COLOR
}

export function getSyncProfileBackground(color, fallback = DEFAULT_PROFILE_BACKGROUND) {
  const opaqueFallback = fallback == null || isLocalOnlyBackground(fallback)
    ? DEFAULT_PROFILE_BACKGROUND
    : fallback
  return color == null || isLocalOnlyBackground(color) ? opaqueFallback : color
}

export function getSyncProfileTextColor(color, fallback = DEFAULT_PROFILE_TEXT) {
  if (color !== THEME_TEXT_COLOR) return color

  return fallback === THEME_TEXT_COLOR || fallback == null ? DEFAULT_PROFILE_TEXT : fallback
}

export function getMergedProfileTextColor(local, syncedTextColor) {
  return local?.bgColor === THEME_BG_COLOR ? THEME_TEXT_COLOR : syncedTextColor
}

export function getMergedProfileBackground(local, syncedBackground) {
  const preserveLocalTransparency = local?.icon?.type === 'image' &&
    local.bgColor === 'transparent'

  if (preserveLocalTransparency) return 'transparent'

  // the sync server can't represent the theme color, so a synced value must not overwrite it
  return local?.bgColor === THEME_BG_COLOR ? THEME_BG_COLOR : syncedBackground
}
