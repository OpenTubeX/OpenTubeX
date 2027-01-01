<template>
  <div
    class="customizerPanel"
    tabindex="-1"
  >
    <section
      class="customizerPreview"
      :aria-label="t('Settings.Interface Customizer.Preview')"
    >
      <FtTabs
        v-if="tab.previewModes.length > 1"
        class="previewModes"
        variant="segmented"
        stack-labels
        :aria-label="t('Settings.Interface Customizer.Preview')"
      >
        <button
          v-for="mode in tab.previewModes"
          :id="`${idPrefix}-preview-mode-${mode.id}`"
          :key="mode.id"
          type="button"
          role="tab"
          :aria-selected="mode.id === previewMode"
          :aria-controls="`${idPrefix}-preview`"
          :tabindex="mode.id === previewMode ? 0 : -1"
          :data-preview-mode="mode.id"
          :title="mode.label"
          @click="selectPreviewMode(mode.id)"
          @keydown.left.right.home.end="selectAdjacentTab"
        >
          <FtIcon
            :icon="mode.icon"
          />
          <span class="materialTabLabel">{{ mode.label }}</span>
        </button>
      </FtTabs>
      <div
        :id="`${idPrefix}-preview`"
        class="previewStage"
        :role="tab.previewModes.length > 1 ? 'tabpanel' : null"
        :aria-labelledby="tab.previewModes.length > 1 ? `${idPrefix}-preview-mode-${previewMode}` : null"
      >
        <NavigationPreview
          v-if="tab.id === 'navigation'"
          :layout="previewMode"
        />
        <div
          v-else-if="tab.id === 'quickSettings'"
          class="quickSettingsStage"
        >
          <FtQuickSettingsMenu preview />
        </div>
        <SubscriptionTabsPreview v-else-if="tab.id === 'subscriptionTabs'" />
        <WatchPagePreview v-else-if="tab.id === 'watchPage'" />
        <MiniPlayerPreview
          v-else-if="tab.id === 'miniPlayer'"
          :layout="previewMode"
        />
        <MediaNotificationPreview
          v-else-if="tab.id === 'mediaNotification'"
          :layout="previewMode"
          :buttons="previewMediaNotificationButtons"
        />
        <PlayerPreview
          v-else
          :state="previewMode"
          :menu="tab.id === 'controlBar'"
        />
      </div>
    </section>
    <div
      :key="tab.id"
      ref="editorScrollRef"
      v-overlay-scrollbars
      class="customizerEditorScroll"
    >
      <div
        ref="editorContentRef"
        class="customizerEditor"
      >
        <NavigationCustomizer
          v-if="tab.id === 'navigation'"
          :layout="previewMode"
        />
        <QuickSettingsCustomizer v-else-if="tab.id === 'quickSettings'" />
        <template v-else-if="tab.id === 'subscriptionTabs'">
          <p class="customizerHint">
            {{ t('Settings.Subscription Tabs.Hint') }}
          </p>
          <ActionListCustomizer
            :definitions="subscriptionTabDefinitions"
            :get-items="() => store.getters.getSubscriptionTabs"
            :default-items="DEFAULT_SUBSCRIPTION_TABS"
            :update-items="items => store.dispatch('updateSubscriptionTabs', items)"
            item-id-attribute="data-subscription-tab-id"
            reorder-only
            :disabled-items="hiddenSubscriptionTabs"
            :disabled-label="t('Settings.Subscription Tabs.Hidden')"
          />
        </template>
        <WatchPageCustomizer v-else-if="tab.id === 'watchPage'" />
        <ControlPlacementCustomizer v-else-if="tab.id === 'controlBar'" />
        <template v-else-if="tab.id === 'miniPlayer'">
          <p class="customizerHint">
            {{ previewMode === 'mobile'
              ? t('Settings.Mini Player Controls.Mobile Hint')
              : t('Settings.Mini Player Controls.Desktop Hint') }}
          </p>
          <MiniPlayerCustomizer :layout="previewMode" />
        </template>
        <template v-else-if="tab.id === 'mediaNotification'">
          <p class="customizerHint">
            {{ t('Settings.Media Notification.Hint') }}
          </p>
          <ActionListCustomizer
            :definitions="MEDIA_NOTIFICATION_BUTTON_DEFINITIONS"
            :get-items="() => store.getters.getMediaNotificationControls"
            :default-items="DEFAULT_MEDIA_NOTIFICATION_BUTTONS"
            :update-items="items => store.dispatch('updateMediaNotificationControls', items)"
            item-id-attribute="data-media-notification-button"
            :add-label="t('Settings.Media Notification.Add Button')"
            :empty-label="t('Settings.Media Notification.Empty')"
            :disabled-items="disabledMediaNotificationButtons"
            :disabled-label="t('Settings.Fullscreen Actions.Disabled')"
          />
        </template>
        <template v-else>
          <p class="customizerHint">
            {{ t('Settings.Fullscreen Actions.Availability Hint') }}
          </p>
          <ActionListCustomizer
            :definitions="FULLSCREEN_ACTION_DEFINITIONS"
            :get-items="() => store.getters.getFullscreenActions"
            :default-items="DEFAULT_FULLSCREEN_ACTIONS"
            :update-items="items => store.dispatch('updateFullscreenActions', items)"
            item-id-attribute="data-fullscreen-action-id"
            :add-label="t('Settings.Fullscreen Actions.Add Action')"
            :empty-label="t('Settings.Fullscreen Actions.Empty')"
            :disabled-items="disabledFullscreenActions"
            :disabled-label="t('Settings.Fullscreen Actions.Disabled')"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ActionListCustomizer from '../../../ActionListCustomizer/ActionListCustomizer.vue'
import FtQuickSettingsMenu from '../../../FtQuickSettingsMenu/FtQuickSettingsMenu.vue'
import FtTabs from '../../../FtTabs/FtTabs.vue'
import NavigationCustomizer from '../../../NavigationCustomizer/NavigationCustomizer.vue'
import QuickSettingsCustomizer from './QuickSettingsCustomizer.vue'
import SubscriptionTabsPreview from './SubscriptionTabsPreview.vue'
import NavigationPreview from './NavigationPreview.vue'
import ControlPlacementCustomizer from './ControlPlacementCustomizer.vue'
import PlayerPreview from './PlayerPreview.vue'
import MiniPlayerCustomizer from './MiniPlayerCustomizer.vue'
import MiniPlayerPreview from './MiniPlayerPreview.vue'
import MediaNotificationPreview from './MediaNotificationPreview.vue'
import WatchPageCustomizer from './WatchPageCustomizer.vue'
import WatchPagePreview from './WatchPagePreview.vue'

import store from '../../../../store/index'
import { DEFAULT_FULLSCREEN_ACTIONS, FULLSCREEN_ACTION_DEFINITIONS, getDisabledFullscreenActions } from '../../../../helpers/fullscreenActions'
import { DEFAULT_SUBSCRIPTION_TABS, SUBSCRIPTION_TAB_DEFINITIONS } from '../../../../helpers/subscriptionTabs'
import { DEFAULT_MEDIA_NOTIFICATION_BUTTONS, MEDIA_NOTIFICATION_BUTTON_DEFINITIONS } from '../../../../helpers/mediaNotificationButtons'
import { supportsYtDlp } from '../../../../helpers/ytDlpCapabilities'
import { supportsPlatformFollows } from '../../../../helpers/platformFeed'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../../../helpers/overlayScrollbars'
import { selectAdjacentTab } from '../../../../helpers/tabKeys'
import { useScrollClamp } from '../../../../composables/useScrollClamp'
import { useVisibleSubscriptionTabs } from '../../../../composables/useVisibleSubscriptionTabs'

const props = defineProps({
  /** The customizer tab whose preview and editor this shows */
  tab: {
    type: Object,
    required: true
  },
  previewMode: {
    type: String,
    default: undefined
  },
  /** Where each tab's editor was left, by tab ID, which outlives this panel */
  scrollTops: {
    type: Map,
    required: true
  }
})

const emit = defineEmits(['update:previewMode'])

const { t } = useI18n()
const idPrefix = `interface-customizer-panel-${useId().replaceAll(':', '')}`

const disabledFullscreenActions = computed(() => [...getDisabledFullscreenActions(store.getters, supportsYtDlp)])
// The marker button only appears while timestamp notes are on.
const disabledMediaNotificationButtons = computed(() => store.getters.getEnableTimestampNotes ? [] : ['mark'])
const previewMediaNotificationButtons = computed(() => store.getters.getMediaNotificationControls
  .filter(id => !disabledMediaNotificationButtons.value.includes(id)))

// Builds without yt-dlp have neither RSS feeds nor channels on other platforms.
const subscriptionTabDefinitions = SUBSCRIPTION_TAB_DEFINITIONS.filter(tab => (
  (tab.id !== 'feeds' || supportsYtDlp) && (tab.id !== 'platforms' || supportsPlatformFollows)
))
const visibleSubscriptionTabs = useVisibleSubscriptionTabs()
const hiddenSubscriptionTabs = computed(() => subscriptionTabDefinitions
  .map(tab => tab.id)
  .filter(id => !visibleSubscriptionTabs.value.includes(id)))

const editorScrollRef = useTemplateRef('editorScrollRef')
const editorContentRef = useTemplateRef('editorContentRef')
// Editing a tab, such as removing an item, can shorten the editor.
useScrollClamp(editorScrollRef, editorContentRef)

// Each tab returns to the editor position it was left at.
function saveScrollTop(tabId) {
  if (editorScrollRef.value) props.scrollTops.set(tabId, editorScrollRef.value.scrollTop)
}

function restoreScrollTop() {
  const scroller = editorScrollRef.value
  if (!scroller) return
  restoreOverlayScrollTop(scroller, props.scrollTops.get(props.tab.id) ?? 0)
  // The tab's content may have become shorter while it was hidden.
  clampOverlayScrollTop(scroller, editorContentRef.value)
}

watch(() => props.tab.id, (_tabId, previousTabId) => {
  saveScrollTop(previousTabId)
  nextTick(restoreScrollTop)
})
onMounted(() => {
  if (props.scrollTops.get(props.tab.id) > 0) restoreScrollTop()
})
onBeforeUnmount(() => saveScrollTop(props.tab.id))

function selectPreviewMode(modeId) {
  emit('update:previewMode', modeId)
}
</script>

<style scoped src="./InterfaceCustomizerPanel.css" />
