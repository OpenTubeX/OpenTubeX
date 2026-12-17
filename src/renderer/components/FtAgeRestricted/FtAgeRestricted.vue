<template>
  <div>
    <FtStatusMessage
      card
      class="ageRestrictedCard"
      tone="neutral"
      :icon="['fas', 'user-lock']"
      :message="restrictedMessage"
    />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'

const { t } = useI18n()

const props = defineProps({
  isChannel: {
    type: Boolean,
    default: false,
  }
})

const restrictedMessage = computed(() => {
  if (props.isChannel) {
    return t('Age Restricted.This channel is age restricted')
  }

  return t('Age Restricted.This video is age restricted')
})
</script>

<style scoped src="./FtAgeRestricted.css" />
