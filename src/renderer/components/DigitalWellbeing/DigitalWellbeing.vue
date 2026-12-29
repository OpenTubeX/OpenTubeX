<template>
  <FtPrompt
    v-if="mounted && prompt"
    autosize
    :label="promptContent.title"
    :extra-labels="[promptContent.message]"
    :option-names="promptContent.options.map(option => option.label)"
    :option-values="promptContent.options.map(option => option.value)"
    :option-icons="promptContent.options.map(option => option.icon)"
    @click="handlePromptAnswer"
  />
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import FtPrompt from '../FtPrompt/FtPrompt.vue'

import store from '../../store/index'
import { useDigitalWellbeing } from '../../composables/useDigitalWellbeing'
import { setTabPreviewFilter } from '../../tabs/tabPreviewFilter'

const { locale, t } = useI18n()
const { grayscale, handlePromptAnswer, prompt, promptContent } = useDigitalWellbeing({ t, locale })

// The prompt teleports into .app, which is still being inserted while this mounts.
const mounted = ref(false)
onMounted(() => { mounted.value = true })

watchEffect(() => {
  const scope = store.getters.getGrayscaleScope
  const contentOnly = scope !== 'app'
  document.documentElement.classList.toggle('grayscale', grayscale.value && !contentOnly)
  document.documentElement.classList.toggle('grayscaleContent', grayscale.value && contentOnly)
  document.documentElement.classList.toggle('grayscaleExceptDownloads', grayscale.value && scope === 'notDownloaded')
  setTabPreviewFilter(grayscale.value ? scope : '')
})
onBeforeUnmount(() => {
  document.documentElement.classList.remove('grayscale', 'grayscaleContent', 'grayscaleExceptDownloads')
  setTabPreviewFilter('')
})
</script>
