<template>
  <FtSettingsSection
    :title="$t('Settings.SponsorBlock Settings.SponsorBlock Settings')"
    :icon="['fac', 'sponsorblock']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="$t('Settings.SponsorBlock Settings.Enable SponsorBlock')"
        :description="t('Settings.SponsorBlock Settings.Enable SponsorBlock Description')"
        :icon="['fac', 'sponsorblock']"
      >
        <FtToggleSwitch
          :label="$t('Settings.SponsorBlock Settings.Enable SponsorBlock')"
          hide-label
          :default-value="useSponsorBlock"
          setting-key="useSponsorBlock"
          @change="handleUpdateSponsorBlock"
        />
      </FtSettingsRow>
      <template v-if="useSponsorBlock">
        <FtSettingsRow
          :title="t('Settings.SponsorBlock Settings.Segment Categories')"
          :description="t('Settings.SponsorBlock Settings.Segment Categories Description')"
          :icon="['fas', 'shapes']"
          subpage="sponsorblock-categories"
          @open="openCategories"
        />
        <FtSettingsRow
          :title="$t('Settings.SponsorBlock Settings.Notify when sponsor segment is skipped')"
          :icon="['fas', 'bell']"
        >
          <FtToggleSwitch
            :label="$t('Settings.SponsorBlock Settings.Notify when sponsor segment is skipped')"
            hide-label
            :default-value="sponsorBlockShowSkippedToast"
            setting-key="sponsorBlockShowSkippedToast"
            @change="handleUpdateSponsorBlockShowSkippedToast"
          />
        </FtSettingsRow>
        <FtSettingsRow
          v-if="sponsorBlockShowSkippedToast"
          :title="$t('Settings.SponsorBlock Settings.Skip notification timeout')"
          :icon="['fas', 'clock']"
        >
          <FtSlider
            hide-label
            :label="$t('Settings.SponsorBlock Settings.Skip notification timeout')"
            :default-value="sponsorBlockSkippedToastDuration"
            setting-key="sponsorBlockSkippedToastDuration"
            :min-value="2"
            :max-value="15"
            :step="1"
            value-extension="s"
            @change="handleUpdateSponsorBlockSkippedToastDuration"
          />
        </FtSettingsRow>
      </template>
    </div>
    <template
      v-if="showSponsorBlockUrl"
    >
      <FtFlexBox
        v-if="useSponsorBlock"
        class="sponsorBlockExcludedChannels"
      >
        <FtInputTags
          :label="t('Settings.SponsorBlock Settings.Excluded Channels.Excluded Channels')"
          :tag-name-placeholder="t('Settings.Distraction Free Settings.Hide Channels Placeholder')"
          setting-key="sponsorBlockChannelWhitelist"
          :tag-list="sponsorBlockChannelTags"
          :tooltip="t('Settings.SponsorBlock Settings.Excluded Channels.Tooltip')"
          :validate-tag-name="checkYoutubeChannelId"
          :find-tag-info="findChannelTagInfoWrapper"
          :are-channel-tags="true"
          :show-tags="showSponsorBlockChannels"
          @invalid-name="handleInvalidChannel"
          @error-find-tag-info="handleChannelAPIError"
          @change="handleSponsorBlockChannelWhitelist"
          @already-exists="handleChannelsExists"
          @toggle-show-tags="showSponsorBlockChannels = !showSponsorBlockChannels"
        />
      </FtFlexBox>
      <FtAdvancedSettings>
        <div
          v-if="useSponsorBlock"
          class="settingsRows"
        >
          <FtSettingsRow
            :title="$t('Settings.SponsorBlock Settings.Enable SponsorBlock Submission')"
            :description="t('Settings.SponsorBlock Settings.Enable SponsorBlock Submission Description')"
            :icon="['fas', 'pen-to-square']"
          >
            <FtToggleSwitch
              :label="$t('Settings.SponsorBlock Settings.Enable SponsorBlock Submission')"
              hide-label
              :default-value="sponsorBlockEnableSubmission"
              setting-key="sponsorBlockEnableSubmission"
              @change="handleUpdateSponsorBlockEnableSubmission"
            />
          </FtSettingsRow>
        </div>
        <FtFlexBox>
          <FtInput
            ref="sponsorBlockUrlInput"
            :icon="['fas', 'link']"
            :label="$t('Settings.SponsorBlock Settings[\'SponsorBlock API Url (Default is https://sponsor.ajay.app)\']')"
            placeholder="https://sponsor.ajay.app"
            :supporting-text="$t('Form Inputs.Default Value', { value: 'https://sponsor.ajay.app' })"
            :show-action-button="false"
            :show-label="true"
            :value="sponsorBlockUrl"
            setting-key="sponsorBlockUrl"
            @blur="handleUpdateSponsorBlockUrl"
          />
        </FtFlexBox>
        <FtFlexBox
          v-if="useSponsorBlock && sponsorBlockEnableSubmission"
        >
          <div class="sponsorBlockUserIdSection">
            <FtInput
              class="centeredSettingsInput"
              :icon="['fas', 'circle-user']"
              :label="$t('Settings.SponsorBlock Settings.SponsorBlock Private User ID (optional)')"
              input-type="password"
              :placeholder="t('Form Inputs.Generated ID Hint')"
              :show-action-button="false"
              :show-label="true"
              :tooltip="$t('Settings.SponsorBlock Settings.SponsorBlock Private User ID Tooltip')"
              :value="sponsorBlockUserId"
              setting-key="sponsorBlockUserId"
              @input="handleUpdateSponsorBlockUserId"
            />
            <div
              v-if="sponsorBlockGeneratedUserId !== ''"
              class="generatedUserIdContainer"
            >
              <FtButton
                v-if="!showGeneratedSponsorBlockUserId"
                :label="t('Settings.SponsorBlock Settings.Reveal Generated User ID')"
                :icon="['fas', 'eye']"
                @click="handleShowGeneratedSponsorBlockUserId"
              />
              <div
                v-else
                class="generatedUserIdActionRow"
              >
                <div class="generatedUserIdInfo">
                  <div class="generatedUserIdLabelRow">
                    <span class="generatedUserIdLabel">
                      {{ t('Settings.SponsorBlock Settings.Generated SponsorBlock User ID') }}
                    </span>
                    <FtTooltip
                      position="bottom"
                      :tooltip="t('Settings.SponsorBlock Settings.Generated SponsorBlock User ID Tooltip')"
                    />
                  </div>
                  <div class="generatedUserIdValueRow">
                    <div class="generatedUserIdValue">
                      {{ sponsorBlockGeneratedUserId }}
                    </div>
                    <FtIconButton
                      :title="t('Settings.SponsorBlock Settings.Generated SponsorBlock User ID Copy Button')"
                      :icon="['fas', 'copy']"
                      theme="secondary"
                      :size="14"
                      :padding="5"
                      @click="handleCopyGeneratedSponsorBlockUserId"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </FtFlexBox>
      </FtAdvancedSettings>
    </template>
    <FtSettingsSubpage
      :open="showCategories && useSponsorBlock"
      :title="t('Settings.SponsorBlock Settings.Segment Categories')"
      :icon="['fas', 'shapes']"
      @close="showCategories = false"
    >
      <FtSettingsSection
        :title="t('Settings.SponsorBlock Settings.Segment Categories')"
        hide-title
      >
        <div class="settingsRows">
          <FtSettingsRow
            :title="t('Settings.SponsorBlock Settings.Color Palette')"
            :icon="['fas', 'palette']"
          >
            <FtSelect
              hide-label
              :placeholder="t('Settings.SponsorBlock Settings.Color Palette')"
              :value="colorPalette"
              :select-names="colorPaletteNames"
              :select-values="COLOR_PALETTE_VALUES"
              @change="colorPalette = $event"
            />
          </FtSettingsRow>
          <FtSponsorBlockCategory
            v-for="category in CATEGORIES"
            :key="category.name"
            :category-name="category.name"
            :color-palette="colorPalette"
          />
        </div>
      </FtSettingsSection>
    </FtSettingsSubpage>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAdvancedSettings from '../../FtAdvancedSettings/FtAdvancedSettings.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtSponsorBlockCategory from '../../FtSponsorBlockCategory/FtSponsorBlockCategory.vue'
import FtTooltip from '../../FtTooltip/FtTooltip.vue'
import FtInputTags from '../../FtInputTags/FtInputTags.vue'

import store from '../../../store/index'
import { copyToClipboard, showToast } from '../../../helpers/utils'
import { checkYoutubeChannelId, findChannelTagInfo } from '../../../helpers/channels.js'
import { colorPalettes, getColorPalette, isHexColor, STANDARD_COLOR_PALETTE } from '../../../helpers/colors'

const { t } = useI18n()
const showGeneratedSponsorBlockUserId = ref(false)
const showSponsorBlockChannels = ref(true)

const CATEGORIES = [
  { name: 'sponsor', settingKey: 'sponsorBlockSponsor' },
  { name: 'self-promotion', settingKey: 'sponsorBlockSelfPromo' },
  { name: 'interaction', settingKey: 'sponsorBlockInteraction' },
  { name: 'intro', settingKey: 'sponsorBlockIntro' },
  { name: 'outro', settingKey: 'sponsorBlockOutro' },
  { name: 'recap', settingKey: 'sponsorBlockRecap' },
  { name: 'hook', settingKey: 'sponsorBlockHook' },
  { name: 'music offtopic', settingKey: 'sponsorBlockMusicOffTopic' },
  { name: 'filler', settingKey: 'sponsorBlockFiller' },
  { name: 'highlight', settingKey: 'sponsorBlockHighlight' }
]

const COLOR_PALETTE_VALUES = colorPalettes.map(palette => palette.name)
// Palettes named after a theme share its name.
const colorPaletteNames = computed(() => {
  const names = {
    Standard: t('Settings.SponsorBlock Settings.Color Palettes.Standard'),
    CatppuccinFrappe: t('Settings.Theme Settings.Base Theme.Catppuccin Frappe'),
    CatppuccinLatte: t('Settings.Theme Settings.Base Theme.Catppuccin Latte'),
    CatppuccinMacchiato: t('Settings.Theme Settings.Base Theme.Catppuccin Macchiato'),
    CatppuccinMocha: t('Settings.Theme Settings.Base Theme.Catppuccin Mocha'),
    Dracula: t('Settings.Theme Settings.Base Theme.Dracula'),
    EverforestDark: t('Settings.SponsorBlock Settings.Color Palettes.Everforest Dark'),
    EverforestLight: t('Settings.SponsorBlock Settings.Color Palettes.Everforest Light'),
    GruvboxDark: t('Settings.Theme Settings.Base Theme.Gruvbox Dark'),
    GruvboxLight: t('Settings.Theme Settings.Base Theme.Gruvbox Light'),
    Solarized: t('Settings.SponsorBlock Settings.Color Palettes.Solarized')
  }
  return COLOR_PALETTE_VALUES.map(palette => names[palette])
})

/** The palette whose colors the categories offer. Only the page's view, so it isn't saved. */
const colorPalette = ref(STANDARD_COLOR_PALETTE)

/** Opens the categories with the palette most of their colors come from, so their colors are among the swatches. */
function openCategories() {
  const counts = new Map()
  for (const { settingKey } of CATEGORIES) {
    const color = store.getters[`get${settingKey[0].toUpperCase()}${settingKey.slice(1)}`]?.color
    if (typeof color !== 'string' || isHexColor(color)) continue
    const palette = getColorPalette(color)
    counts.set(palette, (counts.get(palette) ?? 0) + 1)
  }
  colorPalette.value = [...counts].reduce(
    (best, entry) => entry[1] > best[1] ? entry : best,
    [STANDARD_COLOR_PALETTE, 0]
  )[0]
  showCategories.value = true
}

/** @type {import('vue').ComputedRef<boolean>} */
const useSponsorBlock = computed(() => store.getters.getUseSponsorBlock)

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockUrl = computed(() => store.getters.getSponsorBlockUrl)

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockShowSkippedToast = computed(() => store.getters.getSponsorBlockShowSkippedToast)

/** @type {import('vue').ComputedRef<number>} */
const sponsorBlockSkippedToastDuration = computed(() => store.getters.getSponsorBlockSkippedToastDuration)

/** @type {import('vue').ComputedRef<boolean>} */
const sponsorBlockEnableSubmission = computed(() => store.getters.getSponsorBlockEnableSubmission)

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockUserId = computed(() => store.getters.getSponsorBlockUserId)

/** @type {import('vue').ComputedRef<string>} */
const sponsorBlockGeneratedUserId = computed(() => store.getters.getSponsorBlockGeneratedUserId)

/** @type {import('vue').ComputedRef<boolean>} */
const useDeArrowTitles = computed(() => store.getters.getUseDeArrowTitles)

/** @type {import('vue').ComputedRef<boolean>} */
const useDeArrowThumbnails = computed(() => store.getters.getUseDeArrowThumbnails)

// DeArrow also uses the SponsorBlock server
const showSponsorBlockUrl = computed(() => (
  useSponsorBlock.value || useDeArrowTitles.value || useDeArrowThumbnails.value
))

const sponsorBlockUrlInputRef = useTemplateRef('sponsorBlockUrlInput')
const showCategories = ref(false)

const sponsorBlockChannelWhitelist = computed(() => store.getters.getSponsorBlockChannelWhitelist)
const sponsorBlockChannelInfo = ref({})
const requestedChannelIds = new Set()
let lookupRevision = 0
const sponsorBlockChannelTags = computed(() => (
  Array.isArray(sponsorBlockChannelWhitelist.value)
    ? sponsorBlockChannelWhitelist.value.map(name => ({
        id: name,
        name,
        ...sponsorBlockChannelInfo.value[name]
      }))
    : []
))

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

const backendOptions = computed(() => ({
  preference: backendPreference.value,
  fallback: backendFallback.value
}))

/**
 * @param {{ name: string }[]} value
 */
function handleSponsorBlockChannelWhitelist(value) {
  for (const tag of value) {
    if (tag.preferredName || tag.icon) {
      sponsorBlockChannelInfo.value[tag.name] = {
        preferredName: tag.preferredName,
        icon: tag.icon,
        iconHref: tag.iconHref
      }
    }
  }
  store.dispatch('updateSponsorBlockChannelWhitelist', value.map(tag => tag.name))
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorBlock(value) {
  store.dispatch('updateUseSponsorBlock', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorBlockShowSkippedToast(value) {
  store.dispatch('updateSponsorBlockShowSkippedToast', value)
}

/**
 * @param {number} value
 */
function handleUpdateSponsorBlockSkippedToastDuration(value) {
  store.dispatch('updateSponsorBlockSkippedToastDuration', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateSponsorBlockEnableSubmission(value) {
  store.dispatch('updateSponsorBlockEnableSubmission', value)
}

/**
 * @param {string} value
 */
function handleUpdateSponsorBlockUserId(value) {
  store.dispatch('updateSponsorBlockUserId', value.trim())
}

function handleShowGeneratedSponsorBlockUserId() {
  showGeneratedSponsorBlockUserId.value = true
}

function handleCopyGeneratedSponsorBlockUserId() {
  copyToClipboard(sponsorBlockGeneratedUserId.value, {
    messageOnSuccess: t('Settings.SponsorBlock Settings.Generated SponsorBlock User ID Copied'),
    sensitive: true,
  })
}

/**
 * @param {string} value
 */
function handleUpdateSponsorBlockUrl(value) {
  const cleanValue = cleanupUrl(value)
  store.dispatch('updateSponsorBlockUrl', cleanValue)

  if (cleanValue !== value) {
    sponsorBlockUrlInputRef.value?.setText(cleanValue)
  }
}

function handleInvalidChannel() {
  showToast({ message: t('Settings.Distraction Free Settings.Hide Channels Invalid'), icon: ['fas', 'circle-exclamation'] })
}

function handleChannelAPIError() {
  showToast({ message: t('Settings.Distraction Free Settings.Hide Channels API Error'), icon: ['fas', 'circle-exclamation'] })
}

function handleChannelsExists() {
  showToast({ message: t('Settings.Distraction Free Settings.Hide Channels Already Exists'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * @param {string} url
 */
function cleanupUrl(url) {
  return url
    .replace(/\/+$/, '')
    .replace(/\/api$/, '')
}

/**
 * @param {string} text
 */
async function findChannelTagInfoWrapper(text) {
  return await findChannelTagInfo(text, backendOptions.value)
}

function shouldResolveChannel(id) {
  return useSponsorBlock.value &&
    showSponsorBlockChannels.value &&
    Array.isArray(sponsorBlockChannelWhitelist.value) &&
    sponsorBlockChannelWhitelist.value.includes(id) &&
    !sponsorBlockChannelInfo.value[id]
}

async function resolveChannelInfo(id, options, revision) {
  if (requestedChannelIds.has(id)) return
  requestedChannelIds.add(id)

  try {
    const { preferredName, icon, iconHref } = await findChannelTagInfo(id, options)
    const currentOptions = backendOptions.value
    if (Array.isArray(sponsorBlockChannelWhitelist.value) &&
      sponsorBlockChannelWhitelist.value.includes(id) &&
      !sponsorBlockChannelInfo.value[id] &&
      currentOptions.preference === options.preference &&
      currentOptions.fallback === options.fallback &&
      (preferredName || icon)) {
      sponsorBlockChannelInfo.value[id] = { preferredName, icon, iconHref }
    }
  } finally {
    requestedChannelIds.delete(id)
    if (revision !== lookupRevision && shouldResolveChannel(id)) {
      resolveChannelInfo(id, backendOptions.value, lookupRevision)
    }
  }
}

watch([sponsorBlockChannelWhitelist, showSponsorBlockChannels, backendOptions, useSponsorBlock], ([ids, showTags, options, enabled]) => {
  const revision = ++lookupRevision
  if (!enabled || !showTags || !Array.isArray(ids)) return

  for (const id of ids) {
    if (shouldResolveChannel(id)) resolveChannelInfo(id, options, revision)
  }
}, { immediate: true })
</script>

<style scoped>
.sponsorBlockExcludedChannels {
  margin-block-end: 16px;
}

.sponsorBlockUserIdSection {
  display: flex;
  flex-direction: column;
  align-items: center;
  inline-size: min(100%, 600px);
}

.generatedUserIdContainer {
  inline-size: 100%;
}

.generatedUserIdContainer :deep(.btn) {
  margin-inline: auto;
}

.generatedUserIdActionRow {
  display: flex;
  justify-content: center;
  inline-size: 100%;
  margin: 5px;
  padding-block: 8px 0;
  padding-inline: 0;
  box-sizing: border-box;
}

.generatedUserIdInfo {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-inline-size: 0;
}

.generatedUserIdLabelRow {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-block-end: 6px;
  color: var(--primary-text-color);
}

.generatedUserIdLabel {
  font-size: 0.95rem;
  font-weight: 500;
}

.generatedUserIdValue {
  overflow-wrap: anywhere;
  color: var(--primary-text-color);
  font-family: monospace;
  user-select: text;
  text-align: center;
}

.generatedUserIdValueRow {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
</style>
