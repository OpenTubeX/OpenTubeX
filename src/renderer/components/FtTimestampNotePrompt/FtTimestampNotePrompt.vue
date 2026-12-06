<template>
  <FtPrompt
    autosize
    fixed-layout
    :busy="busy"
    :label="t('Video.Player.Timestamp Notes.Note at {time}', { time: timestamp })"
    @click="close"
  >
    <FtFlexBox>
      <FtInput
        ref="noteInput"
        class="noteInput"
        :label="t('Video.Player.Timestamp Notes.Note')"
        :placeholder="t('Form Inputs.Enter Text')"
        :icon="['fas', 'note-sticky']"
        :value="note"
        :maxlength="TIMESTAMP_NOTE_MAX_LENGTH"
        :show-action-button="false"
        multiline
        @input="note = $event"
        @keydown="handleKeydown"
      />
    </FtFlexBox>
    <template #footer>
      <FtFlexBox>
        <FtButton
          theme="primary"
          :label="t('Timestamp Notes.Save Note')"
          :icon="['fas', 'floppy-disk']"
          :disabled="busy"
          @click="save"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="close"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'

import { TIMESTAMP_NOTE_MAX_LENGTH } from '../../helpers/timestampNotes'
import { formatDurationAsTimestamp } from '../../helpers/utils'

const props = defineProps({
  /** The video time of the note in seconds */
  seconds: {
    type: Number,
    required: true
  },
  /** The text of a note being edited */
  text: {
    type: String,
    default: ''
  },
  /** Keeps the prompt disabled while the parent saves the note */
  busy: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['save', 'close'])

const { t } = useI18n()

const note = ref(props.text)
const timestamp = computed(() => formatDurationAsTimestamp(props.seconds))

const noteInput = useTemplateRef('noteInput')

onMounted(() => {
  nextTick(() => noteInput.value?.focus())
})

/** @param {KeyboardEvent} event */
function handleKeydown(event) {
  // Enter starts a new line, so Ctrl+Enter submits like in other note apps
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return
  event.preventDefault()
  save()
}

function save() {
  if (props.busy) return
  emit('save', note.value.trim())
}

function close() {
  emit('close')
}
</script>

<style scoped>
.noteInput {
  inline-size: min(600px, calc(100vi - 100px));
  max-inline-size: 100%;
}

@media only screen and (width <= 680px) {
  .noteInput {
    inline-size: 100%;
  }
}
</style>
