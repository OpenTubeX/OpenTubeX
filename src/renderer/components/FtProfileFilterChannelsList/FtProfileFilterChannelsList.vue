<template>
  <div>
    <FtCard class="card">
      <h2>
        {{ $t("Profile.Other Channels") }}
      </h2>
      <FtFlexBox>
        <FtSelect
          :placeholder="$t('Profile.Profile Filter')"
          :value="activeFilter"
          :select-names="filterNames"
          :select-values="filterValues"
          :icon="['fas', 'filter']"
          @change="handleProfileFilterChange"
        />
      </FtFlexBox>
      <p
        v-if="showUnsubscribeButton"
        class="selected"
      >
        {{ selectedText }}
      </p>
      <p
        v-if="visibleChannels.length === 0 && channels.length > 0"
        class="noResults"
      >
        {{ $t('Settings.Channel Settings.No Matching Channels') }}
      </p>
      <p
        v-else-if="channels.length === 0 && activeFilter === NOT_IN_ANY_PROFILE"
        class="noResults"
      >
        {{ $t('Profile.Every Channel Is In A Profile') }}
      </p>
      <div
        ref="channelScroller"
        v-overlay-scrollbars
        class="channelScroller"
      >
        <FtFlexBox ref="channelGrid">
          <FtChannelBubble
            v-for="channel in displayedChannels"
            :key="channel.id"
            :channel-id="channel.id"
            :channel-name="channel.name"
            :channel-thumbnail="channel.thumbnail"
            :selectable="showUnsubscribeButton"
            :selected="selected.has(channel.id)"
            @change="handleChannelToggle(channel.id)"
          />
        </FtFlexBox>
        <!-- Mounting every subscription at once takes seconds on slower devices -->
        <FtAutoLoadNextPageWrapper
          v-if="hasMoreChannels"
          :key="channelPage"
          @load-next-page="channelPage++"
        >
          <FtFlexBox>
            <FtButton
              :label="$t('Channels.Load More Channels')"
              :icon="['fas', 'arrow-down']"
              @click="loadMoreChannels"
            />
          </FtFlexBox>
        </FtAutoLoadNextPageWrapper>
      </div>
      <FtFlexBox
        v-if="showUnsubscribeButton"
      >
        <FtButton
          :label="$t('Profile.Select All')"
          :icon="['fas', 'check']"
          @click="selectAll"
        />
        <FtButton
          :label="$t('Profile.Select None')"
          :icon="['fas', 'xmark']"
          @click="selectNone"
        />
        <FtButton
          :label="$t('Profile.Add Selected To Profile')"
          :icon="['fas', 'user-plus']"
          text-color="var(--text-with-main-color)"
          background-color="var(--primary-color)"
          @click="addChannelsToProfile"
        />
      </FtFlexBox>
    </FtCard>
  </div>
</template>

<script setup>
import { computed, reactive, ref, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtCard from '../ft-card/ft-card.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtChannelBubble from '../FtChannelBubble/FtChannelBubble.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'

import store from '../../store/index'

import { useListPagination } from '../../composables/useListPagination'
import { deepCopy, showToast } from '../../helpers/utils'
import { CHANNEL_SEARCH_FIELDS, filterBySearch } from '../../helpers/localSearch'
import { translateProfileName } from '../../helpers/profileSwitching'
import { youtubeImageUrlToInvidious } from '../../helpers/api/invidious'
import { MAIN_PROFILE_ID } from '../../../constants'

/**
 * @typedef {object} Profile
 * @property {string} _id
 * @property {string} name
 * @property {string} bgColor
 * @property {string} textColor
 * @property {object[]} subscriptions
 * @property {string} subscriptions[].id
 * @property {string|undefined} subscriptions[].name
 * @property {string|undefined} subscriptions[].thumbnail
 */

/** Filter value for the channels that only All Channels has */
const NOT_IN_ANY_PROFILE = 'notInAnyProfile'

const { locale, t } = useI18n()

const props = defineProps({
  profile: {
    type: Object,
    required: true
  },
  query: {
    type: String,
    default: ''
  }
})

/**
 * The profiles that share their channels. A separate profile's channels stay
 * its own, so they can't be added to the others.
 * @type {import('vue').ComputedRef<Profile[]>}
 */
const sharedProfiles = computed(() => store.getters.getProfileList.filter(profile => profile.separate !== true))

const filterOptions = computed(() => {
  const options = sharedProfiles.value
    .filter(profile => profile._id !== props.profile._id)
    .map(profile => ({ value: profile._id, name: translateProfileName(profile, t) }))
  // After All Channels, which is always the first profile
  options.splice(1, 0, { value: NOT_IN_ANY_PROFILE, name: t('Profile.Not In Any Profile') })
  return options
})
const filterValues = computed(() => filterOptions.value.map(option => option.value))
const filterNames = computed(() => filterOptions.value.map(option => option.name))

const selectedFilter = ref(MAIN_PROFILE_ID)
/** The selected profile can be deleted in another window or by sync */
const activeFilter = computed(() => filterValues.value.includes(selectedFilter.value) ? selectedFilter.value : MAIN_PROFILE_ID)

/** The profile whose channels the list shows, and from which they are added */
const sourceProfile = computed(() => {
  const id = activeFilter.value === NOT_IN_ANY_PROFILE ? MAIN_PROFILE_ID : activeFilter.value
  return sharedProfiles.value.find(profile => profile._id === id)
})

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => {
  return store.getters.getCurrentInvidiousInstanceUrl
})

const intlCollator = computed(() => {
  return new Intl.Collator([locale.value, 'en'], { sensitivity: 'base' })
})

/** @type {import('vue').ComputedRef<boolean>} */
const showUnsubscribeButton = computed(() => {
  return !store.getters.getHideUnsubscribeButton
})

/** @type {import('vue').ComputedRef<Profile['subscriptions']>} */
const channels = computed(() => {
  const excludingProfiles = activeFilter.value === NOT_IN_ANY_PROFILE
    ? sharedProfiles.value.filter(profile => profile._id !== MAIN_PROFILE_ID)
    : [props.profile]
  const excludedIds = new Set(excludingProfiles.flatMap(profile => toRaw(profile.subscriptions).map(channel => channel.id)))

  // Only the thumbnails are rewritten, so copying each channel is enough.
  const channels_ = toRaw(sourceProfile.value.subscriptions).filter(channel => !excludedIds.has(channel.id)).map(channel => ({ ...channel }))

  const collator = intlCollator.value

  channels_.sort((a, b) => collator.compare(a.name, b.name))

  if (backendPreference.value === 'invidious') {
    const instanceUrl = currentInvidiousInstanceUrl.value

    channels_.forEach((channel) => {
      channel.thumbnail = youtubeImageUrlToInvidious(channel.thumbnail, instanceUrl)
    })
  }

  return channels_
})

const visibleChannels = computed(() => filterBySearch(channels.value, props.query, CHANNEL_SEARCH_FIELDS, { locale: locale.value }))

const channelGrid = useTemplateRef('channelGrid')
const { page: channelPage, displayedItems: displayedChannels, hasMore: hasMoreChannels, loadMore: loadMoreChannels } = useListPagination(visibleChannels, {
  pageSize: 100,
  resetOn: [activeFilter, () => props.query],
  scrollTarget: useTemplateRef('channelScroller'),
  focusItem: index => channelGrid.value?.$el.querySelectorAll('.bubblePadding')[index]?.focus()
})

/** @type {import('vue').Reactive<Set<string>>} */
const selected = reactive(new Set())

watch(channels, () => {
  // Feed refreshes update channel names and thumbnails, so only drop channels that are gone
  const channelIds = new Set(channels.value.map(channel => channel.id))
  selected.forEach(channelId => {
    if (!channelIds.has(channelId)) selected.delete(channelId)
  })
})

const selectedText = computed(() => {
  return t('Profile.{number} selected', { number: selected.size })
})

// Selections outside the search results stay, so channels can be gathered across searches
function selectAll() {
  visibleChannels.value.forEach(channel => {
    return selected.add(channel.id)
  })
}

function selectNone() {
  selected.clear()
}

/**
 * @param {string} channelId
 */
function handleChannelToggle(channelId) {
  if (selected.has(channelId)) {
    selected.delete(channelId)
  } else {
    selected.add(channelId)
  }
}

/**
 * @param {string} filter
 */
function handleProfileFilterChange(filter) {
  selectNone()
  selectedFilter.value = filter
}

async function addChannelsToProfile() {
  if (selected.size === 0) {
    showToast({ message: t('Profile.No channel(s) have been selected'), icon: ['fas', 'circle-exclamation'] })
  } else {
    const subscriptions = sourceProfile.value.subscriptions.filter((channel) => selected.has(channel.id))

    // Adds only the selected channels, in one write, so channels changed elsewhere stay
    if (!await store.dispatch('mergeImportedProfile', { _id: props.profile._id, subscriptions: deepCopy(subscriptions) })) {
      showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
      return
    }
    showToast({ message: t('Profile.Profile has been updated'), icon: ['fas', 'user-check'] })
    // Channels selected while it saved stay
    subscriptions.forEach(channel => selected.delete(channel.id))
  }
}
</script>

<style scoped src="./FtProfileFilterChannelsList.css" />
<style scoped src="../profileChannelScroller.css" />
