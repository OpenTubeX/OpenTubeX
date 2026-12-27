/**
 * @param {import('shaka-player').default.Player} player
 * @param {number} time
 * @returns {Promise<import('shaka-player').default.extern.Thumbnail | null>}
 */
export async function getStoryboardFrame(player, time) {
  if (player.getImageTracks().length === 0) return null
  try {
    const thumbnail = await player.getThumbnails(null, time)
    const uri = thumbnail?.uris[0]
    // Embedded frames need a segment download; Shaka's single preview covers those.
    return uri && thumbnail.codecs !== 'mjpg' && !uri.startsWith('offline:') ? thumbnail : null
  } catch {
    return null
  }
}

/**
 * A storyboard frame shows the video at its start time, but Shaka returns it
 * until the next one starts. Past the middle, the next one is closer.
 * @param {(time: number) => Promise<import('shaka-player').default.extern.Thumbnail | null>} getFrame
 * @param {number} time
 */
export async function findNearestFrame(getFrame, time) {
  const frame = await getFrame(time)
  if (!frame || !(time > frame.startTime + frame.duration / 2)) return frame
  const next = await getFrame(frame.startTime + frame.duration + 0.001)
  return next?.startTime > frame.startTime ? next : frame
}

/**
 * What each frame element shows, so that moving the strip skips frames that
 * still show the same image at the same size.
 * @type {WeakMap<Element, { thumbnail: object | null, width: number, height: number }>}
 */
const frameImages = new WeakMap()

/**
 * @param {HTMLElement} element
 * @param {object | null} thumbnail
 * @param {number} width
 * @param {number} height
 */
export function setFrameImage(element, thumbnail, width, height) {
  const shown = frameImages.get(element)
  if (shown?.thumbnail === thumbnail && shown.width === width && shown.height === height) return
  frameImages.set(element, { thumbnail, width, height })
  const url = thumbnail?.uris[0].split('#xywh=')[0]
  element.style.backgroundImage = url ? `url(${JSON.stringify(url)})` : ''
  if (thumbnail?.width && thumbnail.height) {
    // Sprite sheets are cropped at their natural size, then scaled to the frame.
    element.style.width = `${thumbnail.width}px`
    element.style.height = `${thumbnail.height}px`
    element.style.backgroundPosition = `${-(thumbnail.positionX || 0)}px ${-(thumbnail.positionY || 0)}px`
    element.style.backgroundSize = ''
    element.style.transform = `scale(${width / thumbnail.width}, ${height / thumbnail.height})`
  } else {
    element.style.width = '100%'
    element.style.height = '100%'
    element.style.backgroundPosition = 'center'
    element.style.backgroundSize = 'cover'
    element.style.transform = ''
  }
}
