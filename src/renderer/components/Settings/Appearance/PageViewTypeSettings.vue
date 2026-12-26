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
        <FtSettingSelectRow
          v-for="page in pages"
          :key="page.id"
          :setting="page.settingId"
          :title="page.label"
          :icon="page.icon"
          :select-names="pageViewTypeNames"
          :select-values="PAGE_VIEW_TYPE_VALUES"
          :option-icons="PAGE_VIEW_TYPE_OPTION_ICONS"
        />
      </div>
    </FtSettingsSection>
  </FtSettingsSubpage>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtSettingSelectRow from '../../FtSettingSelectRow/FtSettingSelectRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'

import store from '../../../store/index'
import { PAGE_VIEW_TYPE_OPTION_ICONS, useViewTypeNames } from '../../../composables/useListType'
import { LIST_TYPE_PAGES, VIEW_TYPE_VALUES } from '../../../../pageListTypes'
import { filterAvailableNavigationItems } from '../../../../navigationAvailability'

const { t } = useI18n()

const open = ref(false)

// An empty value follows the global view type.
const PAGE_VIEW_TYPE_VALUES = ['', ...VIEW_TYPE_VALUES]
const { pageViewTypeNames } = useViewTypeNames()

// Pages that can open, including those left out of the navigation.
const pages = computed(() => {
  const available = new Set(filterAvailableNavigationItems(LIST_TYPE_PAGES.map(page => page.id), store.getters.getNavigationAvailability))
  return LIST_TYPE_PAGES.filter(page => available.has(page.id))
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- labelKey is a static key from the navigation item definitions.
    .map(page => ({ ...page, label: t(page.labelKey) }))
})
</script>
