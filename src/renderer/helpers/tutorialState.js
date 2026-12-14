import { DBSettingHandlers } from '../../datastores/handlers/index'

export const TUTORIAL_AUDIENCE_STORAGE_KEY = 'opentubex.tutorial.audience'
export const TUTORIAL_AUDIENCE_SETTING_ID = 'tutorialAudience'
export const LAST_USED_VERSION_SETTING_ID = 'lastUsedVersion'

function readLocalStorage(key) {
  try {
    return localStorage.getItem(key)
  } catch (error) {
    console.error(`Failed to read ${key}`, error)
    return null
  }
}

function writeLocalStorage(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch (error) {
    console.error(`Failed to save ${key}`, error)
  }
}

export function getTutorialAudience(persistedAudience) {
  const localAudience = readLocalStorage(TUTORIAL_AUDIENCE_STORAGE_KEY)
  if (localAudience === 'completed' || persistedAudience === 'completed') return 'completed'
  return localAudience ?? persistedAudience ?? null
}

/**
 * Brings localStorage's copy of a completed tutorial up to date. Chromium
 * commits localStorage writes lazily, so an app stopped right after the
 * tutorial can keep 'new' there, while the database kept the completion.
 */
export function cacheCompletedTutorialAudience() {
  if (readLocalStorage(TUTORIAL_AUDIENCE_STORAGE_KEY) !== 'completed') {
    writeLocalStorage(TUTORIAL_AUDIENCE_STORAGE_KEY, 'completed')
  }
}

export async function setTutorialAudience(audience) {
  writeLocalStorage(TUTORIAL_AUDIENCE_STORAGE_KEY, audience)
  try {
    await DBSettingHandlers.upsert(TUTORIAL_AUDIENCE_SETTING_ID, audience)
  } catch (error) {
    console.error('Failed to persist the tutorial audience', error)
  }
}

/**
 * Whether startup shows the tutorial. It is for new installations, which are
 * remembered as such, so it shows again until completed once they saved data.
 * @param {boolean | null} hasExistingInstallation null when unknown
 * @param {string | null} lastUsedVersion
 * @param {string | null | undefined} persistedAudience
 * @returns {Promise<boolean>}
 */
export async function initializeTutorial(hasExistingInstallation, lastUsedVersion, persistedAudience) {
  try {
    const audience = getTutorialAudience(persistedAudience)
    if (audience === 'completed') cacheCompletedTutorialAudience()
    if (audience === 'completed' || audience === 'existing') return false
    if (hasExistingInstallation === null) return false

    if (audience !== 'new') {
      if (hasExistingInstallation || lastUsedVersion !== null) return false
      await setTutorialAudience('new')
    }

    return true
  } catch (error) {
    console.error('Failed to initialize tutorial', error)
    return false
  }
}

export async function markTutorialCompleted() {
  await setTutorialAudience('completed')
}

export function getLastUsedVersion(persistedVersion) {
  return readLocalStorage('opentubex.lastUsedVersion') ?? persistedVersion ?? null
}

export async function setLastUsedVersion(version, persistedVersion = undefined) {
  writeLocalStorage('opentubex.lastUsedVersion', version)
  if (persistedVersion === version) return
  try {
    await DBSettingHandlers.upsert(LAST_USED_VERSION_SETTING_ID, version)
  } catch (error) {
    console.error('Failed to persist the last used app version', error)
  }
}
