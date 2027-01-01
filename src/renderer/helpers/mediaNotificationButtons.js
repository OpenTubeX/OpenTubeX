// The buttons that the Android media notification and lock screen show next
// to play or pause, in the saved order. Android shows as many of those that
// the video offers as fit.

export const MEDIA_NOTIFICATION_BUTTON_DEFINITIONS = Object.freeze([
  { id: 'previoustrack', labelKey: 'Video.Previous', icon: ['fas', 'backward-step'] },
  { id: 'nexttrack', labelKey: 'Video.Next', icon: ['fas', 'forward-step'] },
  { id: 'seekbackward', labelKey: 'Settings.Media Notification.Rewind', icon: ['fas', 'backward-fast'] },
  { id: 'seekforward', labelKey: 'Settings.Media Notification.Fast Forward', icon: ['fas', 'forward-fast'] },
  { id: 'previouschapter', labelKey: 'Settings.Media Notification.Previous Chapter', icon: ['fas', 'chapter-previous'] },
  { id: 'nextchapter', labelKey: 'Settings.Media Notification.Next Chapter', icon: ['fas', 'chapter-next'] },
  { id: 'loop', labelKey: 'Settings.Interface Customizer.Loop', icon: ['fas', 'retweet'] },
  { id: 'mark', labelKey: 'Settings.Media Notification.Add Marker', icon: ['fas', 'flag'] },
])

export const DEFAULT_MEDIA_NOTIFICATION_BUTTONS = Object.freeze(['previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'mark'])

// The media session actions behind each button. The player offers the loop
// action that matches whether the video loops.
const BUTTON_ACTIONS = Object.freeze({
  previoustrack: ['previoustrack'],
  nexttrack: ['nexttrack'],
  seekbackward: ['seekbackward'],
  seekforward: ['seekforward'],
  previouschapter: ['previouschapter'],
  nextchapter: ['nextchapter'],
  loop: ['enableloop', 'disableloop'],
  mark: ['mark'],
})

/** Removes unknown and duplicate entries. */
export function normalizeMediaNotificationButtons(value) {
  if (!Array.isArray(value)) return [...DEFAULT_MEDIA_NOTIFICATION_BUTTONS]
  return [...new Set(value.filter(id => typeof id === 'string' && Object.hasOwn(BUTTON_ACTIONS, id)))]
}

/**
 * The media session actions of the buttons, in their order, that the video offers.
 * @param {string[]} buttons
 * @param {Set<string>} actions the actions the video offers
 * @returns {string[]}
 */
export function getMediaNotificationActions(buttons, actions) {
  const result = []
  for (const id of buttons) {
    const action = BUTTON_ACTIONS[id]?.find(name => actions.has(name))
    if (action) result.push(action)
  }
  return result
}

/**
 * Where Android 13 and later show the buttons: on either side of the progress
 * bar, and after it, where two more fit. Next never takes the left side, and
 * previous never the right one.
 * @param {string[]} buttons the buttons that the video offers, in their order
 * @returns {{ left: string | null, right: string | null, extras: string[] }}
 */
export function layoutMediaNotificationButtons(buttons) {
  const [first = null, second = null, ...extras] = buttons
  return first === 'nexttrack' || second === 'previoustrack'
    ? { left: second, right: first, extras }
    : { left: first, right: second, extras }
}
