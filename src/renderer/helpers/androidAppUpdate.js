import { appFetch } from './appFetch.js'
import { registerPluginOnce } from './capacitorPlugins.js'

const AppUpdate = process.env.IS_ANDROID ? registerPluginOnce('AppUpdate') : null

const RELEASE_DOWNLOADS = 'https://github.com/OpenTubeX/OpenTubeX/releases/download/'
// The F-Droid repository rebuilds stable releases with the Nightly package IDs,
// so Nightly installations get them without switching apps.
const PROMOTED_REPOSITORY = 'https://fdroid.opentubex.org/repo'
// _scripts/android/apks.py publishes an APK for each of these and a universal one.
const PUBLISHED_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'])
// Stable or Nightly, full or Lite, or the alpha of the native interface, which
// comes only with nightlies. Local development builds receive no updates.
const ALPHA_PACKAGE = 'org.opentubex.app.alpha'
const ALPHA_ABIS = new Set(['arm64-v8a', 'armeabi-v7a'])
const PACKAGE_PATTERN = /^org\.opentubex\.app(?:(\.nightly)?(\.lite)?|\.alpha)$/
const TAG_PATTERN = /^v(\d+\.\d+\.\d+(?:-beta|-nightly-\d+))$/
const NIGHTLY_PACKAGE_PATTERN = /^org\.opentubex\.app\.nightly(?:\.lite)?$/

/**
 * @typedef {{ url: string, digest: string, size: number }} UpdateApk
 * @typedef {{ promotedVersion: string }} PromotedUpdate a stable release the F-Droid repository rebuilt for Nightly
 * @typedef {{ packageName: string, label: string }} Updater
 * @typedef {{ packageName: string, abis: string[], updater?: Updater }} Installation
 */

/**
 * Picks the APK of a release that updates the installed app: the same app for
 * the device's preferred ABI, or the universal APK. GitHub's SHA-256 digest of
 * the asset lets the app verify the download.
 * @param {{ tag_name?: string, assets?: Array<{ name?: string, browser_download_url?: string, digest?: string | null, size?: number }> }} release
 * @param {{ packageName: string, abis: string[] }} installation
 * @returns {UpdateApk | null}
 */
export function findUpdateApk(release, { packageName, abis }) {
  const app = PACKAGE_PATTERN.exec(packageName)
  const version = TAG_PATTERN.exec(release.tag_name ?? '')?.[1]
  if (app === null || version === undefined) return null
  const alpha = packageName === ALPHA_PACKAGE
  const nightly = alpha || app[1] !== undefined
  // Nightlies are a separate app, so stable releases only have APKs for them in the F-Droid repository.
  if (nightly !== version.includes('-nightly-')) return null
  const lite = app[2] !== undefined
  const assetName = (/** @type {string} */ abi) => alpha
    ? `opentubex-alpha-${version}-${abi}.apk`
    : nightly
      ? `opentubex-${version}-android-${lite ? 'lite-' : ''}${abi}.apk`
      : `org.opentubex.app-${version}${lite ? '-lite' : ''}${abi === 'universal' ? '' : `-${abi}`}.apk`

  for (const abi of [...abis.filter(abi => PUBLISHED_ABIS.has(abi)), 'universal']) {
    const name = assetName(abi)
    const asset = release.assets?.find(asset => asset.name === name)
    if (
      asset?.browser_download_url === `${RELEASE_DOWNLOADS}${release.tag_name}/${name}` &&
      /^sha256:[0-9a-f]{64}$/.test(asset.digest ?? '') &&
      Number.isSafeInteger(asset.size) && asset.size > 0
    ) {
      return { url: asset.browser_download_url, digest: asset.digest, size: asset.size }
    }
  }
  return null
}

/**
 * Picks the APK that the F-Droid repository rebuilt from a stable release for a
 * Nightly installation, for the device's preferred ABI.
 * @param {{ packages?: Record<string, { versions?: Record<string, { manifest?: { versionName?: string, nativecode?: string[] }, file?: { name?: string, sha256?: string, size?: number } }> }> }} index the repository's index-v2.json
 * @param {{ packageName: string, abis: string[] }} installation
 * @param {string} versionName
 * @returns {UpdateApk | null}
 */
export function findPromotedApk(index, { packageName, abis }, versionName) {
  const versions = Object.values(index?.packages?.[packageName]?.versions ?? {})
  for (const abi of abis.filter(abi => PUBLISHED_ABIS.has(abi))) {
    const file = versions.find(({ manifest, file }) =>
      manifest?.versionName === versionName && manifest.nativecode?.includes(abi) &&
      /^\/[\w.-]+\.apk$/.test(file?.name ?? '') && /^[0-9a-f]{64}$/.test(file.sha256 ?? '') &&
      Number.isSafeInteger(file.size) && file.size > 0
    )?.file
    if (file) return { url: `${PROMOTED_REPOSITORY}${file.name}`, digest: `sha256:${file.sha256}`, size: file.size }
  }
  return null
}

/** @type {Promise<Installation> | null} */
let installation = null

function getInstallation() {
  installation ??= AppUpdate.getInstallation().catch((error) => {
    installation = null
    throw error
  })
  return installation
}

/** Whether this is a Nightly installation on a device that can run the alpha of the native interface. */
export async function canTryNativeAlpha() {
  if (!AppUpdate) return false
  const { packageName, abis } = await getInstallation()
  return NIGHTLY_PACKAGE_PATTERN.test(packageName) && abis.some(abi => ALPHA_ABIS.has(abi))
}

/**
 * The installed version as the update check compares it. Nightly installations
 * of a stable release that the F-Droid repository rebuilt keep following
 * nightlies, like an alpha that was not built with one.
 * @param {string} version
 */
export async function installedReleaseVersion(version) {
  if (!AppUpdate || !/^\d+\.\d+\.\d+$/.test(version)) return version
  const { packageName } = await getInstallation()
  return packageName === ALPHA_PACKAGE || NIGHTLY_PACKAGE_PATTERN.test(packageName) ? `${version}-nightly-0` : version
}

/**
 * The releases that concern the installed app. Stable releases have no alpha,
 * and neither do nightlies whose alpha build failed.
 * @template {{ tag_name?: string }} Release
 * @param {Release[]} releases
 * @returns {Promise<Release[]>}
 */
export async function filterAndroidReleases(releases) {
  if (!AppUpdate) return releases
  const device = await getInstallation()
  return device.packageName === ALPHA_PACKAGE ? releases.filter(release => findUpdateApk(release, device) !== null) : releases
}

/**
 * How a release can update the installed app: through the app store or
 * updater that installed it, or with an APK the app installs itself. The
 * website doesn't list the alpha, so its update has its own download page.
 * @param {{ tag_name?: string }} release
 * @returns {Promise<{ updater: Updater | null, apk: UpdateApk | PromotedUpdate | null, downloadPage?: string } | null>}
 */
export async function findAndroidUpdate(release) {
  if (!AppUpdate) return null
  const { updater, ...device } = await getInstallation()
  const downloadPage = device.packageName === ALPHA_PACKAGE
    ? `https://github.com/OpenTubeX/OpenTubeX/releases/tag/${release.tag_name}`
    : undefined
  if (updater) return { updater, apk: null, downloadPage }
  const stableVersion = /^v(\d+\.\d+\.\d+)-beta$/.exec(release.tag_name ?? '')?.[1]
  // The repository is only asked once the user chooses to update.
  const apk = NIGHTLY_PACKAGE_PATTERN.test(device.packageName) && stableVersion
    ? { promotedVersion: stableVersion }
    : findUpdateApk(release, device)
  return apk && { updater: null, apk, downloadPage }
}

/**
 * Downloads, verifies and installs an update. Rejects with a `code` of
 * `canceled`, `permission`, `storage`, `download`, `verification` or `install`.
 * @param {UpdateApk | PromotedUpdate} update
 * @param {(progress: { state: 'downloading' | 'installing', downloaded?: number, total?: number }) => void} onProgress
 */
export async function installAndroidUpdate(update, onProgress) {
  const attempt = new AbortController()
  updateAttempt = attempt
  const throwIfCanceled = () => {
    if (attempt.signal.aborted) throw Object.assign(new Error('The update was canceled'), { code: 'canceled' })
  }
  let listener = null
  try {
    let apk = update
    if ('promotedVersion' in update) {
      // The repository sends no CORS headers.
      const response = await appFetch(`${PROMOTED_REPOSITORY}/index-v2.json`, { cache: 'no-store', signal: attempt.signal })
        .catch((error) => {
          throwIfCanceled()
          throw Object.assign(error, { code: 'download' })
        })
      apk = response.ok ? findPromotedApk(await response.json(), await getInstallation(), update.promotedVersion) : null
      throwIfCanceled()
      if (apk === null) {
        throw Object.assign(new Error(`The F-Droid repository has no ${update.promotedVersion} APK for this app`), { code: 'download' })
      }
    }
    listener = await AppUpdate.addListener('progress', onProgress)
    throwIfCanceled()
    await AppUpdate.install(apk)
  } finally {
    listener?.remove()
    if (updateAttempt === attempt) updateAttempt = null
  }
}

/** @type {AbortController | null} */
let updateAttempt = null

/** Cancels the running update, also while it is still looking up its APK. */
export function cancelAndroidUpdate() {
  updateAttempt?.abort()
  return AppUpdate.cancel()
}

export function openAndroidUpdater() {
  return AppUpdate.openUpdater()
}
