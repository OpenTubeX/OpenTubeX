// @ts-check

/**
 * The streams the Watch page plays, as the fields it keeps them in. The
 * format the viewer picked (`activeFormat`) is not part of it.
 * @typedef {{
 *   manifestSrc: string | null,
 *   manifestMimeType: string,
 *   sabrData: object | null,
 *   legacyFormats: object[],
 *   streamingDataExpiryDate: Date | null,
 *   vrProjection: string | null,
 *   activePlaybackEngine: 'built-in' | 'yt-dlp',
 *   activePlaybackEngineVersion: string | null,
 * }} PlaybackSource
 */

/** @type {(keyof PlaybackSource)[]} */
const PLAYBACK_SOURCE_FIELDS = [
  'manifestSrc',
  'manifestMimeType',
  'sabrData',
  'legacyFormats',
  'streamingDataExpiryDate',
  'vrProjection',
  'activePlaybackEngine',
  'activePlaybackEngineVersion',
]

/**
 * @param {Partial<PlaybackSource>} vm the Watch page
 * @returns {PlaybackSource}
 */
export function snapshotSource(vm) {
  return /** @type {PlaybackSource} */ (Object.fromEntries(PLAYBACK_SOURCE_FIELDS.map(field => [field, vm[field]])))
}

/**
 * Makes a source the current one. Only the fields it has change, so a path
 * that replaces part of the streams, such as a refreshed manifest, leaves the
 * rest of them, and any other properties the object has are ignored.
 * @param {Partial<PlaybackSource>} vm the Watch page
 * @param {Partial<PlaybackSource>} source
 */
export function applySource(vm, source) {
  const fields = /** @type {Record<string, unknown>} */ (vm)
  for (const field of PLAYBACK_SOURCE_FIELDS) {
    if (Object.hasOwn(source, field)) fields[field] = source[field]
  }
}

/**
 * Whether a saved source still has streams to play that have not expired.
 * @param {Pick<PlaybackSource, 'manifestSrc' | 'legacyFormats' | 'streamingDataExpiryDate'> | null} source
 * @param {Date} [now]
 */
export function isSourceUsable(source, now = new Date()) {
  return source !== null &&
    (source.manifestSrc !== null || source.legacyFormats.length > 0) &&
    !(source.streamingDataExpiryDate !== null && now > source.streamingDataExpiryDate)
}
