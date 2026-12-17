<template>
  <nav
    v-if="targets.length > 0"
    class="relatedSettings"
    :aria-label="t('Settings.Related Settings')"
  >
    <span
      class="relatedSettingsTitle"
      aria-hidden="true"
    >{{ t('Settings.Related Settings') }}</span>
    <ul class="relatedSettingsList">
      <li
        v-for="target in targets"
        :key="target.key"
      >
        <button
          type="button"
          class="relatedSettingsLink"
          @click="navigation.open(target.target)"
        >
          <FtIcon
            :icon="['fas', 'arrow-right']"
            class="relatedSettingsIcon"
            aria-hidden="true"
          />
          <span class="relatedSettingsText">
            <span class="relatedSettingsLabel">{{ target.label }}</span>
            <span class="relatedSettingsLocation">{{ target.location }}</span>
          </span>
        </button>
      </li>
    </ul>
  </nav>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import { RELATED_SETTINGS } from '../../helpers/relatedSettings'
import { settingsSearchNavigationKey } from '../../helpers/settingsSearch'

const props = defineProps({
  /** A topic from `RELATED_SETTINGS` */
  topic: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

// Missing outside the Settings window, such as in the tutorial
const navigation = inject(settingsSearchNavigationKey, null)

// Settings this platform or the current state hide have no search entry, so
// their links are left out.
const targets = computed(() => {
  if (navigation === null) return []
  return RELATED_SETTINGS[props.topic].flatMap(({ key, settingKey }) => {
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    const label = t(key)
    const target = navigation.find([label], settingKey)
    if (target === null) return []
    return [{
      key: `${target.section}:${label}`,
      label,
      location: navigation.locationLabel(target),
      target
    }]
  })
})
</script>

<style scoped src="./FtRelatedSettings.css" />
