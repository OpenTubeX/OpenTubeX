<template>
  <DeviceSignInPrompt
    :label="t('Settings.YouTube Account Settings.Sign In')"
    :warning="t('Settings.YouTube Account Settings.Unofficial App Warning')"
    :explanation="t('Settings.YouTube Account Settings.Sign In Explanation')"
    :start-label="t('Settings.YouTube Account Settings.Sign In Anyway')"
    :instructions="t('Settings.YouTube Account Settings.Sign In Instructions')"
    :request-code="requestYouTubeSignInCode"
    :complete="completeYouTubeSignIn"
    :describe-error="describeError"
    @signed-in="showSignedIn"
    @close="emit('close')"
  />
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import DeviceSignInPrompt from '../Accounts/DeviceSignInPrompt.vue'

import store from '../../../store/index'
import { showToast } from '../../../helpers/utils'
import { getSelectedYouTubeProfile } from '../../../helpers/youtube-account-state'
import {
  completeYouTubeSignIn,
  requestYouTubeSignInCode,
  YouTubeSignInError
} from '../../../helpers/api/youtube-account'

const emit = defineEmits(['close'])
const { t } = useI18n()

/** @param {any} error */
function describeError(error) {
  if (error instanceof YouTubeSignInError) {
    return error.reason === 'denied'
      ? t('Settings.YouTube Account Settings.Sign-In Denied')
      : t('Settings.YouTube Account Settings.Sign-In Code Expired')
  }
  return t('Settings.YouTube Account Settings.Sign-In Failed', { error: error?.message ?? String(error) })
}

function showSignedIn() {
  showToast({
    message: t('Settings.YouTube Account Settings.Signed In As', { name: getSelectedYouTubeProfile(store.getters.getYouTubeAccount)?.name ?? '' }),
    icon: ['fas', 'circle-user']
  })
}
</script>
