import { drawMappedIcon } from './mappedIcon'

/** The thumb icons of the app's switches (`FtToggleSwitch`) */
const THUMB_ICONS = { 'ft-menu-switch-on-icon': 'check', 'ft-menu-switch-off-icon': 'minus' }

/**
 * Adds the switch that the player menu's list shows for a toggle, after its
 * label. It follows the state the button reports through `aria-checked` or
 * `ft-active`, and the tiles and the control bar hide it.
 *
 * The button carries `ft-menu-switch-shown` while the switch shows, so the
 * menu can hide the On and Off text without a `:has()`, which would restyle
 * every entry's label whenever any entry changes.
 * @param {HTMLElement} button
 * @returns {{ element: HTMLElement, setShown: (shown: boolean) => void, release: () => void }}
 */
export function appendMenuSwitch(button) {
  const element = document.createElement('span')
  element.classList.add('ft-menu-switch')
  element.ariaHidden = 'true'

  const thumb = document.createElement('span')
  thumb.classList.add('ft-menu-switch-thumb')
  element.appendChild(thumb)
  const stopIcons = Object.entries(THUMB_ICONS).map(([className, icon]) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.classList.add(className)
    thumb.appendChild(svg)
    return drawMappedIcon(svg, () => icon)
  })

  button.appendChild(element)
  button.classList.add('ft-menu-switch-shown')
  return {
    element,
    setShown: shown => {
      element.hidden = !shown
      button.classList.toggle('ft-menu-switch-shown', shown)
    },
    release: () => stopIcons.forEach(stop => stop()),
  }
}
