<template>
  <div
    class="recommendationSavedVideos"
    role="radiogroup"
    :aria-labelledby="`${id}-label`"
    :aria-describedby="description ? `${id}-description` : null"
  >
    <div
      :id="`${id}-label`"
      class="recommendationSettingHeading"
    >
      {{ t('Home Page.Hide saved videos') }}
    </div>
    <div class="recommendationChoices">
      <label
        v-for="choice in choices"
        :key="choice.value"
        class="recommendationChoice"
      >
        <input
          v-model="hideSaved"
          type="radio"
          :name="id"
          :value="choice.value"
        >
        <span>
          <FtIcon
            :icon="choice.icon"
          />
          {{ choice.label }}
        </span>
      </label>
    </div>
    <p
      v-if="description"
      :id="`${id}-description`"
      class="recommendationSettingDescription"
    >
      {{ description }}
    </p>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps({
  description: { type: String, default: '' }
})
/** Which saved videos a list of recommendations leaves out */
const hideSaved = defineModel({ type: String, required: true })
const { t } = useI18n()
const id = useId()
const choices = computed(() => [
  { label: t('Home Page.Hide saved off'), icon: ['fas', 'eye'], value: 'off' },
  { label: t('Home Page.Hide saved favorites and Watch Later'), icon: ['fas', 'heart'], value: 'favoritesAndWatchLater' },
  { label: t('Home Page.Hide saved all playlists'), icon: ['fas', 'bookmark'], value: 'allPlaylists' },
])
</script>
