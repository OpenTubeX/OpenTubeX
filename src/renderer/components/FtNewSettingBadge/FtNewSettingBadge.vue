<template>
  <FtNewContentDot
    v-if="shown"
    ref="dot"
    class="newSettingBadge"
    :label="t('Settings.New Settings.Description')"
  />
</template>

<script setup>
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtNewContentDot from '../FtNewContentDot/FtNewContentDot.vue'
import store from '../../store/index'

// The elements that hold a setting's control together with its badge
const SETTING_ELEMENTS = '.settingChip, .switch-ctn, .select, .pure-material-slider, .ft-input-component, .pure-checkbox, .settingsRow'

const props = defineProps({
  settingKey: {
    type: String,
    default: ''
  }
})

const { t } = useI18n()

const shown = computed(() => store.getters.getShowNewSettingIndicators && store.getters.getUnseenNewSettings.has(props.settingKey))

// Changing a setting marks it as seen in the store. This also covers looking
// at it, such as opening a select or a subpage.
const dot = useTemplateRef('dot')
watch(dot, (dot, _previous, onCleanup) => {
  const setting = dot?.$el.closest(SETTING_ELEMENTS)
  if (!setting) return

  const markSeen = () => { store.dispatch('markNewSettingsSeen', [props.settingKey]) }
  // Selects open with these keys without a click.
  const markSeenByKey = (event) => {
    if (event.key === 'Enter' || event.key === ' ' || (event.altKey && ['ArrowDown', 'ArrowUp'].includes(event.key))) markSeen()
  }
  setting.addEventListener('click', markSeen)
  setting.addEventListener('keydown', markSeenByKey)
  onCleanup(() => {
    setting.removeEventListener('click', markSeen)
    setting.removeEventListener('keydown', markSeenByKey)
  })
}, { flush: 'post' })
</script>

<style scoped>
.newSettingBadge {
  block-size: 6px;
  cursor: help;
  flex-shrink: 0;
  inline-size: 6px;
  margin-inline: 6px 4px;
  vertical-align: middle;
}
</style>
