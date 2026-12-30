<template>
  <span
    class="newContentDot"
    role="img"
    :aria-label="label || t('Subscriptions.New Since Last Refresh')"
    :title="label || t('Subscriptions.New Since Last Refresh')"
  />
</template>

<script setup>
import { useI18n } from 'vue-i18n'

defineProps({
  // What the dot means, where it isn't about the last refresh
  label: {
    type: String,
    default: ''
  }
})

const { t } = useI18n()
</script>

<style scoped src="./FtNewContentDot.css" />
