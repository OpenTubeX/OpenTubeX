import { computed, onBeforeUnmount, ref, useTemplateRef } from 'vue'

import packageDetails from '../../../package.json'
import { getLoadedIconData } from '../icons/registerMappedIcons.js'
import { resolveIconifyId } from '../icons/resolveIconifyId.js'
import { cancelAndroidUpdate, filterAndroidReleases, findAndroidUpdate, installAndroidUpdate, installedReleaseVersion, openAndroidUpdater } from '../helpers/androidAppUpdate'
import { recordNotification, removeOverNotifications, setUpdateNotificationHandler } from '../helpers/notificationHistory'
import { dismissNotice, showNoticeOnce } from '../helpers/oneTimeNotice'
import { fetchReleasePages, findUpdateFile, findUpdateReleases, formatReleaseChangelog, isOlderRelease, scheduleUpdateChecks } from '../helpers/releaseUpdates'
import { copyToClipboard, showToast } from '../helpers/utils'
import { useScrollClamp } from './useScrollClamp'

/**
 * Checks for app updates, announces them in a toast and the notification
 * history, and shows their release notes. It also offers the Arm64 build to
 * users who run the x64 one under emulation.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {(key: string, values?: object) => string} options.t
 * @param {(href: string) => void} options.handleExternalLink
 */
export function useAppUpdates({ store, t, handleExternalLink }) {
  /** @type {import('vue').ComputedRef<'' | 'openLinkAfterPrompt' | 'doNothing'>} */
  const externalLinkHandling = computed(() => store.getters.getExternalLinkHandling)

  const showReleaseNotes = ref(false)
  const changeLogTitle = ref('')
  const updateChangelog = ref('')
  // GitHub's alert icons, see the githubAlert extension in releaseNotesMarkdown
  const CHANGE_LOG_ALERT_ICONS = {
    note: 'circle-info',
    tip: 'lightbulb',
    important: 'comment-exclamation',
    warning: 'triangle-exclamation',
    caution: 'octagon-exclamation'
  }
  // Sanitized release notes cannot mount FtIcon, so the alert titles mask
  // these glyphs of the selected pack instead.
  const changeLogAlertIconStyle = computed(() => Object.fromEntries(
    Object.entries(CHANGE_LOG_ALERT_ICONS).flatMap(([type, name]) => {
      const icon = getLoadedIconData(resolveIconifyId(name))
      if (!icon) {
        return []
      }
      // Iconify's default glyph size
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.width ?? 16} ${icon.height ?? 16}">${icon.body}</svg>`
      return [[`--change-log-alert-icon-${type}`, `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`]]
    })
  ))
  /** @type {import('vue').Ref<{ packageManager: string, command: string } | null>} */
  const packageManagerUpdate = ref(null)
  /**
   * How the app can install the update, see findAndroidUpdate and findWindowsUpdate
   * @type {import('vue').Ref<Awaited<ReturnType<typeof findAndroidUpdate>>>}
   */
  const inAppUpdate = ref(null)
  /**
   * Android installs a download right away. On Windows, it is `ready` until
   * the user restarts the app.
   * @type {import('vue').Ref<{ state: 'downloading' | 'preparing' | 'installing' | 'ready', percent: number } | null>}
   */
  const updateProgress = ref(null)
  useScrollClamp(useTemplateRef('changeLogScroller'), useTemplateRef('changeLogContent'))
  const DISMISSED_UPDATE_VERSION_STORAGE_KEY = 'opentubex-dismissed-update-version'
  /** @type {{ tagName: string, versionNumber: string } | null} */
  let availableUpdate = null
  /** @type {AbortController | null} */
  let availableUpdateToast = null
  const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000
  /** @type {(() => void) | null} */
  let stopUpdateChecks = null
  /** @type {() => string} */
  let renderUpdateChangelog = () => ''
  // Release notes can be labeled for some platforms, so the prompt hides notes for others.
  const releaseNotePlatform = process.env.IS_ELECTRON
    ? { darwin: 'macos', linux: 'linux', win32: 'windows' }[process.platform] ?? null
    : process.env.IS_CAPACITOR ? (process.env.IS_IOS ? 'ios' : 'android') : 'web'

  /** @type {import('vue').ComputedRef<boolean>} */
  const checkForUpdates = computed(() => store.getters.getCheckForUpdates)

  function dismissAvailableUpdate() {
    if (availableUpdate !== null) {
      sessionStorage.setItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY, availableUpdate.tagName)
    }
  }

  function showAvailableUpdateToast() {
    const update = availableUpdate
    if (
      update === null ||
      sessionStorage.getItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY) === update.tagName
    ) {
      return
    }

    // A later check can find a newer release while the older one's toast is open
    availableUpdateToast?.abort()
    availableUpdateToast = new AbortController()
    const ready = updateProgress.value?.state === 'ready'
    showToast({
      abortSignal: availableUpdateToast.signal,
      message: ready
        ? t('App Update.Ready')
        : t('Version {versionNumber} is now available.', { versionNumber: update.versionNumber }),
      time: Infinity,
      dismissible: false,
      icon: ['fas', 'arrows-rotate'],
      verticalButtons: true,
      buttons: [
        {
          label: t('Dismiss'),
          icon: ['fas', 'xmark'],
          action: dismissAvailableUpdate
        },
        ready
          ? {
              label: t('App Update.Restart and Update'),
              icon: ['fas', 'arrows-rotate'],
              primary: true,
              action: restartToUpdate
            }
          : {
              label: t('See changes and update'),
              icon: ['fas', 'file-lines'],
              primary: true,
              action: openAvailableUpdate
            }
      ]
    })
  }

  function openAvailableUpdate() {
    updateChangelog.value = renderUpdateChangelog()
    showReleaseNotes.value = true
  }

  /**
   * Opens the update a notification announces. A tab that has not found it, for
   * example because it is installed now or another tab found it, shows the
   * release on GitHub instead. A newer update's notes include older ones.
   * @param {string | undefined} tagName
   */
  function openUpdateNotification(tagName) {
    if (availableUpdate !== null && !isOlderRelease(availableUpdate.tagName, tagName ?? '')) {
      store.dispatch('hideSettingsWindow')
      openAvailableUpdate()
    } else if (typeof tagName === 'string' && /^v[\w.-]+$/.test(tagName)) {
      handleExternalLink(`https://github.com/OpenTubeX/OpenTubeX/releases/tag/${tagName}`)
    }
  }
  setUpdateNotificationHandler(openUpdateNotification)

  /** @type {import('../../main/appUpdate').AppUpdateStatus | null} */
  let windowsUpdateStatus = null

  /** Every window shows the download that one of them started. */
  function showWindowsUpdateStatus() {
    updateProgress.value = windowsUpdateStatus?.tagName === availableUpdate?.tagName ? windowsUpdateStatus : null
  }

  /**
   * Like findAndroidUpdate, for the setup or archive that updates this copy of
   * the app on Windows.
   * @param {import('../helpers/releaseUpdates').Release} release
   */
  async function findWindowsUpdate(release) {
    const update = await window.ftElectron?.appUpdate.get()
    if (!update) return null
    windowsUpdateStatus = update.status
    const file = findUpdateFile(release, `opentubex-${release.tag_name.replace(/^v/, '')}-${update.assetSuffix}`)
    return file && { updater: null, file }
  }

  async function checkForNewUpdates() {
    // An announced update is over once it is installed, also with update checks off.
    removeOverNotifications(entry => entry.kind === 'app-update' &&
      !isOlderRelease(packageDetails.version, entry.query?.version ?? ''))
    // Self-hosted servers are updated by their admin, and a TV can't open the download
    if (!checkForUpdates.value || process.env.IS_SELF_HOSTED || process.env.IS_WEBOS) {
      return
    }

    // Each release lists dozens of assets, so fetch small pages and stop at the installed release
    const releasesUrl = 'https://api.github.com/repos/OpenTubeX/OpenTubeX/releases?per_page=5'

    try {
      const installedVersion = await installedReleaseVersion(packageDetails.version)
      const availableReleases = await fetchReleasePages(releasesUrl, fetch, installedVersion)
      const releases = findUpdateReleases(await filterAndroidReleases(availableReleases), installedVersion)
      if (releases.length === 0) {
        return
      }

      const release = releases[0]
      const tagName = release.tag_name
      const versionNumber = tagName.replace('v', '').replace('-beta', '')
      // A newer release replaces the one announced before, also when this
      // window announced it already and an older entry arrived late.
      removeOverNotifications(entry => entry.kind === 'app-update' && isOlderRelease(entry.query?.version ?? '', tagName))
      // The toast for this release is open, was dismissed, or was answered already
      if (
        availableUpdate?.tagName === tagName ||
        sessionStorage.getItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY) === tagName
      ) {
        return
      }

      const changelog = formatReleaseChangelog(releases, releaseNotePlatform)
        // Link usernames to their GitHub profiles
        .replaceAll(/@(\S+)\b/g, '[@$1](https://github.com/$1)')
        // Shorten pull request links to #1234
        .replaceAll(/https:\/\/github\.com\/OpenTubeX\/OpenTubeX\/pull\/(\d+)/g, '[#$1]($&)')

      const [{ createReleaseNotesMarkdown, resolvePictureColorScheme }, packageManager, installable] = await Promise.all([
        import('../helpers/releaseNotesMarkdown'),
        window.ftElectron?.getPackageManagerUpdate() ?? null,
        (process.env.IS_ELECTRON ? findWindowsUpdate(release) : findAndroidUpdate(release)).catch((error) => {
          console.error('could not find how to install the update', error)
          return null
        })
      ])
      // The setting can change during the request, and an open prompt or
      // running installation keeps its update
      if (!checkForUpdates.value || showReleaseNotes.value || updateProgress.value !== null) {
        return
      }
      packageManagerUpdate.value = packageManager
      inAppUpdate.value = installable
      const changelogHtml = createReleaseNotesMarkdown().parse(changelog)
      // Pick screenshots for the app theme when the prompt opens, because the
      // theme can change after this check. The OS color scheme can differ from it.
      renderUpdateChangelog = () => {
        const isDark = getComputedStyle(document.body).getPropertyValue('--native-color-scheme').trim() === 'dark'
        return resolvePictureColorScheme(changelogHtml, isDark ? 'dark' : 'light')
      }
      changeLogTitle.value = t('Update to {version}', { version: release.name ?? tagName })
      availableUpdate = { tagName, versionNumber }
      showWindowsUpdateStatus()
      showAvailableUpdateToast()
      recordNotification({
        kind: 'app-update',
        path: '/update',
        query: { version: tagName },
        title: changeLogTitle.value,
        body: t('Version {versionNumber} is now available.', { versionNumber })
      })
    } catch (error) {
      console.error('errored while checking for updates', releasesUrl, error)
    }
  }

  function closeReleaseNotes() {
    showReleaseNotes.value = false
    showAvailableUpdateToast()
  }

  /** @param {string} message */
  function showUpdateFailure(message) {
    showToast({
      message,
      time: 10000,
      icon: ['fas', 'triangle-exclamation'],
      buttons: [{ label: t('Download From Site'), icon: ['fas', 'download'], action: openDownloadsPage }]
    })
  }

  async function installUpdate() {
    const file = inAppUpdate.value?.file
    if (!file || updateProgress.value !== null) return
    updateProgress.value = { state: 'downloading', percent: 0 }
    try {
      if (process.env.IS_ELECTRON) {
        await downloadWindowsUpdate(file)
        return
      }
      await installAndroidUpdate(file, ({ state, downloaded = 0, total = 0 }) => {
        updateProgress.value = { state, percent: total > 0 ? Math.floor(downloaded / total * 100) : 0 }
      })
      updateProgress.value = null
    } catch (error) {
      updateProgress.value = null
      if (error?.code === 'canceled') return
      console.error('could not install the update', error)
      const reason = { error: error?.message ?? String(error) }
      showUpdateFailure({
        permission: t('App Update.Permission Denied'),
        storage: t('App Update.Not Enough Storage'),
        download: t('App Update.Download Failed'),
        verification: t('App Update.Verification Failed'),
      }[error?.code] ?? (process.env.IS_ELECTRON ? t('App Update.Prepare Failed', reason) : t('App Update.Install Failed', reason)))
    }
  }

  /** @param {import('../helpers/releaseUpdates').UpdateFile} file */
  async function downloadWindowsUpdate({ digest, size }) {
    const failure = await window.ftElectron.appUpdate.download({ tagName: availableUpdate.tagName, digest, size })
    if (failure !== null) throw Object.assign(new Error(failure.message), { code: failure.error })
    if (showReleaseNotes.value) return
    // The user closed the release notes during the download.
    sessionStorage.removeItem(DISMISSED_UPDATE_VERSION_STORAGE_KEY)
    showAvailableUpdateToast()
  }

  async function restartToUpdate() {
    try {
      // Downloads in progress can keep the app open
      if (await window.ftElectron.confirmRestart()) {
        await window.ftElectron.appUpdate.install()
      } else if (!showReleaseNotes.value) {
        showAvailableUpdateToast()
      }
    } catch (error) {
      console.error('could not install the update', error)
      showUpdateFailure(t('App Update.Prepare Failed', { error: error?.message ?? String(error) }))
    }
  }

  function cancelUpdate() {
    if (process.env.IS_ELECTRON) {
      window.ftElectron.appUpdate.cancel()
    } else {
      cancelAndroidUpdate().catch(error => console.error('could not cancel the update', error))
    }
  }

  const stopUpdateStatus = window.ftElectron?.appUpdate.onStatus((status) => {
    windowsUpdateStatus = status
    showWindowsUpdateStatus()
  })

  function openUpdater() {
    openAndroidUpdater().catch((error) => {
      // The app store can be gone since the update check found it.
      console.error('could not open the app store', error)
      openDownloadsPage()
    })
  }

  function copyPackageManagerUpdateCommand() {
    copyToClipboard(packageManagerUpdate.value.command, { messageOnSuccess: t('Update Command Copied') })
  }

  const ARM64_TRANSLATION_NOTICE_STORAGE_KEY = 'opentubex.arm64-translation-notice'
  // The x64 build runs through much slower emulation on Apple silicon and Windows on Arm
  const runningUnderArm64Translation = window.ftElectron?.runningUnderArm64Translation === true
  const isWindows = process.platform === 'win32'
  // The download service path and release asset suffix of the arm64 build in the format the user installed
  const [arm64DownloadPath, arm64AssetSuffix] = !isWindows
    ? ['macos/dmg-arm64', 'mac-arm64.dmg']
    : window.ftElectron?.portableBuild === true
      ? ['windows/zip-arm64', 'win-arm64-portable.zip']
      : ['windows/exe-arm64', 'setup-arm64.exe']

  function getArm64DownloadLabel() {
    return isWindows ? t('Download for Arm64') : t('Download for Apple Silicon')
  }

  /**
   * @param {string | null} tagName the release to download, or null for the latest stable one
   */
  function getArm64DownloadUrl(tagName) {
    return tagName === null
      ? `https://download.opentubex.org/${arm64DownloadPath}`
      : `https://github.com/OpenTubeX/OpenTubeX/releases/download/${tagName}/opentubex-${tagName.replace(/^v/, '')}-${arm64AssetSuffix}`
  }

  function showArm64TranslationNotice() {
    // Nightly builds offer the same nightly, as the latest stable release is older
    const tagName = /-nightly-\d+$/.test(packageDetails.version) ? `v${packageDetails.version}` : null
    showNoticeOnce(ARM64_TRANSLATION_NOTICE_STORAGE_KEY, release => {
      const dismiss = () => {
        dismissNotice(ARM64_TRANSLATION_NOTICE_STORAGE_KEY)
        release()
      }
      showToast({
        message: isWindows ? t('x64 Build on Windows on Arm') : t('Intel Build on Apple Silicon'),
        time: Infinity,
        dismissible: false,
        icon: ['fas', 'gauge'],
        verticalButtons: true,
        buttons: [{
          label: t('Dismiss'),
          icon: ['fas', 'xmark'],
          action: dismiss,
        }, {
          label: getArm64DownloadLabel(),
          icon: ['fas', 'download'],
          primary: true,
          action: () => {
            handleExternalLink(getArm64DownloadUrl(tagName))
            // Show it again next time if the link was blocked or still needs confirmation
            if (externalLinkHandling.value === '') dismiss()
            else release()
          },
        }],
      })
    })
  }

  function openDownloadsPage() {
    handleExternalLink(runningUnderArm64Translation
      ? getArm64DownloadUrl(availableUpdate?.tagName ?? null)
      : inAppUpdate.value?.downloadPage ?? 'https://opentubex.org/downloads/')
    // Keep the update reachable unless the link opened right away
    if (externalLinkHandling.value !== '') return
    dismissAvailableUpdate()
    showReleaseNotes.value = false
  }

  function openDonatePage() {
    handleExternalLink('https://opentubex.org/donate/')
  }

  /** Also works offline and with update checks off, as the app forgets the failure after this start. */
  async function reportFailedUpdate() {
    const update = await window.ftElectron?.appUpdate.get()
    if (update?.failed) showUpdateFailure(t('App Update.Not Installed'))
  }

  /** Checks for updates periodically, see scheduleUpdateChecks. */
  function startUpdateChecks() {
    reportFailedUpdate().catch(error => console.error('could not read the result of the last update', error))
    stopUpdateChecks = scheduleUpdateChecks(checkForNewUpdates, UPDATE_CHECK_INTERVAL, document)
  }

  onBeforeUnmount(() => {
    stopUpdateChecks?.()
    stopUpdateStatus?.()
  })

  return {
    showReleaseNotes,
    changeLogTitle,
    updateChangelog,
    changeLogAlertIconStyle,
    packageManagerUpdate,
    inAppUpdate,
    updateProgress,
    installUpdate,
    cancelUpdate,
    restartToUpdate,
    openUpdater,
    runningUnderArm64Translation,
    getArm64DownloadLabel,
    checkForNewUpdates,
    startUpdateChecks,
    showArm64TranslationNotice,
    closeReleaseNotes,
    copyPackageManagerUpdateCommand,
    openDownloadsPage,
    openDonatePage,
  }
}
