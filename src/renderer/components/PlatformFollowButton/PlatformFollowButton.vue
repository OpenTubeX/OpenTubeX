<template>
  <!-- Filled until followed, then tonal with options, like the subscribe button of YouTube channels -->
  <FtButton
    v-if="!followed"
    :label="t('Subscriptions.Platforms.Follow')"
    :icon="['fas', 'user-plus']"
    :disabled="busy"
    theme="primary"
    variant="filled"
    @click="toggle"
  />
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
        :icon="['fas', 'check']"
        :disabled="busy"
        class="subscribeButton hasProfileDropdownToggle"
        theme="primary"
        variant="tonal"
        @click="toggle"
      >
        <template #label>
          <!-- Lists on phones hide it, like the label of the subscribe button -->
          <span class="subscribeLabel">{{ t('Subscriptions.Platforms.Following') }}</span>
        </template>
      </FtButton>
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
      ref="sheet"
      :enabled="optionsSheet"
      :open="optionsSheetOpen"
      :title="t('Subscriptions.Platforms.Follow Settings')"
      bottom
      @close="optionsSheetOpen = false"
      @closed="optionsOpen = false"
    >
      <Teleport
        :to="teleportTarget"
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
            :class="dropdownClass"
            :style="dropdownStyle"
            @focusout="handleFocusOut"
            @keydown.esc.stop.prevent="closeOptions"
          >
            <div
              v-overlay-scrollbars
              class="feedTypePreferences"
            >
              <div>
                <PlatformFollowPreferences
                  :channels="[followed]"
                  :notifications-off="!notificationsOn"
                  @toggle-notification="dropBellConfirmation"
                />
                <div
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
                    />
                    {{ t('Subscription Groups.Groups') }}
                  </p>
                  <FtSubscriptionGroupChips
                    :channel-ids="[followedKey]"
                    @new-group="openGroupEditor"
                  />
                </div>
              </div>
            </div>
          </div>
        </Transition>
      </Teleport>
    </FtMobileSheet>
    <FtSubscriptionGroupEditor
      v-if="groupEditorOpen"
      :initial-channel-ids="[followedKey]"
      @close="groupEditorOpen = false"
    />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import FtSubscriptionGroupChips from '../FtSubscriptionGroupChips/FtSubscriptionGroupChips.vue'
import PlatformFollowPreferences from '../PlatformFollowPreferences/PlatformFollowPreferences.vue'

import store from '../../store/index'
import { offerGroupsForFollowed } from '../../helpers/addToGroupToast'
import { confirmUnsubscription } from '../../helpers/contextMenuPrompts'
import {
  findFollowedChannel,
  followPlatformChannel,
  getMainNotificationType,
  getPlatformChannelNotifications,
  unfollowPlatformChannel,
  updatePlatformChannelNotifications
} from '../../helpers/platformFeed'
import { showToast } from '../../helpers/utils'
import { platformNotificationsAvailable } from '../../composables/usePlatformFollowSettings'
import { useOptionsDropdown } from '../../composables/useOptionsDropdown'
import { getPlatformChannelKey } from '../../../platforms/routes'

const FtSubscriptionGroupEditor = defineAsyncComponent(() => import('../FtSubscriptionGroupEditor/FtSubscriptionGroupEditor.vue'))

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
/** The channel's key in subscription groups */
const followedKey = computed(() => followed.value ? getPlatformChannelKey(followed.value) : '')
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
    } else {
      const result = await followPlatformChannel(props.platform, props.channelId)
      if (result === null) {
        showToast({ message: t('Subscriptions.Platforms.Channel Not Found'), icon: ['fas', 'circle-exclamation'] })
      } else if (result.followed) {
        offerGroupsForFollowed(getPlatformChannelKey(result.channel), result.channel.name, t)
      }
    }
  } catch (error) {
    console.error('Failed to follow the channel', error)
    showToast({ message: t('Subscriptions.Platforms.Channel Could Not Be Loaded'), icon: ['fas', 'circle-exclamation'] })
  } finally {
    busy.value = false
  }
}

const notificationsShown = computed(() => !!followed.value && platformNotificationsAvailable())
const notificationsOn = computed(() => !!followed.value && getPlatformChannelNotifications(followed.value).length > 0)

let latestBellClick = 0
/** @type {AbortController | null} */
let notificationsToastController = null

/** The selection is no longer what the bell confirmed */
function dropBellConfirmation() {
  latestBellClick++
  notificationsToastController?.abort()
}

/** @param {boolean} enabled */
async function updateBell(enabled) {
  // Only the latest click confirms
  const click = ++latestBellClick
  const channel = followed.value
  if (!channel) return
  const channelName = channel.name
  const type = getMainNotificationType(channel.platform)
  const saved = await updatePlatformChannelNotifications([channel], () => enabled ? [type] : [])
  if (!saved || click !== latestBellClick) return

  // The bell only changes its icon, so confirm what it did and point out when
  // the global setting keeps notifications from showing
  notificationsToastController?.abort()
  notificationsToastController = new AbortController()
  const abortSignal = notificationsToastController.signal
  if (!enabled) {
    showToast({ message: t('Channel.Upload Notifications Off', { channelName }), icon: ['fas', 'bell-slash'], abortSignal })
  } else if (type === 'videos') {
    showToast({ message: t('Channel.Upload Notifications On', { channelName }), icon: ['fas', 'bell'], abortSignal })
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

const id = useId()
const anchor = `--platform-follow-${id}`
const followButton = useTemplateRef('followButton')
const buttonList = useTemplateRef('buttonList')
const dropdown = useTemplateRef('dropdown')
const sheet = useTemplateRef('sheet')
const {
  isOpen: optionsOpen,
  isSheet: optionsSheet,
  isSheetOpen: optionsSheetOpen,
  teleportTarget,
  dropdownClass,
  dropdownStyle,
  toggle: toggleOptions,
  close: closeOptions,
  handleFocusOut,
} = useOptionsDropdown({ control: followButton, trigger: buttonList, dropdown, anchor })

// Unfollowing leaves no options
watch(followed, (value) => {
  if (!value) optionsOpen.value = false
})

const groupEditorOpen = ref(false)

function openGroupEditor() {
  if (optionsSheet.value) {
    // Replaces the sheet right away, so the editor doesn't wait for its exit animation
    optionsSheetOpen.value = false
    sheet.value?.handoff(() => {
      // So that closing the editor returns focus there, like closing the sheet
      followButton.value?.querySelector('.profileDropdownToggle')?.focus({ preventScroll: true })
      groupEditorOpen.value = true
    })
    return
  }
  closeOptions()
  // After the toggle has focus again, so that closing the editor returns there
  nextTick(() => { groupEditorOpen.value = true })
}

onBeforeUnmount(() => {
  // A bell save that settles later confirms nothing
  dropBellConfirmation()
})
</script>

<style scoped src="../FtSubscribeButton/FtSubscribeButton.css" />
<style scoped src="../FtSubscriptionPreferences/preferenceChips.css" />
