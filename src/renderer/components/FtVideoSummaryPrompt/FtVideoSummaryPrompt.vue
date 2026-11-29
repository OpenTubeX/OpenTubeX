<template>
  <FtPrompt
    card-class="videoSummaryPrompt"
    autosize
    fixed-layout
    @click="emit('close')"
  >
    <template #label="{ labelId }">
      <div class="summaryHeader">
        <h2
          :id="labelId"
          class="summaryTitle"
        >
          {{ t('Video.AI-generated video summary') }}
        </h2>
        <p
          class="summaryVideoTitle"
          dir="auto"
        >
          {{ title }}
        </p>
      </div>
    </template>
    <FtLoader
      v-if="paragraphs === null && !failed"
      compact
      :tab-loading-indicator="false"
    />
    <p
      v-else-if="failed || paragraphs.length === 0"
      class="summaryMessage"
    >
      {{ failed ? t('Video.Failed to load AI summary') : t('Video.No AI summary') }}
    </p>
    <template v-else>
      <p
        v-for="(paragraph, index) in paragraphs"
        :key="index"
        class="summaryParagraph"
        dir="auto"
      >
        {{ paragraph }}
      </p>
      <p class="summaryDisclaimer">
        {{ t('Video.Quality and accuracy may vary') }}
      </p>
    </template>
    <template #footer>
      <FtButton
        class="summaryClose"
        :label="t('Close')"
        :icon="['fas', 'xmark']"
        :text-color="null"
        :background-color="null"
        size="medium"
        @click="emit('close')"
      />
    </template>
  </FtPrompt>
</template>

<script setup>
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { getLocalVideoSummary } from '../../helpers/api/local'

const props = defineProps({
  videoId: {
    type: String,
    required: true
  },
  title: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['close'])
const { t } = useI18n()

/** @type {import('vue').Ref<string[] | null>} */
const paragraphs = ref(null)
const failed = ref(false)

getLocalVideoSummary(props.videoId).then((summary) => {
  paragraphs.value = summary
}, (error) => {
  console.error(`Failed to load the AI summary of ${props.videoId}`, error)
  failed.value = true
})
</script>

<style scoped src="./FtVideoSummaryPrompt.css" />
