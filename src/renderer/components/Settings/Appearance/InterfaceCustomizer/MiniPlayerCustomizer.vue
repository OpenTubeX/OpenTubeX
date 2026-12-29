<template>
  <div class="miniPlayerCustomizer">
    <div class="miniPlayerSwitches">
      <FtToggleSwitch
        v-for="option in switches"
        :key="`${layout}-${option.id}`"
        :label="option.label"
        :compact="true"
        :default-value="controls.includes(option.id)"
        :data-mini-player-switch="option.id"
        @change="toggleSwitch(option.id, $event)"
      />
    </div>
    <ActionListCustomizer
      :key="layout"
      :definitions="MINI_PLAYER_BUTTON_DEFINITIONS"
      :get-items="() => buttons"
      :default-items="getMiniPlayerButtons(defaults)"
      :update-items="updateButtons"
      item-id-attribute="data-mini-player-control"
      :add-label="t('Settings.Mini Player Controls.Add Button')"
    />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ActionListCustomizer from '../../../ActionListCustomizer/ActionListCustomizer.vue'
import FtToggleSwitch from '../../../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../../../store/index'
import {
  DEFAULT_FLOATING_MINI_PLAYER_CONTROLS,
  DEFAULT_PHONE_MINI_PLAYER_CONTROLS,
  getMiniPlayerButtons,
  MINI_PLAYER_BUTTON_DEFINITIONS,
  MINI_PLAYER_SWITCH_DEFINITIONS,
} from '../../../../helpers/miniPlayerControls'

const props = defineProps({
  /** 'desktop' for the floating mini player, 'mobile' for the bar of the mobile apps */
  layout: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

const controls = computed(() => props.layout === 'mobile'
  ? store.getters.getPhoneMiniPlayerControls
  : store.getters.getFloatingMiniPlayerControls)
const defaults = computed(() => props.layout === 'mobile'
  ? DEFAULT_PHONE_MINI_PLAYER_CONTROLS
  : DEFAULT_FLOATING_MINI_PLAYER_CONTROLS)
const switches = computed(() => MINI_PLAYER_SWITCH_DEFINITIONS[props.layout === 'mobile' ? 'phone' : 'floating']
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  .map(option => ({ id: option.id, label: t(option.labelKey) })))
const buttons = computed(() => getMiniPlayerButtons(controls.value))

/**
 * @param {string[]} value
 * @returns {Promise<boolean>}
 */
function update(value) {
  return store.dispatch(props.layout === 'mobile' ? 'updatePhoneMiniPlayerControls' : 'updateFloatingMiniPlayerControls', value)
}

/** @param {string[]} items the buttons in their new order */
function updateButtons(items) {
  const shownSwitches = switches.value.map(({ id }) => id).filter(id => controls.value.includes(id))
  return update([...shownSwitches, ...items])
}

/**
 * @param {string} id
 * @param {boolean} shown
 */
function toggleSwitch(id, shown) {
  const others = controls.value.filter(control => control !== id)
  return update(shown ? [id, ...others] : others)
}
</script>

<style scoped>
.miniPlayerSwitches {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 24px;
  margin-block-end: 16px;
}

/* Phone widths stretch compact switches across their row, which would leave
   them at its start. */
.miniPlayerSwitches > .switch-ctn {
  inline-size: auto;
}

/* Too narrow for one row: line the switches up below each other. */
@media (width <= 680px) {
  .miniPlayerSwitches {
    flex-direction: column;
    inline-size: fit-content;
    margin-inline: auto;
  }
}
</style>
