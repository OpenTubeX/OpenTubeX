<template>
  <ActionListCustomizer
    :definitions="definitions"
    :get-items="() => store.getters.getNavigationItems"
    :default-items="DEFAULT_NAVIGATION_ITEMS"
    :update-items="updateItems"
    item-id-attribute="data-navigation-item-id"
    :add-label="t('Settings.General Settings.Navigation.Add Item')"
  />
  <div class="fixedNavigationOptions">
    <template v-if="props.layout === 'mobile'">
      <FtToggleSwitch
        :label="t('Settings.General Settings.Navigation.Hide Navigation Bar On Scroll')"
        :compact="true"
        :default-value="!alwaysShowNavigationBar"
        setting-key="alwaysShowNavigationBar"
        @change="store.dispatch('updateAlwaysShowNavigationBar', !$event)"
      />
      <FtToggleSwitch
        :label="t('Settings.General Settings.Navigation.Floating Navigation Bar')"
        :compact="true"
        :default-value="floatingNavigationBar"
        setting-key="floatingNavigationBar"
        @change="store.dispatch('updateFloatingNavigationBar', $event)"
      />
      <FtSelect
        class="navigationBarLabelsSelect"
        :placeholder="t('Settings.General Settings.Navigation.Navigation Bar Labels')"
        :value="navigationBarLabels"
        :select-names="navigationBarLabelNames"
        :select-values="NAVIGATION_BAR_LABEL_VALUES"
        :icon="['fas', 'font']"
        setting-key="navigationBarLabels"
        @change="store.dispatch('updateNavigationBarLabels', $event)"
      />
      <FtSelect
        v-if="showPhoneHistoryButtons"
        class="phoneHistoryButtonsSelect"
        :placeholder="t('Settings.General Settings.Navigation.Phone History Buttons.Phone History Buttons')"
        :value="phoneHistoryButtons"
        :select-names="phoneHistoryButtonNames"
        :select-values="PHONE_HISTORY_BUTTON_VALUES"
        :icon="['fas', 'arrow-right']"
        setting-key="phoneHistoryButtons"
        @change="store.dispatch('updatePhoneHistoryButtons', $event)"
      />
    </template>
    <FtToggleSwitch
      v-else
      :label="t('Settings.General Settings.Navigation.Show Active Subscriptions')"
      :compact="true"
      :default-value="!hideActiveSubscriptions"
      setting-key="hideActiveSubscriptions"
      @change="store.dispatch('updateHideActiveSubscriptions', !$event)"
    />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import ActionListCustomizer from '../ActionListCustomizer/ActionListCustomizer.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { usesCapacitorTabletLayout } from '../../helpers/capacitorLayout'
import {
  DEFAULT_NAVIGATION_ITEMS,
  NAVIGATION_ITEM_DEFINITIONS,
} from '../../../navigationItems'

const props = defineProps({
  // The navigation the preview shows, whose options are listed.
  layout: {
    type: String,
    default: 'desktop',
    validator: value => ['desktop', 'mobile'].includes(value)
  }
})

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const definitions = computed(() => NAVIGATION_ITEM_DEFINITIONS
  .filter(item => (!item.requiresLocalApi || process.env.SUPPORTS_LOCAL_API) && (!item.requiresYtDlp || supportsYtDlp))
  // Turned off, the Twitch page can't be added either
  .filter(item => item.id !== 'twitch' || store.getters.getEnableTwitchPage)
  .filter(item => item.id !== 'notes' || store.getters.getEnableTimestampNotes))
const hideActiveSubscriptions = computed(() => store.getters.getHideActiveSubscriptions)
const alwaysShowNavigationBar = computed(() => store.getters.getAlwaysShowNavigationBar)
const NAVIGATION_BAR_LABEL_VALUES = ['all', 'active', 'none']
const navigationBarLabels = computed(() => store.getters.getNavigationBarLabels)
const navigationBarLabelNames = computed(() => [
  t('Settings.General Settings.Navigation.All Labels'),
  t('Settings.General Settings.Navigation.Current Page Label'),
  t('Settings.General Settings.Navigation.No Labels'),
])
const floatingNavigationBar = computed(() => store.getters.getFloatingNavigationBar)
// The phone layout hides the history arrows to save space, since the system
// Back gesture goes back. Tablets and desktop windows always show them, so
// only the phone layout offers the choice.
const automaticTabletViewport = usePhoneLayout('(min-width: 768px)')
const showPhoneHistoryButtons = computed(() => !!process.env.IS_CAPACITOR && !store.getters.getTvLayout &&
  !usesCapacitorTabletLayout(store.getters.getCapacitorLayoutMode, automaticTabletViewport.value))
const PHONE_HISTORY_BUTTON_VALUES = ['none', 'forward', 'both']
const phoneHistoryButtons = computed(() => store.getters.getPhoneHistoryButtons)
const phoneHistoryButtonNames = computed(() => [
  t('Settings.General Settings.Navigation.Phone History Buttons.Hidden'),
  t('Settings.General Settings.Navigation.Phone History Buttons.Forward Only'),
  t('Settings.General Settings.Navigation.Phone History Buttons.Back and Forward'),
])

async function updateItems(items) {
  const saved = await store.dispatch('updateNavigationItems', items)

  // A failed re-add can roll back to a persisted list without Home.
  if (store.getters.getNavigationItems.includes('home')) return saved
  if (process.env.IS_ELECTRON) {
    await store.dispatch('redirectHomeTabsToLandingPage')
  } else if (route.path === '/home') {
    await router.replace({ path: `/${store.getters.getLandingPage}` })
  }
  return saved
}
</script>

<style scoped>
.navigationBarLabelsSelect,
.phoneHistoryButtonsSelect {
  /* Fill the row, so the long label stays readable. */
  inline-size: auto;
  margin-block: 16px 8px;
  margin-inline: 8px;
}

.fixedNavigationOptions {
  align-items: stretch;
  background: color-mix(in srgb, var(--primary-text-color) 6%, var(--card-bg-color));
  border-radius: var(--shape-corner-large-increased);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  inline-size: 100%;
  margin-block: 8px 20px;
  margin-inline: auto;
  max-inline-size: 720px;
  min-block-size: 56px;
  padding-block: 8px;
  padding-inline: 12px;
  user-select: none;
}
</style>
