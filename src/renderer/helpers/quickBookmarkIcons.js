import { getCustomIconImageSource } from './customIcons.js'

/**
 * The outlined glyph of each icon, and the filled one for videos in the
 * playlist. Color alone can't show that, since some themes' favorite color is
 * close to their text color.
 * @type {Record<string, { outlined: [string, string], filled: [string, string] }>}
 */
const QUICK_BOOKMARK_GLYPHS = {
  bookmark: { outlined: ['far', 'bookmark'], filled: ['fas', 'bookmark'] },
  clock: { outlined: ['far', 'clock'], filled: ['fas', 'clock-filled'] },
  heart: { outlined: ['far', 'heart'], filled: ['fas', 'heart-filled'] },
  list: { outlined: ['far', 'list'], filled: ['fas', 'list-filled'] },
  play: { outlined: ['far', 'play-outline'], filled: ['fas', 'play-filled'] },
  film: { outlined: ['far', 'film'], filled: ['fas', 'film-filled'] },
}

export const QUICK_BOOKMARK_ICONS = Object.keys(QUICK_BOOKMARK_GLYPHS)

export function getQuickBookmarkIconValue(playlist) {
  const icon = playlist?.quickBookmarkIcon

  if (QUICK_BOOKMARK_ICONS.includes(icon)) return icon

  if (
    icon?.type === 'emoji' &&
    typeof icon.value === 'string' &&
    icon.value !== ''
  ) {
    return { type: 'emoji', value: icon.value }
  }

  const imageSource = getCustomIconImageSource(icon)
  if (imageSource) return { type: 'image', value: imageSource }

  return 'bookmark'
}

/**
 * The `FtIcon` icon of a quick bookmark icon value. Emoji and images have no
 * filled variant, so they get a check badge for videos in the playlist.
 * @param {ReturnType<typeof getQuickBookmarkIconValue>} value
 * @param {boolean} [saved]
 */
export function getQuickBookmarkGlyph(value, saved = false) {
  if (typeof value !== 'string') return saved ? { ...value, checked: true } : value

  const { outlined, filled } = QUICK_BOOKMARK_GLYPHS[value]
  return saved ? filled : outlined
}
