export const TOAST_POSITION_VALUES = [
  'bottom-left',
  'bottom-center',
  'bottom-right',
  'top-left',
  'top-center',
  'top-right'
]

/**
 * @param {string} position
 * @returns {'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right'}
 */
export function normalizeToastPosition(position) {
  return TOAST_POSITION_VALUES.includes(position) ? position : 'bottom-center'
}

export const TOAST_POSITION_ICONS = Object.freeze({
  'bottom-left': ['fas', 'arrow-down-left'],
  'bottom-center': ['fas', 'arrow-down'],
  'bottom-right': ['fas', 'arrow-down-right'],
  'top-left': ['fas', 'arrow-up-left'],
  'top-center': ['fas', 'arrow-up'],
  'top-right': ['fas', 'arrow-up-right'],
})
