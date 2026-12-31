// @ts-check
// What a local file says about itself, which media elements don't tell: its
// tags, cover, chapters and subtitles. Loaded only when a file opens.
import { getSubtitleSuffix } from '../../localFiles.js'
import { addLocalCaption, decodeLocalCaption, removeLocalCaption, toWebVtt } from './player/localCaptions.js'
import { readMatroskaChapters } from './matroskaChapters.js'

/**
 * @typedef {import('../platform/localFiles').OpenLocalFile} OpenLocalFile
 * @typedef {{ url: string, label: string, language: string, mimeType: string, isEmbedded?: boolean }} Caption
 *
 * @typedef {object} LocalFileDetails
 * @property {string | null} title
 * @property {string[]} artists
 * @property {string | null} album
 * @property {string[]} genres
 * @property {string | null} cover a data URL
 * @property {{ title: string, start_time: number, end_time?: number }[]} chapters like yt-dlp names them
 * @property {Caption[]} captions
 * @property {boolean} hasAudio
 * @property {boolean} hasVideo
 * @property {() => void} release ends the access to the captions
 */

const BLOCK_SIZE = 256 * 1024
const MAX_BLOCKS = 32
// The media controls of phones take it along with each change of playback
const COVER_SIZE = process.env.IS_CAPACITOR ? 400 : 640
const MAX_COVER_BYTES = 32 * 1024 * 1024
/** Subtitles as text. Those that are pictures would need a renderer of their own. */
const TEXT_FORMATS = ['srt', 'vtt', 'ass', 'ssa']
const MATROSKA_MAGIC = [0x1A, 0x45, 0xDF, 0xA3]

/** @typedef {{ size: number, read: (at: number, length: number) => Promise<Uint8Array<ArrayBuffer>> }} FileReader */

/**
 * Reads parts of a file. Tags lie in many small ones, so it keeps the last blocks.
 * @param {OpenLocalFile} file
 * @returns {FileReader}
 */
function createReader({ url, size, blob }) {
  /** @type {Map<number, Promise<Uint8Array<ArrayBuffer>>>} */
  const blocks = new Map()

  /** @param {number} start @param {number} end */
  async function load(start, end) {
    if (blob) return new Uint8Array(await blob.slice(start, end).arrayBuffer())
    const response = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } })
    if (response.status !== 206) throw new Error(`Got HTTP ${response.status} instead of a part of the file`)
    return new Uint8Array(await response.arrayBuffer())
  }

  /** @param {number} index */
  function loadBlock(index) {
    let block = blocks.get(index)
    if (!block) {
      const start = index * BLOCK_SIZE
      block = load(start, Math.min(size, start + BLOCK_SIZE))
      block.catch(() => blocks.delete(index))
    }
    // The first one is the longest unused
    blocks.delete(index)
    blocks.set(index, block)
    if (blocks.size > MAX_BLOCKS) blocks.delete(/** @type {number} */ (blocks.keys().next().value))
    return block
  }

  return {
    size,
    async read(at, length) {
      const end = Math.min(size, at + length)
      if (end <= at) return new Uint8Array(0)
      if (end - at > BLOCK_SIZE) return load(at, end)
      const first = Math.floor(at / BLOCK_SIZE)
      const last = Math.floor((end - 1) / BLOCK_SIZE)
      const start = await loadBlock(first)
      if (first === last) return start.slice(at - first * BLOCK_SIZE, end - first * BLOCK_SIZE)
      const rest = await loadBlock(last)
      const bytes = new Uint8Array(end - at)
      const head = start.subarray(at - first * BLOCK_SIZE)
      bytes.set(head)
      bytes.set(rest.subarray(0, bytes.length - head.length), head.length)
      return bytes
    },
  }
}

/**
 * Small enough for the page and the media controls to hold on to.
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @param {string} type
 * @returns {Promise<string | null>} a data URL, null for a picture that can't be read
 */
async function readCover(bytes, type) {
  try {
    const image = await createImageBitmap(new Blob([bytes], { type }))
    const scale = Math.min(1, COVER_SIZE / Math.max(image.width, image.height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
    const { bytesToBase64 } = await import('./sync-server-protocol')
    const content = await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer()
    return `data:image/jpeg;base64,${bytesToBase64(new Uint8Array(content))}`
  } catch (error) {
    console.warn('Could not read the cover of a file', /** @type {Error} */ (error).name)
    return null
  }
}

/**
 * @param {string} code
 * @param {string} locale
 * @returns {{ language: string, name: string | null }} `und` for anything but a language
 */
function readLanguage(code, locale) {
  try {
    const language = new Intl.Locale(code).toString()
    const name = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(language)
    if (name) return { language, name }
  } catch {
    // Not every file names a language correctly
  }
  return { language: 'und', name: null }
}

/**
 * @param {FileReader} reader
 * @param {string} locale
 * @returns {Promise<LocalFileDetails>}
 */
async function readMatroska(reader, locale) {
  const { openContainer, subtitleFile, subtitleFormat } = await import('mkvpeek/browser')
  const container = await openContainer({ size: async () => reader.size, read: (at, length) => reader.read(at, length), trip: 'local' })
  const { tracks, info } = container
  const captions = tracks.filter(track => track.type === 'subtitle' && container.readable(track) && TEXT_FORMATS.includes(subtitleFormat(track) ?? ''))
    .map(track => {
      const { language, name } = readLanguage(track.languageIetf ?? track.language, locale)
      return {
        // Reading all subtitles can take a while in a long film, so only the shown ones are read
        url: addLocalCaption(async () => {
          const frames = []
          for await (const frame of container.frames([track])) frames.push(frame)
          const file = subtitleFile(track, frames)
          if (!file) throw new Error('The subtitles have no text')
          return toWebVtt(`.${file.format}`, new TextDecoder().decode(file.bytes))
        }),
        label: [name, track.name].filter(Boolean).join(' – ') || track.language,
        language,
        mimeType: 'text/vtt',
        isEmbedded: true,
      }
    })
  const [chapters, cover] = await Promise.all([
    readMatroskaChapters(reader).catch(error => {
      console.warn('Could not read the chapters of a file', error.name)
      return []
    }),
    container.attachments().then(attachments => {
      const pictures = attachments.filter(({ at, size, mimeType }) => at !== null && size <= MAX_COVER_BYTES && mimeType?.startsWith('image/'))
      const picture = pictures.find(({ fileName }) => fileName?.toLowerCase().startsWith('cover.')) ?? pictures[0]
      return picture
        ? reader.read(/** @type {number} */ (picture.at), picture.size).then(bytes => readCover(bytes, /** @type {string} */ (picture.mimeType)))
        : null
    }).catch(() => null),
  ])
  return {
    title: info.title,
    artists: [],
    album: null,
    genres: [],
    cover,
    chapters,
    captions,
    hasAudio: tracks.some(({ type }) => type === 'audio'),
    hasVideo: tracks.some(({ type }) => type === 'video'),
    release: () => { container.close().catch(() => {}) },
  }
}

/**
 * @param {FileReader} reader
 * @param {string} type
 * @returns {Promise<LocalFileDetails>}
 */
async function readTags(reader, type) {
  const { getCover, parseBlob } = await import('music-metadata')
  // It only asks for parts of the file, and its size
  const blob = /** @type {Blob} */ (/** @type {unknown} */ ({
    size: reader.size,
    type,
    slice: (/** @type {number} */ start, /** @type {number} */ end) => ({
      arrayBuffer: async () => (await reader.read(start, end - start)).slice().buffer
    }),
  }))
  const metadata = await parseBlob(blob, { includeChapters: true })
  const { common, format } = metadata
  const picture = getCover(metadata)
  return {
    title: common.title ?? null,
    artists: common.artists ?? (common.artist ? [common.artist] : []),
    album: common.album ?? null,
    genres: common.genres ?? [],
    cover: picture ? await readCover(new Uint8Array(picture.data), picture.format) : null,
    chapters: (common.chapters ?? []).map(({ title, start, end, timeScale = 1 }) => ({
      title, start_time: start / timeScale, ...(end === undefined ? {} : { end_time: end / timeScale }),
    })),
    captions: [],
    hasAudio: format.hasAudio === true,
    hasVideo: format.hasVideo === true,
    release: () => {},
  }
}

/**
 * The subtitle files that belong to a media file.
 * @param {OpenLocalFile} file
 * @param {(id: string) => Promise<OpenLocalFile | null>} open
 * @param {string} locale
 * @returns {Caption[]}
 */
function readSubtitleFiles(file, open, locale) {
  return (file.subtitles ?? []).map(({ id, name }) => {
    const suffix = getSubtitleSuffix(file.name, name)
    const { language, name: languageName } = readLanguage(suffix?.split('.')[0] ?? '', locale)
    const rest = languageName === null ? suffix : suffix?.split('.').slice(1).join(' ')
    return {
      url: addLocalCaption(async () => {
        const subtitle = await open(id)
        if (!subtitle) throw new Error('The subtitle file is gone')
        try {
          const content = subtitle.blob ?? await fetch(subtitle.url)
          return toWebVtt(name, decodeLocalCaption(new Uint8Array(await content.arrayBuffer())))
        } finally {
          subtitle.release()
        }
      }),
      label: [languageName, rest].filter(Boolean).join(' – ') || name,
      language,
      mimeType: 'text/vtt',
    }
  })
}

/**
 * @param {OpenLocalFile} file
 * @param {(id: string) => Promise<OpenLocalFile | null>} open opens the subtitle files
 * @param {string} locale
 * @returns {Promise<LocalFileDetails>}
 */
export async function readLocalFileDetails(file, open, locale) {
  const reader = createReader(file)
  /** @type {LocalFileDetails | null} */
  let details = null
  try {
    const magic = await reader.read(0, MATROSKA_MAGIC.length)
    details = MATROSKA_MAGIC.every((byte, index) => magic[index] === byte)
      ? await readMatroska(reader, locale)
      : await readTags(reader, file.type ?? '')
  } catch (error) {
    // Many files that play have none of this, or in a way that nothing reads
    console.warn('Could not read the details of a file', /** @type {Error} */ (error).name)
  }
  const captions = [...readSubtitleFiles(file, open, locale), ...details?.captions ?? []]
  return {
    title: null,
    artists: [],
    album: null,
    genres: [],
    cover: null,
    chapters: [],
    hasAudio: false,
    hasVideo: false,
    ...details,
    captions,
    release() {
      for (const { url } of captions) removeLocalCaption(url)
      details?.release()
    },
  }
}
