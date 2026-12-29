// @ts-check
import { iconName } from './video.js'

/** An action of the shared toolbar. @param {any} action */
export const toolbarAction = ({ label, icon, active, submenu }) => ({
  label,
  icon: iconName(icon),
  active: active === true,
  submenu: submenu?.map((/** @type {any} */ item) => ({ id: item.id, label: item.label, icon: iconName(item.icon) })),
})

/**
 * @param {any} action of the toolbar
 * @param {string} [choice] an entry of its submenu, which can have gone meanwhile
 */
export const runToolbarAction = (action, choice) => (choice === undefined ? action : action.submenu.find((/** @type {any} */ item) => item.id === choice))?.run()
