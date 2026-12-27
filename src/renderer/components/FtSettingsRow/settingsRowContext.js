import { inject, onBeforeUnmount, watchEffect } from 'vue'

/** @type {import('vue').InjectionKey<import('vue').ComputedRef<string | null>>} */
export const SETTINGS_ROW_DESCRIPTION_ID = Symbol('settingsRowDescriptionId')

/**
 * @typedef {object} SettingsRowControl
 * @property {string} settingKey the setting whose badges the row shows beside its title
 * @property {boolean} [isSwitch] ends the row with the control, which clicks on the row toggle
 */

/**
 * The control in the row registers itself, or `null` when it goes away.
 * @type {import('vue').InjectionKey<(control: SettingsRowControl | null) => void>}
 */
export const SETTINGS_ROW_CONTROL = Symbol('settingsRowControl')

/**
 * Registers a control with the settings row around it.
 * @param {() => SettingsRowControl | null} getControl `null` while the control shows its own label and badges
 * @returns {boolean} whether the control is in a row
 */
export function useSettingsRowControl(getControl) {
  const register = inject(SETTINGS_ROW_CONTROL, null)
  if (!register) return false
  watchEffect(() => {
    const control = getControl()
    if (control) register(control)
  })
  onBeforeUnmount(() => { if (getControl()) register(null) })
  return true
}
