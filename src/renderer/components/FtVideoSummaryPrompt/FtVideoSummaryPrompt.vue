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
    <FtStatusMessage
      v-else-if="failed"
      compact
      class="summaryStatus"
      :message="t('Video.Failed to load AI summary')"
    >
      <FtButton
        :label="t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
        @click="loadSummary"
      />
    </FtStatusMessage>
    <FtStatusMessage
      v-else-if="paragraphs.length === 0"
      compact
      class="summaryStatus"
      tone="neutral"
      :icon="['fas', 'file-lines']"
      :message="t('Video.No AI summary')"
    />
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
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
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

function loadSummary() {
  paragraphs.value = null
  failed.value = false
  getLocalVideoSummary(props.videoId).then((summary) => {
    paragraphs.value = summary
  }, (error) => {
    console.error(`Failed to load the AI summary of ${props.videoId}`, error)
    failed.value = true
  })
}

loadSummary()
</script>

<style scoped src="./FtVideoSummaryPrompt.css" />
