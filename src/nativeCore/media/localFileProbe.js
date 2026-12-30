// @ts-check
// The app's player tells whether it can play a file once it loads it, and reads
// more formats than the page that runs this.
import { getLocalMediaMimeType } from '../../localFiles.js'

/** @type {typeof import('../../renderer/helpers/localFileProbe.js').probeLocalFile} */
export async function probeLocalFile({ name, type }) {
  const mimeType = getLocalMediaMimeType(name) ?? type ?? 'video/mp4'
  return { mimeType, audioOnly: mimeType.startsWith('audio/'), duration: null, width: 0, height: 0 }
}
