import { computed, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { formatDateTime } from '../helpers/dateFormat.js'

/**
 * The "Watched on" label of a watched video's card, when the user shows watch dates.
 * Entries without a valid watch time, such as some legacy records, show none.
 * @param {import('vue').MaybeRefOrGetter<{ timeWatched?: number } | null | undefined>} watchedEntry
 *   the video's history entry, or nothing when it does not count as watched
 * @returns {import('vue').ComputedRef<string>}
 */
export function useWatchDate(watchedEntry) {
  const { t, locale } = useI18n()

  return computed(() => {
    if (!store.getters.getShowWatchDates) return ''
    const timeWatched = toValue(watchedEntry)?.timeWatched
    if (!Number.isFinite(timeWatched) || timeWatched <= 0) return ''

    const date = formatDateTime(
      timeWatched,
      locale.value,
      store.getters.getDateFormat,
      { year: 'numeric', month: 'numeric', day: 'numeric' },
      { hour: 'numeric', minute: '2-digit' },
      store.getters.getTimeFormat
    )
    return t('Video.Watched On', { date })
  })
}
