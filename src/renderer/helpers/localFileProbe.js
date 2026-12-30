// @ts-check
import { getLocalMediaMimeType } from '../../localFiles.js'
import { probeMedia } from './mediaProbe.js'

/**
 * What the player needs to know of a local file. The Compose interface of
 * Android has its own version, as its player opens files that a page can't.
 * @param {import('../platform/localFiles').OpenLocalFile} file
 * @returns {Promise<{ mimeType: string, audioOnly: boolean, duration: number | null, width: number, height: number }>} rejects when it can't be played
 */
export async function probeLocalFile(file) {
  const media = await probeMedia(file.url)
  return { ...media, mimeType: getLocalMediaMimeType(file.name) ?? file.type ?? 'video/mp4', audioOnly: media.width === 0 }
}
