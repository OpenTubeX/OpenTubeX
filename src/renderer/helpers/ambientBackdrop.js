import { ref, shallowRef } from 'vue'

/**
 * The window-wide canvas of Expanded Ambient Mode (AmbientBackdrop). The
 * presented player copies its ambient frames onto it while it holds the
 * `appExpandedAmbientMode` root class.
 * @type {import('vue').ShallowRef<HTMLCanvasElement | null>}
 */
export const ambientBackdropCanvas = shallowRef(null)

/** Whether the glow comes from a downloaded video, which content grayscale can spare. */
export const ambientBackdropDownloaded = ref(false)
