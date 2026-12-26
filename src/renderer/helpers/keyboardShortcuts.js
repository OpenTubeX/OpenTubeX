const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift'])
// Separates the steps of a key sequence, such as `g g`. The space key itself is `space`.
const SEQUENCE_SEPARATOR = ' '
const IMPLICIT_SHIFT_KEYS = new Set(['!', '"', '#', '$', '%', '&', "'", '(', ')', '*', '+', 'plus', ':', ';', '<', '>', '?', '@', '^', '_', '{', '|', '}'])

/**
 * @param {KeyboardEvent} event
 * @param {string} shortcut
 * @returns {boolean}
 */
export function matchesKeyboardShortcut(event, shortcut) {
  // Key sequences take more than one event, see matchKeyboardShortcutSequence().
  if (!shortcut || shortcut.includes(SEQUENCE_SEPARATOR)) {
    return false
  }

  const parts = shortcut.toLowerCase().split('+')
  const key = normalizeKeyboardKey(parts.pop() ?? '')
  const expectsCtrl = parts.includes('ctrl')
  const expectsPhysicalControl = parts.includes('control')
  const expectsCommand = parts.includes('cmd')
  const expectsAlt = parts.includes('alt') || parts.includes('option')
  const expectsShift = parts.includes('shift')
  const implicitShift = IMPLICIT_SHIFT_KEYS.has(key)
  let controlModifiersMatch = !event.ctrlKey && !event.metaKey

  if (expectsPhysicalControl) {
    controlModifiersMatch = event.ctrlKey && !event.metaKey
  } else if (expectsCtrl) {
    controlModifiersMatch = process.platform === 'darwin'
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey
  } else if (expectsCommand) {
    controlModifiersMatch = event.metaKey && !event.ctrlKey
  }

  if (
    !controlModifiersMatch ||
    event.altKey !== expectsAlt ||
    (!implicitShift && event.shiftKey !== expectsShift) ||
    (expectsShift && !event.shiftKey)
  ) {
    return false
  }

  const eventKey = normalizeKeyboardKey(event.key)
  const numericRange = /^(\d)(?:\.\.|-)(\d)$/.exec(key)
  if (numericRange) {
    return eventKey >= numericRange[1] && eventKey <= numericRange[2]
  }

  const physicalKey = event.code.startsWith('Key')
    ? event.code.slice(3).toLowerCase()
    : event.code.startsWith('Digit')
      ? event.code.slice(5)
      : ''

  return eventKey === key || physicalKey === key
}

/**
 * @param {string} shortcut
 * @returns {string[]} the steps of a key sequence, or the shortcut alone
 */
export function getKeyboardShortcutSteps(shortcut) {
  return shortcut ? shortcut.split(SEQUENCE_SEPARATOR) : []
}

/**
 * @param {string[]} steps
 * @returns {string}
 */
export function joinKeyboardShortcutSteps(steps) {
  return steps.join(SEQUENCE_SEPARATOR)
}

/**
 * Whether the events, the last one just pressed, complete the shortcut or
 * begin its key sequence.
 * @param {KeyboardEvent[]} events
 * @param {string} shortcut
 * @returns {'complete' | 'prefix' | null}
 */
export function matchKeyboardShortcutSequence(events, shortcut) {
  const steps = getKeyboardShortcutSteps(shortcut)
  if (events.length === 0 || events.length > steps.length ||
    !events.every((event, index) => matchesKeyboardShortcut(event, steps[index]))) {
    return null
  }
  return events.length === steps.length ? 'complete' : 'prefix'
}

/**
 * @param {KeyboardEvent} event
 * @returns {string | null}
 */
export function keyboardShortcutFromEvent(event) {
  if (MODIFIER_KEYS.has(event.key)) {
    return null
  }

  const key = normalizeKeyboardKey(event.key)
  const shortcut = []

  if (process.platform === 'darwin' && event.ctrlKey) {
    shortcut.push('control')
  } else if (process.platform === 'darwin' ? event.metaKey : event.ctrlKey) {
    shortcut.push('ctrl')
  } else if (event.metaKey) {
    shortcut.push('cmd')
  }
  if (event.altKey) {
    shortcut.push('alt')
  }
  if (event.shiftKey && !IMPLICIT_SHIFT_KEYS.has(key)) {
    shortcut.push('shift')
  }
  shortcut.push(key)

  return shortcut.join('+')
}

/**
 * @param {string} firstShortcut
 * @param {string} secondShortcut
 * @returns {boolean}
 */
export function keyboardShortcutsOverlap(firstShortcut, secondShortcut) {
  if (!firstShortcut || !secondShortcut) {
    return false
  }

  // A sequence that starts with the other shortcut would never get past it.
  const firstSteps = getKeyboardShortcutSteps(firstShortcut)
  const secondSteps = getKeyboardShortcutSteps(secondShortcut)
  if (firstSteps.length > 1 || secondSteps.length > 1) {
    return firstSteps.slice(0, secondSteps.length)
      .every((step, index) => keyboardShortcutsOverlap(step, secondSteps[index]))
  }

  const first = getShortcutDescriptor(firstShortcut)
  const second = getShortcutDescriptor(secondShortcut)

  if (first.modifiers !== second.modifiers) {
    return false
  }

  const firstRange = getNumericShortcutRange(first.key)
  const secondRange = getNumericShortcutRange(second.key)
  if (firstRange && secondRange) {
    return firstRange.start <= secondRange.end && secondRange.start <= firstRange.end
  }

  return first.key === second.key
}

/**
 * Compares complete bindings rather than any intersection between their keys.
 * @param {string} firstShortcut
 * @param {string} secondShortcut
 * @returns {boolean}
 */
export function keyboardShortcutsEqual(firstShortcut, secondShortcut) {
  if (!firstShortcut || !secondShortcut) return firstShortcut === secondShortcut
  const firstSteps = getKeyboardShortcutSteps(firstShortcut)
  const secondSteps = getKeyboardShortcutSteps(secondShortcut)
  if (firstSteps.length > 1 || secondSteps.length > 1) {
    return firstSteps.length === secondSteps.length &&
      firstSteps.every((step, index) => keyboardShortcutsEqual(step, secondSteps[index]))
  }
  const first = getShortcutDescriptor(firstShortcut)
  const second = getShortcutDescriptor(secondShortcut)
  if (first.modifiers !== second.modifiers) return false
  const firstRange = getNumericShortcutRange(first.key)
  const secondRange = getNumericShortcutRange(second.key)
  return firstRange && secondRange
    ? firstRange.start === secondRange.start && firstRange.end === secondRange.end
    : first.key === second.key
}

/**
 * @param {string} shortcut
 * @returns {{ key: string, modifiers: string }}
 */
function getShortcutDescriptor(shortcut) {
  const parts = shortcut.toLowerCase().split('+')
  const key = normalizeKeyboardKey(parts.pop() ?? '')
  const modifiers = new Set()

  for (const modifier of parts) {
    switch (modifier) {
      case 'ctrl':
        modifiers.add(process.platform === 'darwin' ? 'meta' : 'control')
        break
      case 'cmd':
        modifiers.add('meta')
        break
      case 'control':
        modifiers.add('control')
        break
      case 'alt':
      case 'option':
        modifiers.add('alt')
        break
      case 'shift':
        if (!IMPLICIT_SHIFT_KEYS.has(key)) {
          modifiers.add('shift')
        }
        break
    }
  }

  return {
    key,
    modifiers: [...modifiers].sort().join('+')
  }
}

/**
 * @param {string} key
 * @returns {{ start: string, end: string } | null}
 */
function getNumericShortcutRange(key) {
  const range = /^(\d)(?:\.\.|-)(\d)$/.exec(key)
  if (range) {
    return { start: range[1], end: range[2] }
  }
  if (/^\d$/.test(key)) {
    return { start: key, end: key }
  }
  return null
}

/**
 * @param {string} key
 * @returns {string}
 */
function normalizeKeyboardKey(key) {
  switch (key) {
    case ' ':
    case 'Spacebar':
      return 'space'
    case '+':
      return 'plus'
    default:
      return key.toLowerCase()
  }
}

/**
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
export function isTypingTarget(target) {
  return target instanceof HTMLElement && (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.isContentEditable
  )
}
