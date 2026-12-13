<template>
  <FtSettingsSection
    :title="t('Settings.Subscription Settings.Platforms.Other Platforms')"
    :title-id="titleId"
    :icon="['fas', 'globe']"
  >
    <div class="settingsRows">
      <!-- The Twitch settings only matter while Twitch is used -->
      <FtSettingsRow
        v-if="usesTwitch"
        :description="t('Tooltips.Subscription Settings.Enable Twitch Page')"
        :title="t('Settings.Subscription Settings.Platforms.Enable Twitch Page')"
        :icon="['fab', 'twitch']"
      >
        <FtToggleSwitch
          :label="t('Settings.Subscription Settings.Platforms.Enable Twitch Page')"
          hide-label
          :default-value="enableTwitchPage"
          setting-key="enableTwitchPage"
          @change="value => store.dispatch('updateEnableTwitchPage', value)"
        />
      </FtSettingsRow>
      <!-- Like the other upload notifications, hidden while notifications are off -->
      <FtSettingsRow
        v-if="usesTwitch && store.getters.getNotificationMode !== 'off'"
        :description="t('Tooltips.Subscription Settings.Twitch Notify When Live')"
        :title="t('Settings.Subscription Settings.Platforms.Notify When Live')"
        :icon="['fas', 'bell']"
      >
        <FtToggleSwitch
          :label="t('Settings.Subscription Settings.Platforms.Notify When Live')"
          hide-label
          :default-value="liveNotifications"
          setting-key="twitchLiveNotifications"
          @change="updateLiveNotifications"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="t('Tooltips.Subscription Settings.Platforms Auto Refresh Interval')"
        :title="t('Settings.Subscription Settings.Auto Refresh Interval')"
        :icon="['fas', 'clock']"
        performance-impact-key="platformFeedAutoRefreshInterval"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Subscription Settings.Auto Refresh Interval')"
          :describe-by-id="titleId"
          :value="autoRefreshInterval"
          setting-key="platformFeedAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          @change="value => store.dispatch('updatePlatformFeedAutoRefreshInterval', value)"
        />
      </FtSettingsRow>
    </div>
    <!-- Searches only go to the server while PeerTube is used -->
    <FtAdvancedSettings v-if="usesPeerTube">
      <FtFlexBox>
        <FtInput
          :icon="['fas', 'magnifying-glass']"
          :label="t('Settings.Subscription Settings.Platforms.PeerTube Search Server')"
          :placeholder="DEFAULT_SEARCH_SERVER"
          :tooltip="t('Tooltips.Subscription Settings.PeerTube Search Server')"
          :invalid="peerTubeSearchServerInvalid"
          :supporting-text="peerTubeSearchServerInvalid
            ? t('Settings.Subscription Settings.Platforms.Invalid PeerTube Search Server')
            : t('Form Inputs.Default Value', { value: DEFAULT_SEARCH_SERVER })"
          :show-action-button="false"
          :show-label="true"
          :input-attributes="{ autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }"
          :value="peerTubeSearchServerText"
          setting-key="peerTubeSearchServer"
          @input="updatePeerTubeSearchServer"
          @change="showSavedPeerTubeSearchServer"
        />
      </FtFlexBox>
    </FtAdvancedSettings>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAdvancedSettings from '../../FtAdvancedSettings/FtAdvancedSettings.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../../store/index'
import { AUTO_REFRESH_INTERVAL_VALUES, getAutoRefreshIntervalNames } from '../../../helpers/autoRefreshIntervals'
import { getFollowedChannels, requestCapacitorNotificationPermission } from '../../../helpers/platformFeed'
import { isPlatformEnabled } from '../../../helpers/enabledPlatforms'
import { DEFAULT_SEARCH_SERVER, peerTubeSearchServer } from '../../../../platforms/peertube'

const { t } = useI18n()

const usesTwitch = computed(() => isPlatformEnabled('twitch'))

// The refresh select repeats another section's label, so it names its section.
const titleId = useId()

const enableTwitchPage = computed(() => store.getters.getEnableTwitchPage)
const liveNotifications = computed(() => store.getters.getTwitchLiveNotifications)

/**
 * Like following a Twitch channel with notifications on, turning them on for
 * followed channels asks for the permission to show them.
 * @param {boolean} value
 */
function updateLiveNotifications(value) {
  store.dispatch('updateTwitchLiveNotifications', value)
  if (process.env.IS_CAPACITOR && value && getFollowedChannels().some(channel => channel.platform === 'twitch')) {
    requestCapacitorNotificationPermission()
  }
}

const usesPeerTube = computed(() => isPlatformEnabled('peertube'))

/** @type {import('vue').ComputedRef<string>} */
const savedPeerTubeSearchServer = computed(() => store.getters.getPeerTubeSearchServer)
// The field keeps what the user types, such as a whole address, and saves its
// host. Once they are done, it shows the host.
const peerTubeSearchServerText = ref(savedPeerTubeSearchServer.value)
const peerTubeSearchServerInvalid = computed(() =>
  peerTubeSearchServerText.value.trim() !== '' && peerTubeSearchServer(peerTubeSearchServerText.value) === null)

// Shows a server that another window or a synced device saved
watch(savedPeerTubeSearchServer, (server) => {
  if ((peerTubeSearchServer(peerTubeSearchServerText.value) ?? '') !== server) peerTubeSearchServerText.value = server
})

/**
 * Saves the host of a valid address, and the default for an empty field.
 * @param {string} value
 */
function updatePeerTubeSearchServer(value) {
  peerTubeSearchServerText.value = value
  const server = value.trim() === '' ? '' : peerTubeSearchServer(value)
  if (server !== null && server !== savedPeerTubeSearchServer.value) store.dispatch('updatePeerTubeSearchServer', server)
}

function showSavedPeerTubeSearchServer() {
  if (!peerTubeSearchServerInvalid.value) peerTubeSearchServerText.value = savedPeerTubeSearchServer.value
}

const autoRefreshInterval = computed(() => store.getters.getPlatformFeedAutoRefreshInterval)
const autoRefreshIntervalNames = computed(() => getAutoRefreshIntervalNames(t))
</script>
