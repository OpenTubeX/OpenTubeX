<template>
  <FtSettingPresetRow
    :title="t('Settings.Player Settings.Data Saver.Data Saver')"
    :description="t('Settings.Player Settings.Data Saver.Description')"
    :icon="['fas', 'gauge']"
    :presets="presets"
    :names="presetNames"
    :matches="savesAlike"
  >
    <template
      v-if="settings.length > 0"
      #details="{ preset }"
    >
      <FtSettingsDisclosure
        class="dataSaverDetails"
        data-settings-links
        :title="preset === 'custom' && settings.some(setting => !setting.savesData)
          ? t('Settings.Player Settings.Data Saver.Only Some Save Data')
          : t('Settings.Player Settings.Data Saver.Settings It Changes')"
        :open="startsOpen(preset)"
      >
        <ul class="dataSaverList">
          <li
            v-for="setting in settings"
            :key="setting.key"
          >
            <button
              type="button"
              class="dataSaverLink"
              @click="navigation.open(setting.target)"
            >
              <span class="dataSaverLabel">{{ setting.label }}</span>
              <span class="dataSaverValue">{{ setting.value }}</span>
              <span
                v-if="setting.savesData"
                class="dataSaverBadge"
              >
                <FtIcon :icon="['fas', 'check']" />
                {{ t('Settings.Player Settings.Data Saver.Saves Data') }}
              </span>
              <FtIcon
                :icon="['fas', 'angle-right']"
                class="dataSaverChevron"
              />
            </button>
          </li>
        </ul>
      </FtSettingsDisclosure>
    </template>
  </FtSettingPresetRow>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingPresetRow from '../../FtSettingPresetRow/FtSettingPresetRow.vue'
import FtSettingsDisclosure from '../../FtSettingsDisclosure/FtSettingsDisclosure.vue'

import store from '../../../store/index'
import { useQualityOptions } from '../../../composables/useQualityOptions'
import { DEFAULT_SETTINGS, defaultGetterId } from '../../../store/modules/settings'
import { getDataSaverPresets, getDataSaving } from '../../../helpers/settingPresets'
import { settingsSearchNavigationKey } from '../../../helpers/settingsSearch'
import { SYNC_SETTING_LABELS, SYNC_SETTING_VALUE_LABELS } from '../../../helpers/sync-setting-labels'

const { t } = useI18n()
const { defaultQuality } = useQualityOptions()

// Missing outside the Settings window, such as in the tutorial
const navigation = inject(settingsSearchNavigationKey, null)

const options = { supportsMeteredNetworks: !!process.env.IS_ANDROID }
const presets = getDataSaverPresets(DEFAULT_SETTINGS, options)
const presetNames = computed(() => ({
  off: t('Settings.Player Settings.Data Saver.Off'),
  metered: t('Settings.Player Settings.Data Saver.Metered'),
  always: t('Settings.Player Settings.Data Saver.Always'),
  custom: t('Settings.Player Settings.Data Saver.Custom')
}))

/**
 * @param {string} key
 * @param {unknown} value
 */
function dataSaving(key, value) {
  // Where auto quality is unavailable, a stored `auto` plays a fixed quality.
  return getDataSaving(key, key === 'defaultQuality' && value === 'auto' ? defaultQuality.value : value, options)
}

function savesAlike(key, value, otherValue) {
  return dataSaving(key, value) === dataSaving(key, otherValue)
}

/** @param {string} key */
function displayedValue(key) {
  if (key === 'defaultQuality') return defaultQuality.value
  const value = store.getters[defaultGetterId(key)]
  // Its switch is off where metered networks are unknown.
  return key === 'thumbnailDataSaverMode' && dataSaving(key, value) === 'off' ? 'off' : value
}

const settings = computed(() => {
  if (navigation === null) return []
  return Object.keys(presets.off).flatMap((key) => {
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    const label = t(SYNC_SETTING_LABELS[key])
    const target = navigation.find([label], key)
    if (target === null) return []
    const value = displayedValue(key)
    return [{
      key,
      label,
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
      value: key === 'bufferAhead' ? `${value}s` : t(SYNC_SETTING_VALUE_LABELS[key][value]),
      savesData: dataSaving(key, value) !== 'off',
      target
    }]
  })
})

/** @type {boolean | undefined} */
let openedAtFirst

/**
 * Explains Custom without a click, but only as the page opens: opening later
 * would move the row the user is changing.
 * @param {string} preset
 */
function startsOpen(preset) {
  openedAtFirst ??= preset === 'custom'
  return openedAtFirst
}
</script>

<style scoped src="./DataSaverSettings.css" />
