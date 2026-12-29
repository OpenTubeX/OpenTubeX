<template>
  <div
    ref="rootRef"
    class="profileSettingsContent"
    :class="{ subscriptionsOpen: openSettingsProfile && !isNewProfileOpen && activeTab === 'subscriptions' }"
  >
    <FtCard
      v-if="!isNewProfileOpen"
      class="card"
    >
      <h2>{{ $t("Profile.Profile Manager") }}</h2>
      <FtInput
        v-if="profilesSearchable"
        class="profileSearch"
        input-type="search"
        :label="$t('Profile.Search Profiles')"
        :icon="['fas', 'magnifying-glass']"
        :placeholder="$t('Form Inputs.Search Text Hint')"
        :show-action-button="false"
        :value="profileQuery"
        :maxlength="255"
        @input="profileQuery = $event"
      />
      <p
        v-if="visibleProfiles.length === 0"
        class="noProfileMatches"
        role="status"
      >
        {{ $t('No matches') }}
      </p>
      <FtFlexBox
        class="profileList"
      >
        <FtProfileBubble
          v-for="profile in visibleProfiles"
          :key="profile._id"
          :is-main-profile="profile._id === MAIN_PROFILE_ID"
          :is-separate="profile.separate === true"
          :has-own-settings="store.getters.getProfileOwnSettings(profile._id) !== null"
          :profile-name="profile.name"
          :background-color="profile.bgColor"
          :text-color="profile.textColor"
          :icon="profile.icon"
          :class="{ openedProfile: openSettingsProfile?._id === profile._id }"
          @click="openSettingsForProfileWithId(profile._id)"
        />
        <button
          type="button"
          class="createProfileOption"
          @click="openSettingsForNewProfile"
        >
          <FtIcon
            class="createProfileIcon"
            :icon="['fas', 'user-plus']"
          />
          <span class="createProfileLabel">{{ $t('Profile.Create New Profile') }}</span>
        </button>
      </FtFlexBox>
    </FtCard>
    <h2
      v-else
      class="createProfileHeading"
    >
      <FtIcon
        :icon="['fas', 'user-plus']"
      />
      {{ $t('Profile.Create New Profile') }}
    </h2>
    <div
      v-if="openSettingsProfile"
      :key="openSettingsProfileId"
      class="profilePanels"
    >
      <FtTabs
        v-if="!isNewProfileOpen"
        class="profileTabs"
        variant="segmented"
        :aria-label="$t('Profile.Profile Settings')"
      >
        <button
          v-for="tab in ['customization', 'subscriptions']"
          :id="`${tabsId}-${tab}`"
          :key="tab"
          type="button"
          class="profileTab"
          role="tab"
          :aria-controls="`${tabsId}-${tab}-panel`"
          :aria-selected="activeTab === tab"
          :tabindex="activeTab === tab ? 0 : -1"
          @click="activateTab(tab)"
          @keydown.left.right.home.end="selectAdjacentTab"
        >
          <FtIcon
            :icon="['fas', tab === 'customization' ? 'palette' : 'users']"
          />
          {{ tab === 'customization' ? $t('Profile.Customization') : $t('Profile.Manage Profile Subscriptions') }}
        </button>
      </FtTabs>
      <div
        v-show="isNewProfileOpen || activeTab === 'customization'"
        :id="`${tabsId}-customization-panel`"
        :role="isNewProfileOpen ? undefined : 'tabpanel'"
        :aria-labelledby="isNewProfileOpen ? undefined : `${tabsId}-customization`"
      >
        <FtProfileEdit
          :profile="openSettingsProfile"
          :is-active="isNewProfileOpen || activeTab === 'customization'"
          :is-new="isNewProfileOpen"
          :is-main-profile="isMainProfile"
          @new-profile-created="closeProfileCreation"
          @cancel-creation="closeProfileCreation"
          @profile-deleted="handleProfileDeleted"
        />
      </div>
      <div
        v-if="!isNewProfileOpen"
        v-show="activeTab === 'subscriptions'"
        :id="`${tabsId}-subscriptions-panel`"
        class="subscriptionsPanel"
        role="tabpanel"
        :aria-labelledby="`${tabsId}-subscriptions`"
      >
        <!-- Mounted on first open, as large subscription lists slow down opening a profile -->
        <template v-if="subscriptionsTabOpened">
          <div class="subscriptionSearch">
            <FtInput
              input-type="search"
              :label="$t('Channels.Search bar placeholder')"
              :icon="['fas', 'magnifying-glass']"
              :placeholder="$t('Form Inputs.Search Text Hint')"
              :show-action-button="false"
              :value="subscriptionQuery"
              :maxlength="255"
              @input="subscriptionQuery = $event"
            />
          </div>
          <FtProfileChannelList
            class="channelList"
            :profile="openSettingsProfile"
            :is-main-profile="isMainProfile"
            :query="subscriptionQuery"
          />
          <FtProfileFilterChannelsList
            v-if="!isMainProfile && openSettingsProfile.separate !== true"
            class="channelList"
            :profile="openSettingsProfile"
            :query="subscriptionQuery"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'

import FtCard from '../../components/ft-card/ft-card.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtProfileBubble from '../../components/FtProfileBubble/FtProfileBubble.vue'
import FtProfileEdit from '../../components/FtProfileEdit/FtProfileEdit.vue'
import FtProfileChannelList from '../../components/FtProfileChannelList/FtProfileChannelList.vue'
import FtProfileFilterChannelsList from '../../components/FtProfileFilterChannelsList/FtProfileFilterChannelsList.vue'

import store from '../../store/index'
import { useProfileSearch } from '../../composables/useProfileSearch'

import { MAIN_PROFILE_ID, THEME_BG_COLOR, THEME_TEXT_COLOR } from '../../../constants'
import { DEFAULT_PROFILE_ICON } from '../../helpers/profileIcons'
import { restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { selectAdjacentTab } from '../../helpers/tabKeys'

/**
 * @typedef {object} Profile
 * @property {string} _id
 * @property {string} name
 * @property {string} bgColor
 * @property {string} textColor
 * @property {{type: 'icon'|'emoji'|'image', value: string}|{type: 'initial'}|null|undefined} icon
 * @property {object[]} subscriptions
 * @property {string} subscriptions[].id
 * @property {string|undefined} subscriptions[].name
 * @property {string|undefined} subscriptions[].thumbnail
 */

const isNewProfileOpen = ref(false)
const activeTab = ref('customization')
const subscriptionsTabOpened = ref(false)
const subscriptionQuery = ref('')
const { profileQuery, profilesSearchable, visibleProfiles } = useProfileSearch()
const rootRef = useTemplateRef('rootRef')
const tabsId = useId()

/** @type {import('vue').Ref<string>} */
const openSettingsProfileId = ref('')

/** @type {import('vue').ShallowRef<Profile|null>} */
const openSettingsProfile = shallowRef(null)

/** @type {import('vue').ComputedRef<Profile[]>} */
const profileList = computed(() => {
  return store.getters.getProfileList
})

watch(profileList, () => {
  // A new profile's form has no saved profile to follow, and stays open until
  // the profile is created.
  if (isNewProfileOpen.value) return
  openSettingsProfile.value = getProfileById(openSettingsProfileId.value)
}, { deep: 1 })

const isMainProfile = computed(() => {
  return MAIN_PROFILE_ID === openSettingsProfileId.value
})

function openSettingsForNewProfile() {
  // The list has to show the new profile once it is created.
  profileQuery.value = ''
  isNewProfileOpen.value = true

  openSettingsProfile.value = {
    name: '',
    bgColor: THEME_BG_COLOR,
    textColor: THEME_TEXT_COLOR,
    icon: { ...DEFAULT_PROFILE_ICON },
    subscriptions: []
  }

  openSettingsProfileId.value = ''
}

/**
 * @param {string} profileId
 */
function openSettingsForProfileWithId(profileId) {
  if (profileId === openSettingsProfileId.value) {
    return
  }

  isNewProfileOpen.value = false
  activeTab.value = 'customization'
  subscriptionsTabOpened.value = false
  subscriptionQuery.value = ''
  openSettingsProfileId.value = profileId
  openSettingsProfile.value = getProfileById(profileId)
}

async function activateTab(tab) {
  if (activeTab.value === tab) return
  activeTab.value = tab
  if (tab === 'subscriptions') subscriptionsTabOpened.value = true
  await nextTick()

  const scrollViewport = rootRef.value?.closest('.settingsSubpageScroll')
  if (scrollViewport) restoreOverlayScrollTop(scrollViewport, 0)
}

/**
 * @param {string | null} profileId
 */
function getProfileById(profileId) {
  if (!profileId) {
    return null
  }

  return store.getters.profileById(profileId)
}

function closeProfileCreation() {
  isNewProfileOpen.value = false
  openSettingsProfile.value = null
  openSettingsProfileId.value = ''
}

function handleProfileDeleted() {
  openSettingsProfile.value = null
  openSettingsProfileId.value = ''
}
</script>

<style scoped src="./ProfileSettings.css" />
