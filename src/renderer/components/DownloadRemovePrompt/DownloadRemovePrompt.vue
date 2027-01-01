<template>
  <FtPrompt
    v-if="IS_CAPACITOR"
    autosize
    is-first-option-destructive
    :label="question.title"
    :extra-labels="question.messages"
    :option-names="[question.action, t('Cancel')]"
    :option-values="['permanent', 'cancel']"
    :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
    @click="remove"
  />
  <!-- Desktop systems have a trash, which deleting permanently skips -->
  <FtPrompt
    v-else
    autosize
    :destructive-option-count="2"
    :label="question.title"
    :extra-labels="question.messages"
    :option-names="[t('Downloads.Move to Trash'), t('Downloads.Delete Permanently'), t('Cancel')]"
    :option-values="['trash', 'permanent', 'cancel']"
    :option-icons="[['fas', 'trash'], ['fas', 'delete-forever'], ['fas', 'xmark']]"
    @click="remove"
  />
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { downloadRemovalQuestion, removeDownloads } from '../../helpers/downloadRemoval'
import { showToast } from '../../helpers/utils'

const props = defineProps({
  downloads: {
    type: Array,
    required: true
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const question = computed(() => downloadRemovalQuestion(props.downloads, !IS_CAPACITOR, t))

/**
 * @param {'trash' | 'permanent' | 'cancel' | null} option
 */
async function remove(option) {
  const { ids } = question.value
  emit('close')
  if (option !== 'trash' && option !== 'permanent') return

  // Android and iOS have no trash and always delete permanently.
  const error = await removeDownloads(ids, option === 'permanent', t)
  if (error !== null) showToast({ message: error, icon: ['fas', 'circle-exclamation'] })
}
</script>
