import { watchEffect } from 'vue'

import { getIconSvgTemplate } from '../../../icons/registerMappedIcons'
import { resolveIconifyId } from '../../../icons/resolveIconifyId'

/**
 * Draws an icon of the selected icon pack in an `<svg>`, such as Shaka's, and
 * follows changes of the pack and of the icon.
 * @param {SVGElement} svg
 * @param {() => string | string[]} getIcon
 * @returns {() => void} stops following
 */
export function drawMappedIcon(svg, getIcon) {
  return watchEffect(() => {
    const glyph = getIconSvgTemplate(resolveIconifyId(getIcon()))
    if (!glyph) return
    svg.setAttribute('viewBox', glyph.getAttribute('viewBox'))
    svg.replaceChildren(...glyph.cloneNode(true).childNodes)
  })
}
