<template>
  <fieldset class="quickBookmarkIconPicker">
    <legend>{{ t('User Playlists.Quick Bookmark Icon') }}</legend>
    <div class="iconGallery">
      <button
        v-for="icon in QUICK_BOOKMARK_ICONS"
        :key="icon"
        type="button"
        class="iconOption"
        :class="{ selected: icon === modelValue }"
        :aria-label="iconLabels[icon]"
        :aria-pressed="icon === modelValue"
        :title="iconLabels[icon]"
        @click="emit('update:modelValue', icon)"
      >
        <FtIcon :icon="getQuickBookmarkGlyph(icon)" />
      </button>
    </div>
    <div
      class="emojiGallery"
      role="group"
      :aria-label="t('Profile.Choose an Emoji')"
    >
      <button
        v-for="emoji in EMOJI_OPTIONS"
        :key="emoji"
        type="button"
        class="iconOption emojiOption"
        :class="{ selected: isSelectedEmoji(emoji) }"
        :aria-label="emoji"
        :aria-pressed="isSelectedEmoji(emoji)"
        @click="selectEmoji(emoji)"
      >
        {{ emoji }}
      </button>
    </div>
    <div class="customIconRow">
      <FtCustomEmojiInput
        class="customEmojiLabel"
        :model-value="modelValue?.type === 'emoji' ? modelValue.value : ''"
        :label="t('User Playlists.Custom Emoji')"
        @update:model-value="emoji => emoji ? selectEmoji(emoji) : emit('update:modelValue', 'bookmark')"
      />
      <FtImageCropper
        ref="imageCropper"
        :label="t('User Playlists.Choose Image')"
        @crop="image => emit('update:modelValue', { type: 'image', value: image })"
      />
      <FtButton
        :label="t('User Playlists.Choose Image')"
        :icon="['fas', 'file-image']"
        @click="imageCropper.open()"
      />
      <FtButton
        v-if="typeof modelValue !== 'string'"
        :label="t('User Playlists.Use Bookmark Icon')"
        :icon="['fas', 'arrow-rotate-left']"
        @click="emit('update:modelValue', 'bookmark')"
      />
    </div>
  </fieldset>
</template>

<script setup>
import { useTemplateRef } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtCustomEmojiInput from '../FtCustomEmojiInput/FtCustomEmojiInput.vue'
import FtImageCropper from '../FtImageCropper/FtImageCropper.vue'

import { getQuickBookmarkGlyph, QUICK_BOOKMARK_ICONS } from '../../helpers/quickBookmarkIcons'

const props = defineProps({
  modelValue: {
    type: [String, Object],
    required: true,
  },
})

const emit = defineEmits(['update:modelValue'])
const { t } = useI18n()

const iconLabels = {
  bookmark: 'Bookmark',
  clock: 'Watch later',
  heart: 'Favorite',
  list: 'List',
  play: 'Play',
  film: 'Film',
}

const EMOJI_OPTIONS = ['⭐', '💖', '🕖', '🎬', '🎧', '🎮', '💡', '📌', '🚀', '🌈']

const imageCropper = useTemplateRef('imageCropper')

function isSelectedEmoji(emoji) {
  return props.modelValue?.type === 'emoji' && props.modelValue.value === emoji
}

function selectEmoji(emoji) {
  emit('update:modelValue', { type: 'emoji', value: emoji })
}
</script>

<style scoped>
.quickBookmarkIconPicker {
  align-items: center;
  border: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
}

.quickBookmarkIconPicker legend {
  color: var(--secondary-text-color);
  font-size: 14px;
  margin-block-end: 6px;
  text-align: center;
}

.iconGallery,
.emojiGallery {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
  max-inline-size: 280px;
}

.iconOption {
  align-items: center;
  background: var(--card-bg-color);
  backdrop-filter: var(--card-bg-blur, none);
  border: 2px solid transparent;
  border-radius: var(--shape-corner-medium);
  color: var(--primary-text-color);
  cursor: pointer;
  display: flex;
  font-size: 18px;
  block-size: 40px;
  inline-size: 40px;
  justify-content: center;
  padding: 0;
  transition:
    background-color var(--motion-fast-effects),
    border-color var(--motion-fast-effects),
    border-radius var(--motion-fast-spatial);
}

.emojiOption {
  font-size: 22px;
}

.iconOption:hover,
.iconOption:focus-visible {
  background: color-mix(in srgb, var(--primary-color) 16%, var(--card-bg-color));
}

.iconOption:active {
  border-radius: var(--shape-corner-small);
}

.iconOption.selected {
  border-color: var(--primary-color);
  color: var(--primary-color);
}

.customIconRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px 12px;
  max-inline-size: 100%;
}

.customEmojiLabel {
  display: flex;
}
</style>
