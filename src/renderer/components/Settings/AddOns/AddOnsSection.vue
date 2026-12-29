<template>
  <div class="settingsCategory">
    <SponsorBlockSettings />
    <DeArrowSettings />
    <RydSettings />
    <AiSlopListSettings />
    <VoiceOverTranslationSettings v-if="USING_ELECTRON || IS_ANDROID" />
  </div>
</template>

<script setup>
import AiSlopListSettings from './AiSlopListSettings.vue'
import DeArrowSettings from './DeArrowSettings.vue'
import RydSettings from './RydSettings.vue'
import SponsorBlockSettings from './SponsorBlockSettings.vue'
import VoiceOverTranslationSettings from './VoiceOverTranslationSettings.vue'

const IS_ANDROID = !!process.env.IS_ANDROID
const USING_ELECTRON = !!process.env.IS_ELECTRON
</script>
