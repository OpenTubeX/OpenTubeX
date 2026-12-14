import { onBeforeUnmount, onMounted } from 'vue'

import { managedToolErrorMessage } from '../helpers/managedToolErrors'
import { classifyRequestFailure } from '../helpers/api/requestDiagnostics'
import { initializeNetworkRecovery } from '../helpers/networkRecovery'
import {
  getSettingsNotificationTarget,
  recordNotification,
  removeOverNotifications,
} from '../helpers/notificationHistory'
import { startProgressBarOperation } from '../helpers/progressBar'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../helpers/restricted-playback'
import { showToast } from '../helpers/utils'
import { supportsYtDlp } from '../helpers/ytDlpCapabilities'
import { isOutdatedYtDlpVersion, minimumRecommendedYtDlpVersion } from '../../ytDlpVersion'

const loadYtDlp = () => import('../helpers/ytDlp')

/**
 * The yt-dlp, FFmpeg and FFprobe executables that OpenTubeX downloads and
 * updates itself, and the notices about missing, outdated and updatable ones.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {(key: string, values?: object) => string} options.t
 * @param {import('vue').Ref<boolean>} options.showProgressStartToast
 */
export function useManagedExternalSoftware({ store, t, showProgressStartToast }) {
  const isCapacitor = process.env.IS_CAPACITOR
  let disposed = false
  let removeYtDlpBinaryUpdatedListener = null
  let removeAndroidYtDlpSettingsListener = null

  // When each managed tool last downloaded or updated fine, kept across restarts.
  const MANAGED_TOOL_UPDATES_KEY = 'managedToolUpdatedAt'

  /**
   * Falls back to OpenTubeX-managed external software when the configured system
   * executables are unavailable. Selected managed executables are updated when
   * automatic updates are enabled or the user accepts an available update.
   * @param {('yt-dlp' | 'ffmpeg')[] | null} requestedUpdates
   */
  async function initializeManagedExternalSoftware(requestedUpdates = null) {
    if (!supportsYtDlp) {
      return
    }
    const { ytDlp } = await loadYtDlp()
    if (ytDlp.isBundledIosRuntime) {
      return
    }

    const recovery = initializeNetworkRecovery()
    // Native tool downloads do not pass through the renderer fetch wrapper.
    // Wait before displaying download progress or checking for updates.
    await recovery.run('managed-tools', async () => {})

    const info = await ytDlp.ytDlpGetInfo()
    if (info === null) {
      return
    }

    /** @type {('yt-dlp' | 'ffmpeg' | 'ffprobe')[]} */
    const missingBinaries = []
    /** @type {('yt-dlp' | 'ffmpeg')[]} */
    const binariesToUpdate = []

    if (!info.ytDlp.available) {
      missingBinaries.push('yt-dlp')
    }
    if (!info.ffmpeg.available) {
      missingBinaries.push('ffmpeg')
    }
    if (!info.ffprobe.available) {
      missingBinaries.push('ffprobe')
    }

    const updateMode = store.getters.getExternalSoftwareUpdateMode
    const automaticUpdates = updateMode === 'automatic'
    let missingManagedBinaries = missingBinaries
    if (!automaticUpdates && missingBinaries.length > 0) {
      const managedInfo = await ytDlp.ytDlpGetInfo({ ytDlpSource: 'managed', ffmpegSource: 'managed' })
      if (managedInfo !== null) {
        missingManagedBinaries = missingBinaries.filter(binary => {
          if (binary === 'yt-dlp') {
            return !managedInfo.ytDlp.available
          }
          return binary === 'ffmpeg' ? !managedInfo.ffmpeg.available : !managedInfo.ffprobe.available
        })
      }
    }

    if (missingManagedBinaries.includes('yt-dlp') ||
      ((isCapacitor || store.getters.getYtDlpSource === 'managed') &&
        (automaticUpdates || requestedUpdates?.includes('yt-dlp')))) {
      binariesToUpdate.push('yt-dlp')
    }
    if (missingManagedBinaries.includes('ffmpeg') || missingManagedBinaries.includes('ffprobe') ||
      (!isCapacitor && store.getters.getYtDlpFfmpegSource === 'managed' &&
        (automaticUpdates || requestedUpdates?.includes('ffmpeg')))) {
      binariesToUpdate.push('ffmpeg')
    }

    // An update replaces an outdated managed yt-dlp below
    const outdatedYtDlpReported = info.ytDlp.available && !binariesToUpdate.includes('yt-dlp') &&
      notifyAboutOutdatedYtDlp(info.ytDlp.version, isCapacitor || info.ytDlp.source === 'managed')
    // The outdated warning already offers its update
    const notOffered = outdatedYtDlpReported ? ['yt-dlp'] : []

    const settingUpdates = []
    if (missingBinaries.includes('yt-dlp') && store.getters.getYtDlpSource !== 'managed') {
      settingUpdates.push(store.dispatch('updateYtDlpSource', 'managed'))
    }
    if ((missingBinaries.includes('ffmpeg') || missingBinaries.includes('ffprobe')) &&
      store.getters.getYtDlpFfmpegSource !== 'managed') {
      settingUpdates.push(store.dispatch('updateYtDlpFfmpegSource', 'managed'))
    }
    await Promise.all(settingUpdates)

    if (binariesToUpdate.length === 0) {
      if (updateMode === 'ask' && requestedUpdates === null) {
        await notifyAboutManagedExternalSoftwareUpdates(notOffered)
      }
      return
    }

    await recovery.run('managed-tools', async () => {})

    let downloadStarted = missingManagedBinaries.length > 0
    let toolProgressPercentage = 0
    let progressOperation = null

    function showToolProgress(message) {
      const progress = {
        icon: ['fas', 'download'],
        message,
        percentage: toolProgressPercentage,
      }
      if (progressOperation === null) {
        progressOperation = startProgressBarOperation(store, progress)
      } else {
        progressOperation.update(progress)
      }
    }

    if (downloadStarted) {
      const tools = binariesToUpdate.join(' and ')
      const message = t('Settings.Download Settings.Managed Tools Download Started Template', { tools })
      if (showProgressStartToast.value) {
        showToast({ message, icon: ['fas', 'download'] })
      }
      showToolProgress(message)
    }

    const progressByBinary = Object.fromEntries(
      binariesToUpdate.map(binary => [binary, 0])
    )
    const removeProgressListener = ytDlp.addYtDlpBinaryDownloadProgressListener(({ binary, percent, inProgress }) => {
      if (!binariesToUpdate.includes(binary) || !inProgress || percent === null) {
        return
      }

      if (!downloadStarted) {
        downloadStarted = true
        const tools = binariesToUpdate.join(' and ')
        const message = t('Settings.Download Settings.Managed Tools Update Started Template', { tools })
        if (showProgressStartToast.value) {
          showToast({ message, icon: ['fas', 'download'] })
        }
        showToolProgress(message)
      }

      progressByBinary[binary] = Math.max(progressByBinary[binary] ?? 0, percent)
      const percentages = Object.values(progressByBinary)
      const combinedPercentage = percentages.reduce((sum, value) => sum + value, 0) / percentages.length
      toolProgressPercentage = Math.max(toolProgressPercentage, combinedPercentage)
      progressOperation.update({ percentage: toolProgressPercentage })
    })

    try {
      const results = await Promise.all(binariesToUpdate.map(async binary => {
        try {
          const result = await recovery.run('managed-tools', async () => {
            const result = await ytDlp.ytDlpDownloadBinary(binary)
            if (result === null || 'error' in result) {
              throw Object.assign(new Error(result?.error ?? ''), { code: result?.errorCode })
            }
            return result
          }, {
            isNetworkError: async error => {
              const failure = classifyRequestFailure(error)
              return failure === 'network' || (failure === 'api' && !await recovery.checkConnection())
            },
          })
          return { binary, result }
        } catch (error) {
          return { binary, result: { error: String(error), errorCode: error?.code } }
        }
      }))
      const failures = results.filter(({ result }) => result === null || 'error' in result)
      let updatedAt = {}
      try { updatedAt = JSON.parse(localStorage.getItem(MANAGED_TOOL_UPDATES_KEY) ?? '{}') ?? {} } catch {}
      for (const { binary, result } of results) {
        if (result !== null && !('error' in result)) updatedAt[binary] = Date.now()
      }
      localStorage.setItem(MANAGED_TOOL_UPDATES_KEY, JSON.stringify(updatedAt))
      // An earlier failure is over once each of its tools updated fine since,
      // possibly in separate updates.
      removeOverNotifications(entry => entry.kind === 'tool-update-failed' && !!entry.query?.tools &&
        entry.query.tools.split(',').every(tool => (updatedAt[tool] ?? -Infinity) > entry.createdAt))
      const updatedBinaries = results
        .filter(({ result }) => result !== null && 'version' in result && result.updated)
        .map(({ binary }) => binary)

      if (failures.length === 0 && updatedBinaries.length > 0) {
        toolProgressPercentage = 100
        progressOperation?.update({ percentage: toolProgressPercentage })
        const updatedTools = updatedBinaries.join(' and ')
        showToast({
          message: missingManagedBinaries.length > 0
            ? t('Settings.Download Settings.Managed Tools Download Finished Template', { tools: updatedTools })
            : t('Settings.Download Settings.Managed Tools Update Finished Template', { tools: updatedTools }),
          icon: ['fas', 'check'],
        })
      } else {
        if (failures.length > 0) {
          const errors = failures.map(({ binary, result }) => `${binary}: ${managedToolErrorMessage(result, t)}`).join('; ')
          const message = t('Settings.Download Settings.Managed Tools Download Error Template', { errors })
          showToast({ message, icon: ['fas', 'circle-exclamation'] })
          const target = getSettingsNotificationTarget('external-software')
          recordNotification({
            kind: 'tool-update-failed',
            ...target,
            // Lets a later update remove the entry once these tools work again.
            query: { ...target.query, tools: failures.map(({ binary }) => binary).join(',') },
            title: t('Settings.External Software Settings.External Software Settings'),
            body: message
          })
        }
      }
    } finally {
      removeProgressListener()
      progressOperation?.finish()
    }

    if (updateMode === 'ask' && requestedUpdates === null) {
      await notifyAboutManagedExternalSoftwareUpdates([...missingManagedBinaries, ...notOffered])
    }
  }

  // The outdated yt-dlp version the user was last told about, with the minimum it
  // missed and its source, so each one is reported once.
  const OUTDATED_YT_DLP_NOTICE_KEY = 'outdatedYtDlpNotice'
  /** @type {AbortController | null} closes the outdated warning once it no longer applies */
  let outdatedYtDlpToast = null

  /**
   * Asks to update a yt-dlp older than the one playback is verified with.
   * @param {string} version
   * @param {boolean} managed whether OpenTubeX can update it
   * @returns {boolean} whether the warning was shown
   */
  function notifyAboutOutdatedYtDlp(version, managed) {
    const signedIn = hasConfiguredRestrictedPlaybackAuthentication(store.getters)
    if (!isOutdatedYtDlpVersion(version, signedIn)) {
      forgetOutdatedYtDlpNotice()
      return false
    }
    const minimum = minimumRecommendedYtDlpVersion(signedIn)
    // Configuring cookies later raises the minimum, which is reported again, and
    // switching the source changes the advice
    const notice = `${version} ${minimum} ${managed ? 'managed' : 'system'}`
    if (localStorage.getItem(OUTDATED_YT_DLP_NOTICE_KEY) === notice) {
      return false
    }
    localStorage.setItem(OUTDATED_YT_DLP_NOTICE_KEY, notice)
    outdatedYtDlpToast?.abort()
    outdatedYtDlpToast = new AbortController()

    const message = managed
      ? t('Settings.External Software Settings.Outdated Managed yt-dlp Template', { version, minimum })
      : t('Settings.External Software Settings.Outdated System yt-dlp Template', { version, minimum })
    const target = getSettingsNotificationTarget('external-software')
    showToast({
      message,
      time: Infinity,
      abortSignal: outdatedYtDlpToast.signal,
      icon: ['fas', 'triangle-exclamation'],
      buttons: [
        { label: t('Cancel') },
        managed
          ? {
              label: t('Settings.External Software Settings.Update yt-dlp'),
              icon: ['fas', 'download'],
              primary: true,
              action: () => {
                initializeManagedExternalSoftware(['yt-dlp'])
                  .catch(error => console.error('Failed to update yt-dlp', error))
              }
            }
          : {
              // A system yt-dlp updates through its package manager, or the source can be switched
              label: t('Settings.Settings'),
              icon: ['fas', 'gear'],
              primary: true,
              action: () => {
                store.commit('setSettingsWindowSection', target.query.section)
                store.dispatch('showSettingsWindow')
              }
            }
      ]
    })
    // Replaces the entry about an earlier version or source
    removeOverNotifications(entry => entry.kind === 'tool-outdated').then(() => recordNotification({
      kind: 'tool-outdated',
      ...target,
      title: t('Settings.External Software Settings.External Software Settings'),
      body: message
    }))
    return true
  }

  function forgetOutdatedYtDlpNotice() {
    outdatedYtDlpToast?.abort()
    outdatedYtDlpToast = null
    if (localStorage.getItem(OUTDATED_YT_DLP_NOTICE_KEY) === null) return
    localStorage.removeItem(OUTDATED_YT_DLP_NOTICE_KEY)
    removeOverNotifications(entry => entry.kind === 'tool-outdated')
  }

  /**
   * Checks installed managed tools and offers an explicit update action.
   * @param {('yt-dlp' | 'ffmpeg' | 'ffprobe')[]} skippedBinaries installed this run, or offered by another prompt
   */
  async function notifyAboutManagedExternalSoftwareUpdates(skippedBinaries) {
    const { ytDlp } = await import('../helpers/ytDlp')
    await initializeNetworkRecovery().run('managed-tools', async () => {})
    const candidates = []
    if ((isCapacitor || store.getters.getYtDlpSource === 'managed') && !skippedBinaries.includes('yt-dlp')) {
      candidates.push('yt-dlp')
    }
    if (!isCapacitor && store.getters.getYtDlpFfmpegSource === 'managed' &&
      !skippedBinaries.includes('ffmpeg') && !skippedBinaries.includes('ffprobe')) {
      candidates.push('ffmpeg')
    }

    const checks = await Promise.all(candidates.map(async binary => {
      const result = await ytDlp.ytDlpCheckBinaryUpdate(binary)
      if (result !== null && 'error' in result) {
        console.warn(`Checking for a managed ${binary} update failed`, result.error)
      }
      return result?.available === true ? binary : null
    }))
    const availableUpdates = checks.filter(binary => binary !== null)
    if (availableUpdates.length === 0) {
      return
    }

    showManagedExternalSoftwareUpdatePrompt(availableUpdates)
  }

  /**
   * @param {('yt-dlp' | 'ffmpeg')[]} availableUpdates
   */
  function showManagedExternalSoftwareUpdatePrompt(availableUpdates) {
    const message = t('Settings.Download Settings.Managed Tools Update Available Template', {
      tools: availableUpdates.join(' and ')
    })
    showToast({
      // Android only updates yt-dlp, which app stores do not review.
      message: isCapacitor ? `${message} ${t('Settings.Download Settings.Managed Tools Update Source Notice')}` : message,
      time: Infinity,
      icon: ['fas', 'download'],
      buttons: [
        { label: t('Cancel') },
        {
          label: t('Settings.Download Settings.Update Managed Tools'),
          primary: true,
          action: () => {
            initializeManagedExternalSoftware(availableUpdates)
              .catch(error => console.error('Failed to update managed external software', error))
          }
        }
      ]
    })
  }

  const MANAGED_TOOLS_UPDATE_PREVIEW_EVENT = 'opentubex:preview-managed-tools-update'

  /**
   * Allows the real actionable update prompt to be previewed from DevTools.
   * @param {Event} event
   */
  function previewManagedExternalSoftwareUpdatePrompt(event) {
    const detail = event instanceof CustomEvent ? event.detail : null
    const availableUpdates = Array.isArray(detail)
      ? detail.filter(binary => binary === 'yt-dlp' || binary === 'ffmpeg')
      : []
    showManagedExternalSoftwareUpdatePrompt(availableUpdates.length > 0 ? [...new Set(availableUpdates)] : ['yt-dlp'])
  }

  /**
   * Sets up or updates the managed tools as the settings ask, and follows
   * updates, including those started from the settings.
   */
  function startManagedExternalSoftware() {
    initializeManagedExternalSoftware().catch(error => console.error('Failed to initialize managed external software', error))
    if (supportsYtDlp) {
      loadYtDlp().then(({ initializeCapacitorYtDlp, ytDlp }) => {
        if (disposed) return
        removeYtDlpBinaryUpdatedListener = ytDlp.addYtDlpBinaryUpdatedListener(() => {
          // Covers updates started from the settings too. A managed yt-dlp is current after one.
          forgetOutdatedYtDlpNotice()
          import('../helpers/player/ytDlpPlayback')
            .then(({ invalidateAllYtDlpPlaybackSources }) => invalidateAllYtDlpPlaybackSources())
            .catch(error => console.error('Failed to invalidate yt-dlp playback sources', error))
        })
        removeAndroidYtDlpSettingsListener = initializeCapacitorYtDlp()
      }).catch(error => console.error('Failed to initialize yt-dlp integration', error))
    }
  }

  if (process.env.IS_ELECTRON) {
    onMounted(() => window.addEventListener(MANAGED_TOOLS_UPDATE_PREVIEW_EVENT, previewManagedExternalSoftwareUpdatePrompt))
  }
  onBeforeUnmount(() => {
    disposed = true
    window.removeEventListener(MANAGED_TOOLS_UPDATE_PREVIEW_EVENT, previewManagedExternalSoftwareUpdatePrompt)
    removeYtDlpBinaryUpdatedListener?.()
    removeAndroidYtDlpSettingsListener?.()
  })

  return { startManagedExternalSoftware }
}
