<template>
  <button
    type="button"
    class="phonePanelButton phonePanelCard phonePlaylistButton"
    aria-haspopup="dialog"
    :aria-expanded="expanded"
    @click="emit('open')"
    @keydown.space.stop
    @keyup.space.stop
  >
    <FtIcon
      :icon="['fas', 'list']"
      aria-hidden="true"
    />
    <span class="phonePlaylistLabel">{{ t('Playlist.Playlist') }}</span>
    <FtIcon
      :icon="['fas', 'angle-down']"
      aria-hidden="true"
    />
  </button>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

defineProps({
  expanded: { type: Boolean, default: false }
})
const emit = defineEmits(['open'])
const { t } = useI18n()
</script>

<style scoped src="./PhonePlaylistButton.css" />
<style scoped src="../phonePanelCard.css" />
