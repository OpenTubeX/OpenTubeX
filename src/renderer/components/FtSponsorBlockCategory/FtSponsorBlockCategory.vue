<template>
  <FtSettingsRow
    class="sponsorBlockCategory"
    :title="translatedCategoryName"
    :description="translatedCategoryDescription"
  >
    <template #icon>
      <span
        ref="tile"
        class="categoryColor"
        :class="tileClass"
        :style="tileStyle"
      />
    </template>
    <template #default="{ titleId }">
      <FtSelect
        hide-label
        :describe-by-id="titleId"
        :placeholder="t('Settings.SponsorBlock Settings.Skip Options.Skip Option')"
        :value="sponsorBlockValues.skip"
        :setting-key="settingKey"
        :is-changed="isValueChanged('skip')"
        :select-names="skipNames"
        :select-values="selectableSkipValues"
        :option-icons="skipIcons"
        @change="updateSkipOption"
        @reset="resetValue('skip')"
      />
    </template>
    <template #details>
      <div class="categoryColors">
        <div
          class="categoryColorSwatches"
          role="radiogroup"
          :aria-label="`${translatedCategoryName}: ${t('Settings.SponsorBlock Settings.Category Color')}`"
        >
          <label
            v-for="color in paletteColors"
            :key="color.name"
            class="categoryColorSwatch"
            :title="colorNames[color.index]"
          >
            <input
              type="radio"
              class="categoryColorInput"
              :name="id"
              :value="color.name"
              :checked="sponsorBlockValues.color === color.name"
              :aria-label="colorNames[color.index]"
              @change="updateColor(color.name)"
            >
            <span
              class="categoryColorFace"
              :class="`main${color.name}`"
              aria-hidden="true"
            >
              <FtIcon
                class="categoryColorCheck"
                :icon="['fas', 'check']"
              />
            </span>
          </label>
          <!-- In the group, so it wraps with the swatches. -->
          <FtColorPicker
            class="categoryCustomColor"
            :class="{ selected: customColorSelected }"
            :label="`${translatedCategoryName}: ${t('Settings.SponsorBlock Settings.Custom Color')}`"
            :model-value="pickerColor"
            :allow-alpha="false"
            @update:model-value="draftColor = $event"
            @apply="applyCustomColor"
            @cancel="draftColor = null"
          >
            <template #trigger>
              <span
                class="categoryCustomSwatch"
                :style="customSwatchStyle"
                aria-hidden="true"
              >
                <FtIcon :icon="['fas', 'pencil']" />
              </span>
            </template>
          </FtColorPicker>
        </div>
        <FtSyncedSettingIndicator
          :is-changed="isValueChanged('color')"
          @reset="resetValue('color')"
        />
      </div>
    </template>
  </FtSettingsRow>
</template>

<script setup>
import { computed, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtColorPicker from '../FtColorPicker/FtColorPicker.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtSettingsRow from '../FtSettingsRow/FtSettingsRow.vue'
import FtSyncedSettingIndicator from '../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'

import store from '../../store/index'
import { DEFAULT_SETTINGS } from '../../store/modules/settings'

import { calculateColorLuminance, colorPalettes, colors, isHexColor, resolveColorProperty } from '../../helpers/colors'
import { useColorTranslations } from '../../composables/colors'

const PALETTE_COLORS = new Map(colorPalettes.map(palette => [palette.name, palette.colors]))
const COLOR_NAMES = new Set(colors.map(color => color.name))

const props = defineProps({
  categoryName: {
    type: String,
    required: true
  },
  // The palette whose colors the row offers, one of `colorPalettes`
  colorPalette: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

const SKIP_VALUES = [
  'autoSkip',
  'promptToSkip',
  'showInSeekBar',
  'doNothing'
]

const HIGHLIGHT_SKIP_VALUES = [
  'promptToSkip',
  'showInSeekBar',
  'doNothing'
]

const skipOptionNamesByValue = computed(() => ({
  autoSkip: t('Settings.SponsorBlock Settings.Skip Options.Auto Skip'),
  promptToSkip: t('Settings.SponsorBlock Settings.Skip Options.Prompt To Skip'),
  showInSeekBar: t('Settings.SponsorBlock Settings.Skip Options.Show In Seek Bar'),
  doNothing: t('Settings.SponsorBlock Settings.Skip Options.Do Nothing')
}))

const selectableSkipValues = computed(() => {
  return props.categoryName === 'highlight' ? HIGHLIGHT_SKIP_VALUES : SKIP_VALUES
})

const skipNames = computed(() => selectableSkipValues.value.map(value => skipOptionNamesByValue.value[value]))

const SKIP_ICONS = {
  autoSkip: ['fas', 'forward-step'],
  promptToSkip: ['fas', 'message'],
  showInSeekBar: ['fas', 'seek-bar-marker'],
  doNothing: ['fas', 'eye-slash']
}

const skipIcons = computed(() => selectableSkipValues.value.map(value => SKIP_ICONS[value]))

const colorNames = useColorTranslations()

const id = useId()

/** @type {import('vue').ComputedRef<{ color: string, skip: string }>} */
const storedSponsorBlockValues = computed(() => {
  switch (props.categoryName) {
    case 'sponsor':
      return store.getters.getSponsorBlockSponsor
    case 'self-promotion':
      return store.getters.getSponsorBlockSelfPromo
    case 'interaction':
      return store.getters.getSponsorBlockInteraction
    case 'intro':
      return store.getters.getSponsorBlockIntro
    case 'outro':
      return store.getters.getSponsorBlockOutro
    case 'recap':
      return store.getters.getSponsorBlockRecap
    case 'hook':
      return store.getters.getSponsorBlockHook
    case 'music offtopic':
      return store.getters.getSponsorBlockMusicOffTopic
    case 'filler':
      return store.getters.getSponsorBlockFiller
    case 'highlight':
      return store.getters.getSponsorBlockHighlight
    default:
      return ''
  }
})

/** @type {import('vue').ComputedRef<{ color: string, skip: string }>} */
const sponsorBlockValues = computed(() => ({
  ...storedSponsorBlockValues.value,
  skip: props.categoryName === 'highlight' && storedSponsorBlockValues.value.skip === 'autoSkip'
    ? 'promptToSkip'
    : storedSponsorBlockValues.value.skip
}))

const paletteColors = computed(() => PALETTE_COLORS.get(props.colorPalette) ?? [])

const customColorSelected = computed(() => isHexColor(sponsorBlockValues.value.color))

/** The preset the category uses, or null for a custom color */
const presetColor = computed(() => {
  if (customColorSelected.value) return null
  const color = sponsorBlockValues.value.color
  return COLOR_NAMES.has(color) ? color : DEFAULT_SETTINGS[settingKey.value].color
})

/** The custom color being edited, shown before it is applied */
const draftColor = ref(null)

// Presets show through the same `main` color classes as the seek bar's markers.
const tileClass = computed(() => (
  draftColor.value === null && presetColor.value !== null ? `main${presetColor.value}` : null
))
const tileStyle = computed(() => (
  tileClass.value === null ? { '--primary-color': draftColor.value ?? sponsorBlockValues.value.color } : null
))

// The custom swatch shows the custom color while one is used or edited.
const customSwatchStyle = computed(() => {
  const color = draftColor.value ?? (customColorSelected.value ? sponsorBlockValues.value.color : null)
  return color === null ? null : { '--swatch-color': color, '--swatch-check-color': calculateColorLuminance(color) }
})

// The picker starts from the current color, so a custom color is a small change from a preset.
const tile = useTemplateRef('tile')
const presetHex = ref('#000000')
function readPresetHex() {
  // While a draft shows, the tile has its color instead of the preset's.
  if (presetColor.value !== null && draftColor.value === null && tile.value) {
    presetHex.value = resolveColorProperty(tile.value, '--primary-color') ?? '#000000'
  }
}
onMounted(readPresetHex)
watch([presetColor, draftColor], readPresetHex, { flush: 'post' })

const startColor = computed(() => (
  customColorSelected.value ? sponsorBlockValues.value.color : presetHex.value
).toLowerCase())
const pickerColor = computed(() => draftColor.value ?? startColor.value)

function applyCustomColor() {
  if (draftColor.value !== null && draftColor.value.toLowerCase() !== startColor.value) {
    updateColor(draftColor.value.toLowerCase())
  }
  draftColor.value = null
}

const translatedCategoryName = computed(() => {
  switch (props.categoryName) {
    case 'sponsor':
      return t('Video.Sponsor Block category.sponsor')
    case 'self-promotion':
      return t('Video.Sponsor Block category.self-promotion')
    case 'interaction':
      return t('Video.Sponsor Block category.interaction')
    case 'intro':
      return t('Video.Sponsor Block category.intro')
    case 'outro':
      return t('Video.Sponsor Block category.outro')
    case 'recap':
      return t('Video.Sponsor Block category.recap')
    case 'hook':
      return t('Video.Sponsor Block category.hook')
    case 'music offtopic':
      return t('Video.Sponsor Block category.music offtopic')
    case 'filler':
      return t('Video.Sponsor Block category.filler')
    case 'highlight':
      return t('Video.Sponsor Block category.highlight')
    default:
      return ''
  }
})

const translatedCategoryDescription = computed(() => {
  switch (props.categoryName) {
    case 'sponsor':
      return t('Settings.SponsorBlock Settings.Category Descriptions.sponsor')
    case 'self-promotion':
      return t('Settings.SponsorBlock Settings.Category Descriptions.self-promotion')
    case 'interaction':
      return t('Settings.SponsorBlock Settings.Category Descriptions.interaction')
    case 'intro':
      return t('Settings.SponsorBlock Settings.Category Descriptions.intro')
    case 'outro':
      return t('Settings.SponsorBlock Settings.Category Descriptions.outro')
    case 'recap':
      return t('Settings.SponsorBlock Settings.Category Descriptions.recap')
    case 'hook':
      return t('Settings.SponsorBlock Settings.Category Descriptions.hook')
    case 'music offtopic':
      return t('Settings.SponsorBlock Settings.Category Descriptions.music offtopic')
    case 'filler':
      return t('Settings.SponsorBlock Settings.Category Descriptions.filler')
    case 'highlight':
      return t('Settings.SponsorBlock Settings.Category Descriptions.highlight')
    default:
      return ''
  }
})

const settingKey = computed(() => {
  const suffixes = {
    sponsor: 'Sponsor',
    'self-promotion': 'SelfPromo',
    interaction: 'Interaction',
    intro: 'Intro',
    outro: 'Outro',
    recap: 'Recap',
    hook: 'Hook',
    'music offtopic': 'MusicOffTopic',
    filler: 'Filler',
    highlight: 'Highlight'
  }
  return `sponsorBlock${suffixes[props.categoryName]}`
})

/**
 * @param {'color' | 'skip'} property
 * @returns {boolean}
 */
function isValueChanged(property) {
  return !Object.is(
    sponsorBlockValues.value[property],
    DEFAULT_SETTINGS[settingKey.value][property]
  )
}

/**
 * @param {'color' | 'skip'} property
 */
function resetValue(property) {
  updateSponsorCategory({
    ...storedSponsorBlockValues.value,
    [property]: DEFAULT_SETTINGS[settingKey.value][property]
  })
}

/**
 * @param {string} color
 */
function updateColor(color) {
  updateSponsorCategory({
    ...storedSponsorBlockValues.value,
    color
  })
}

/**
 * @param {string} skipOption
 */
function updateSkipOption(skipOption) {
  updateSponsorCategory({
    ...storedSponsorBlockValues.value,
    skip: skipOption
  })
}

/**
 * @param {{ color: string, skip: string }} payload
 */
function updateSponsorCategory(payload) {
  switch (props.categoryName) {
    case 'sponsor':
      store.dispatch('updateSponsorBlockSponsor', payload)
      break
    case 'self-promotion':
      store.dispatch('updateSponsorBlockSelfPromo', payload)
      break
    case 'interaction':
      store.dispatch('updateSponsorBlockInteraction', payload)
      break
    case 'intro':
      store.dispatch('updateSponsorBlockIntro', payload)
      break
    case 'outro':
      store.dispatch('updateSponsorBlockOutro', payload)
      break
    case 'recap':
      store.dispatch('updateSponsorBlockRecap', payload)
      break
    case 'hook':
      store.dispatch('updateSponsorBlockHook', payload)
      break
    case 'music offtopic':
      store.dispatch('updateSponsorBlockMusicOffTopic', payload)
      break
    case 'filler':
      store.dispatch('updateSponsorBlockFiller', payload)
      break
    case 'highlight':
      store.dispatch('updateSponsorBlockHighlight', payload)
      break
  }
}
</script>

<style scoped src="./FtSponsorBlockCategory.css" />
