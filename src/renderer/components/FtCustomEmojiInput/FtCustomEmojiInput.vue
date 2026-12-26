<template>
  <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- FtInput renders the nested input control. -->
  <label class="customEmojiField">
    <span>{{ label }}</span>
    <FtInput
      class="customEmojiInput"
      :placeholder="PLACEHOLDER"
      :label="label"
      :show-label="false"
      :value="modelValue"
      :show-action-button="false"
      :input-filter="value => pickEmoji(value, modelValue, locale, maxLength)"
      @input="value => value !== modelValue && emit('update:modelValue', value)"
    >
      <template #extraAction>
        <span
          v-if="!modelValue"
          class="customEmojiPlaceholder"
          aria-hidden="true"
        >{{ PLACEHOLDER }}</span>
      </template>
    </FtInput>
  </label>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtInput from '../FtInput/FtInput.vue'

import { pickEmoji } from '../../helpers/strings'

defineProps({
  /** The chosen emoji, or an empty string */
  modelValue: {
    type: String,
    required: true
  },
  label: {
    type: String,
    required: true
  },
  /** Ignores longer emojis */
  maxLength: {
    type: Number,
    default: undefined
  }
})

const emit = defineEmits(['update:modelValue'])
const { locale } = useI18n()

const PLACEHOLDER = '🙂'
</script>

<style scoped>
/* The parents arrange the label and the input */
.customEmojiField {
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.customEmojiInput {
  --input-bottom-spacing: 0;

  inline-size: 64px;
}

.customEmojiInput :deep(.ft-input) {
  padding-inline: 6px;
  font-size: 24px;
  text-align: center;
}

.customEmojiInput :deep(.ft-input::placeholder) {
  opacity: 0;
}

/* A gray emoji, as emoji placeholders keep their colors */
.customEmojiPlaceholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 24px;
  filter: grayscale(1);
  opacity: 0.4;
  pointer-events: none;
}
</style>
