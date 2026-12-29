import { readonly, ref } from 'vue'

const linuxWayland = ref(false)
const autoPictureInPictureMinimizeSupported = ref(true)
const desktopEntryIconUpdated = ref(false)
let platformInfoPromise = null

export const isLinuxWayland = readonly(linuxWayland)
export const supportsAutoPictureInPictureMinimize = readonly(autoPictureInPictureMinimizeSupported)
export const updatesDesktopEntryIcon = readonly(desktopEntryIconUpdated)

/** Resolve renderer platform details once and share them across every settings view. */
export function initializePlatformInfo() {
  if (platformInfoPromise !== null) return platformInfoPromise

  if (!process.env.IS_ELECTRON || process.platform !== 'linux') {
    platformInfoPromise = Promise.resolve()
    return platformInfoPromise
  }

  platformInfoPromise = Promise.all([
    window.ftElectron.isWaylandPlatform(),
    window.ftElectron.supportsAutoPictureInPictureMinimize(),
    window.ftElectron.updatesDesktopEntryIcon(),
  ])
    .then(([wayland, minimizeSupported, desktopEntryIcon]) => {
      linuxWayland.value = wayland
      autoPictureInPictureMinimizeSupported.value = minimizeSupported
      desktopEntryIconUpdated.value = desktopEntryIcon
    })
    .catch(error => {
      console.error('Failed to determine whether Electron is using Wayland', error)
    })
  return platformInfoPromise
}
