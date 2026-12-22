import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { routeLocationKey } from 'vue-router'

import store from '../store/index'
import { resolvePageListType, VIEW_TYPE_VALUES } from '../../pageListTypes'
import { VIEW_TYPE_SETTINGS } from './useThumbnailSizeSlider'

export const VIEW_TYPE_ICONS = Object.freeze({ grid: ['fas', 'border-all'], fullWidth: ['fas', 'grip-lines'], list: ['fas', 'list'] })
/** The option icons of the view type selects, for the values in `VIEW_TYPE_VALUES`. */
export const VIEW_TYPE_OPTION_ICONS = Object.freeze(VIEW_TYPE_VALUES.map(value => VIEW_TYPE_ICONS[value]))
/** The option icons of a page's own view type select, which first offers to follow the global one. */
export const PAGE_VIEW_TYPE_OPTION_ICONS = Object.freeze([['fas', 'link'], ...VIEW_TYPE_OPTION_ICONS])

/**
 * The video view type of the page that the component shows on, which pages
 * with their own view type set replace the global one with.
 * @returns {import('vue').ComputedRef<'grid' | 'fullWidth' | 'list'>}
 */
export function useListType() {
  // Each tab page provides its own route; elsewhere this is the app's route.
  const route = inject(routeLocationKey, null)
  // The TV layout's remote moves between whole items, which the grid shows side by side.
  return computed(() => store.state.settings.tvLayout ? 'grid' : resolvePageListType(store.state.settings, route?.path))
}

/**
 * The view type of the lists that a thumbnail size setting sizes, on the page
 * that the component shows on.
 * @param {string} settingKey
 * @returns {import('vue').ComputedRef<'grid' | 'fullWidth' | 'list'>}
 */
export function useViewType(settingKey) {
  return VIEW_TYPE_SETTINGS[settingKey] === 'listType'
    ? useListType()
    : computed(() => store.state.settings[VIEW_TYPE_SETTINGS[settingKey]])
}

/**
 * The option names of the view type selects: `viewTypeNames` for the values
 * in `VIEW_TYPE_VALUES`, and `pageViewTypeNames` for a page's own view type,
 * which also offers to follow the global one.
 */
export function useViewTypeNames() {
  const { t } = useI18n()
  const viewTypeNames = computed(() => [
    t('Settings.General Settings.Video View Type.Grid'),
    t('Settings.General Settings.Video View Type.Full Width'),
    t('Settings.General Settings.Video View Type.List')
  ])
  const pageViewTypeNames = computed(() => {
    const names = viewTypeNames.value
    const global = names[VIEW_TYPE_VALUES.indexOf(store.state.settings.listType)] ?? names[0]
    return [t('Settings.General Settings.Video View Type.Global Setting', { viewType: global }), ...names]
  })
  return { viewTypeNames, pageViewTypeNames }
}
