// The buttons that the Android media notification and lock screen show next
// to previous, play or pause, and next, in the saved order. They take the
// places of previous and next when the video has neither, and Android shows
// as many of the rest as fit.

export const MEDIA_NOTIFICATION_BUTTON_DEFINITIONS = Object.freeze([
  { id: 'seekbackward', labelKey: 'Settings.Media Notification.Rewind', icon: ['fas', 'backward-fast'] },
  { id: 'seekforward', labelKey: 'Settings.Media Notification.Fast Forward', icon: ['fas', 'forward-fast'] },
  { id: 'previouschapter', labelKey: 'Settings.Media Notification.Previous Chapter', icon: ['fas', 'chapter-previous'] },
  { id: 'nextchapter', labelKey: 'Settings.Media Notification.Next Chapter', icon: ['fas', 'chapter-next'] },
  { id: 'loop', labelKey: 'Settings.Interface Customizer.Loop', icon: ['fas', 'retweet'] },
  { id: 'mark', labelKey: 'Settings.Media Notification.Add Marker', icon: ['fas', 'flag'] },
])

export const DEFAULT_MEDIA_NOTIFICATION_BUTTONS = Object.freeze(['seekbackward', 'seekforward', 'mark'])

// The media session actions behind each button. The player offers the loop
// action that matches whether the video loops.
const BUTTON_ACTIONS = Object.freeze({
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
 * Where Android 13 and later show the buttons: the places of previous and
 * next, which the first buttons take when the video has neither, and up to
 * two more after them.
 * @param {string[]} buttons the available buttons in their order
 * @param {boolean} previousAndNext whether the video has previous and next
 * @returns {{ previous: string | null, next: string | null, extras: string[] }}
 */
export function layoutMediaNotificationButtons(buttons, previousAndNext) {
  if (previousAndNext) return { previous: 'previous', next: 'next', extras: buttons.slice(0, 2) }
  const [previous = null, next = null, ...extras] = buttons
  return { previous, next, extras: extras.slice(0, 2) }
}
