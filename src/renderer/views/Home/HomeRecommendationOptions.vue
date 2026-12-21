<template>
  <FtIconButton
    class="recommendationOptions"
    :title="t('Display Label', { label: t('Home Page.Recommended for you'), value: t('Video.More Options') })"
    force-dropdown
    mobile-sheet
    dropdown-position-x="left"
    dropdown-portal
    dropdown-class="recommendationOptionsPopover"
    theme="base-no-default"
  >
    <template #dropdown-header>
      <div
        :id="`${id}-discovery`"
        class="recommendationDiscoveryHeading"
      >
        {{ t('Home Page.Discovery') }}
      </div>
    </template>
    <template #default>
      <RecommendationOptionsSheet
        ref="sheet"
        v-slot="{ phone }"
        :title="t('Home Page.Recommended for you')"
      >
        <div class="recommendationSettings">
          <!-- The dropdown shows this in its fixed header -->
          <div
            v-if="phone"
            :id="`${id}-discovery`"
            class="recommendationDiscoveryHeading"
          >
            {{ t('Home Page.Discovery') }}
          </div>
          <div
            class="recommendationDiscovery"
            role="radiogroup"
            :aria-labelledby="`${id}-discovery`"
          >
            <div class="recommendationChoices">
              <label
                v-for="choice in choices"
                :key="choice.value"
                class="recommendationChoice"
                :title="choice.description"
              >
                <input
                  type="radio"
                  :name="id"
                  :value="choice.value"
                  :checked="exploration === choice.value"
                  :aria-describedby="`${id}-description-${choice.value}`"
                  @change="emit('update:exploration', choice.value)"
                >
                <span>
                  <FtIcon
                    :icon="choice.icon"
                    aria-hidden="true"
                  />
                  {{ choice.label }}
                </span>
              </label>
            </div>
            <div class="recommendationDiscoveryDescriptions">
              <p
                v-for="choice in choices"
                :id="`${id}-description-${choice.value}`"
                :key="choice.value"
                :class="{ active: exploration === choice.value }"
              >
                {{ choice.description }}
              </p>
            </div>
          </div>
          <div
            class="recommendationSavedVideos"
            role="radiogroup"
            :aria-labelledby="`${id}-saved`"
            :aria-describedby="`${id}-saved-description`"
          >
            <div
              :id="`${id}-saved`"
              class="recommendationSettingHeading"
            >
              {{ t('Home Page.Hide saved videos') }}
            </div>
            <div class="recommendationChoices">
              <label
                v-for="choice in savedChoices"
                :key="choice.value"
                class="recommendationChoice"
              >
                <input
                  type="radio"
                  :name="`${id}-saved`"
                  :value="choice.value"
                  :checked="hideSaved === choice.value"
                  @change="emit('update:hideSaved', choice.value)"
                >
                <span>
                  <FtIcon
                    :icon="choice.icon"
                    aria-hidden="true"
                  />
                  {{ choice.label }}
                </span>
              </label>
            </div>
            <p
              :id="`${id}-saved-description`"
              class="recommendationSettingDescription"
            >
              {{ t('Home Page.Hide saved videos description') }}
            </p>
          </div>
          <div class="recommendationToggles">
            <FtToggleSwitch
              :label="t('Home Page.Show in full on the overview')"
              :description="fullLocked ? t('Home Page.Show in full on the overview only section description') : t('Home Page.Show in full on the overview description')"
              :icon="['fas', 'border-all']"
              :default-value="full"
              :disabled="fullLocked"
              compact
              trailing
              controlled
              @change="value => emit('update:full', value)"
            />
            <FtToggleSwitch
              :label="t('Home Page.Hide music')"
              :description="t('Home Page.Hide music in recommendations description')"
              :icon="['fas', 'music']"
              :default-value="hideMusic"
              compact
              trailing
              controlled
              @change="value => emit('update:hideMusic', value)"
            />
            <FtToggleSwitch
              :label="t('Home Page.Hide subscribed channels')"
              :description="t('Home Page.Hide subscribed channels description')"
              :icon="['fas', 'subscriptions']"
              :default-value="hideSubscribed"
              compact
              trailing
              controlled
              @change="value => emit('update:hideSubscribed', value)"
            />
          </div>
          <div class="recommendationSettingsActions">
            <button
              type="button"
              @click="reset"
            >
              <FtIcon
                :icon="['fas', 'arrow-rotate-left']"
                aria-hidden="true"
              />
              <span>{{ t('Home Page.Reset recommendations') }}</span>
            </button>
            <button
              type="button"
              @click="emit('disable')"
            >
              <FtIcon
                :icon="['fas', 'power-off']"
                aria-hidden="true"
              />
              <span>{{ t('Home Page.Turn off recommendations') }}</span>
            </button>
          </div>
        </div>
      </RecommendationOptionsSheet>
    </template>
  </FtIconButton>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import RecommendationOptionsSheet from '../../components/RecommendationOptionsSheet.vue'

defineProps({
  exploration: { type: Number, required: true },
  hideSaved: { type: String, required: true },
  hideMusic: { type: Boolean, required: true },
  hideSubscribed: { type: Boolean, required: true },
  /** Whether the overview shows the whole feed instead of a row */
  full: { type: Boolean, required: true },
  /** Home shows only this section, which then always shows in full */
  fullLocked: { type: Boolean, default: false },
})
const emit = defineEmits(['update:full', 'update:exploration', 'update:hideSaved', 'update:hideMusic', 'update:hideSubscribed', 'reset', 'disable'])
const { t } = useI18n()
const id = useId()
const sheet = useTemplateRef('sheet')
const choices = computed(() => [
  {
    label: t('Home Page.Familiar'),
    description: t('Home Page.Familiar description'),
    icon: ['fas', 'house'],
    value: 0,
  },
  {
    label: t('Home Page.Balanced'),
    description: t('Home Page.Balanced description'),
    icon: ['fas', 'right-left'],
    value: 0.2,
  },
  {
    label: t('Home Page.Explore'),
    description: t('Home Page.Explore description'),
    icon: ['fas', 'globe'],
    value: 0.5,
  },
])
const savedChoices = computed(() => [
  { label: t('Home Page.Hide saved off'), icon: ['fas', 'eye'], value: 'off' },
  { label: t('Home Page.Hide saved favorites and Watch Later'), icon: ['fas', 'heart'], value: 'favoritesAndWatchLater' },
  { label: t('Home Page.Hide saved all playlists'), icon: ['fas', 'bookmark'], value: 'allPlaylists' },
])

function reset() {
  // Closing the sheet or dropdown returns focus to the button. The feed
  // reloads once the phone sheet has slid out, not under its animation.
  sheet.value.close(() => emit('reset'))
}
</script>

<style src="../../components/recommendationOptions.css" />
