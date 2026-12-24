<template>
  <!-- Filled until followed, then tonal, like the subscribe button -->
  <FtButton
    v-if="!hasOptions"
    :label="followed ? t('Subscriptions.Platforms.Following') : t('Subscriptions.Platforms.Follow')"
    :icon="['fas', followed ? 'check' : 'user-plus']"
    :disabled="busy"
    theme="primary"
    :variant="followed ? 'tonal' : 'filled'"
    @click="toggle"
  />
  <!-- With options, like the subscribe button of YouTube channels -->
  <div
    v-else
    ref="followButton"
    class="ftSubscribeButton"
    @focusout="handleFocusOut"
  >
    <div
      ref="buttonList"
      class="buttonList subscribed"
      :style="{ anchorName: optionsOpen ? anchor : null }"
    >
      <FtButton
        :no-border="true"
        :label="t('Subscriptions.Platforms.Following')"
        :icon="['fas', 'check']"
        :disabled="busy"
        class="subscribeButton hasProfileDropdownToggle"
        :class="{ dropdownOpened: optionsOpen }"
        theme="primary"
        variant="tonal"
        @click="toggle"
      />
      <!-- Like the bell of YouTube channels -->
      <button
        v-if="notificationsShown"
        type="button"
        :title="t('Channel.Notify about new uploads')"
        :aria-label="t('Channel.Notify about new uploads')"
        :aria-pressed="notificationsOn"
        class="notificationBell"
        @click="updateBell(!notificationsOn)"
      >
        <FtIcon :icon="['fas', notificationsOn ? 'bell' : 'bell-slash']" />
      </button>
      <button
        type="button"
        :title="t('Subscriptions.Platforms.Follow Settings')"
        :aria-label="t('Subscriptions.Platforms.Follow Settings')"
        class="profileDropdownToggle profileDropdownToggleButton"
        :class="{ dropdownOpened: optionsOpen }"
        :aria-expanded="optionsOpen"
        @click="toggleOptions"
      />
    </div>
    <!-- Phones show the options in a bottom sheet; elsewhere the sheet is only a wrapper. -->
    <FtMobileSheet
      v-if="optionsOpen"
      :enabled="optionsSheet"
      :open="optionsSheetOpen"
      :title="t('Subscriptions.Platforms.Follow Settings')"
      bottom
      @close="optionsSheetOpen = false"
      @closed="optionsOpen = false"
    >
      <Teleport
        to="body"
        :disabled="optionsSheet"
      >
        <Transition
          name="profile-dropdown"
          appear
          :css="!optionsSheet"
        >
          <div
            ref="dropdown"
            tabindex="-1"
            class="profileDropdown"
            :class="{
              profileSheet: optionsSheet,
              profileDropdownAnchoredLeftEdge: anchoredLeftEdge,
              profileDropdownPositioned: positioned,
              profileDropdownOpensAbove: opensAbove
            }"
            :style="optionsSheet ? null : dropdownStyle"
            @focusout="handleFocusOut"
            @keydown.esc.stop.prevent="closeOptions"
          >
            <div
              v-overlay-scrollbars
              class="feedTypePreferences"
            >
              <div>
                <!-- Like the notification chips of YouTube channels -->
                <div
                  v-if="notificationsShown"
                  role="group"
                  class="preferenceSection"
                  :class="{ notificationsOff: !notificationsOn }"
                  :aria-labelledby="`${id}-notifications`"
                >
                  <p
                    :id="`${id}-notifications`"
                    class="preferenceLabel"
                  >
                    <FtIcon
                      :icon="['fas', 'bell']"
                      aria-hidden="true"
                    />
                    {{ t('Channel.Notify about new uploads') }}
                  </p>
                  <div class="preferenceChips">
                    <button
                      v-for="type in notificationTypes"
                      :key="type.id"
                      type="button"
                      class="preferenceChip"
                      role="checkbox"
                      :aria-checked="notifications.includes(type.id)"
                      @click="toggleNotification(type.id)"
                    >
                      <FtIcon
                        :icon="notifications.includes(type.id) ? ['fas', 'check'] : type.icon"
                        aria-hidden="true"
                      />
                      {{ type.label }}
                    </button>
                  </div>
                </div>
                <div
                  v-if="autoplayShown"
                  class="togglePreference"
                >
                  <FtIcon
                    class="togglePreferenceIcon"
                    :icon="['fas', 'circle-play']"
                    aria-hidden="true"
                  />
                  <FtToggleSwitch
                    :label="t('Subscriptions.Platforms.Play Live Streams Automatically')"
                    :description="t('Subscriptions.Platforms.Play Live Streams Automatically Description')"
                    :default-value="autoplaysLive"
                    compact
                    trailing
                    controlled
                    @change="updateAutoplayLive"
                  />
                </div>
              </div>
            </div>
          </div>
        </Transition>
      </Teleport>
    </FtMobileSheet>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { confirmUnsubscription } from '../../helpers/contextMenuPrompts'
import { supportsNotificationHistory } from '../../helpers/notificationHistory'
import {
  findFollowedChannel,
  followPlatformChannel,
  getPlatformChannelNotifications,
  PLATFORM_NOTIFICATION_TYPES,
  unfollowPlatformChannel,
  updatePlatformChannelNotifications
} from '../../helpers/platformFeed'
import { placePopup, snapToDevicePixels, trackPopupPlacement } from '../../helpers/popupPlacement'
import { isRendered } from '../../helpers/rendered'
import { showToast } from '../../helpers/utils'
import { getViewportWidth } from '../../helpers/viewport'
import { useAnchoredViewportBounds } from '../../composables/useAnchoredViewportBounds'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useTabContext } from '../../tabs/TabContext'
import { findPlatformMetadata } from '../../../platforms/routes'

const props = defineProps({
  platform: {
    type: String,
    required: true
  },
  /** The channel's ID, or one from the address of one of its pages */
  channelId: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

const followed = computed(() => findFollowedChannel(props.platform, props.channelId))
const busy = ref(false)

async function toggle() {
  if (busy.value) return
  // Like the subscribe button of YouTube channels
  const channel = followed.value
  if (channel && !await confirmUnsubscription(t('Channels.Unsubscribe Prompt', { channelName: channel.name }))) return
  if (busy.value) return
  busy.value = true
  try {
    if (channel) {
      // Only the channel the confirmation named, unless it was unfollowed elsewhere meanwhile
      if (findFollowedChannel(channel.platform, channel.id)) await unfollowPlatformChannel(channel)
    } else if (await followPlatformChannel(props.platform, props.channelId) === null) {
      showToast({ message: t('Subscriptions.Platforms.Channel Not Found'), icon: ['fas', 'circle-exclamation'] })
    }
  } catch (error) {
    console.error('Failed to follow the channel', error)
    showToast({ message: t('Subscriptions.Platforms.Channel Could Not Be Loaded'), icon: ['fas', 'circle-exclamation'] })
  } finally {
    busy.value = false
  }
}

/**
 * Only the desktop app plays the live streams of followed Twitch channels on
 * its own, see main/twitchLiveAutoplay.js, as the mobile apps don't run in the
 * background.
 */
// The streams play in background tabs
const autoplayShown = computed(() => !!process.env.IS_ELECTRON && store.getters.getTabsEnabled && props.platform === 'twitch' && !!followed.value)
const platformMetadata = computed(() => findPlatformMetadata(props.platform))
// The platforms whose live streams aren't announced have no options yet
const notificationsShown = computed(() => supportsNotificationHistory && platformMetadata.value?.liveNotifications === true && !!followed.value &&
  store.getters.getNotificationMode !== 'off')
const hasOptions = computed(() => autoplayShown.value || notificationsShown.value)

const notifications = computed(() => followed.value ? getPlatformChannelNotifications(followed.value) : [])
const notificationsOn = computed(() => notifications.value.length > 0)
const NOTIFICATION_ICONS = { live: ['fas', 'tower-broadcast'], videos: ['fas', 'video'], clips: ['fas', 'film'] }
const notificationTypes = computed(() => {
  const labels = { live: t('Global.Live'), videos: t('Global.Videos'), clips: t('Subscriptions.Platforms.Clips') }
  return PLATFORM_NOTIFICATION_TYPES
    .filter(type => type !== 'clips' || platformMetadata.value?.feedClips === true)
    .map(type => ({ id: type, label: labels[type], icon: NOTIFICATION_ICONS[type] }))
})

let latestBellClick = 0
/** @type {AbortController | null} */
let notificationsToastController = null

/**
 * @param {readonly import('../../helpers/platformFeed').PlatformNotificationType[]} types
 */
function saveNotifications(types) {
  const channel = followed.value
  return channel ? updatePlatformChannelNotifications(channel, types) : Promise.resolve(false)
}

/**
 * @param {import('../../helpers/platformFeed').PlatformNotificationType} type
 */
function toggleNotification(type) {
  const current = notifications.value
  // The selection is no longer what the bell confirmed
  latestBellClick++
  notificationsToastController?.abort()
  saveNotifications(current.includes(type) ? current.filter(item => item !== type) : [...current, type])
}

/**
 * Turning notifications on starts with the live streams, which also show
 * without a refresh of the feed.
 * @param {boolean} enabled
 */
async function updateBell(enabled) {
  // Only the latest click confirms
  const click = ++latestBellClick
  const channelName = followed.value?.name
  const saved = await saveNotifications(enabled ? ['live'] : [])
  if (!saved || click !== latestBellClick || !channelName) return

  // The bell only changes its icon, so confirm what it did and point out when
  // the global setting keeps notifications from showing
  notificationsToastController?.abort()
  notificationsToastController = new AbortController()
  const abortSignal = notificationsToastController.signal
  if (!enabled) {
    showToast({ message: t('Channel.Upload Notifications Off', { channelName }), icon: ['fas', 'bell-slash'], abortSignal })
  } else if (store.getters.getTwitchLiveNotifications) {
    showToast({ message: t('Subscriptions.Platforms.Live Notifications On', { channel: channelName }), icon: ['fas', 'bell'], abortSignal })
  } else {
    showToast({
      message: t('Subscriptions.Platforms.Live Notifications Disabled In Settings', { channel: channelName }),
      icon: ['fas', 'bell'],
      time: 10000,
      abortSignal,
      buttons: [{
        label: t('Channel.Turn On Upload Notifications'),
        icon: ['fas', 'bell'],
        primary: true,
        action: () => store.dispatch('updateTwitchLiveNotifications', true)
      }]
    })
  }
}

const autoplaysLive = computed(() => !!followed.value && store.getters.getTwitchAutoplayLiveChannels.includes(followed.value.id))

/** @param {boolean} enabled */
function updateAutoplayLive(enabled) {
  const id = followed.value?.id
  if (!id) return
  store.dispatch('updateTwitchAutoplayLiveChannels', ids => enabled
    ? [...ids.filter(item => item !== id), id]
    : ids.filter(item => item !== id))
}

const id = useId()
const anchor = `--platform-follow-${id}`
const followButton = useTemplateRef('followButton')
const buttonList = useTemplateRef('buttonList')
const dropdown = useTemplateRef('dropdown')
const phoneLayout = usePhoneLayout()
const optionsOpen = ref(false)
// Whether the open options use the phone bottom sheet instead of the dropdown
const optionsSheet = ref(false)
const optionsSheetOpen = ref(false)
const dropdownStyle = ref({ left: '8px', top: '8px' })
const anchoredLeftEdge = ref(false)
const positioned = ref(false)
const opensAbove = ref(false)
useAnchoredViewportBounds(buttonList, dropdown, computed(() => optionsOpen.value && !optionsSheet.value))

// Unfollowing leaves no options
watch(hasOptions, (value) => {
  if (!value) optionsOpen.value = false
})

// The dropdown renders outside the page, so it would stay open over the tab switched to.
const { isTabPresented } = useTabContext()
watch(() => optionsOpen.value && isTabPresented?.value === false, (hidden) => {
  if (hidden) optionsOpen.value = false
})

let openGeneration = 0
let placementRequest = 0
let stopTrackingPlacement = null

function stopTracking() {
  openGeneration++
  placementRequest++
  stopTrackingPlacement?.()
  stopTrackingPlacement = null
}

watch(optionsOpen, async (open) => {
  stopTracking()
  if (!open || optionsSheet.value) return
  const generation = openGeneration
  const isCurrent = () => generation === openGeneration && optionsOpen.value && dropdown.value && buttonList.value
  await nextTick()
  if (!isCurrent()) return
  await positionDropdown()
  if (!isCurrent()) return
  dropdown.value.focus({ preventScroll: true })
  stopTrackingPlacement = trackPopupPlacement(buttonList.value, dropdown.value, positionDropdown)
})

onBeforeUnmount(() => {
  stopTracking()
  // A bell save that settles later confirms nothing
  latestBellClick++
  notificationsToastController?.abort()
})

async function positionDropdown() {
  const popup = dropdown.value
  const trigger = buttonList.value
  if (!popup || !trigger) return
  // A hidden trigger leaves nothing to anchor to.
  if (!isRendered(trigger)) {
    optionsOpen.value = false
    return
  }
  popup.style.maxBlockSize = ''
  const request = ++placementRequest
  const placement = await placePopup(trigger, popup, { placement: 'bottom-end', fitHeight: true, anchor })
  if (request !== placementRequest || !optionsOpen.value) return
  dropdownStyle.value = {
    ...placement.style,
    maxBlockSize: placement.maxHeight === null ? null : `${placement.maxHeight}px`
  }
  anchoredLeftEdge.value = getComputedStyle(trigger).direction === 'rtl'
  opensAbove.value = placement.side === 'top'
  positioned.value = true
}

/** Places the dropdown below the button before it measures itself. */
function preparePosition() {
  const trigger = buttonList.value
  if (!trigger) return
  const margin = 8
  const width = Math.min(340, getViewportWidth() - 2 * margin)
  const rect = trigger.getBoundingClientRect()
  anchoredLeftEdge.value = getComputedStyle(trigger).direction === 'rtl'
  const left = anchoredLeftEdge.value ? rect.left : rect.right - width
  dropdownStyle.value = {
    left: `${snapToDevicePixels(Math.max(margin, Math.min(left, getViewportWidth() - width - margin)))}px`,
    top: `${snapToDevicePixels(Math.max(margin, rect.bottom + 4))}px`
  }
  opensAbove.value = false
  positioned.value = false
}

function toggleOptions() {
  if (optionsOpen.value) {
    closeOptions()
    return
  }
  optionsSheet.value = phoneLayout.value
  optionsSheetOpen.value = true
  preparePosition()
  optionsOpen.value = true
}

function closeOptions() {
  // The sheet closes with its animation and restores focus itself.
  if (optionsSheet.value) {
    optionsSheetOpen.value = false
    return
  }
  optionsOpen.value = false
  nextTick(() => followButton.value?.querySelector('.profileDropdownToggle')?.focus({ preventScroll: true }))
}

/** @param {FocusEvent} event */
function handleFocusOut(event) {
  if (optionsSheet.value) return
  const next = event.relatedTarget
  if (!(next instanceof Node && (followButton.value?.contains(next) || dropdown.value?.contains(next)))) {
    optionsOpen.value = false
  }
}
</script>

<style scoped src="../FtSubscribeButton/FtSubscribeButton.css" />
<style scoped src="../FtSubscriptionPreferences/FtSubscriptionPreferences.css" />

<style scoped src="../FtSubscriptionPreferences/preferenceChips.css" />

<style scoped>
/* Without notifications, nothing above it to divide from */
.togglePreference:first-child {
  border-block-start: none;
  margin-block-start: 0;
}

/* Its description wraps instead of widening the popover past the chips. */
.togglePreference :deep(.switch-ctn) {
  contain: inline-size;
  flex: 1 1 auto;
}
</style>
