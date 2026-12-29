// @ts-check
import store from '../../renderer/store/index'
import { defaultUpdaterId } from '../../renderer/store/modules/settings'

/** The profile whose own settings an edit changes, or null for the shared ones. Each save reads it when it starts. */
export const settingsScope = () => store.getters.getProfileSettingsTarget

/**
 * Updaters resolve to false when the value could not be saved, which the store then keeps out.
 * @param {string} id
 * @param {any} value the new value, or for some settings a function that makes it from the saved one
 */
export async function saveSetting(id, value) {
  if (await store.dispatch(defaultUpdaterId(id), value) === false) throw new Error(`${id} could not be saved`)
}
