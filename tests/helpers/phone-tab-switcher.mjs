import { inert } from './load-module.mjs'
import { mountComponent } from './mount-component.mjs'

/**
 * Mounts the phone tab organizer without rendering it. `stand` can also
 * replace its state, such as `open`, and its elements, such as `dialogRef`.
 * @param {Record<string, any>} [stand]
 * @param {{ getters?: Record<string, any>, commit?: Function }} [store]
 */
export function mountPhoneTabSwitcher(stand, { getters, commit = () => {} } = {}) {
  return mountComponent('src/renderer/components/TabBar/CapacitorPhoneTabSwitcher.vue', {
    props: { enabled: true },
    stand: {
      document: { querySelector: () => ({}) },
      requestAnimationFrame: setImmediate,
      cancelAnimationFrame: clearImmediate,
      filterBySearch: tabs => tabs,
      CSS: { escape: value => value },
      store: {
        commit,
        getters: { getTabs: [], getClosedTabs: [], getActiveTabId: 'tab', getPresentedTabId: 'tab', getTabById: () => undefined, ...getters },
      },
      useCapacitorTabActions: () => inert,
      ...stand,
    },
    load: { shallow: true },
  })
}
