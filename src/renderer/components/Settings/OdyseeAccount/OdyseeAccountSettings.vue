<template>
  <FtSettingsSection
    :title="t('Settings.Odysee Account Settings.Odysee Account Settings')"
    :icon="['fab', 'odysee']"
  >
    <template v-if="account">
      <div class="profileList">
        <div class="profileOption">
          <FtIcon
            :icon="['fas', 'circle-user']"
            class="profileAvatar"
            aria-hidden="true"
          />
          <span class="profileNames">
            <span class="profileName">{{ account.email }}</span>
          </span>
        </div>
      </div>
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="odyseeAccountSyncFollows"
          :description="t('Settings.Odysee Account Settings.Sync Description')"
          :title="t('Settings.Odysee Account Settings.Sync Follows')"
          :icon="['fas', 'subscriptions']"
        />
      </div>
      <FtFlexBox>
        <FtButton
          :label="t('Settings.YouTube Account Settings.Sync Now')"
          :icon="['fas', 'arrows-rotate']"
          :disabled="syncing || !syncFollows"
          @click="syncNow"
        />
        <FtButton
          :label="t('Settings.Odysee Account Settings.Sign Out')"
          :icon="['fas', 'right-from-bracket']"
          @click="signOutOfOdyseeAccountWithFeedback"
        />
      </FtFlexBox>
    </template>
    <template v-else>
      <p class="signInDescription">
        {{ t('Settings.Odysee Account Settings.Sign In Description') }}
      </p>
      <FtFlexBox>
        <FtButton
          :label="t('Settings.Odysee Account Settings.Sign In')"
          :icon="['fas', 'right-to-bracket']"
          @click="signInOpen = true"
        />
      </FtFlexBox>
    </template>
    <DeviceSignInPrompt
      v-if="signInOpen"
      :label="t('Settings.Odysee Account Settings.Sign In')"
      :warning="t('Settings.Odysee Account Settings.Unofficial App Warning')"
      :explanation="t('Settings.Odysee Account Settings.Sign In Explanation')"
      :start-label="t('Settings.YouTube Account Settings.Sign In Anyway')"
      :instructions="t('Settings.Odysee Account Settings.Sign In Instructions')"
      :request-code="requestOdyseeAccountSignInCode"
      :complete="completeOdyseeSignIn"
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
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'

import store from '../../../store/index'
import { showToast } from '../../../helpers/utils'
import {
  completeOdyseeSignIn,
  getOdyseeAccount,
  requestOdyseeAccountSignInCode,
  signOutOfOdyseeAccountWithFeedback
} from '../../../helpers/odyseeAccount'
import { syncWithOdysee } from '../../../helpers/odyseeFollowSync'

const { t } = useI18n()

const account = computed(() => getOdyseeAccount())
const syncFollows = computed(() => store.getters.getOdyseeAccountSyncFollows)
const signInOpen = ref(false)
const syncing = ref(false)

function showSignedIn() {
  showToast({
    message: t('Settings.Odysee Account Settings.Signed In As', { name: getOdyseeAccount()?.email ?? '' }),
    icon: ['fab', 'odysee']
  })
}

async function syncNow() {
  syncing.value = true
  try {
    if (await syncWithOdysee({ manual: true })) {
      showToast({ message: t('Settings.Odysee Account Settings.Synced'), icon: ['fas', 'arrows-rotate'] })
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

.signInDescription {
  color: var(--secondary-text-color);
  margin-block: 0 1em;
  margin-inline: auto;
  max-inline-size: 700px;
  padding-inline: 20px;
  text-align: center;
}
</style>
