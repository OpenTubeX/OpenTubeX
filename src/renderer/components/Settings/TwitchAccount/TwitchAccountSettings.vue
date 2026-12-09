<template>
  <FtSettingsSection
    :title="t('Settings.Twitch Account Settings.Twitch Account Settings')"
    :icon="['fab', 'twitch']"
  >
    <p class="settingsNotice">
      <FtIcon
        :icon="['fas', 'triangle-exclamation']"
        class="settingsNoticeIcon"
        aria-hidden="true"
      />
      <span>{{ t('Settings.Twitch Account Settings.Unofficial App Warning') }}</span>
    </p>
    <template v-if="account">
      <div class="profileList">
        <div class="profileOption">
          <FtRetryImage
            :src="account.avatar ?? ''"
            :fallback-icon="['fas', 'circle-user']"
            class="profileAvatar"
            alt=""
          />
          <span class="profileNames">
            <span class="profileName">{{ account.name }}</span>
            <span
              v-if="account.login.toLowerCase() !== account.name.toLowerCase()"
              class="profileHandle"
            >{{ account.login }}</span>
          </span>
        </div>
      </div>
      <div class="settingsRows">
        <FtSettingsRow
          :description="t('Tooltips.Twitch Account Settings.Sync Follows')"
          :title="t('Settings.Twitch Account Settings.Sync Follows')"
          :icon="['fas', 'subscriptions']"
        >
          <FtToggleSwitch
            :label="t('Settings.Twitch Account Settings.Sync Follows')"
            hide-label
            :default-value="syncFollows"
            setting-key="twitchAccountSyncFollows"
            @change="store.dispatch('updateTwitchAccountSyncFollows', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :description="t('Tooltips.Twitch Account Settings.Earn Channel Points')"
          :title="t('Settings.Twitch Account Settings.Earn Channel Points')"
          :icon="['fas', 'coins']"
        >
          <FtToggleSwitch
            :label="t('Settings.Twitch Account Settings.Earn Channel Points')"
            hide-label
            :default-value="earnChannelPoints"
            setting-key="twitchAccountEarnChannelPoints"
            @change="store.dispatch('updateTwitchAccountEarnChannelPoints', $event)"
          />
        </FtSettingsRow>
      </div>
      <FtFlexBox>
        <FtButton
          :label="t('Settings.YouTube Account Settings.Sync Now')"
          :icon="['fas', 'arrows-rotate']"
          :disabled="syncing || !syncFollows"
          @click="syncNow"
        />
        <FtButton
          :label="t('Settings.Twitch Account Settings.Sign Out')"
          :icon="['fas', 'right-from-bracket']"
          @click="signOutOfTwitchAccountWithFeedback"
        />
      </FtFlexBox>
    </template>
    <FtFlexBox v-else>
      <FtButton
        :label="t('Settings.Twitch Account Settings.Sign In')"
        :icon="['fas', 'right-to-bracket']"
        @click="signInOpen = true"
      />
    </FtFlexBox>
    <DeviceSignInPrompt
      v-if="signInOpen"
      :label="t('Settings.Twitch Account Settings.Sign In')"
      :warning="t('Settings.Twitch Account Settings.Unofficial App Warning')"
      :explanation="t('Settings.Twitch Account Settings.Sign In Explanation')"
      :start-label="t('Settings.YouTube Account Settings.Sign In Anyway')"
      :instructions="t('Settings.Twitch Account Settings.Sign In Instructions')"
      :request-code="requestTwitchAccountSignInCode"
      :complete="completeTwitchSignIn"
      :describe-error="describeError"
      @signed-in="showSignedIn"
      @close="signInOpen = false"
    />
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import DeviceSignInPrompt from '../Accounts/DeviceSignInPrompt.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtRetryImage from '../../FtRetryImage.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../../store/index'
import { showToast } from '../../../helpers/utils'
import {
  completeTwitchSignIn,
  getTwitchAccount,
  requestTwitchAccountSignInCode,
  signOutOfTwitchAccountWithFeedback,
  TwitchSignInError
} from '../../../helpers/twitchAccount'
import { syncWithTwitch } from '../../../helpers/twitchFollowSync'

const { t } = useI18n()

const account = computed(() => getTwitchAccount())
const syncFollows = computed(() => store.getters.getTwitchAccountSyncFollows)
const earnChannelPoints = computed(() => store.getters.getTwitchAccountEarnChannelPoints)
const signInOpen = ref(false)
const syncing = ref(false)

/** @param {any} error */
function describeError(error) {
  if (error instanceof TwitchSignInError) {
    return error.reason === 'denied'
      ? t('Settings.YouTube Account Settings.Sign-In Denied')
      : t('Settings.YouTube Account Settings.Sign-In Code Expired')
  }
  return t('Settings.YouTube Account Settings.Sign-In Failed', { error: error?.message ?? String(error) })
}

function showSignedIn() {
  showToast({
    message: t('Settings.Twitch Account Settings.Signed In As', { name: getTwitchAccount()?.name ?? '' }),
    icon: ['fab', 'twitch']
  })
}

async function syncNow() {
  syncing.value = true
  try {
    if (await syncWithTwitch({ manual: true })) {
      showToast({ message: t('Settings.Twitch Account Settings.Synced'), icon: ['fas', 'arrows-rotate'] })
    }
  } finally {
    syncing.value = false
  }
}
</script>

<style scoped src="../Accounts/accountSettings.css" />

<style scoped>
/* The signed-in account is the only entry, so center it instead of the shared list's column. */
.profileList {
  inline-size: fit-content;
  margin-inline: auto;
}
</style>
