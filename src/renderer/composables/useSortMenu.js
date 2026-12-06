import { computed, toValue } from 'vue'

/**
 * The options of a sort menu behind an icon button, which phones show beside a
 * search instead of a sort select on its own row.
 *
 * @template {string} T
 * @param {import('vue').MaybeRefOrGetter<readonly T[]>} values
 * @param {import('vue').MaybeRefOrGetter<string[]>} names The label of each value
 * @param {import('vue').MaybeRefOrGetter<T>} current
 * @param {(value: T) => void} select
 */
export function useSortMenu(values, names, current, select) {
  /** For the icon button's dropdown */
  const options = computed(() => toValue(values).map((value, index) => ({
    label: toValue(names)[index],
    value,
    active: value === toValue(current)
  })))

  /** For the icon button's phone action sheet */
  const mobileActions = computed(() => options.value.map(({ label, value, active }) => ({
    label,
    icon: active ? ['fas', 'check'] : undefined,
    type: 'radio',
    checked: active,
    enabled: true,
    run: () => select(value)
  })))

  return { options, mobileActions }
}
