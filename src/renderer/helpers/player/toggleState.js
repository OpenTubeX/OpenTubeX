// @ts-check

/**
 * Sets the state of a toggle button of the player. Shaka turns the buttons of
 * its menus into menu items, which report it through `aria-checked` instead.
 * @param {HTMLElement} button
 * @param {boolean | null} pressed `null` for a button that is no toggle at the moment
 */
export function setPressed(button, pressed) {
  const state = pressed === null ? null : String(pressed)
  if (!button.role?.startsWith('menuitem')) {
    button.ariaPressed = state
    return
  }
  button.role = pressed === null ? 'menuitem' : 'menuitemcheckbox'
  button.ariaChecked = state
}
