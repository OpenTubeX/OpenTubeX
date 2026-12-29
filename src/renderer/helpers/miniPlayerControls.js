// The mini players show their playback buttons in one row, in the saved order.
// The title, the volume and the seek bar have a fixed place, so they are switches instead.

export const MINI_PLAYER_BUTTON_DEFINITIONS = Object.freeze([
  { id: 'previous', labelKey: 'Video.Previous', icon: ['fas', 'backward-step'] },
  { id: 'rewind', labelKey: 'Video.Player.Scroll Mini Player.Rewind 10 seconds', icon: ['fas', 'rewind-10'] },
  { id: 'playPause', labelKey: 'Settings.Mini Player Controls.Play and Pause', icon: ['fas', 'play'], required: true },
  { id: 'forward', labelKey: 'Video.Player.Scroll Mini Player.Forward 10 seconds', icon: ['fas', 'forward-10'] },
  { id: 'next', labelKey: 'Video.Next', icon: ['fas', 'forward-step'] },
])

// Listed while it is on, so that lists saved before it existed keep seeking.
const LOCK_SEEK_BAR = Object.freeze({ id: 'lockSeekBar', labelKey: 'Settings.Mini Player Controls.Lock Seek Bar' })

export const MINI_PLAYER_SWITCH_DEFINITIONS = Object.freeze({
  floating: Object.freeze([
    { id: 'title', labelKey: 'Settings.Mini Player Controls.Video Title' },
    { id: 'volume', labelKey: 'Settings.Channel Settings.Volume' },
    LOCK_SEEK_BAR,
  ]),
  phone: Object.freeze([
    { id: 'title', labelKey: 'Settings.Mini Player Controls.Title and Channel' },
    LOCK_SEEK_BAR,
  ]),
})

export const DEFAULT_FLOATING_MINI_PLAYER_CONTROLS = Object.freeze(['volume', 'previous', 'playPause', 'next'])
export const DEFAULT_PHONE_MINI_PLAYER_CONTROLS = Object.freeze(['title', 'previous', 'rewind', 'playPause', 'forward', 'next'])
// What the Compact mobile mini player switch, which this list replaced, showed without expanding the bar.
export const COMPACT_PHONE_MINI_PLAYER_CONTROLS = Object.freeze(['title', 'playPause'])

const BUTTON_IDS = new Set(MINI_PLAYER_BUTTON_DEFINITIONS.map(({ id }) => id))

function normalize(value, defaults, switchIds) {
  if (!Array.isArray(value)) return [...defaults]
  const ids = [...new Set(value.filter(id => BUTTON_IDS.has(id) || switchIds.has(id)))]
  return ids.includes('playPause') ? ids : [...ids, 'playPause']
}

const FLOATING_SWITCH_IDS = new Set(MINI_PLAYER_SWITCH_DEFINITIONS.floating.map(({ id }) => id))
const PHONE_SWITCH_IDS = new Set(MINI_PLAYER_SWITCH_DEFINITIONS.phone.map(({ id }) => id))

/** Removes unknown and duplicate entries and keeps the play/pause button. */
export function normalizeFloatingMiniPlayerControls(value) {
  return normalize(value, DEFAULT_FLOATING_MINI_PLAYER_CONTROLS, FLOATING_SWITCH_IDS)
}

/** Removes unknown and duplicate entries and keeps the play/pause button. */
export function normalizePhoneMiniPlayerControls(value) {
  return normalize(value, DEFAULT_PHONE_MINI_PLAYER_CONTROLS, PHONE_SWITCH_IDS)
}

/**
 * The playback buttons of a list, in their order.
 * @param {string[]} controls
 */
export function getMiniPlayerButtons(controls) {
  return controls.filter(id => BUTTON_IDS.has(id))
}

/**
 * Whether the phone bar fits its buttons in one row: beside the title when
 * there are few, and always without the title, which leaves them its space.
 * @param {string[]} controls
 */
export function phoneMiniPlayerFitsOneRow(controls) {
  return !controls.includes('title') || getMiniPlayerButtons(controls).length <= 2
}
