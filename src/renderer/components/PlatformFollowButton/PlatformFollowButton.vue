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
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { offerGroupsForFollowed } from '../../helpers/addToGroupToast'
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
import { showToast } from '../../helpers/utils'
import { useOptionsDropdown } from '../../composables/useOptionsDropdown'
import { findPlatformMetadata, getPlatformChannelKey } from '../../../platforms/routes'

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

/**
 * Only the desktop app plays the live streams of followed Twitch channels on
 * its own, see main/twitchLiveAutoplay.js, as the mobile apps don't run in the
 * background.
 */
// The streams play in background tabs
const autoplayShown = computed(() => !!process.env.IS_ELECTRON && store.getters.getTabsEnabled && props.platform === 'twitch' && !!followed.value)
const platformMetadata = computed(() => findPlatformMetadata(props.platform))
const notificationsShown = computed(() => supportsNotificationHistory && platformMetadata.value?.liveNotifications === true && !!followed.value &&
  store.getters.getNotificationMode !== 'off')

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
  latestBellClick++
  notificationsToastController?.abort()
})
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
