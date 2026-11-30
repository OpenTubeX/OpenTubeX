/**
 * A wrapped label's box keeps the full width it was allowed, leaving empty
 * space beside its longest line. In a settings switch grid, where columns
 * meet in the middle, that space would push the column away from the center,
 * so the box is narrowed to its longest line.
 * @param {HTMLElement} text with its maximum width cleared
 * @returns {string} the maximum width to set, empty when none is needed
 */
function measureFittedLabelWidth(text) {
  const names = text.querySelectorAll('.switch-label-name')
  const range = document.createRange()
  range.setStartBefore(names[0])
  range.setEndAfter(names[names.length - 1])
  const textRects = [...range.getClientRects()].filter(rect => rect.width > 0)
  const box = text.getBoundingClientRect()
  const style = getComputedStyle(text)
  // Client rects include transforms, such as the settings window's opening
  // morph from its button, while lines and the maximum width are in layout
  // pixels. Scaled down that far, two lines are less than a pixel apart. The
  // rounded offsetWidth would skew the scale enough to cut the width short.
  const layoutWidth = ['width', 'paddingInlineStart', 'paddingInlineEnd', 'borderInlineStartWidth', 'borderInlineEndWidth']
    .reduce((sum, property) => sum + Number.parseFloat(style[property]), 0)
  const scale = box.width / layoutWidth
  if (!(scale > 0)) return ''
  const lineCount = new Set(textRects.map(rect => Math.round((rect.top - box.top) / scale))).size
  if (lineCount < 2) return ''
  const icons = text.querySelector('.switch-label-icons').getBoundingClientRect()
  const rects = icons.width > 0 ? [...textRects, icons] : textRects
  const width = style.direction === 'rtl'
    ? box.right - Math.min(...rects.map(rect => rect.left))
    : Math.max(...rects.map(rect => rect.right)) - box.left
  return width < box.width - scale ? `${Math.ceil(width / scale)}px` : ''
}

/**
 * Labels waiting to be fitted together, across all switches, so that a
 * settings page with dozens of them measures its layout once instead of once
 * per switch.
 */
const pendingLabels = new Set()
const nextFrameLabels = new Set()
let nextFrame = 0

/**
 * Fits the label before the next paint.
 * @param {HTMLElement} text
 */
export function fitLabelToLines(text) {
  if (pendingLabels.size === 0) queueMicrotask(fitPendingLabels)
  pendingLabels.add(text)
}

/**
 * Fits the label in the next frame, such as after a resize observer reported
 * a change, since fitting resizes observed labels.
 * @param {HTMLElement} text
 */
export function fitLabelInNextFrame(text) {
  nextFrameLabels.add(text)
  nextFrame ||= requestAnimationFrame(() => {
    nextFrame = 0
    for (const label of nextFrameLabels) fitLabelToLines(label)
    nextFrameLabels.clear()
  })
}

/** @param {HTMLElement} text */
export function cancelLabelFit(text) {
  pendingLabels.delete(text)
  nextFrameLabels.delete(text)
}

function fitPendingLabels() {
  const texts = [...pendingLabels].filter(text => text.isConnected)
  pendingLabels.clear()
  for (const text of texts) text.style.maxInlineSize = ''
  const widths = texts.map(measureFittedLabelWidth)
  texts.forEach((text, index) => { text.style.maxInlineSize = widths[index] })
}
