/**
 * The modal sheet around an element, such as the notification center on
 * phones. It makes everything outside it inert, so menus for its content have
 * to render inside it.
 * @param {Element | null | undefined} element
 * @returns {HTMLDialogElement | null}
 */
export function getModalSheet(element) {
  return /** @type {HTMLDialogElement | null} */ (element?.closest('dialog:modal') ?? null)
}

/**
 * Closes a modal sheet for a command of one of its links. What the command
 * opens or reports, such as a page, a prompt or a toast, would stay behind it.
 * @param {HTMLDialogElement} sheet
 */
export function leaveModalSheet(sheet) {
  // FtMobileSheet listens for it.
  sheet.dispatchEvent(new Event('leave-sheet'))
}
