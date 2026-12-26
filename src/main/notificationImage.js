// @ts-check
import { nativeImage, net } from 'electron'

import { isThumbnailUrl } from '../notificationHistory.js'
import { readAtMost } from './utils.js'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 3000

let imagesAllowed = () => true

/**
 * Notifications follow the current thumbnail settings, since the system cannot
 * blur images and reminders keep the thumbnail from when they were set.
 * @param {() => boolean} allowed
 */
export function setNotificationImagesAllowed(allowed) {
  imagesAllowed = allowed
}

/**
 * Loads a notification image through the app session, so proxy settings apply.
 * Without one in time, the notification shows without an image.
 * @param {string | undefined} url
 * @returns {Promise<import('electron').NativeImage | undefined>}
 */
export async function loadNotificationImage(url) {
  if (!isThumbnailUrl(url) || !imagesAllowed()) return undefined
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    const response = await net.fetch(url, { signal })
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) return undefined
    // The timeout also ends a body that stalls, and without a length, reading
    // stops once the body exceeds the limit.
    const { data, complete } = await readAtMost(response, MAX_IMAGE_BYTES, signal)
    // The thumbnail settings may have changed while the image loaded.
    if (!complete || signal.aborted || !imagesAllowed()) return undefined
    const image = nativeImage.createFromBuffer(data)
    if (image.isEmpty()) return undefined
    return process.platform === 'linux' ? cropToSquare(image) : image
  } catch {
    return undefined
  }
}

/**
 * Linux notification servers such as Plasma's draw the image in a square
 * icon slot and stretch it to fill, so this cuts out its center square.
 * @param {import('electron').NativeImage} image
 */
function cropToSquare(image) {
  const { width, height } = image.getSize()
  if (width === height) return image
  const side = Math.min(width, height)
  return image.crop({
    x: Math.floor((width - side) / 2),
    y: Math.floor((height - side) / 2),
    width: side,
    height: side
  })
}
