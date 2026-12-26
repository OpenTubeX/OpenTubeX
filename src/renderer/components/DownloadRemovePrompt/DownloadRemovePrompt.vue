<template>
  <FtPrompt
    v-if="IS_CAPACITOR"
    autosize
    is-first-option-destructive
    :label="t('Downloads.Remove File Confirmation')"
    :extra-labels="[t('Downloads.Remove File Permanently Warning', { title: download.title })]"
    :option-names="[t('Downloads.Remove File'), t('Cancel')]"
    :option-values="['permanent', 'cancel']"
    :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
    @click="remove"
  />
  <!-- Desktop systems have a trash, which deleting permanently skips -->
  <FtPrompt
    v-else
    autosize
    :destructive-option-count="2"
    :label="t('Downloads.Remove File Confirmation')"
    :extra-labels="[t('Downloads.Remove File Choice', { title: download.title })]"
    :option-names="[t('Downloads.Move to Trash'), t('Downloads.Delete Permanently'), t('Cancel')]"
    :option-values="['trash', 'permanent', 'cancel']"
    :option-icons="[['fas', 'trash'], ['fas', 'delete-forever'], ['fas', 'xmark']]"
    @click="remove"
  />
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { refreshDownloadRecords } from '../../helpers/downloadPlayback'
import { showToast } from '../../helpers/utils'
import { ytDlp } from '../../helpers/ytDlp'
import store from '../../store/index'

const props = defineProps({
  download: {
    type: Object,
    required: true
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const IS_CAPACITOR = !!process.env.IS_CAPACITOR

/**
 * @param {'trash' | 'permanent' | 'cancel' | null} option
 */
async function remove(option) {
  const id = props.download.id
  emit('close')
  if (option !== 'trash' && option !== 'permanent') return

  // Android and iOS have no trash and always delete permanently.
  if (await ytDlp.ytDlpRemoveDownload(id, option === 'permanent')) {
    store.commit('removeYtDlpDownload', id)
  } else {
    const refreshed = (await refreshDownloadRecords(ytDlp, store, [id])).find(record => record.id === id)
    const filesRemain = ['available', 'partial'].includes(refreshed?.availability)
    showToast({ message: filesRemain ? t('Downloads.Remove File Failed') : t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
  }
}
</script>
