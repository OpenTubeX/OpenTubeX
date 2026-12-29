<template>
  <span
    v-if="shown"
    class="newSettingBadge"
    :title="t('Settings.New Settings.Description')"
  >{{ t('Global.New') }}</span>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'

const NEW_SETTINGS = new Set(process.env.NEW_SETTINGS)

const props = defineProps({
  settingKey: {
    type: String,
    default: ''
  }
})

const { t } = useI18n()

const shown = computed(() => store.getters.getShowNewSettingIndicators && NEW_SETTINGS.has(props.settingKey))
</script>

<style scoped>
.newSettingBadge {
  background-color: var(--primary-color);
  border-radius: var(--shape-corner-full);
  color: var(--text-with-main-color);
  cursor: help;
  display: inline-block;
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  margin-inline: 4px;
  padding-inline: 7px;
  vertical-align: middle;
  white-space: nowrap;
}
</style>
