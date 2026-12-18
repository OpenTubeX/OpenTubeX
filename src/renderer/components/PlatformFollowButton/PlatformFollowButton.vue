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
            <div class="togglePreference">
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
import { findFollowedChannel, followPlatformChannel, unfollowPlatformChannel } from '../../helpers/platformFeed'
import { placePopup, snapToDevicePixels, trackPopupPlacement } from '../../helpers/popupPlacement'
import { isRendered } from '../../helpers/rendered'
import { showToast } from '../../helpers/utils'
import { getViewportWidth } from '../../helpers/viewport'
import { useAnchoredViewportBounds } from '../../composables/useAnchoredViewportBounds'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useTabContext } from '../../tabs/TabContext'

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
const hasOptions = computed(() => !!process.env.IS_ELECTRON && props.platform === 'twitch' && !!followed.value)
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

onBeforeUnmount(stopTracking)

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

<style scoped>
/* The only option, so nothing above it to divide from */
.togglePreference:first-child {
  border-block-start: none;
  margin-block-start: 0;
}

/* The sheet's padding, which the subscribe button's scrollers carry */
.profileSheet > .togglePreference {
  margin-inline: 12px;
}
</style>
