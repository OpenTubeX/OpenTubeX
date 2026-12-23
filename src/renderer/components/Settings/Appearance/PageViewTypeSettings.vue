<template>
  <FtFlexBox>
    <FtButton
      data-settings-subpage="page-view-types"
      :label="t('Settings.General Settings.Video View Type.Per-Page View Types')"
      :icon="['fas', 'sliders']"
      @click="open = true"
    />
  </FtFlexBox>
  <FtSettingsSubpage
    :open="open"
    :title="t('Settings.General Settings.Video View Type.Per-Page View Types')"
    :icon="['fas', 'sliders']"
    @close="open = false"
  >
    <FtSettingsSection
      :title="t('Settings.General Settings.Video View Type.Per-Page View Types')"
      hide-title
    >
      <div class="settingsRows">
        <FtSettingsRow
          v-for="page in pages"
          :key="page.id"
          :title="page.label"
          :icon="page.icon"
        >
          <FtSelect
            hide-label
            :placeholder="page.label"
            :value="store.state.settings[page.settingId]"
            :setting-key="page.settingId"
            :select-names="pageViewTypeNames"
            :select-values="PAGE_VIEW_TYPE_VALUES"
            :option-icons="PAGE_VIEW_TYPE_OPTION_ICONS"
            @change="store.dispatch(defaultUpdaterId(page.settingId), $event)"
          />
        </FtSettingsRow>
      </div>
    </FtSettingsSection>
  </FtSettingsSubpage>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'

import store from '../../../store/index'
import { defaultUpdaterId } from '../../../store/modules/settings'
import { PAGE_VIEW_TYPE_OPTION_ICONS, useViewTypeNames } from '../../../composables/useListType'
import { LIST_TYPE_PAGES, VIEW_TYPE_VALUES } from '../../../../pageListTypes'
import { filterAvailableNavigationItems } from '../../../../navigationAvailability'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'

const { t } = useI18n()

const open = ref(false)

// An empty value follows the global view type.
const PAGE_VIEW_TYPE_VALUES = ['', ...VIEW_TYPE_VALUES]
const { pageViewTypeNames } = useViewTypeNames()

// Pages that can open, including those left out of the navigation.
const pages = computed(() => {
  const available = new Set(filterAvailableNavigationItems(LIST_TYPE_PAGES.map(page => page.id), {
    supportsLocalApi: !!process.env.SUPPORTS_LOCAL_API,
    backendPreference: store.getters.getBackendPreference,
    backendFallback: store.getters.getBackendFallback,
    showWatchStats: false,
    supportsYtDlp,
    enableTwitchPage: store.getters.getEnableTwitchPage,
    enableTimestampNotes: store.getters.getEnableTimestampNotes,
  }))
  return LIST_TYPE_PAGES.filter(page => available.has(page.id))
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- labelKey is a static key from the navigation item definitions.
    .map(page => ({ ...page, label: t(page.labelKey) }))
})
</script>
