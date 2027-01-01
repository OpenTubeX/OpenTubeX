<template>
  <div class="updateProgress">
    <FtLinearProgress
      v-if="current.state !== 'ready'"
      :value="current.percent"
      :indeterminate="current.state !== 'downloading'"
      aria-labelledby="appUpdateProgressText"
    />
    <p
      id="appUpdateProgressText"
      aria-live="polite"
    >
      {{ text }}
    </p>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FtLinearProgress from '../FtLinearProgress/FtLinearProgress.vue'

const props = defineProps({
  /** Returns the state and percentage, so only this component renders when they change. */
  progress: {
    type: Function,
    required: true
  }
})

const { t } = useI18n()

// The app removes this component with the progress, but it can still render once.
const current = computed(() => props.progress() ?? { state: 'downloading', percent: 0 })
const text = computed(() => {
  switch (current.value.state) {
    case 'preparing': return t('App Update.Preparing')
    case 'installing': return t('App Update.Installing')
    case 'ready': return t('App Update.Ready')
    default: return t('App Update.Downloading', { percent: current.value.percent })
  }
})
</script>

<style scoped src="./AppUpdateProgress.css" />
