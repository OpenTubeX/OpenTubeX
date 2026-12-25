<template>
  <FtSettingsRow
    :title="title"
    :description="description"
    :icon="icon"
    :subpage="subpage"
    @open="openCustomizer"
  />

  <FtSettingsSubpage
    :open="open"
    :title="title"
    :icon="icon"
    flush
    @close="open = false"
  >
    <template #breadcrumb-action>
      <FtSyncedSettingIndicator
        v-if="activeSyncKey && !listsTabs"
        :key="activeSyncKey"
        :setting-key="activeSyncKey"
      />
    </template>
    <div class="interfaceCustomizer">
      <!-- A customizer with one tab shows it without a tab bar. -->
      <InterfaceCustomizerTabs
        v-if="hasTabs && !showsListedTab"
        :id-prefix="idPrefix"
        :label="title"
        :tabs="tabs"
        :active-tab-id="activeTabId"
        :measuring="listsTabs"
        @select="selectTab"
        @labels-fit="handleTabsFit"
      />
      <div
        v-if="listsTabs"
        ref="tabListRef"
        v-overlay-scrollbars
        class="customizerTabList"
      >
        <div
          ref="tabListContentRef"
          class="customizerTabListContent"
        >
          <FtSettingsSection
            :title="title"
            hide-title
          >
            <div class="settingsRows">
              <FtSettingsRow
                v-for="tab in tabs"
                :key="tab.id"
                :title="tab.label"
                :icon="tab.icon"
                :subpage="`${subpage}-${tab.id}`"
                @open="openListedTab(tab.id)"
              />
            </div>
          </FtSettingsSection>
        </div>
      </div>
      <InterfaceCustomizerPanel
        v-else
        :id="`${idPrefix}-panel`"
        v-model:preview-mode="activePreviewMode"
        :role="hasTabs ? 'tabpanel' : null"
        :aria-labelledby="hasTabs ? `${idPrefix}-tab-${activeTabId}` : null"
        :tab="activeTab"
        :scroll-tops="editorScrollTops"
      />
    </div>
  </FtSettingsSubpage>

  <FtSettingsSubpage
    :open="open && showsListedTab"
    :title="activeTab.label"
    :icon="activeTab.icon"
    flush
    @close="closeListedTab"
  >
    <template #breadcrumb-action>
      <FtSyncedSettingIndicator
        v-if="activeSyncKey"
        :key="activeSyncKey"
        :setting-key="activeSyncKey"
      />
    </template>
    <div class="interfaceCustomizer">
      <InterfaceCustomizerTabs
        :id-prefix="idPrefix"
        :label="title"
        :tabs="tabs"
        :active-tab-id="activeTabId"
        measuring
        @select="selectTab"
        @labels-fit="handleTabsFit"
      />
      <InterfaceCustomizerPanel
        :id="`${idPrefix}-panel`"
        v-model:preview-mode="activePreviewMode"
        :tab="activeTab"
        :scroll-tops="editorScrollTops"
      />
    </div>
  </FtSettingsSubpage>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsSubpage from '../../../FtSettingsSubpage/FtSettingsSubpage.vue'
import FtSyncedSettingIndicator from '../../../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import InterfaceCustomizerPanel from './InterfaceCustomizerPanel.vue'
import InterfaceCustomizerTabs from './InterfaceCustomizerTabs.vue'

import store from '../../../../store/index'
import { usePhoneLayout } from '../../../../composables/usePhoneLayout'
import { useScrollClamp } from '../../../../composables/useScrollClamp'

const props = defineProps({
  // The `data-settings-subpage` name of the launcher, which settings search opens
  subpage: {
    type: String,
    required: true
  },
  // Names the launcher and the subpage
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    required: true
  },
  // The editors that this launcher opens
  tabIds: {
    type: Array,
    required: true,
    validator: value => value.length > 0 && value.every(id => [
      'navigation', 'quickSettings', 'subscriptionTabs', 'controlBar', 'fullscreenActions', 'miniPlayer',
      'mediaNotification'
    ].includes(id))
  }
})

const { t } = useI18n()
const idPrefix = `interface-customizer-${useId().replaceAll(':', '')}`
const open = ref(false)
const usesPhoneLayout = usePhoneLayout()

// The side navigation switches to the bottom bar at this width.
const mobileNavigationLayout = window.matchMedia('(max-width: 680px)')
const usesMobileNavigation = ref(mobileNavigationLayout.matches)

function handleMobileNavigationLayoutChange(event) {
  usesMobileNavigation.value = event.matches
}

onMounted(() => mobileNavigationLayout.addEventListener('change', handleMobileNavigationLayoutChange))
onBeforeUnmount(() => mobileNavigationLayout.removeEventListener('change', handleMobileNavigationLayoutChange))

const tabs = computed(() => {
  const playingMode = { id: 'window', icon: ['fas', 'play'], label: t('Settings.Interface Customizer.Playing') }
  // Outside the phone layout, the playing preview of the controls shows the player menu open.
  const playingModes = [
    playingMode,
    ...(usesPhoneLayout.value ? [{ id: 'menu', icon: ['fas', 'gear'], label: t('Settings.Interface Customizer.Player Menu') }] : []),
  ]
  const fullscreenMode = { id: 'fullscreen', icon: ['fas', 'expand'], label: t('Settings.Interface Customizer.Fullscreen') }
  const desktopMode = { id: 'desktop', icon: ['fas', 'display'], label: t('Settings.Interface Customizer.Desktop') }
  const mobileMode = { id: 'mobile', icon: ['fas', 'smartphone'], label: t('Settings.Interface Customizer.Mobile') }
  return [
    {
      id: 'navigation',
      icon: ['fas', 'bars'],
      label: t('Settings.General Settings.Navigation.Navigation'),
      syncKey: 'navigationItems',
      previewModes: [desktopMode, mobileMode],
      // Start with the layout the app is currently using.
      defaultPreviewMode: usesMobileNavigation.value ? 'mobile' : 'desktop',
    },
    {
      id: 'quickSettings',
      icon: ['fas', 'sliders'],
      label: t('Settings.Quick Settings.Quick Settings'),
      syncKey: 'quickSettings',
      previewModes: [],
    },
    {
      id: 'subscriptionTabs',
      icon: ['fas', 'subscriptions'],
      // The short page name keeps the narrow tab row on one line.
      label: t('Subscriptions.Subscriptions'),
      syncKey: 'subscriptionTabs',
      previewModes: [],
    },
    {
      id: 'controlBar',
      icon: ['fas', 'control-bar'],
      label: t('Settings.Control Bar.Title'),
      // Each device keeps its own control bar, so this tab offers no sync toggle.
      syncKey: null,
      // Buttons removed from the control bar move into the player menu.
      // The Rotate Screen button only shows in fullscreen.
      previewModes: process.env.IS_CAPACITOR && store.getters.getShowRotateScreenButton
        ? [...playingModes, fullscreenMode]
        : playingModes,
    },
    {
      id: 'fullscreenActions',
      icon: ['fas', 'expand'],
      label: t('Settings.Fullscreen Actions.Title'),
      syncKey: 'fullscreenActions',
      previewModes: [fullscreenMode],
    },
    {
      id: 'miniPlayer',
      icon: ['fas', 'picture-in-picture'],
      label: t('Settings.Mini Player Controls.Title'),
      // The desktop and mobile mini players keep their own controls.
      syncKey: { desktop: 'floatingMiniPlayerControls', mobile: 'phoneMiniPlayerControls' },
      previewModes: [desktopMode, mobileMode],
      // Start with the mini player this device shows.
      defaultPreviewMode: process.env.IS_CAPACITOR ? 'mobile' : 'desktop',
    },
    {
      id: 'mediaNotification',
      icon: ['fas', 'bell-plain'],
      label: t('Settings.Media Notification.Title'),
      syncKey: 'mediaNotificationButtons',
      // Videos with previous and next leave fewer places for the other buttons.
      previewModes: [
        { id: 'playlist', icon: ['fas', 'list'], label: t('Settings.Media Notification.Playlist') },
        { id: 'single', icon: ['fas', 'play'], label: t('Settings.Media Notification.Single Video') },
      ],
    },
  ].filter(tab => props.tabIds.includes(tab.id))
})
const hasTabs = computed(() => tabs.value.length > 1)

// Opens on the first of its tabs.
const selectedTabId = ref(null)
const activeTabId = computed(() => (
  tabs.value.some(tab => tab.id === selectedTabId.value) ? selectedTabId.value : tabs.value[0].id
))
const activeTab = computed(() => tabs.value.find(tab => tab.id === activeTabId.value))

// Each tab remembers the preview state last chosen for it.
const previewModes = reactive({})
const activePreviewMode = computed({
  get() {
    const modes = activeTab.value.previewModes
    const remembered = previewModes[activeTabId.value]
    // The player menu state only exists in the phone layout.
    return modes.some(mode => mode.id === remembered)
      ? remembered
      : activeTab.value.defaultPreviewMode ?? modes[0]?.id
  },
  set(modeId) {
    previewModes[activeTabId.value] = modeId
  }
})

const activeSyncKey = computed(() => {
  const syncKey = activeTab.value.syncKey
  return syncKey !== null && typeof syncKey === 'object' ? syncKey[activePreviewMode.value] : syncKey
})

/** @type {Map<string, number>} */
const editorScrollTops = new Map()

/** Whether the tab bar fits its labels. Where it doesn't, the customizer lists its tabs and opens them as subpages. */
const tabsFit = ref(true)
const listsTabs = computed(() => hasTabs.value && !tabsFit.value)
const listedTabOpen = ref(false)
const showsListedTab = computed(() => listsTabs.value && listedTabOpen.value)
useScrollClamp(useTemplateRef('tabListRef'), useTemplateRef('tabListContentRef'))

function openCustomizer() {
  listedTabOpen.value = false
  editorScrollTops.clear()
  open.value = true
}

function selectTab(tabId) {
  selectedTabId.value = tabId
  listedTabOpen.value = true
}

function openListedTab(tabId) {
  selectTab(tabId)
  focusShownView()
}

function closeListedTab() {
  listedTabOpen.value = false
  focusShownView()
}

/** Showing another view removes the focused control, so the open panel, its row in the list or its tab takes the focus. */
async function focusShownView() {
  await nextTick()
  let selector = `#${idPrefix}-tab-${activeTabId.value}`
  if (showsListedTab.value) selector = `#${idPrefix}-panel`
  else if (listsTabs.value) selector = `[data-settings-subpage="${props.subpage}-${activeTabId.value}"]`
  document.querySelector(selector)?.focus({ preventScroll: true })
}

/**
 * Where the tabs stop fitting because the window narrowed, the open tab stays
 * open instead of giving way to the list.
 * @param {boolean} fits
 * @param {boolean} resized
 */
function handleTabsFit(fits, resized) {
  if (fits === tabsFit.value) return
  if (!fits && resized) listedTabOpen.value = true
  tabsFit.value = fits
  if (document.activeElement?.closest('.interfaceCustomizer')) focusShownView()
}
</script>

<style scoped src="./InterfaceCustomizer.css" />
