// @ts-check

/**
 * @typedef {import('./twitchChatFileFormat.js').ChatVideo} ChatVideo
 * @typedef {import('./twitchChatFileFormat.js').ChatMessage} ChatMessage
 * @typedef {import('../views/ExternalMedia/twitchEmotes.js').Emote} Emote
 *
 * @typedef {object} OpenChatFile
 * @property {ChatVideo} video
 * @property {object} images the images in the file, which show until it is closed
 * @property {Set<string>} images.services whose images it holds
 * @property {Map<string, { src: string, srcset: string }>} images.twitch by emote ID
 * @property {Map<string, Emote>} images.thirdParty by name
 * @property {import('../views/ExternalMedia/twitchBadges.js').TwitchBadgeMap} images.badges
 * @property {(position: number | { index: number }) => Promise<{ messages: ChatMessage[], next: { index: number } | null }>} getPage
 * @property {() => void} close
 */

/**
 * Opens the saved chat of a Twitch VOD, see twitchChatFileFormat.js.
 * @param {string} url
 * @returns {Promise<OpenChatFile>}
 */
export async function openTwitchChatFile(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The chat file returned HTTP ${response.status}`)
  const file = await response.arrayBuffer()

  const worker = new Worker(new URL('../workers/twitch-chat-file.worker.js', import.meta.url), { type: 'module' })
  /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
  const requests = new Map()
  let requestId = 0
  /** @type {string[]} */
  const imageUrls = []
  /** @param {Error} error */
  const close = (error = new Error('The chat file is closed')) => {
    worker.terminate()
    for (const url of imageUrls.splice(0)) URL.revokeObjectURL(url)
    for (const { reject } of requests.values()) reject(error)
    requests.clear()
  }
  worker.addEventListener('message', ({ data }) => {
    const request = requests.get(data.id)
    requests.delete(data.id)
    if (data.error === undefined) request?.resolve(data.result)
    else request?.reject(new Error(data.error))
  })
  worker.addEventListener('error', event => close(new Error(event.message || 'The chat file could not be read')))
  /**
   * @param {object} message
   * @param {Transferable[]} [transfer]
   * @returns {Promise<any>}
   */
  const ask = (message, transfer = []) => new Promise((resolve, reject) => {
    const id = ++requestId
    requests.set(id, { resolve, reject })
    worker.postMessage({ id, ...message }, transfer)
  })
  /** @param {Blob} image */
  const showImage = image => {
    const url = URL.createObjectURL(image)
    imageUrls.push(url)
    return url
  }

  try {
    const { video, images } = await ask({ file }, [file])
    return {
      video,
      images: {
        services: new Set(images.services),
        twitch: new Map(images.twitch.map((/** @type {[string, Blob]} */ [id, image]) => [id, { src: showImage(image), srcset: '' }])),
        thirdParty: new Map(images.thirdParty.map((/** @type {any} */ { image, ...emote }) => [emote.name, { ...emote, src: showImage(image), srcset: '' }])),
        badges: new Map(images.badges.map((/** @type {any} */ { key, title, image }) => [key, { title, src: showImage(image), srcset: '' }]))
      },
      getPage: position => ask({ position }),
      close: () => close()
    }
  } catch (error) {
    close()
    throw error
  }
}
