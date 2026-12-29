import { computed, ref } from 'vue'

import i18n from '../i18n/index'
import store from '../store/index'
import { defineSearchFields, filterBySearch } from '../helpers/localSearch'
import { translateProfileName } from '../helpers/profileSwitching'

// Shorter lists are quicker to scan than to search.
const MAX_PROFILES_WITHOUT_SEARCH = 10
const PROFILE_SEARCH_FIELDS = defineSearchFields([profile => translateProfileName(profile, i18n.global.t)])

/** Whether there are too many profiles to scan. */
export const areProfilesSearchable = () => store.getters.getProfileList.length > MAX_PROFILES_WITHOUT_SEARCH

/** The profiles whose displayed name matches. @param {string} query */
export const searchProfiles = query => filterBySearch(store.getters.getProfileList, query, PROFILE_SEARCH_FIELDS, { locale: i18n.global.locale.value })

/** Searches the profiles by their displayed name, once there are too many to scan. */
export function useProfileSearch() {
  const profileQuery = ref('')
  const profilesSearchable = computed(areProfilesSearchable)
  const visibleProfiles = computed(() => profilesSearchable.value
    ? searchProfiles(profileQuery.value)
    : store.getters.getProfileList)

  return { profileQuery, profilesSearchable, visibleProfiles }
}
