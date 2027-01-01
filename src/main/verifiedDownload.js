// @ts-check
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'

const STALL_TIMEOUT_MS = 60_000

/**
 * @param {'canceled' | 'download' | 'storage' | 'verification'} code
 * @param {string} message
 */
export function updateError(code, message) {
  return Object.assign(new Error(message), { code })
}

/**
 * Downloads a file to disk. Rejects with a `code` of `canceled`, `download`
 * or `verification`, or that of a file system error.
 * @param {string} url
 * @param {string} filePath
 * @param {object} options
 * @param {string} options.digest `sha256:` and the expected hash
 * @param {number} options.size the expected size in bytes
 * @param {AbortSignal} options.signal
 * @param {(percent: number) => void} options.onProgress
 * @param {(url: string, init: { signal: AbortSignal }) => Promise<Response>} options.fetch
 */
export async function downloadVerifiedFile(url, filePath, { digest, size, signal, onProgress, fetch }) {
  const stall = new AbortController()
  const stallTimeout = setTimeout(() => stall.abort(), STALL_TIMEOUT_MS)
  /**
   * @template T
   * @param {Promise<T>} request
   * @returns {Promise<T>}
   */
  const received = request => request.catch((error) => {
    throw signal.aborted
      ? updateError('canceled', 'The download was canceled')
      : updateError('download', stall.signal.aborted ? 'The download timed out' : error.message)
  })
  const hash = createHash('sha256')
  const file = await open(filePath, 'w')
  try {
    const response = await received(fetch(url, { signal: AbortSignal.any([signal, stall.signal]) }))
    if (!response.ok || response.body === null) {
      throw updateError('download', `${response.status} ${response.statusText}`)
    }
    const reader = response.body.getReader()
    let downloaded = 0
    for (;;) {
      const { done, value } = await received(reader.read())
      if (done) break
      stallTimeout.refresh()
      downloaded += value.byteLength
      if (downloaded > size) break
      hash.update(value)
      await file.writeFile(value)
      onProgress(Math.floor(downloaded / size * 100))
    }
    if (downloaded !== size || `sha256:${hash.digest('hex')}` !== digest) {
      throw updateError('verification', `${url} does not match its published checksum`)
    }
  } finally {
    clearTimeout(stallTimeout)
    // Ends the request when the file cannot be written or is too large.
    stall.abort()
    await file.close()
  }
}
