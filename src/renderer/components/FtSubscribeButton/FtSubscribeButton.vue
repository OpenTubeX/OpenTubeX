<template>
  <div
    ref="subscribeButton"
    class="ftSubscribeButton"
    @focusout="handleProfileDropdownFocusOut"
  >
    <div
      ref="buttonList"
      class="buttonList"
      :class="{ subscribed: isSubscribed }"
      :style="{ anchorName: isProfileDropdownOpen ? profileDropdownAnchor : null }"
    >
      <FtButton
        :no-border="true"
        :icon="['fas', isSubscribed ? 'check' : 'user-plus']"
        class="subscribeButton"
        :class="{
          hasProfileDropdownToggle: isOptionsToggleEnabled,
          dropdownOpened: isProfileDropdownOpen,
          justToggled: justToggled,
          compact
        }"
        :aria-label="compact ? subscribedText : undefined"
        :title="compact ? subscribedText : undefined"
        theme="primary"
        :variant="isSubscribed ? 'tonal' : 'filled'"
        @click="handleSubscription(activeProfile)"
      >
        <template #label>
          <span class="subscribeLabel">{{ subscribedText }}</span>
        </template>
      </FtButton>
      <FtPrompt
        v-if="showUnsubscribePopupForProfile !== null"
        :label="$t('Channel.Unsubscribe')"
        :extra-labels="[$t('Channels.Unsubscribe Prompt', { channelName: channelName })]"
        :option-names="[$t('Yes'), $t('No')]"
        :option-values="['yes', 'no']"
        :option-icons="[['fas', 'check'], ['fas', 'xmark']]"
        :autosize="true"
        @click="handleUnsubscribeConfirmation"
      />
      <button
        v-if="isNotificationBellEnabled"
        type="button"
        :title="$t('Channel.Notify about new uploads')"
        :aria-label="$t('Channel.Notify about new uploads')"
        :aria-pressed="notificationsEnabled"
        class="notificationBell"
        @click="updateNotifications(!notificationsEnabled)"
      >
        <FtIcon :icon="['fas', notificationsEnabled ? 'bell' : 'bell-slash']" />
      </button>
      <button
        v-if="isOptionsToggleEnabled"
        type="button"
        :title="optionsToggleTitle"
        :aria-label="optionsToggleTitle"
        class="profileDropdownToggle profileDropdownToggleButton"
        :class="{ dropdownOpened: isProfileDropdownOpen, subscribedElsewhere: otherSubscribedProfiles.length > 0 }"
        :aria-expanded="isProfileDropdownOpen"
        @click="toggleProfileDropdown"
      >
        <FtProfileIcon
          v-for="profile in otherSubscribedProfiles.slice(0, 2)"
          :key="profile._id"
          class="otherProfileIcon"
          :profile="profile"
          :fallback="profileInitials[profile._id]"
          aria-hidden="true"
        />
      </button>
    </div>
    <!-- Phones show the options in a bottom sheet; elsewhere the sheet is only a wrapper. -->
    <FtMobileSheet
      v-if="isProfileDropdownOpen"
      ref="profileSheetRef"
      :enabled="profileSheet"
      :open="profileSheetOpen"
      :title="subscriptionOptionsTitle"
      bottom
      @close="profileSheetOpen = false"
      @closed="finishProfileSheet"
    >
      <Teleport
        :to="profileDropdownTarget"
        :disabled="profileSheet"
      >
        <Transition
          name="profile-dropdown"
          appear
          :css="!profileSheet"
        >
          <div
            ref="profileDropdown"
            tabindex="-1"
            class="profileDropdown"
            :class="{
              profileSheet,
              profileDropdownAnchoredLeftEdge,
              profileDropdownPositioned: isProfileDropdownPositioned,
              profileDropdownOpensAbove: profileDropdownOpensAbove
            }"
            :style="profileSheet ? null : profileDropdownStyle"
            @focusout="handleProfileDropdownFocusOut"
            @keydown.esc.stop.prevent="closeProfileDropdown"
          >
            <div
              v-if="isSubscribed"
              ref="preferencesScroller"
              v-overlay-scrollbars
              class="feedTypePreferences"
            >
              <div ref="preferencesContent">
                <FtSubscriptionPreferences
                  v-model:daily-video-limit-draft="dailyVideoLimitDraft"
                  :feed-type-states="feedTypeStates"
                  :notification-feed-type-states="isNotificationBellEnabled ? notificationFeedTypeStates : null"
                  :notifications-off="!notificationsEnabled"
                  :daily-video-limit="activeChannelSettings.dailyVideoLimit"
                  :show-members-only="restrictedPlaybackConfigured ? activeChannelSettings.showMembersOnly : null"
                  :track-removed-videos="removedVideoTrackingEnabled ? activeChannelSettings.trackRemovedVideos : null"
                  @toggle-feed-type="(feedType, key) => updateFeedType(feedType, !isFeedTypeChecked(feedType, key), key)"
                  @update-daily-video-limit="updateDailyVideoLimit"
                  @update-show-members-only="updateShowMembersOnly"
                  @update-track-removed-videos="value => persistChannelSettings({ trackRemovedVideos: value })"
                />
              </div>
            </div>
            <div
              v-if="isProfileDropdownEnabled || isGroupListEnabled"
              ref="profileDropdownScroller"
              v-overlay-scrollbars
              data-scrollbar-always-visible
              class="profileDropdownScroller"
            >
              <div ref="profileListContent">
                <div
                  v-if="isProfileDropdownEnabled"
                  role="group"
                  class="preferenceSection"
                  :aria-labelledby="`${id}-profiles`"
                >
                  <p
                    :id="`${id}-profiles`"
                    class="preferenceLabel"
                  >
                    <FtIcon
                      :icon="['fas', 'circle-user']"
                      aria-hidden="true"
                    />
                    {{ $t('Settings.Sync Settings.Profiles') }}
                  </p>
                  <div class="preferenceChips">
                    <button
                      v-for="profile in profileDisplayList"
                      :key="profile._id"
                      type="button"
                      class="preferenceChip profileChip"
                      role="checkbox"
                      :aria-checked="isProfileSubscribed(profile)"
                      :aria-current="isActiveProfile(profile) || null"
                      @click="handleSubscription(profile)"
                    >
                      <FtIcon
                        v-if="isProfileSubscribed(profile)"
                        :icon="['fas', 'check']"
                        aria-hidden="true"
                      />
                      <FtProfileIcon
                        v-else
                        class="profileChipIcon"
                        :profile="profile"
                        :fallback="profileInitials[profile._id]"
                        aria-hidden="true"
                      />
                      <bdi>{{ translateProfileName(profile, $t) }}</bdi>
                    </button>
                  </div>
                </div>
                <div
                  v-if="isGroupListEnabled && isSubscribed"
                  role="group"
                  class="preferenceSection"
                  :aria-labelledby="`${id}-groups`"
                >
                  <p
                    :id="`${id}-groups`"
                    class="preferenceLabel"
                  >
                    <FtIcon
                      :icon="['fas', 'layer-group']"
                      aria-hidden="true"
                    />
                    {{ $t('Subscription Groups.Groups') }}
                  </p>
                  <div class="preferenceChips">
                    <button
                      v-for="group in subscriptionGroups"
                      :key="group.id"
                      type="button"
                      class="preferenceChip"
                      role="checkbox"
                      :aria-checked="isInGroup(group)"
                      @click="toggleGroup(group)"
                    >
                      <FtIcon
                        v-if="isInGroup(group) || group.icon"
                        :icon="isInGroup(group) ? ['fas', 'check'] : getGroupIconProp(group.icon)"
                        aria-hidden="true"
                      />
                      <bdi>{{ group.name }}</bdi>
                    </button>
                    <button
                      type="button"
                      class="preferenceChip newGroupChip"
                      @click="openGroupEditor"
                    >
                      <FtIcon
                        :icon="['fas', 'plus']"
                        aria-hidden="true"
                      />
                      <bdi>{{ $t('Subscription Groups.New Group') }}</bdi>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Transition>
      </Teleport>
    </FtMobileSheet>
    <FtSubscriptionGroupEditor
      v-if="groupEditorOpen"
      :initial-channel-ids="[channelId]"
      @close="groupEditorOpen = false"
    />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtProfileIcon from '../FtProfileIcon/FtProfileIcon.vue'
import FtSubscriptionGroupEditor from '../FtSubscriptionGroupEditor/FtSubscriptionGroupEditor.vue'
import FtSubscriptionPreferences from '../FtSubscriptionPreferences/FtSubscriptionPreferences.vue'

import store from '../../store/index'
import { supportsUploadNotifications } from '../../helpers/uploadNotifications'

import { showToast } from '../../helpers/utils'
import { useTabContext } from '../../tabs/TabContext'
import {
  isProfileSubscribed as isProfileSubscribedToChannel,
  subscribeToChannel,
  unsubscribeFromChannel
} from '../../helpers/channel-subscriptions'
import { getFirstCharacter } from '../../helpers/strings'
import { translateProfileName } from '../../helpers/profileSwitching'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { getAnchoredPosition, supportsAnchorPositioning } from '../../helpers/anchoredPosition'
import { useAnchoredViewportBounds } from '../../composables/useAnchoredViewportBounds'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import {
  getSubscriptionFeedTypeOptions,
  getUpdatedSubscriptionFeedTypes,
  hasSubscriptionNotifications,
  normalizeSubscriptionChannelSettings,
  parseSubscriptionDailyVideoLimit
} from '../../helpers/subscription-channels'
import { isRendered } from '../../helpers/rendered'
import { getViewportHeight, getViewportWidth } from '../../helpers/viewport'
import { getGroupIconProp } from '../../helpers/groups'

const { locale, t } = useI18n()

const props = defineProps({
  channelId: {
    type: String,
    required: true
  },
  channelName: {
    type: String,
    required: true
  },
  channelThumbnail: {
    type: String,
    default: null
  },
  channelHandle: {
    type: String,
    default: null
  },
  hideProfileDropdownToggle: {
    type: Boolean,
    default: false
  },
  openDropdownOnSubscribe: {
    type: Boolean,
    default: true
  },
  subscriptionCountText: {
    type: String,
    default: ''
  },
  // Shows only the icon; the label still names the button.
  compact: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['subscribed'])

const id = useId()
const profileDropdownAnchor = `--subscription-${id}`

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
 * @property {string|undefined} subscriptions[].handle
 * @property {string[]|undefined} subscriptions[].feedTypes
 * @property {number|null|undefined} subscriptions[].dailyVideoLimit
 * @property {boolean|undefined} subscriptions[].showMembersOnly
 * @property {boolean|undefined} subscriptions[].showRefreshErrors
 * @property {boolean|undefined} subscriptions[].trackRemovedVideos
 */

/**
 * The profiles that share subscriptions with the active one. A separate
 * profile keeps its subscriptions to itself.
 * @type {import('vue').ComputedRef<Profile[]>}
 */
const profileList = computed(() => {
  return store.getters.getDataScopeProfiles
})

/** The profile that every subscription of the other profiles in the list is also in */
const rootProfileId = computed(() => store.getters.getSubscriptionRootProfile._id)

/** @type {import('vue').ComputedRef<Profile>} */
const activeProfile = computed(() => {
  return store.getters.getActiveProfile
})

// Captured when the menu opens, so toggling a profile doesn't move its chip,
// which would drop its focus and close the menu.
/** @type {import('vue').ShallowRef<Set<string>>} */
const subscribedProfileIdsAtOpen = shallowRef(new Set())

const profileDisplayList = computed(() => [
  profileList.value[0],
  ...(activeProfile.value._id !== rootProfileId.value ? [activeProfile.value] : []),
  ...profileList.value.filter((profile, i) => i !== 0 && !isActiveProfile(profile) && subscribedProfileIdsAtOpen.value.has(profile._id)),
  ...profileList.value.filter((profile, i) => i !== 0 && !isActiveProfile(profile) && !subscribedProfileIdsAtOpen.value.has(profile._id))
])

const profileInitials = computed(() => {
  const locale_ = locale.value

  return profileList.value.reduce((accumulator, profile) => {
    accumulator[profile._id] = profile.name
      ? getFirstCharacter(profile.name, locale_)
      : ''

    return accumulator
  }, {})
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideChannelSubscriptions = computed(() => {
  return store.getters.getHideChannelSubscriptions
})

const subscribedText = computed(() => {
  let subscribedValue = (isSubscribed.value ? t('Channel.Unsubscribe') : t('Channel.Subscribe'))
  if (props.subscriptionCountText !== '' && !hideChannelSubscriptions.value) {
    subscribedValue += ' ' + props.subscriptionCountText
  }
  return subscribedValue
})

const isProfileDropdownEnabled = computed(() => {
  return !props.hideProfileDropdownToggle && profileList.value.length > 1
})

/** @type {import('vue').ComputedRef<import('../../helpers/subscription-groups').SubscriptionGroup[]>} */
const subscriptionGroups = computed(() => store.getters.getSubscriptionGroupList)

// Always listed, so that the first group can be created from here
const isGroupListEnabled = computed(() => !props.hideProfileDropdownToggle)

const groupEditorOpen = ref(false)

function openGroupEditor() {
  if (profileSheet.value) {
    handOffProfileSheet(() => { groupEditorOpen.value = true })
    return
  }
  closeProfileDropdown()
  // After the toggle has focus again, so that closing the editor returns there
  nextTick(() => { groupEditorOpen.value = true })
}

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup} group */
function isInGroup(group) {
  return group.channelIds.includes(props.channelId)
}

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup} group */
async function toggleGroup(group) {
  const saved = await store.dispatch('setChannelInSubscriptionGroup', {
    groupId: group.id,
    channelId: props.channelId,
    included: !isInGroup(group)
  })
  if (!saved) {
    showToast({ message: t('Subscription Groups.Save Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}

const isSubscriptionOptionsEnabled = computed(() => {
  return !props.hideProfileDropdownToggle && isSubscribed.value
})

// Unsubscribed channels keep the toggle when there are other profiles, which
// shows where the channel is subscribed and subscribes them without switching.
const isOptionsToggleEnabled = computed(() => isSubscriptionOptionsEnabled.value || isProfileDropdownEnabled.value)

/**
 * The other profiles that have the channel while the active one doesn't.
 * All Channels has every channel of the others, so it is only listed alone.
 * The shared id sets are only built once a channel is followed elsewhere.
 * @type {import('vue').ComputedRef<Profile[]>}
 */
const otherSubscribedProfiles = computed(() => {
  if (!isProfileDropdownEnabled.value || isSubscribed.value ||
    !store.getters.getSubscribedChannelIdSet.has(props.channelId)) return []

  const channelIdSets = store.getters.getDataScopeSubscribedChannelIdSets
  const profiles = profileList.value.filter(profile => (
    profile._id !== rootProfileId.value && !isActiveProfile(profile) &&
    channelIdSets.get(profile._id)?.has(props.channelId)
  ))
  return profiles.length > 0 ? profiles : [profileList.value[0]]
})

const optionsToggleTitle = computed(() => {
  if (otherSubscribedProfiles.value.length === 0) return subscriptionOptionsTitle.value

  const profiles = new Intl.ListFormat(locale.value, { style: 'long', type: 'conjunction' })
    .format(otherSubscribedProfiles.value.map(profile => translateProfileName(profile, t)))
  return t('Channel.Subscription settings subscribed elsewhere', { profiles })
})

const isNotificationBellEnabled = computed(() => (
  supportsUploadNotifications && store.getters.getNotificationMode !== 'off' && isSubscriptionOptionsEnabled.value
))

const isProfileDropdownOpen = ref(false)
// Content outside a fullscreen element is not rendered, so the dropdown must
// open inside the fullscreen player when the button is part of its overlay.
const profileDropdownTarget = shallowRef(document.body)
const buttonList = useTemplateRef('buttonList')
const profileDropdown = useTemplateRef('profileDropdown')
const phoneLayout = usePhoneLayout()
// Whether the open options use the phone bottom sheet instead of the dropdown
const profileSheet = ref(false)
const profileSheetOpen = ref(false)
useAnchoredViewportBounds(buttonList, profileDropdown, computed(() => isProfileDropdownOpen.value && !profileSheet.value))
const preferencesScroller = useTemplateRef('preferencesScroller')
const preferencesContent = useTemplateRef('preferencesContent')
const profileDropdownScroller = useTemplateRef('profileDropdownScroller')
const profileListContent = useTemplateRef('profileListContent')
const profileDropdownStyle = ref({ left: '8px', top: '8px' })
const profileDropdownAnchoredLeftEdge = ref(false)
const isProfileDropdownPositioned = ref(false)
const profileDropdownOpensAbove = ref(false)
/** @type {import('vue').ShallowRef<Profile | null>} */
const showUnsubscribePopupForProfile = shallowRef(null)
const profileSheetRef = useTemplateRef('profileSheetRef')
/** What had focus when the sheet opened, which it would return focus to */
let profileSheetTrigger = null

function finishProfileSheet() {
  isProfileDropdownOpen.value = false
}

/**
 * Closes the modal sheet, which would cover the dialog, without waiting for
 * its exit animation, and opens the dialog.
 * @param {() => void} openDialog
 */
function handOffProfileSheet(openDialog) {
  profileSheetOpen.value = false
  const open = () => {
    // So that closing the dialog returns focus there, like closing the sheet
    if (profileSheetTrigger?.isConnected) profileSheetTrigger.focus({ preventScroll: true })
    profileSheetTrigger = null
    openDialog()
  }
  if (profileSheetRef.value) {
    profileSheetRef.value.handoff(open)
  } else {
    open()
    finishProfileSheet()
  }
}

let scrollAreaResizeObserver = null
let profileListObservationGeneration = 0
let profileDropdownPositionMutationObserver = null
let profileDropdownPositionResizeObserver = null
let profileDropdownPositionFrame = null

watch(isProfileDropdownOpen, async (open) => {
  const generation = ++profileListObservationGeneration
  stopObservingScrollAreas()
  removeProfileDropdownPositionTracking()
  if (!open) return

  await nextTick()
  if (generation !== profileListObservationGeneration ||
    !isProfileDropdownOpen.value || profileDropdown.value === null) return

  if (!profileSheet.value) await trackProfileDropdownPosition(generation)
  if (generation !== profileListObservationGeneration ||
    !isProfileDropdownOpen.value || profileDropdown.value === null) return

  observeScrollAreas()
})

function observeScrollAreas() {
  stopObservingScrollAreas()
  // Both sections shrink in short windows; hiding or removing rows shortens them.
  const scrollAreas = [
    [preferencesScroller.value, preferencesContent.value],
    [profileDropdownScroller.value, profileListContent.value]
  ].filter(([scroller, content]) => scroller && content)
  const clampScroll = () => {
    for (const [scroller, content] of scrollAreas) clampOverlayScrollTop(scroller, content)
  }
  scrollAreaResizeObserver = new ResizeObserver(clampScroll)
  for (const [scroller, content] of scrollAreas) {
    scrollAreaResizeObserver.observe(scroller)
    scrollAreaResizeObserver.observe(content)
  }
  clampScroll()
}

/** @param {number} generation */
async function trackProfileDropdownPosition(generation) {
  positionProfileDropdown()
  await nextTick()
  if (generation !== profileListObservationGeneration ||
    !isProfileDropdownOpen.value || profileDropdown.value === null) return

  profileDropdown.value.focus({ preventScroll: true })
  profileDropdownPositionResizeObserver = new ResizeObserver(scheduleProfileDropdownPositionUpdate)
  profileDropdownPositionResizeObserver.observe(profileDropdown.value)
  if (buttonList.value !== null) {
    profileDropdownPositionResizeObserver.observe(buttonList.value)
  }
  if (!supportsAnchorPositioning) {
    profileDropdownPositionMutationObserver = new MutationObserver((records) => {
      const dropdown = profileDropdown.value
      if (dropdown !== null && records.every(({ target }) => (
        target === dropdown || dropdown.contains(target)
      ))) return

      scheduleProfileDropdownPositionUpdate()
    })
    profileDropdownPositionMutationObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'hidden', 'style'],
      childList: true,
      subtree: true
    })
    window.addEventListener('scroll', scheduleProfileDropdownPositionUpdate, { capture: true, passive: true })
  }
  window.addEventListener('resize', scheduleProfileDropdownPositionUpdate)
  document.addEventListener('fullscreenchange', closeProfileDropdownOnFullscreenChange)
}

// The store caches one id set per active profile, so the subscribed channels
// page does not scan the subscriptions once per button.
const isSubscribed = computed(() => store.getters.getActiveSubscribedChannelIdSet.has(props.channelId))
const restrictedPlaybackConfigured = computed(() => (
  hasConfiguredRestrictedPlaybackAuthentication(store.getters)
))
// Removed videos are tracked on desktop, with the metadata history.
const removedVideoTrackingEnabled = computed(() => (
  !!process.env.IS_ELECTRON && store.getters.getTrackRemovedVideos && store.getters.getEnableVideoMetadataCache
))

const feedTypes = computed(() => getSubscriptionFeedTypeOptions(t))

const storedChannelSettings = computed(() => {
  const subscription = store.getters.getSubscribedChannelsById.get(props.channelId)
  return normalizeSubscriptionChannelSettings(subscription)
})

/** @type {import('vue').Ref<{feedTypes: string[], notificationFeedTypes: string[], dailyVideoLimit: number|null|undefined, showMembersOnly: boolean, showRefreshErrors: boolean, trackRemovedVideos: boolean} | null>} */
const optimisticChannelSettings = ref(null)
const activeChannelSettings = computed(() => (
  optimisticChannelSettings.value ?? storedChannelSettings.value
))
const notificationsEnabled = computed(() => hasSubscriptionNotifications(activeChannelSettings.value))
const feedTypeStates = computed(() => Object.fromEntries(
  feedTypes.value.map(({ id }) => [id, isFeedTypeChecked(id)])
))
// Outlives the popover, so reopening it keeps the last stepper count.
const dailyVideoLimitDraft = ref()
// The group stays while the bell is off, so its chips can turn notifications back on.
const notificationFeedTypeStates = computed(() => Object.fromEntries(
  feedTypes.value.map(({ id }) => [id, isFeedTypeChecked(id, 'notificationFeedTypes')])
))
let channelSettingsUpdateSequence = 0
let channelSettingsUpdateQueue = Promise.resolve()

const subscriptionOptionsTitle = computed(() => t('Channel.Subscription settings'))

const justToggled = ref(false)
let justToggledTimeoutId = null

watch(isSubscribed, (subscribed) => {
  clearTimeout(justToggledTimeoutId)
  justToggled.value = true
  justToggledTimeoutId = setTimeout(() => {
    justToggled.value = false
  }, 400)

  if (subscribed) {
    optimisticChannelSettings.value = null
  } else if (!isOptionsToggleEnabled.value) {
    isProfileDropdownOpen.value = false
    return
  }

  // The open options gain or lose the channel's settings, whose scroll area
  // the observer must follow.
  if (isProfileDropdownOpen.value) {
    const generation = profileListObservationGeneration
    nextTick(() => {
      if (generation === profileListObservationGeneration && isProfileDropdownOpen.value) observeScrollAreas()
    })
  }
})

// The dropdown renders outside the page, so it would stay open over the tab
// switched to, whose page keeps the trigger without showing it. Closed
// dropdowns don't follow the tab, as long lists have a button per row.
const { isTabPresented } = useTabContext()
watch(() => isProfileDropdownOpen.value && isTabPresented?.value === false, (hidden) => {
  if (hidden) isProfileDropdownOpen.value = false
})

// Pending saves keep the profile they were made in, while this one shows its own settings.
watch(rootProfileId, () => {
  optimisticChannelSettings.value = null
})

onBeforeUnmount(() => {
  clearTimeout(justToggledTimeoutId)
  profileListObservationGeneration += 1
  stopObservingScrollAreas()
  removeProfileDropdownPositionTracking()
})

function stopObservingScrollAreas() {
  scrollAreaResizeObserver?.disconnect()
  scrollAreaResizeObserver = null
}

function positionProfileDropdown() {
  const dropdown = profileDropdown.value
  const trigger = buttonList.value
  if (dropdown === null || trigger === null) return

  // A hidden trigger, such as the Shorts overlay after leaving full window,
  // leaves nothing to anchor to.
  if (!isRendered(trigger)) {
    isProfileDropdownOpen.value = false
    return
  }

  const viewportMargin = 8
  const gap = 4
  const triggerRect = trigger.getBoundingClientRect()
  // Measure the height the popover wants, not the limit from a previous placement.
  dropdown.style.maxBlockSize = ''
  const dropdownWidth = dropdown.offsetWidth
  const naturalHeight = dropdown.offsetHeight
  const horizontalPosition = getProfileDropdownHorizontalPosition(
    trigger,
    triggerRect,
    dropdownWidth
  )
  const below = triggerRect.bottom + gap
  const spaceBelow = getViewportHeight() - viewportMargin - below
  const spaceAbove = triggerRect.top - gap - viewportMargin
  const fitsBelow = naturalHeight <= spaceBelow
  // When neither side fits, open on the roomier one and shrink to it instead of covering the trigger.
  const opensAbove = !fitsBelow && (naturalHeight <= spaceAbove || spaceAbove > spaceBelow)
  const availableHeight = floorToDevicePixels(Math.max(0, opensAbove ? spaceAbove : spaceBelow))
  const limitsHeight = naturalHeight > availableHeight
  const dropdownHeight = limitsHeight ? availableHeight : naturalHeight
  const above = triggerRect.top - dropdownHeight - gap
  const maximumTop = Math.max(viewportMargin, getViewportHeight() - dropdownHeight - viewportMargin)
  const preferredTop = opensAbove ? above : below

  const position = getAnchoredPosition(
    profileDropdownAnchor, triggerRect, snapToDevicePixels(horizontalPosition.left), snapToDevicePixels(preferredTop), {
      minLeft: viewportMargin,
      maxLeft: Math.max(viewportMargin, getViewportWidth() - dropdownWidth - viewportMargin),
      minTop: viewportMargin,
      maxTop: maximumTop
    }, { above: opensAbove, gap, bottomMargin: viewportMargin }
  )
  profileDropdownStyle.value = { ...position, maxBlockSize: limitsHeight ? `${availableHeight}px` : null }
  profileDropdownAnchoredLeftEdge.value = horizontalPosition.anchoredLeftEdge
  profileDropdownOpensAbove.value = opensAbove
  isProfileDropdownPositioned.value = true
}

function prepareProfileDropdownPosition() {
  const trigger = buttonList.value
  if (trigger === null) return

  const viewportMargin = 8
  const dropdownWidth = Math.min(340, getViewportWidth() - 2 * viewportMargin)
  const triggerRect = trigger.getBoundingClientRect()
  const horizontalPosition = getProfileDropdownHorizontalPosition(
    trigger,
    triggerRect,
    dropdownWidth
  )

  profileDropdownStyle.value = {
    left: `${snapToDevicePixels(Math.max(viewportMargin, Math.min(horizontalPosition.left, getViewportWidth() - dropdownWidth - viewportMargin)))}px`,
    top: `${snapToDevicePixels(Math.max(viewportMargin, triggerRect.bottom + 4))}px`
  }
  profileDropdownAnchoredLeftEdge.value = horizontalPosition.anchoredLeftEdge
  profileDropdownOpensAbove.value = false
  isProfileDropdownPositioned.value = false
}

/**
 * @param {HTMLElement} trigger
 * @param {DOMRect} triggerRect
 * @param {number} dropdownWidth
 */
function getProfileDropdownHorizontalPosition(trigger, triggerRect, dropdownWidth) {
  const anchoredLeftEdge = getComputedStyle(trigger).direction === 'rtl'
  const preferredLeft = anchoredLeftEdge
    ? triggerRect.left
    : triggerRect.right - dropdownWidth

  return {
    anchoredLeftEdge,
    left: preferredLeft
  }
}

/**
 * @param {number} value
 */
function snapToDevicePixels(value) {
  const ratio = window.devicePixelRatio || 1
  return Math.round(value * ratio) / ratio
}

/**
 * @param {number} value
 */
function floorToDevicePixels(value) {
  const ratio = window.devicePixelRatio || 1
  return Math.floor(value * ratio) / ratio
}

function scheduleProfileDropdownPositionUpdate() {
  if (profileDropdownPositionFrame !== null) {
    cancelAnimationFrame(profileDropdownPositionFrame)
  }

  profileDropdownPositionFrame = requestAnimationFrame(() => {
    profileDropdownPositionFrame = null
    positionProfileDropdown()
  })
}

// The dropdown's teleport target only matches the fullscreen state it opened in.
function closeProfileDropdownOnFullscreenChange() {
  isProfileDropdownOpen.value = false
}

function removeProfileDropdownPositionTracking() {
  window.removeEventListener('resize', scheduleProfileDropdownPositionUpdate)
  document.removeEventListener('fullscreenchange', closeProfileDropdownOnFullscreenChange)
  window.removeEventListener('scroll', scheduleProfileDropdownPositionUpdate, true)
  profileDropdownPositionMutationObserver?.disconnect()
  profileDropdownPositionMutationObserver = null
  profileDropdownPositionResizeObserver?.disconnect()
  profileDropdownPositionResizeObserver = null

  if (profileDropdownPositionFrame !== null) {
    cancelAnimationFrame(profileDropdownPositionFrame)
    profileDropdownPositionFrame = null
  }
}

/**
 * @param {FocusEvent} event
 */
function handleProfileDropdownFocusOut(event) {
  if (profileSheet.value) return
  const nextTarget = event.relatedTarget
  const focusStaysInControl = nextTarget instanceof Node && (
    subscribeButton.value?.contains(nextTarget) ||
    profileDropdown.value?.contains(nextTarget)
  )

  if (!focusStaysInControl) isProfileDropdownOpen.value = false
}

/**
 * @param {Profile} profile
 */
function handleSubscription(profile) {
  if (props.channelId === '') {
    return
  }

  if (isProfileSubscribed(profile)) {
    if (store.getters.getUnsubscriptionPopupStatus) {
      if (isProfileDropdownOpen.value && profileSheet.value) {
        handOffProfileSheet(() => { showUnsubscribePopupForProfile.value = profile })
      } else {
        showUnsubscribePopupForProfile.value = profile
      }
    } else {
      handleUnsubscription(profile)
    }
  } else {
    subscribeToChannel(profile, {
      id: props.channelId,
      name: props.channelName,
      thumbnail: props.channelThumbnail,
      handle: props.channelHandle
    }, t, activeChannelSettings.value)
    emit('subscribed')

    if (isProfileDropdownEnabled.value && props.openDropdownOnSubscribe && !isProfileDropdownOpen.value) {
      toggleProfileDropdown()
    }
  }
}

const subscribeButton = useTemplateRef('subscribeButton')

function toggleProfileDropdown() {
  if (isProfileDropdownOpen.value) {
    closeProfileDropdown()
  } else {
    subscribedProfileIdsAtOpen.value = new Set(profileList.value.filter(isProfileSubscribed).map(profile => profile._id))
    profileSheet.value = phoneLayout.value
    profileSheetOpen.value = true
    profileSheetTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    profileDropdownTarget.value = subscribeButton.value?.closest(':fullscreen') ?? document.body
    prepareProfileDropdownPosition()
    isProfileDropdownOpen.value = true
  }
}

function closeProfileDropdown() {
  // The sheet closes with its animation and restores focus itself.
  if (profileSheet.value) {
    profileSheetOpen.value = false
    return
  }
  isProfileDropdownOpen.value = false
  nextTick(() => {
    subscribeButton.value?.querySelector('.profileDropdownToggle')?.focus({ preventScroll: true })
  })
}

/**
 * Only fetched feed types can notify.
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 * @param {'feedTypes' | 'notificationFeedTypes'} [key]
 */
function isFeedTypeChecked(feedType, key = 'feedTypes') {
  const { feedTypes, notificationFeedTypes } = activeChannelSettings.value
  return feedTypes.includes(feedType) &&
    (key === 'feedTypes' || notificationFeedTypes.includes(feedType))
}

/**
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 * @param {boolean} enabled
 * @param {'feedTypes' | 'notificationFeedTypes'} [key]
 */
function updateFeedType(feedType, enabled, key = 'feedTypes') {
  const patch = {
    [key]: getUpdatedSubscriptionFeedTypes(
      activeChannelSettings.value[key],
      feedType,
      enabled
    )
  }
  persistChannelSettings(patch)
}

/**
 * Turning notifications on starts with every feed type.
 * @param {boolean} enabled
 */
async function updateNotifications(enabled) {
  // Saves of different channels run independently, so only the latest click confirms.
  const click = ++latestBellClick
  const saved = await persistChannelSettings({
    notificationFeedTypes: enabled ? feedTypes.value.map(feedType => feedType.id) : []
  })
  if (saved && click === latestBellClick) showNotificationsToast(enabled)
}

/**
 * The bell only changes its icon, so confirm what it did and point out when
 * the global setting keeps notifications from showing.
 * @param {boolean} enabled
 */
function showNotificationsToast(enabled) {
  notificationsToastController?.abort()
  notificationsToastController = new AbortController()
  const channelName = props.channelName

  if (!enabled) {
    showToast({
      message: t('Channel.Upload Notifications Off', { channelName }),
      icon: ['fas', 'bell-slash'],
      abortSignal: notificationsToastController.signal
    })
  } else if (store.getters.getEnableUploadNotifications) {
    showToast({
      message: t('Channel.Upload Notifications On', { channelName }),
      icon: ['fas', 'bell'],
      abortSignal: notificationsToastController.signal
    })
  } else {
    showToast({
      message: t('Channel.Upload Notifications Disabled In Settings', { channelName }),
      icon: ['fas', 'bell'],
      time: 10000,
      abortSignal: notificationsToastController.signal,
      buttons: [{
        label: t('Channel.Turn On Upload Notifications'),
        icon: ['fas', 'bell'],
        primary: true,
        action: () => store.dispatch('updateEnableUploadNotifications', true)
      }]
    })
  }
}

/**
 * @param {string} value
 */
function updateDailyVideoLimit(value) {
  persistChannelSettings({
    dailyVideoLimit: parseSubscriptionDailyVideoLimit(value)
  })
}

/**
 * @param {boolean} value
 */
function updateShowMembersOnly(value) {
  persistChannelSettings({ showMembersOnly: value })
}

/**
 * @param {{feedTypes?: string[], notificationFeedTypes?: string[], dailyVideoLimit?: number|null|undefined, showMembersOnly?: boolean, trackRemovedVideos?: boolean}} patch
 * @returns {Promise<boolean>} whether the settings were saved
 */
function persistChannelSettings(patch) {
  const settings = {
    ...activeChannelSettings.value,
    ...patch
  }
  const updateSequence = ++channelSettingsUpdateSequence
  optimisticChannelSettings.value = settings
  if (!isSubscribed.value) return Promise.resolve(false)
  // A profile switch before the queued save runs doesn't move it.
  const profileId = rootProfileId.value

  channelSettingsUpdateQueue = channelSettingsUpdateQueue.then(async () => {
    let saved = false
    try {
      saved = await store.dispatch('updateChannelSettings', {
        channelId: props.channelId,
        settings: patch,
        profileId
      })
    } catch (error) {
      console.error(error)
    } finally {
      if (updateSequence === channelSettingsUpdateSequence) {
        optimisticChannelSettings.value = null
      }
      if (!saved) {
        showToast({
          message: t('Channel.Failed to save subscription settings'),
          icon: ['fas', 'circle-exclamation']
        })
      }
    }
    return saved
  })
  return channelSettingsUpdateQueue
}

/**
 * @param {'yes' | 'no' | null} value
 */
function handleUnsubscribeConfirmation(value) {
  const profile = showUnsubscribePopupForProfile.value
  showUnsubscribePopupForProfile.value = null

  if (value === 'yes') {
    handleUnsubscription(profile)
  }
}

/**
 * @param {Profile} profile
 */
function handleUnsubscription(profile) {
  unsubscribeFromChannel(profile, props.channelId, t)
}

/**
 * @param {Profile} profile
 */
function isActiveProfile(profile) {
  return profile._id === activeProfile.value._id
}

/**
 * @param {Profile} profile
 */
function isProfileSubscribed(profile) {
  return isProfileSubscribedToChannel(profile, props.channelId)
}
</script>

<script>
// Shared by every subscribe button so bell feedback follows the latest click on any channel.
let latestBellClick = 0
/** @type {AbortController | null} */
let notificationsToastController = null
</script>

<style scoped src="../FtSubscriptionPreferences/preferenceChips.css" />
<style scoped src="./FtSubscribeButton.css" />
