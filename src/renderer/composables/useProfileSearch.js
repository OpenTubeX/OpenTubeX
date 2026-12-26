import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { defineSearchFields, filterBySearch } from '../helpers/localSearch'
import { translateProfileName } from '../helpers/profileSwitching'

// Shorter lists are quicker to scan than to search.
const MAX_PROFILES_WITHOUT_SEARCH = 10

/** Searches the profiles by their displayed name, once there are too many to scan. */
export function useProfileSearch() {
  const { locale, t } = useI18n()
  const fields = defineSearchFields([profile => translateProfileName(profile, t)])

  const profileQuery = ref('')
  const profilesSearchable = computed(() => store.getters.getProfileList.length > MAX_PROFILES_WITHOUT_SEARCH)
  const visibleProfiles = computed(() => profilesSearchable.value
    ? filterBySearch(store.getters.getProfileList, profileQuery.value, fields, { locale: locale.value })
    : store.getters.getProfileList)

  return { profileQuery, profilesSearchable, visibleProfiles }
}
