<template>
  <!-- The switch itself stays the keyboard's way to toggle it. -->
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
  <div
    ref="row"
    class="settingsRow"
    :class="{ stacked, switchRow: control?.isSwitch, subpageRow: subpage !== '' }"
    @click="toggleSwitch"
  >
    <span
      v-if="icon || $slots.icon"
      class="settingsIconTile settingsRowIcon"
      aria-hidden="true"
    >
      <slot name="icon">
        <FtIcon :icon="icon" />
      </slot>
    </span>
    <div class="settingsRowText">
      <span
        :id="titleId"
        class="settingsRowTitle"
      >
        {{ title }}
        <FtPerformanceImpact
          v-if="control"
          class="settingsRowPerformanceImpact"
          compact
          :setting-key="control.settingKey"
        />
        <FtNewSettingBadge
          v-if="control || settingKey !== ''"
          :setting-key="control?.settingKey ?? settingKey"
        />
        <FtTooltip
          v-if="tooltip"
          class="settingsRowTooltip"
          position="top"
          :tooltip="tooltip"
          allow-newlines
        />
      </span>
      <p
        v-if="description"
        :id="descriptionId"
        class="settingsRowDescription"
      >
        {{ description }}
      </p>
    </div>
    <div class="settingsRowControl">
      <!-- Covers the whole row, so the row opens its subpage wherever it is clicked. -->
      <button
        v-if="subpage !== ''"
        type="button"
        class="settingsRowSubpageButton"
        :data-settings-subpage="subpage"
        :aria-labelledby="titleId"
        :aria-describedby="description ? descriptionId : null"
        @click="emit('open')"
      >
        <FtIcon
          class="settingsRowChevron"
          :icon="['fas', 'angle-right']"
        />
      </button>
      <slot
        v-else
        :title-id="titleId"
      />
    </div>
    <!-- Controls that refine the row's setting, such as a slider for its
         amount, below the text and control. -->
    <div
      v-if="$slots.details"
      class="settingsRowDetails"
    >
      <SettingsRowDetails>
        <slot name="details" />
      </SettingsRowDetails>
    </div>
  </div>
</template>

<script setup>
import { computed, defineComponent, provide, shallowRef, useId, useTemplateRef } from 'vue'
import { FtIcon } from '@opentubex/icons'

import FtNewSettingBadge from '../FtNewSettingBadge/FtNewSettingBadge.vue'
import FtPerformanceImpact from '../FtPerformanceImpact/FtPerformanceImpact.vue'
import FtTooltip from '../FtTooltip/FtTooltip.vue'
import { SETTINGS_ROW_CONTROL, SETTINGS_ROW_DESCRIPTION_ID } from './settingsRowContext'

const props = defineProps({
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  // Details too long for the description, shown beside the title
  tooltip: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    default: null
  },
  // Puts the control below the text, for wide controls such as chip groups
  stacked: {
    type: Boolean,
    default: false
  },
  // Makes the row open the subpage with this `data-settings-subpage` name instead of holding a control
  subpage: {
    type: String,
    default: ''
  },
  // The setting that a row without a control stands for, such as one that opens a subpage for it
  settingKey: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['open'])

const id = useId()
const titleId = `${id}-title`
const descriptionId = `${id}-description`

// The row's control is described by the description beside its title.
provide(SETTINGS_ROW_DESCRIPTION_ID, computed(() => props.description ? descriptionId : null))

// The control hands its badges to the title, so it alone ends the row.
/** @type {import('vue').ShallowRef<import('./settingsRowContext').SettingsRowControl | null>} */
const control = shallowRef(null)
provide(SETTINGS_ROW_CONTROL, (value) => { control.value = value })

// Controls in the details, such as a switch for a setting that depends on the
// row's, keep their own label, description and badges instead of the row's.
const SettingsRowDetails = defineComponent({
  setup(_props, { slots }) {
    provide(SETTINGS_ROW_DESCRIPTION_ID, null)
    provide(SETTINGS_ROW_CONTROL, null)
    return () => slots.default?.()
  }
})

const row = useTemplateRef('row')

/**
 * The whole row toggles its switch, as in Material settings lists. Links,
 * buttons, and the details' controls keep their own clicks, and selecting the
 * row's text doesn't toggle it.
 * @param {MouseEvent} event
 */
function toggleSwitch(event) {
  if (!control.value?.isSwitch) return
  if (event.target.closest('a, button, input, label, select, textarea, [role="button"], .settingsRowDetails')) return
  if (!document.getSelection()?.isCollapsed) return
  row.value.querySelector(':scope > .settingsRowControl .switch-input:not(:disabled)')?.click()
}
</script>

<style scoped src="./settingsIconTile.css" />
<style scoped src="./FtSettingsRow.css" />
