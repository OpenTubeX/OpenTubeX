/** @type {import('vue').InjectionKey<import('vue').ComputedRef<string | null>>} */
export const SETTINGS_ROW_DESCRIPTION_ID = Symbol('settingsRowDescriptionId')

/**
 * A switch in the row registers its performance impact key, or `null` when it
 * goes away, so the row ends with the switch and shows its badge beside the
 * row's title.
 * @type {import('vue').InjectionKey<(performanceImpactKey: string | null) => void>}
 */
export const SETTINGS_ROW_SWITCH = Symbol('settingsRowSwitch')
