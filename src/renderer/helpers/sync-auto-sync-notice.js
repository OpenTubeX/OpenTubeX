export const AUTO_SYNC_NOTICE_KEY = 'opentubex.sync-auto-sync-notice'

// Evaluate eligibility only on the first launch containing this notice. A new
// installation must not become eligible once it saves its first app version.
export function shouldShowAutoSyncNotice(lastUsedVersion, settings, storage) {
  try {
    storage ??= localStorage
    const state = storage.getItem(AUTO_SYNC_NOTICE_KEY)
    if (state === 'done') return false
    const eligible = Boolean(lastUsedVersion) && settings.syncServerEnabled &&
      Boolean(settings.syncServerToken) && settings.syncServerAutoSync === false &&
      !settings.syncServerResumeAutoSync
    if (!eligible) {
      storage.setItem(AUTO_SYNC_NOTICE_KEY, 'done')
      return false
    }
    storage.setItem(AUTO_SYNC_NOTICE_KEY, 'pending')
    return true
  } catch (error) {
    console.error('Failed to read the automatic sync notice state', error)
    return false
  }
}
