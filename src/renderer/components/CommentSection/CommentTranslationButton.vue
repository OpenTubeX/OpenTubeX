<template>
  <div
    v-if="translationAvailable"
    class="commentTranslation"
  >
    <FtTranslationButton
      class="commentTranslationButton"
      :loading="loading"
      :translated="comment.showTranslated && comment.translatedLanguage === targetLanguage"
      :language-name="targetLanguageName"
      :loading-label="$t('Comments.Translating comment, please wait')"
      @click="emit('translate-comment', comment)"
    />
  </div>
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'

import FtTranslationButton from '../FtTranslationButton/FtTranslationButton.vue'
import { shouldOfferCommentTranslation } from '../../helpers/comment-translations'

const props = defineProps({
  comment: {
    type: Object,
    required: true
  },
  loading: {
    type: Boolean,
    required: true
  },
  targetLanguage: {
    type: String,
    required: true
  },
  targetLanguageName: {
    type: String,
    required: true
  },
  ignoredLanguages: {
    type: Array,
    required: true
  },
  automatic: {
    type: Boolean,
    default: false
  }
})

const translationAvailable = ref(false)
let detectionGeneration = 0
let unmounted = false
onBeforeUnmount(() => { unmounted = true })
const emit = defineEmits(['translate-comment', 'translate-comment-automatically', 'translation-unavailable'])

watch(
  [() => props.comment.translationText, () => props.targetLanguage, () => props.ignoredLanguages, () => props.automatic],
  async ([text, targetLanguage, ignoredLanguages, automatic]) => {
    const generation = ++detectionGeneration
    translationAvailable.value = false

    try {
      const available = await shouldOfferCommentTranslation(text, targetLanguage, ignoredLanguages)
      if (generation === detectionGeneration) {
        translationAvailable.value = available
        // A request still loading is dropped too, so its result doesn't appear without the button
        if (!available && (props.comment.showTranslated || props.loading)) {
          emit('translation-unavailable', props.comment)
        } else if (available && automatic) {
          // The translation waits its turn, so it checks again that it is still offered then
          emit('translate-comment-automatically', props.comment, () => !unmounted && generation === detectionGeneration)
        }
      }
    } catch (error) {
      console.error('Comment language detection failed', error)
    }
  },
  { immediate: true }
)
</script>

<style scoped>
.commentTranslation {
  margin-block: 2px;
  margin-inline-start: var(--comment-avatar-size, 60px);
}

.commentTranslation .commentTranslationButton {
  max-inline-size: calc(100% - var(--comment-avatar-size, 60px));
}
</style>
