<template>
  <div
    class="connectionStatus"
    :class="{ restored: state === 'restored' }"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    <span class="connectionStatusPill">
      <FtLoader
        v-if="reconnecting"
        class="connectionStatusIcon"
        inline
        size="24px"
        :tab-loading-indicator="false"
      />
      <FtIcon
        v-else
        class="connectionStatusIcon"
        :icon="['fas', state === 'restored' ? 'wifi' : 'wifi-slash']"
        aria-hidden="true"
      />
      <span class="connectionStatusMessage">
        {{ reconnecting ? t('Connection.Reconnecting') : state === 'offline' ? t('Connection.Offline') : t('Connection.Back Online') }}
      </span>
    </span>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import FtLoader from '../FtLoader/FtLoader.vue'

const props = defineProps({ state: { type: String, required: true } })
const networkAvailable = ref(navigator.onLine !== false)
const reconnecting = computed(() => props.state === 'offline' && networkAvailable.value)
const updateNetwork = () => { networkAvailable.value = navigator.onLine !== false }
window.addEventListener('online', updateNetwork)
window.addEventListener('offline', updateNetwork)
onBeforeUnmount(() => {
  window.removeEventListener('online', updateNetwork)
  window.removeEventListener('offline', updateNetwork)
})
const { t } = useI18n()
</script>

<style scoped src="./FtConnectionStatus.css" />
