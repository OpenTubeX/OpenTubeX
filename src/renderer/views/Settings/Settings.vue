<template>
  <section
    ref="settingsWindowRef"
    class="settingsWindow"
    :class="{ maximized: isWindowMaximized }"
    :style="windowStyle"
    role="dialog"
    :aria-label="windowTitle"
    :data-android-back-nested="!isInDesktopView && showBackButton ? '' : null"
    tabindex="-1"
    @keydown.esc.capture="handleSettingsEscape"
    @auxclick="handleSettingsAuxClick"
  >
    <header
      class="settingsWindowHeader"
      @pointerdown="startDragging"
      @dblclick="handleHeaderDoubleClick"
    >
      <div class="settingsHeaderNavigation">
        <button
          v-if="showBackButton"
          type="button"
          class="settingsHeaderButton settingsBackButton"
          :aria-label="t('Back')"
          :title="t('Back')"
          @click="goBack"
        >
          <FtIcon :icon="['fas', 'arrow-left']" />
        </button>
        <div
          class="settingsBreadcrumb"
          aria-live="polite"
        >
          <template
            v-for="({ title, icon, open, hidden, class: crumbClass, iconClass }, index) in breadcrumbs"
            :key="index"
          >
            <FtIcon
              v-if="index > 0"
              v-show="!breadcrumbs[index - 1].hidden"
              class="settingsBreadcrumbSeparator"
              :icon="['fas', 'angle-right']"
            />
            <component
              :is="open ? 'button' : 'span'"
              v-show="!hidden"
              :type="open ? 'button' : null"
              :class="crumbClass ?? (open ? 'settingsBreadcrumbParent' : 'settingsBreadcrumbLabel')"
              @click="open && open()"
            >
              <FtIcon
                v-if="icon"
                :class="iconClass ?? 'settingsBreadcrumbCategoryIcon'"
                :icon="icon"
              />
              <span class="settingsBreadcrumbText">{{ title }}</span>
            </component>
          </template>
          <span
            v-show="protectedSettingsVisible"
            :id="subpageBreadcrumbTargetId"
            class="settingsBreadcrumbAction"
            :inert="store.getters.isAnyPromptOpen"
          >
            <FtSyncedSettingIndicator
              v-if="isKeyboardShortcutPromptOpen"
              :setting-keys="['keyboardShortcuts']"
            />
          </span>
        </div>
      </div>
      <FtInput
        v-if="unlocked && !isProfileManagerOpen && !isKeyboardShortcutPromptOpen && !isStandaloneViewOpen && !subpageTitle"
        ref="settingsSearchInputRef"
        class="settingsSearch"
        variant="rounded"
        :icon="['fas', 'magnifying-glass']"
        input-type="search"
        :value="settingsSearchQuery"
        :placeholder="t('Settings.Search Settings')"
        :show-label="false"
        :show-action-button="false"
        @input="handleSettingsSearch"
        @keydown="handleSettingsSearchKeydown"
      />
      <div class="settingsHeaderActions">
        <div
          v-if="!isStandaloneViewOpen && !isKeyboardShortcutPromptOpen"
          class="settingsHeaderTools"
        >
          <button
            v-if="unlocked && showKeyboardShortcutAction"
            type="button"
            class="settingsHeaderButton"
            :aria-label="t('KeyboardShortcutPrompt.Show Keyboard Shortcuts')"
            :title="t('KeyboardShortcutPrompt.Show Keyboard Shortcuts')"
            @click="showKeyboardShortcutPrompt"
          >
            <FtIcon :icon="['fas', 'keyboard']" />
            <span
              class="settingsHeaderToolLabel"
              aria-hidden="true"
            >{{ t('KeyboardShortcutPrompt.Shortcuts Label') }}</span>
          </button>
          <FtIconButton
            class="settingsIndicators"
            :title="t('Settings.Indicators')"
            :icon="['fas', 'eye']"
            :size="16"
            theme="base-no-default"
            force-dropdown
            mobile-sheet
            dropdown-portal
            dropdown-position-x="left"
            dropdown-class="recommendationOptionsPopover"
          >
            <template #label>
              <span
                class="settingsHeaderToolLabel"
                aria-hidden="true"
              >{{ t('Settings.Indicators') }}</span>
            </template>
            <RecommendationOptionsSheet
              ref="indicatorsSheet"
              :title="t('Settings.Indicators')"
            >
              <div class="optionSwitches">
                <FtToggleSwitch
                  v-for="{ setting, label, description, icon, value } in indicators"
                  :key="setting"
                  :label="label"
                  :description="description"
                  :icon="icon"
                  :default-value="value"
                  compact
                  trailing
                  controlled
                  @change="store.dispatch(defaultUpdaterId(setting), $event)"
                />
                <FtButton
                  :label="t('Subscriptions.Mark All as Seen')"
                  :icon="['fas', 'check-double']"
                  variant="tonal"
                  :disabled="unseenNewSettings.size === 0"
                  @click="indicatorsSheet.close(() => store.dispatch('markNewSettingsSeen', unseenNewSettings))"
                />
              </div>
            </RecommendationOptionsSheet>
          </FtIconButton>
        </div>
        <div class="settingsWindowControls">
          <button
            v-if="showMinimizeButton"
            type="button"
            class="settingsHeaderButton"
            :aria-label="t('Minimize')"
            :title="t('Minimize')"
            @click="minimizeSettings"
          >
            <FtIcon :icon="['fas', 'angle-down']" />
          </button>
          <button
            v-if="!isMaximizationForced"
            type="button"
            class="settingsHeaderButton"
            :aria-label="maximizeButtonLabel"
            :title="maximizeButtonLabel"
            @click="toggleMaximized"
          >
            <FtIcon :icon="isMaximized ? ['fas', 'compress'] : ['fas', 'expand']" />
          </button>
          <button
            ref="settingsCloseButtonRef"
            type="button"
            class="settingsHeaderButton settingsCloseButton"
            :aria-label="t('Close')"
            :title="t('Close')"
            @click="closeSettings"
          >
            <FtIcon :icon="['fas', 'xmark']" />
          </button>
        </div>
      </div>
    </header>

    <div
      ref="settingsPageRef"
      class="settingsPage"
      :class="{ compactSettings: !isInDesktopView }"
    >
      <div
        v-if="isAboutOpen"
        ref="standaloneScrollRef"
        v-overlay-scrollbars
        class="settingsSubpageScroll settingsAboutPage"
      >
        <About />
      </div>
      <div
        v-else-if="isDownloadsOpen"
        ref="standaloneScrollRef"
        v-overlay-scrollbars
        class="settingsSubpageScroll settingsDownloadsPage"
      >
        <Downloads ref="downloadsRef" />
      </div>
      <SettingsView
        v-if="hasUnlockedSettings"
        :active="canNavigateSettings && !isStandaloneViewOpen"
      >
        <div
          v-if="renderedProfileManagerOpen"
          v-show="protectedSettingsVisible"
          ref="profileManagerScrollRef"
          v-overlay-scrollbars
          class="settingsSubpageScroll"
          @scroll.passive="clampProfileManagerScroll"
        >
          <ProfileSettings />
        </div>
        <div
          v-else-if="renderedKeyboardShortcutPromptOpen"
          v-show="protectedSettingsVisible"
          class="settingsSubpageScroll settingsKeyboardShortcutPage"
        >
          <FtKeyboardShortcutPrompt />
        </div>
        <template v-else>
          <FtSettingsMenu
            v-show="protectedSettingsVisible && !subpageTitle && (isInDesktopView || (!activeSection && settingsSearchQuery === ''))"
            ref="menuRef"
            v-overlay-scrollbars
            :class="[
              { mobileSettingsMenu: !isInDesktopView },
              settingsMenuTransitionClass
            ]"
            :settings-sections="settingsSectionComponents"
            :active-section="activeSection"
            @navigate-to-section="navigateToSection"
          />
          <div
            v-show="protectedSettingsVisible && !subpageTitle && (isInDesktopView || activeSection || settingsSearchQuery !== '')"
            ref="settingsContentPaneRef"
            class="settingsContentPane"
          >
            <!-- Stays laid out behind the subsection list, to tell when its labels fit again. -->
            <div
              v-if="activeSettingsSection?.tabs"
              ref="settingsContentHeaderRef"
              class="settingsContentHeader"
              :class="{ settingsContentHeaderMeasuring: showsSectionTabList }"
              :inert="showsSectionTabList"
            >
              <FtTabs
                class="settingsSectionTabs"
                variant="segmented"
                fit-labels
                :aria-label="activeSettingsSection.title"
                @labels-fit="handleSectionTabsFit"
              >
                <button
                  v-for="tab in activeSettingsSection.tabs"
                  :id="`${sectionTabIdPrefix}-${tab.id}`"
                  :key="tab.id"
                  type="button"
                  class="settingsSectionTab"
                  :class="{ selected: activeSectionTab === tab.id }"
                  role="tab"
                  :aria-controls="sectionTabPanelId"
                  :aria-selected="activeSectionTab === tab.id"
                  :tabindex="activeSectionTab === tab.id ? 0 : -1"
                  :data-settings-tab="tab.id"
                  @click="activateSectionTab(tab.id)"
                  @keydown.left.right.home.end="selectAdjacentTab"
                >
                  <FtIcon
                    :icon="tab.icon"
                  />
                  <span class="materialTabLabel">{{ tab.label }}</span>
                </button>
              </FtTabs>
            </div>
            <!-- Holds what a tab keeps in view above its scrolling rows, like the caption preview. -->
            <div
              :id="pinnedTargetId"
              class="settingsContentPinned"
              :class="settingsContentTransitionClass"
            />
            <div
              ref="settingsContentRef"
              v-overlay-scrollbars
              class="settingsContent"
              :class="[
                settingsContentTransitionClass,
                { highlightChangedSettings }
              ]"
              tabindex="-1"
              @scroll.passive="clampSettingsContentScroll"
            >
              <FtDataScopeNotice
                settings
                class="profileSettingsNotice"
              />
              <FtSettingsMenu
                v-if="isSectionTabListOpen"
                ref="sectionTabListRef"
                class="settingsSectionTabList"
                :class="{ mobileSettingsMenu: !isInDesktopView }"
                :settings-sections="sectionTabListItems"
                item-attribute="settings-subsection"
                :aria-label="activeSettingsSection.title"
                @navigate-to-section="openSectionTab"
              />
              <component
                :is="activeSettingsSection.component"
                v-else-if="activeSettingsSection"
                :id="activeSettingsSection.tabs ? sectionTabPanelId : undefined"
                :key="activeSettingsSection.type"
                :active-tab="activeSectionTab"
                class="section"
                :style="{ '--settings-icon-hue': activeSettingsSection.hue }"
                :data-section="activeSettingsSection.type"
                :role="activeSettingsSection.tabs && !showsSectionTabList ? 'tabpanel' : undefined"
                :aria-labelledby="activeSettingsSection.tabs && !showsSectionTabList ? `${sectionTabIdPrefix}-${activeSectionTab}` : undefined"
              />
              <div
                v-else-if="settingsSearchQuery !== ''"
                class="settingsSearchResults"
                :class="{ settingsSearchResultsEmpty: settingsSearchMatches.length === 0 }"
              >
                <ul
                  v-if="settingsSearchMatches.length > 0"
                  ref="settingsSearchResultListRef"
                  class="settingsSearchResultList"
                  :aria-label="t('Settings.Search Settings')"
                  @keydown="handleSearchResultKeydown"
                >
                  <li
                    v-for="(result, index) in settingsSearchResults"
                    :key="result.key"
                    class="settingsSearchResult"
                    :style="{ '--settings-icon-hue': result.section.hue }"
                  >
                    <button
                      type="button"
                      class="settingsSearchResultButton"
                      :aria-labelledby="`${settingsSearchResultIdPrefix}-${index}`"
                      :aria-describedby="result.location || result.tags ? `${settingsSearchResultIdPrefix}-${index}-location ${settingsSearchResultIdPrefix}-${index}-tags` : undefined"
                      @click="openSearchResult(result.section.type, result.match)"
                    >
                      <span
                        class="categoryIcon"
                        aria-hidden="true"
                      >
                        <FtIcon :icon="result.match.icon ?? result.section.icon" />
                      </span>
                      <span class="settingsSearchResultText">
                        <span
                          :id="`${settingsSearchResultIdPrefix}-${index}`"
                          class="settingsSearchResultLabel"
                        ><template
                          v-for="(part, partIndex) in result.labelParts"
                          :key="partIndex"
                        ><mark
                          v-if="part.match"
                          class="settingsSearchResultMark"
                        >{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
                        <span
                          v-if="result.location"
                          :id="`${settingsSearchResultIdPrefix}-${index}-location`"
                          class="settingsSearchResultLocation"
                        >{{ result.location }}</span>
                      </span>
                      <span
                        v-if="result.tags"
                        :id="`${settingsSearchResultIdPrefix}-${index}-tags`"
                        class="settingsSearchResultTags"
                      >{{ result.tags }}</span>
                    </button>
                  </li>
                </ul>
                <FtStatusMessage
                  v-else
                  class="settingsNoResults"
                  tone="neutral"
                  :icon="['fas', 'magnifying-glass']"
                  :message="t('Settings.No Settings Found')"
                />
                <div
                  v-if="settingsSearchResults.length < settingsSearchMatches.length"
                  ref="settingsSearchMoreRef"
                  class="settingsSearchMore"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>
          <div
            v-show="protectedSettingsVisible && subpageTitle"
            :id="subpageTargetId"
            ref="settingsSubpageContentRef"
            v-overlay-scrollbars
            class="settingsSubpageScroll"
            :class="{ settingsSubpageFlush: subpageFlush, highlightChangedSettings }"
          />
        </template>
      </SettingsView>
      <!-- Dims the view Back reveals, between it and the current view. -->
      <div
        v-if="backRevealing"
        class="settingsBackScrim"
      />
      <div
        v-if="!unlocked && !isStandaloneViewOpen"
        v-overlay-scrollbars
        class="settingsPassword"
      >
        <PasswordDialog
          ref="passwordDialogRef"
          @unlocked="handleUnlock"
        />
      </div>
    </div>
    <div
      v-for="direction in RESIZE_DIRECTIONS"
      v-show="!isWindowMaximized"
      :key="direction"
      class="settingsResizeHandle"
      :class="`resize-${direction}`"
      aria-hidden="true"
      @pointerdown="startResizing($event, direction)"
    />
  </section>
</template>

<script setup>
import FtButton from '../../components/FtButton/FtButton.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import RecommendationOptionsSheet from '../../components/RecommendationOptionsSheet.vue'
import FtDataScopeNotice from '../../components/FtDataScopeNotice/FtDataScopeNotice.vue'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { supportsThumbnailSaving } from '../../helpers/thumbnailSaving'
import { supportsYouTubeAccount } from '../../helpers/youtube-account-state'
import { supportsTwitchAccount } from '../../helpers/twitchAccount'
import { supportsOdyseeAccount } from '../../helpers/odyseeAccount'
import { isPlatformEnabled } from '../../helpers/enabledPlatforms'
import { getSettingsCategories, resolveSettingsSection } from '../../helpers/settingsCategories'
import { useRootClass } from '../../helpers/rootClasses'
import { applyAnimationSpeed } from '../../helpers/animationSpeed'
import { registerAndroidBackView } from '../../helpers/androidBackGesture'
import { createAndroidBackSlidePreview } from '../../helpers/androidBackSlide'
import { FtIcon } from '@opentubex/icons'
import {
  computed,
  defineComponent,
  inject,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  onUpdated,
  provide,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import { tmWithFallback } from '../../i18n/index'

import DownloadsSection from '../../components/Settings/Downloads/DownloadsSection.vue'
import DataSection from '../../components/Settings/Data/DataSection.vue'
import AccountsSection from '../../components/Settings/Accounts/AccountsSection.vue'
import PasswordDialog from '../../components/PasswordDialog/PasswordDialog.vue'
import FtSettingsMenu from '../../components/FtSettingsMenu/FtSettingsMenu.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtKeyboardShortcutPrompt from '../../components/FtKeyboardShortcutPrompt/FtKeyboardShortcutPrompt.vue'
import FtSyncedSettingIndicator from '../../components/FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import AddOnsSection from '../../components/Settings/AddOns/AddOnsSection.vue'
import AdvancedSection from '../../components/Settings/Advanced/AdvancedSection.vue'
import AppearanceSection from '../../components/Settings/Appearance/AppearanceSection.vue'
import FocusSection from '../../components/Settings/Focus/FocusSection.vue'
import GeneralSection from '../../components/Settings/General/GeneralSection.vue'
import PlaybackSection from '../../components/Settings/Playback/PlaybackSection.vue'
import PrivacySection from '../../components/Settings/Privacy/PrivacySection.vue'
import SubscriptionsSection from '../../components/Settings/Subscriptions/SubscriptionsSection.vue'
import ProfileSettings from '../ProfileSettings/ProfileSettings.vue'
import About from '../About/About.vue'
import Downloads from '../Downloads/Downloads.vue'

import store from '../../store/index'
import { defaultUpdaterId } from '../../store/modules/settings'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { useWatchPageLayoutEditor } from '../../composables/useWatchPageLayout'
import { usesCapacitorTabletLayout } from '../../helpers/capacitorLayout'
import { settingsSubpageKey } from '../../components/FtSettingsSubpage/settingsSubpage'
import {
  clampOverlayScrollTop,
  isOverlayScrollTopOutOfBounds,
  restoreOverlayScrollTop,
  updateOverlayScrollbars
} from '../../helpers/overlayScrollbars'
import { isLinuxWayland, supportsAutoPictureInPictureMinimize } from '../../helpers/platform'
import { getWindowFieldPlacement } from '../../helpers/fixedBackground'
import { getViewportHeight, getViewportWidth } from '../../helpers/viewport'
import { createFrameWrite } from '../../helpers/frameWrite'
import {
  createSettingsSearchIndex,
  getSettingsSearchTags,
  normalizeSettingsSearchText,
  searchSettings,
  settingsSearchNavigationKey,
  findSettingsSearchTarget,
  splitSettingsSearchLabel,
} from '../../helpers/settingsSearch'
import { SETTINGS_SEARCH_SUBPAGE_TITLES } from '../../helpers/settings-search-config'
import { isComposingKey } from '../../helpers/imeComposition'
import { isRendered } from '../../helpers/rendered'
import { selectAdjacentTab } from '../../helpers/tabKeys'
import { readStoredJson, writeStored } from '../../helpers/deviceStorage'

const USING_ELECTRON = !!process.env.IS_ELECTRON
// Short queries match hundreds of settings, so search renders the best ones
// first and more as the list scrolls toward its end.
const SETTINGS_SEARCH_RESULT_PAGE_SIZE = 50
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const phoneLayout = usePhoneLayout()
const automaticTabletViewport = usePhoneLayout('(min-width: 768px)')
const watchPageLayoutEditor = useWatchPageLayoutEditor()
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API
const SETTINGS_DESKTOP_WIDTH_THRESHOLD = 760
const SETTINGS_BOUNDS_STORAGE_KEY = 'opentubex-settings-window-bounds'
const WINDOW_MARGIN = 12
const MINIMUM_WIDTH = 360
const MINIMUM_HEIGHT = 360
const DEFAULT_WIDTH = 1440
const DEFAULT_HEIGHT = 820
const RESIZE_DIRECTIONS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']
const props = defineProps({
  hardwareKeyboardAttached: {
    type: Boolean,
    default: false
  },
  searchTarget: {
    type: Object,
    default: null
  }
})
const showKeyboardShortcutAction = computed(() => (
  USING_ELECTRON || (IS_CAPACITOR && props.hardwareKeyboardAttached)
))
const emit = defineEmits(['search-target-opened'])

const { locale, t } = useI18n()
const normalizeSearchText = value => normalizeSettingsSearchText(value, locale.value)
const settingsSearchSubsectionTargets = computed(() => ({
  subscriptions: [{
    search: t('Settings.Subscription Settings.Subscription Settings'),
    target: t('Settings.Subscription Settings.Subscription Settings')
  }],
  data: [{
    search: t('Settings.Privacy Settings.Clear Search History and Cache'),
    target: t('Settings.Storage Settings.Search History')
  }],
  // The heading credits the translation service after the title.
  'add-ons': [{
    search: t('Settings.Player Settings.Voice-over Translation.Title'),
    target: `${t('Settings.Player Settings.Voice-over Translation.Title')} ${t('Settings.Player Settings.Voice-over Translation.Attribution')}`
  }]
}))
const isMaximized = ref(false)
const isNarrowLayout = ref(getViewportWidth() < SETTINGS_DESKTOP_WIDTH_THRESHOLD)
const activeSection = ref(
  store.getters.getSettingsWindowSection === null
    ? null
    : resolveSettingsSection(store.getters.getSettingsWindowSection).category
)
/** @type {import('vue').Ref<Record<string, string>>} */
const activeSectionTabs = ref(sectionTabFor(store.getters.getSettingsWindowSection) ?? {})
const settingsSearchQuery = ref('')
const settingsContentTransitionClass = ref('')
const settingsMenuTransitionClass = ref('')
const settingsWindowRef = useTemplateRef('settingsWindowRef')
const settingsPageRef = useTemplateRef('settingsPageRef')
const settingsContentPaneRef = useTemplateRef('settingsContentPaneRef')
const settingsContentHeaderRef = useTemplateRef('settingsContentHeaderRef')
const settingsContentRef = useTemplateRef('settingsContentRef')
const settingsSubpageContentRef = useTemplateRef('settingsSubpageContentRef')
const standaloneScrollRef = useTemplateRef('standaloneScrollRef')
const downloadsRef = useTemplateRef('downloadsRef')
const profileManagerScrollRef = useTemplateRef('profileManagerScrollRef')
const settingsSearchInputRef = useTemplateRef('settingsSearchInputRef')
const settingsSearchResultListRef = useTemplateRef('settingsSearchResultListRef')
const passwordDialogRef = useTemplateRef('passwordDialogRef')
const settingsCloseButtonRef = useTemplateRef('settingsCloseButtonRef')
const menuRef = useTemplateRef('menuRef')
const sectionTabListRef = useTemplateRef('sectionTabListRef')
const subpageTargetId = `settings-subpage-${useId().replaceAll(':', '')}`
const subpageBreadcrumbTargetId = `settings-subpage-breadcrumb-${useId().replaceAll(':', '')}`
const pinnedTargetId = `settings-pinned-${useId().replaceAll(':', '')}`
const sectionTabIdPrefix = `settings-section-tab-${useId().replaceAll(':', '')}`
const sectionTabPanelId = `${sectionTabIdPrefix}-panel`
/**
 * Open subpages, innermost last. A subpage can open another one, such as theme
 * discovery from the theme gallery; only the innermost is shown.
 * @type {import('vue').ShallowRef<{ title: string, icon: string[] | null, flush: boolean, close: () => void, scrollTop: number }[]>}
 */
const subpageStack = shallowRef([])
const currentSubpage = computed(() => subpageStack.value.at(-1) ?? null)
const subpageTitle = computed(() => currentSubpage.value?.title ?? '')
const subpageFlush = computed(() => currentSubpage.value?.flush ?? false)

/**
 * Removes the subpages from `depth` on, all of them by default, and asks them
 * to close. `closedSelf` skips the one at `depth`, which is already closing.
 */
function closeSubpagesFrom(depth = 0, closedSelf = false) {
  const closing = subpageStack.value.slice(depth + (closedSelf ? 1 : 0))
  if (depth >= subpageStack.value.length) return
  subpageStack.value = subpageStack.value.slice(0, depth)
  closing.reverse().forEach(({ close }) => close())
  restoreSubpageScroll()
}

function closeAllSubpages() {
  closeSubpagesFrom(0)
}

function restoreSubpageScroll() {
  const subpage = currentSubpage.value
  if (!subpage) return
  // A parent was hidden, and a flush child does not scroll the shared viewport.
  nextTick(() => {
    if (currentSubpage.value === subpage && settingsSubpageContentRef.value) {
      restoreOverlayScrollTop(settingsSubpageContentRef.value, subpage.scrollTop)
    }
  })
}
let settingsResizeObserver = null
let settingsSectionResizeObserver = null
let boundsSaveTimer = null
let boundsAnimation = null
// Rows that name a setting or item and hold its controls
const SEARCH_HIGHLIGHT_ROWS = '.settingsRow, .storageItem, .dataItem, .dataHighlight, .reorderRow'
let searchHighlightTimer = null
/** @type {Element | null} */
let searchHighlightTarget = null
let pendingContentScrollTop = null
/** Scroll offset of the settings section that opened a view Back returns from */
let settingsReturnScrollTop = 0
let draggingPointerId = null
let resizeSession = null
let dragOffsetX = 0
let dragOffsetY = 0
/** Bounds applied directly to the element while a drag or resize is in progress */
let liveBounds = null
let maximizedDragSession = null
let restoreBounds = null
/** Whether the user moved or resized the window; until then it stays centered */
let hasPlacedBounds = false
/** @type {Array<{ element: HTMLElement, scrollTop: number }>} */
let preservedScrollPositions = []

const windowBounds = ref(getInitialBounds())
const isMaximizationForced = computed(() => IS_CAPACITOR || isNarrowLayout.value || store.getters.getTvLayout)
const isWindowMaximized = computed(() => isMaximized.value || isMaximizationForced.value)
const isInDesktopView = ref(
  (isWindowMaximized.value ? getViewportWidth() : windowBounds.value.width) >= SETTINGS_DESKTOP_WIDTH_THRESHOLD
)
const windowStyle = computed(() => isWindowMaximized.value
  ? {
      left: '0',
      top: 'var(--app-safe-area-inset-top, 0px)',
      inlineSize: '100%',
      blockSize: 'calc(100dvh - var(--app-safe-area-inset-top, 0px))'
    }
  : {
      left: '0',
      top: '0',
      // Translation keeps movement separate from layout and bounds animations.
      translate: getWindowTranslate(windowBounds.value),
      inlineSize: `${windowBounds.value.width}px`,
      blockSize: `${windowBounds.value.height}px`
    })
const maximizeButtonLabel = computed(() => isMaximized.value ? t('Restore') : t('Maximize'))

const settingsWindowMorphing = computed(() => store.getters.getSettingsWindowMorphing)
const highlightChangedSettings = computed(() => store.getters.getHighlightChangedSettings)
const showPerformanceImpactIndicators = computed(() => store.getters.getShowPerformanceImpactIndicators)
const showNewSettingIndicators = computed(() => store.getters.getShowNewSettingIndicators)
const indicatorsSheet = useTemplateRef('indicatorsSheet')
const unseenNewSettings = computed(() => store.getters.getUnseenNewSettings)
const indicators = computed(() => [
  {
    setting: 'highlightChangedSettings',
    label: t('Settings.Highlight Changed Settings Label'),
    description: t('Settings.Highlight Changed Settings'),
    icon: ['fas', 'pen'],
    value: highlightChangedSettings.value
  },
  {
    setting: 'showPerformanceImpactIndicators',
    label: t('Settings.Performance Impact.Label'),
    description: t('Settings.Performance Impact.Show Performance Impact'),
    icon: ['fas', 'gauge-high'],
    value: showPerformanceImpactIndicators.value
  },
  {
    setting: 'showNewSettingIndicators',
    label: t('Global.New'),
    description: t('Settings.New Settings.Show New Settings'),
    icon: ['fas', 'bullhorn'],
    value: showNewSettingIndicators.value
  }
])
const isProfileManagerOpen = computed(() => store.getters.getSettingsWindowView === 'profile')
const isAboutOpen = computed(() => store.getters.getSettingsWindowView === 'about')
const isDownloadsOpen = computed(() => store.getters.getSettingsWindowView === 'downloads')
const returnsToSettingsSection = computed(() => store.getters.getSettingsWindowReturnView === 'settings')
const canReturnFromDownloads = computed(() => (
  isDownloadsOpen.value && returnsToSettingsSection.value
))
const isStandaloneViewOpen = computed(() => isAboutOpen.value || isDownloadsOpen.value)
const showMinimizeButton = computed(() => {
  // A window that always fills the app reopens from quick settings just as fast.
  if (isMaximizationForced.value) return false
  if (isDownloadsOpen.value) return !store.getters.getMoveDownloadsToAppHeader
  if (isAboutOpen.value) return true
  // The web build has no Settings button in the header to close the window to.
  return !process.env.IS_NATIVE || !store.getters.getMoveSettingsToAppHeader
})
const isKeyboardShortcutPromptOpen = computed(() => store.getters.getIsKeyboardShortcutPromptShown)
const windowTitle = computed(() => {
  if (isAboutOpen.value) return t('About.About')
  if (isDownloadsOpen.value) return t('Settings.Download Settings.Download Settings')
  return t('Settings.Settings')
})
const standaloneViewIcon = computed(() => isDownloadsOpen.value
  ? ['fas', 'download']
  : ['fas', 'circle-info'])

const SETTINGS_SECTION_COMPONENTS = {
  general: GeneralSection,
  appearance: AppearanceSection,
  playback: PlaybackSection,
  'add-ons': AddOnsSection,
  subscriptions: SubscriptionsSection,
  download: DownloadsSection,
  focus: FocusSection,
  privacy: PrivacySection,
  data: DataSection,
  sync: AccountsSection,
  advanced: AdvancedSection
}
const settingsSectionComponents = computed(() => getSettingsCategories({
  // Builds without yt-dlp still save thumbnails
  supportsDownloads: supportsThumbnailSaving,
  supportsYouTubeAccount,
  // Shown while the user uses the platform, like the rest of its settings
  showTwitchAccount: supportsTwitchAccount && isPlatformEnabled('twitch'),
  showOdyseeAccount: supportsOdyseeAccount && isPlatformEnabled('odysee'),
  // Builds without a desktop or Android app have no external tools.
  supportsExternalSoftware: USING_ELECTRON || (IS_CAPACITOR && !process.env.IS_IOS && supportsYtDlp),
  supportsTabs: USING_ELECTRON || IS_CAPACITOR
}).map(({ titleKey, descriptionKey, tabs, aliases: _aliases, ...category }) => ({
  ...category,
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  title: t(titleKey),
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  description: t(descriptionKey),
  component: SETTINGS_SECTION_COMPONENTS[category.type],
  ...(tabs && {
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    tabs: tabs.map(({ labelKey, ...tab }) => ({ ...tab, label: t(labelKey) }))
  })
})))
const settingsSearchableValues = computed(() => createSettingsSearchIndex({
  sections: settingsSectionComponents.value,
  tm: tmWithFallback,
  icons: process.env.SETTINGS_SEARCH_ICONS,
  tags: getSettingsSearchTags(unseenNewSettings.value),
  store,
  usingElectron: USING_ELECTRON,
  isCapacitor: IS_CAPACITOR,
  phoneLayout: phoneLayout.value,
  capacitorTabletLayout: usesCapacitorTabletLayout(store.getters.getCapacitorLayoutMode, automaticTabletViewport.value),
  watchPageLayoutEditor: watchPageLayoutEditor.available.value,
  isIos: !!process.env.IS_IOS,
  supportsLocalApi: SUPPORTS_LOCAL_API,
  isLinuxWayland: isLinuxWayland.value,
  supportsAutoPictureInPictureMinimize: supportsAutoPictureInPictureMinimize.value,
}))
provide(settingsSearchNavigationKey, {
  find(labels, settingKey) {
    return findSettingsSearchTarget(settingsSearchableValues.value, labels, settingKey)
  },
  /** Names the category, tab and subpage that a target from `find` opens */
  locationLabel({ section, match }) {
    const category = settingsSectionComponents.value.find(({ type }) => type === section)
    return category ? getSettingsSearchLocation(category, match).join(' › ') : ''
  },
  async open({ section, match }) {
    const target = await openSearchResult(section, match)
    const focusable = 'button, input, select, textarea, [tabindex]'
    // A checkbox's label is beside its input. Prefer the form field over
    // label-row buttons, such as tooltip triggers that open their tooltip on
    // focus.
    const findControl = element => element.matches(focusable)
      ? element
      : element.control ?? element.querySelector('input, [role="combobox"], textarea') ?? element.querySelector(focusable)
    const control = target && (findControl(target) ?? findControl(getSearchHighlightTarget(target)))
    settingsWindowRef.value?.focus({ preventScroll: true })
    control?.focus({ preventScroll: true })
  }
})
const settingsSearchTagNames = computed(() => ({
  performance: t('Settings.Performance Impact.Label'),
  new: t('Global.New')
}))
const settingsSearchMatches = computed(() => searchSettings(
  settingsSearchableValues.value,
  settingsSectionComponents.value,
  settingsSearchQuery.value,
  locale.value,
  settingsSearchTagNames.value
))
const settingsSearchResultCount = ref(SETTINGS_SEARCH_RESULT_PAGE_SIZE)
watch(settingsSearchQuery, () => {
  settingsSearchResultCount.value = SETTINGS_SEARCH_RESULT_PAGE_SIZE
  // A notification still queued from the end of the previous results would
  // add a page to these. Observing again reports where the marker is now.
  settingsSearchMoreObserver?.takeRecords()
  nextTick(observeSettingsSearchMoreAgain)
})
const settingsSearchResults = computed(() => {
  const query = settingsSearchQuery.value
  return settingsSearchMatches.value.slice(0, settingsSearchResultCount.value).map(({ section, match }) => ({
    section,
    match,
    key: `${section.type}\n${match.label}\n${match.tab ?? ''}\n${match.subpage ?? ''}`,
    labelParts: splitSettingsSearchLabel(match.label, query, locale.value),
    // A category's own result describes it instead.
    location: getSettingsSearchLocation(section, match).join(' › ') || section.description,
    tags: match.tags?.filter(tag => shownSettingsSearchTags.value[tag])
      .map(tag => `#${settingsSearchTagNames.value[tag].replaceAll(/\s+/g, '')}`).join(' ')
  }))
})
// The tags show what to type while a query uses them, and beside the settings that have their indicator.
const shownSettingsSearchTags = computed(() => {
  const queryHasTag = /(?:^|\s)[#＃]/.test(settingsSearchQuery.value)
  return {
    performance: queryHasTag || showPerformanceImpactIndicators.value,
    new: queryHasTag || showNewSettingIndicators.value
  }
})
const settingsSearchResultIdPrefix = `settings-search-result-${useId().replaceAll(':', '')}`
const settingsSearchMoreRef = useTemplateRef('settingsSearchMoreRef')
/** @type {IntersectionObserver | null} */
let settingsSearchMoreObserver = null
watch(settingsSearchMoreRef, (element) => {
  settingsSearchMoreObserver?.disconnect()
  if (!element || !settingsContentRef.value) return
  // Standalone views, such as Shortcuts, replace the scroller, so a new one needs a new observer.
  if (settingsSearchMoreObserver?.root !== settingsContentRef.value) settingsSearchMoreObserver = null
  settingsSearchMoreObserver ??= new IntersectionObserver((entries) => {
    if (!entries.some(entry => entry.isIntersecting)) return
    settingsSearchResultCount.value += SETTINGS_SEARCH_RESULT_PAGE_SIZE
    // Observing again reports whether the marker is still near the end, such
    // as when the added results don't fill the scroller.
    nextTick(observeSettingsSearchMoreAgain)
  }, { root: settingsContentRef.value, rootMargin: '0px 0px 50% 0px' })
  settingsSearchMoreObserver.observe(element)
}, { flush: 'post' })

function observeSettingsSearchMoreAgain() {
  const marker = settingsSearchMoreRef.value
  if (!marker) return
  settingsSearchMoreObserver?.unobserve(marker)
  settingsSearchMoreObserver?.observe(marker)
}

/**
 * The category, tab and subpage of a search result, leaving out the ones that
 * repeat the result's or each other's name.
 * @param {{ title: string, tabs?: { id: string, label: string }[] }} section
 * @param {{ label: string, tab?: string, subpage?: string }} match
 */
function getSettingsSearchLocation(section, match) {
  const tab = match.tab ? section.tabs?.find(({ id }) => id === match.tab)?.label : undefined
  const subpageKey = match.subpage ? SETTINGS_SEARCH_SUBPAGE_TITLES[match.subpage] : undefined
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  const subpage = subpageKey ? t(subpageKey) : undefined
  return [section.title, tab, subpage].filter((name, index, names) => (
    name !== undefined && name !== match.label && names.indexOf(name) === index
  ))
}

const activeSettingsSection = computed(() => {
  return settingsSectionComponents.value.find(({ type }) => type === activeSection.value) ?? null
})
const activeSectionTab = computed(() => {
  const section = activeSettingsSection.value
  if (!section?.tabs) return undefined
  // A remembered tab can go away, like the Twitch account's once Twitch isn't used
  const remembered = activeSectionTabs.value[section.type]
  return section.tabs.some(tab => tab.id === remembered) ? remembered : section.tabs[0].id
})
/**
 * Whether the shown category's tab bar fits its labels on one line. Where it
 * doesn't, the category lists its tabs and opens them like subpages instead.
 */
const sectionTabsFit = ref(true)
/** Whether a category that lists its tabs shows one of them instead of the list */
const sectionTabOpen = ref(false)
const showsSectionTabList = computed(() => !sectionTabsFit.value && Boolean(activeSettingsSection.value?.tabs))
const isSectionTabListOpen = computed(() => showsSectionTabList.value && !sectionTabOpen.value)
// Keyboard Shortcuts and the Profile Manager replace the open tab, which shows again once they close
const openSectionTabItem = computed(() => showsSectionTabList.value && sectionTabOpen.value &&
  !isKeyboardShortcutPromptOpen.value && !isProfileManagerOpen.value
  ? activeSettingsSection.value.tabs.find(({ id }) => id === activeSectionTab.value) ?? null
  : null)
const sectionTabListItems = computed(() => activeSettingsSection.value?.tabs?.map(tab => ({
  type: tab.id,
  title: tab.label,
  icon: tab.icon,
  hue: activeSettingsSection.value.hue,
  group: 0
})) ?? [])
const currentSectionTitle = computed(() => {
  if (isKeyboardShortcutPromptOpen.value) {
    return t('KeyboardShortcutPrompt.Keyboard Shortcuts')
  }
  if (isProfileManagerOpen.value) {
    return t('Profile.Profile Manager')
  }
  return activeSettingsSection.value?.title ?? ''
})
const currentSectionIcon = computed(() => {
  if (isKeyboardShortcutPromptOpen.value) {
    return ['fas', 'keyboard']
  }
  if (isProfileManagerOpen.value) {
    return ['fas', 'users']
  }
  return activeSettingsSection.value?.icon ?? null
})
const showBackButton = computed(() => {
  if (isDownloadsOpen.value) return canReturnFromDownloads.value
  if (isStandaloneViewOpen.value) return false
  if (!unlocked.value) return false

  return isKeyboardShortcutPromptOpen.value || isProfileManagerOpen.value || subpageTitle.value !== '' ||
    openSectionTabItem.value !== null || (!isInDesktopView.value && activeSection.value !== null)
})

const unlocked = ref(store.getters.getSettingsPassword === '')
// Mount pages after the first unlock, then hide them while settings is locked.
const hasUnlockedSettings = ref(unlocked.value && !isStandaloneViewOpen.value)
/** The location of the shown page. Its parents open when clicked. */
const breadcrumbs = computed(() => {
  if (isStandaloneViewOpen.value) return [{ title: windowTitle.value, icon: standaloneViewIcon.value, iconClass: 'settingsWindowIcon' }]

  const root = { title: t('Settings.Settings'), icon: ['fas', 'gear'], iconClass: 'settingsWindowIcon' }
  const crumbs = [showBackButton.value
    ? { ...root, class: 'settingsBreadcrumbRoot', open: returnToSettingsMenu, hidden: !isInDesktopView.value }
    : { ...root, class: 'settingsBreadcrumbLabel settingsBreadcrumbRootLabel' }]
  if (!unlocked.value) return crumbs

  const tab = openSectionTabItem.value
  if (currentSectionTitle.value) {
    crumbs.push({ title: currentSectionTitle.value, icon: currentSectionIcon.value, open: (subpageTitle.value || tab) && returnToCategory })
  }
  if (tab) crumbs.push({ title: tab.label, icon: tab.icon, open: subpageTitle.value && closeAllSubpages })
  return [...crumbs, ...subpageStack.value.map(({ title, icon }, depth, { length }) => ({
    title,
    icon,
    iconClass: 'settingsBreadcrumbCategoryIcon settingsBreadcrumbSubpageIcon',
    open: depth < length - 1 && (() => closeSubpagesFrom(depth + 1))
  }))]
})
const canNavigateSettings = computed(() => unlocked.value && store.getters.getSettingsWindowOpen)
const protectedSettingsVisible = computed(() => unlocked.value && !isStandaloneViewOpen.value)
const renderedProfileManagerOpen = ref(isProfileManagerOpen.value)
const renderedKeyboardShortcutPromptOpen = ref(isKeyboardShortcutPromptOpen.value)

watch([unlocked, isStandaloneViewOpen, isProfileManagerOpen, isKeyboardShortcutPromptOpen], ([isUnlocked, standalone, profile, shortcuts]) => {
  if (!isUnlocked || standalone) return
  hasUnlockedSettings.value = true
  const remountsSection = (renderedProfileManagerOpen.value || renderedKeyboardShortcutPromptOpen.value) &&
    !profile && !shortcuts
  renderedProfileManagerOpen.value = profile
  renderedKeyboardShortcutPromptOpen.value = shortcuts
  // The section elements were replaced, so observe the new ones
  if (remountsSection) nextTick(observeActiveSettingsSection)
})

const SettingsView = defineComponent({
  props: { active: Boolean },
  setup(props, { slots }) {
    const settingsWindow = inject(settingsSubpageKey)
    provide(settingsSubpageKey, {
      ...settingsWindow,
      isActive: computed(() => props.active)
    })
    return () => slots.default?.()
  }
})

provide(settingsSubpageKey, {
  isActive: computed(() => store.getters.getSettingsWindowOpen && (unlocked.value || isStandaloneViewOpen.value)),
  targetId: subpageTargetId,
  breadcrumbTargetId: subpageBreadcrumbTargetId,
  pinnedTargetId,
  isCurrent: close => currentSubpage.value?.close === close,
  open(title, close, icon = null, flush = false) {
    const stack = subpageStack.value
    const index = stack.findIndex(entry => entry.close === close)
    if (index !== -1) {
      subpageStack.value = stack.with(index, { ...stack[index], title, icon, flush })
      return
    }
    const parent = stack.at(-1)
    if (parent) parent.scrollTop = settingsSubpageContentRef.value?.scrollTop ?? 0
    subpageStack.value = [...stack, { title, icon, flush, close, scrollTop: 0 }]
    // The shared viewport keeps the offset of the subpage it showed before.
    restoreSubpageScroll()
  },
  close(close) {
    const index = subpageStack.value.findIndex(entry => entry.close === close)
    if (index === -1) return
    // Closing a subpage also closes the ones it opened.
    closeSubpagesFrom(index, true)
  }
})

// KeepAlive retains the window while it is closed.
const windowActive = ref(true)
useRootClass('appSettingsMaximized', () => windowActive.value && isWindowMaximized.value)
// Vue rewrites the bound style on every update, which would put a gesture's
// window back at its committed bounds until the pointer is released.
onUpdated(() => {
  if (liveBounds !== null) applyLiveBounds()
})
let removeAndroidBackView = null
onMounted(() => {
  if (process.env.IS_ANDROID && settingsWindowRef.value) {
    removeAndroidBackView = registerAndroidBackView(settingsWindowRef.value, options => createAndroidBackSlidePreview({
      ...options,
      getTarget: getAndroidBackTarget
    }))
  }
})
onActivated(() => {
  windowActive.value = true
  handleMounted()
  // The viewport can change while the window is closed and not listening.
  clampWindowToViewport()
  nextTick(() => {
    if (unlocked.value || isStandaloneViewOpen.value) restorePreservedScrollPositions()
  })
})
onDeactivated(() => {
  windowActive.value = false
  if (!settingsWindowMorphing.value) {
    preserveScrollPositions()
  }
  stopObserving()
  stopDragging()
  stopResizing()
})
onBeforeUnmount(() => {
  settingsSearchMoreObserver?.disconnect()
  removeAndroidBackView?.()
  stopObserving()
  stopDragging()
  stopResizing()
  if (boundsSaveTimer !== null) {
    clearTimeout(boundsSaveTimer)
  }
  boundsAnimation?.cancel()
  if (searchHighlightTimer !== null) {
    clearTimeout(searchHighlightTimer)
  }
})

// A reduced-motion morph removes the window without a leave transition, so deactivation is too late
watch(settingsWindowMorphing, (morphing) => {
  if (morphing && windowActive.value) preserveScrollPositions()
})

watch(isProfileManagerOpen, (open) => {
  if (!open) setInitialSection()
})
watch(() => store.getters.getSettingsWindowView, async (view, previousView) => {
  if (['about', 'downloads'].includes(view) && !['about', 'downloads'].includes(previousView)) {
    preserveScrollPositions(false)
  }
  if (['downloads', 'profile'].includes(view) && returnsToSettingsSection.value) {
    settingsReturnScrollTop = settingsContentRef.value?.scrollTop ?? 0
  }
  await nextTick()
  if (view !== store.getters.getSettingsWindowView) return
  if (!['about', 'downloads'].includes(view)) {
    if (unlocked.value) restorePreservedScrollPositions()
    return
  }
  const scrollViewport = standaloneScrollRef.value
  if (scrollViewport) restoreOverlayScrollTop(scrollViewport, 0)
})
watch(activeSection, (section) => {
  clearPendingContentScrollTop()
  if (section !== null) {
    store.commit('rememberSettingsWindowSection', section)
  }
  nextTick(observeActiveSettingsSection)
})
// The tab list and the tab it opens replace each other in the content viewport
watch(isSectionTabListOpen, () => nextTick(observeActiveSettingsSection))
let handledSectionRequest = null
watch([
  () => store.getters.getSettingsWindowSectionRequest,
  canNavigateSettings,
  () => props.searchTarget
], async ([request, canNavigate, searchTarget]) => {
  if (!canNavigate || !request || request === handledSectionRequest || searchTarget) return
  await nextTick()
  if (!canNavigateSettings.value || request !== store.getters.getSettingsWindowSectionRequest || request === handledSectionRequest || props.searchTarget) return
  handledSectionRequest = request
  const { section } = request
  const location = resolveSettingsSection(section, request.subpage)
  if (settingsSectionComponents.value.some(candidate => candidate.type === location.category)) {
    navigateToSection(location.category)
  }
  const tab = request.tab ?? location.tab
  if (tab) {
    await activateSectionTab(tab)
  }
  if (request.subpage) {
    sectionTabOpen.value = true
    await nextTick()
    settingsContentRef.value?.querySelector(`[data-settings-subpage="${request.subpage}"]`)?.click()
    // The subpage replaces the focused search field, so keep focus in the window for Escape
    await nextTick()
    settingsWindowRef.value?.focus({ preventScroll: true })
  }
}, { immediate: true })
watch([() => props.searchTarget, canNavigateSettings], async ([target, canNavigate]) => {
  if (!target || !canNavigate) return
  await nextTick()
  if (!canNavigateSettings.value || target !== props.searchTarget) return
  const opened = await openSearchResult(target.section, target)
  if (opened && canNavigateSettings.value && target === props.searchTarget) {
    emit('search-target-opened', target)
  }
}, { immediate: true })

function handleMounted() {
  unlocked.value = store.getters.getSettingsPassword === ''
  updateNarrowLayout()
  handleResize(settingsWindowRef.value?.clientWidth ?? windowBounds.value.width)
  setInitialSection()
  nextTick(() => {
    if (!unlocked.value) {
      passwordDialogRef.value?.focus()
      return
    }
    // A TV remote starts on the section it shows, and its keyboard stays closed.
    const initialFocus = store.getters.getTelevision
      ? menuRef.value?.$el?.querySelector('.title.active') ?? settingsCloseButtonRef.value
      : isNarrowLayout.value || (IS_CAPACITOR && !props.hardwareKeyboardAttached)
        ? settingsCloseButtonRef.value
        : settingsSearchInputRef.value ?? settingsCloseButtonRef.value
    initialFocus?.focus()
  })
  nextTick(() => {
    const element = settingsWindowRef.value
    if (!element) return
    handleResize(element.clientWidth)
    settingsResizeObserver = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      handleResize(width)
      if (width > 0 && height > 0) {
        if (
          !isWindowMaximized.value &&
          boundsAnimation === null &&
          draggingPointerId === null &&
          resizeSession === null
        ) {
          windowBounds.value = clampBounds({
            ...windowBounds.value,
            width: element.offsetWidth,
            height: element.offsetHeight
          })
          scheduleBoundsSave()
        }
        if (resizeSession === null) clampWindowContentScroll()
      }
    })
    settingsResizeObserver.observe(element)
    window.addEventListener('resize', handleViewportResize)
    observeActiveSettingsSection()
  })
}

function stopObserving() {
  settingsResizeObserver?.disconnect()
  settingsResizeObserver = null
  clearPendingContentScrollTop()
  settingsSectionResizeObserver?.disconnect()
  settingsSectionResizeObserver = null
  window.removeEventListener('resize', handleViewportResize)
}

// A closed window does no work, and stopResizing clamps both views once a
// resize gesture ends.
const scheduleProfileManagerScrollClamp = useScrollClamp(profileManagerScrollRef, () => profileManagerScrollRef.value?.firstElementChild, {
  enabled: () => windowActive.value && protectedSettingsVisible.value && resizeSession === null
})
const scheduleStandaloneScrollClamp = useScrollClamp(standaloneScrollRef, () => standaloneScrollRef.value?.firstElementChild, {
  enabled: () => windowActive.value && resizeSession === null
})

/**
 * Clamping reads layout after the scrollbars restyled for the new size, which
 * would force another layout on every frame of a resize gesture. Scrolling
 * still limits the offset to the shrinking range then, so the content
 * observers wait for the gesture to end, which clamps everything once.
 */
function clampWindowContentScroll() {
  if (protectedSettingsVisible.value && settingsContentRef.value) {
    clampOverlayScrollTop(
      settingsContentRef.value,
      getSettingsContentEnd(settingsContentRef.value)
    )
  }
  scheduleStandaloneScrollClamp()
}

function clampProfileManagerScroll() {
  const content = profileManagerScrollRef.value
  const profileManager = content?.firstElementChild
  if (profileManager && isOverlayScrollTopOutOfBounds(content, profileManager)) {
    clampOverlayScrollTop(content, profileManager)
  }
}

function observeActiveSettingsSection() {
  settingsSectionResizeObserver?.disconnect()
  settingsSectionResizeObserver = null
  const content = settingsContentRef.value
  const contentEnd = getSettingsContentEnd(content)
  if (!content || !contentEnd) return
  let previousHeight = null
  settingsSectionResizeObserver = new ResizeObserver(([entry]) => {
    if (!protectedSettingsVisible.value) return
    const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
    const isFirstNotification = previousHeight === null
    const contentGrew = !isFirstNotification && height > previousHeight
    const contentShrank = !isFirstNotification && height < previousHeight
    previousHeight = height
    if (resizeSession !== null) return
    if (pendingContentScrollTop !== null && (isFirstNotification || contentGrew)) {
      restoreOverlayScrollTop(content, pendingContentScrollTop)
      if (content.scrollTop >= pendingContentScrollTop - 1) {
        clearPendingContentScrollTop()
      }
      return
    }
    if (isInDesktopView.value || content.scrollTop > 0 || contentShrank) {
      clampOverlayScrollTop(content, contentEnd)
    }
  })
  content.querySelectorAll(':scope > .section, :scope > .settingsSectionTabList, :scope > .settingsSearchResults').forEach(element => {
    settingsSectionResizeObserver.observe(element)
  })
  // The ResizeObserver above delivers its initial notification after layout and
  // before first paint, reconciling the scrollbar tracks without forcing a
  // synchronous layout right as the section mounts.
}

function clampSettingsContentScroll(event) {
  const content = event.currentTarget
  const contentEnd = getSettingsContentEnd(content)
  if (!contentEnd) return
  if (isOverlayScrollTopOutOfBounds(content, contentEnd)) {
    clampOverlayScrollTop(content, contentEnd)
  }
}

let pendingScrollCancelCleanup = null

/**
 * Sections that expand over the opening frames (for example as labels wrap at
 * a new width or scale) clamp the initial restore early; keep following their
 * growth until the offset is reached or the user interacts with the pane.
 * @param {HTMLElement} content
 * @param {number} scrollTop
 */
function followContentScrollTop(content, scrollTop) {
  clearPendingContentScrollTop()
  restoreOverlayScrollTop(content, scrollTop)
  if (content.scrollTop >= scrollTop - 1) return
  pendingContentScrollTop = scrollTop
  const cancel = () => clearPendingContentScrollTop()
  for (const event of ['wheel', 'pointerdown', 'keydown']) {
    content.addEventListener(event, cancel, { once: true, passive: true })
  }
  pendingScrollCancelCleanup = () => {
    for (const event of ['wheel', 'pointerdown', 'keydown']) {
      content.removeEventListener(event, cancel)
    }
  }
}

function clearPendingContentScrollTop() {
  pendingContentScrollTop = null
  pendingScrollCancelCleanup?.()
  pendingScrollCancelCleanup = null
}

function getSettingsContentEnd(content) {
  const sections = content?.querySelectorAll(
    ':scope > .section, :scope > .settingsSectionTabList, :scope > .settingsSearchResults'
  )
  return sections?.[sections.length - 1] ?? null
}

function handleUnlock() {
  unlocked.value = true
  nextTick(() => {
    setInitialSection()
    restorePreservedScrollPositions()
  })
}

function setInitialSection() {
  if (isProfileManagerOpen.value || !unlocked.value || settingsSearchQuery.value !== '') return
  if (isInDesktopView.value && activeSection.value === null) {
    activeSection.value = getRememberedSection()
  }
}

function getRememberedSection() {
  const rememberedSection = store.getters.getSettingsWindowSection === null
    ? null
    : resolveSettingsSection(store.getters.getSettingsWindowSection).category
  return settingsSectionComponents.value.some(({ type }) => type === rememberedSection)
    ? rememberedSection
    : settingsSectionComponents.value[0].type
}

function navigateToSection(sectionType) {
  const previousSection = activeSection.value
  const content = settingsContentRef.value
  const resetScroll = previousSection !== sectionType && content &&
    (previousSection !== null || content.scrollTop !== 0 || content.scrollLeft !== 0)
  closeAllSubpages()
  // A category replaces the search results, so the query no longer applies.
  settingsSearchQuery.value = ''
  activeSection.value = sectionType
  sectionTabOpen.value = false
  if (resetScroll) {
    // Reconcile retained scrollbars after replacing an existing category.
    // Opening a fresh viewport from the phone menu needs no forced update.
    nextTick(() => {
      restoreOverlayScrollTop(content, 0)
      content.scrollLeft = 0
      updateOverlayScrollbars(content)
    })
  }
  if (isInDesktopView.value && previousSection !== null && previousSection !== sectionType) {
    const previousIndex = settingsSectionComponents.value.findIndex(({ type }) => type === previousSection)
    const nextIndex = settingsSectionComponents.value.findIndex(({ type }) => type === sectionType)
    animateSettingsElement(
      settingsContentRef,
      settingsContentTransitionClass,
      nextIndex >= previousIndex ? 'settingsSectionSlideForward' : 'settingsSectionSlideBackward'
    )
  } else if (!isInDesktopView.value) {
    animateSettingsElement(
      settingsContentRef,
      settingsContentTransitionClass,
      'settingsCompactSlideForward'
    )
    nextTick(() => {
      const selectedTab = showsSectionTabList.value
        ? sectionTabListRef.value?.$el.querySelector('button')
        : settingsContentHeaderRef.value?.querySelector('[role="tab"][aria-selected="true"]')
      const focusTarget = selectedTab ?? settingsContentRef.value
      focusTarget?.focus({ preventScroll: true })
    })
  }
}

/**
 * @param {string} tab
 */
async function activateSectionTab(tab) {
  const section = activeSettingsSection.value
  if (!section?.tabs?.some(({ id }) => id === tab)) return
  const changed = activeSectionTab.value !== tab
  if (changed) clearPendingContentScrollTop()
  activeSectionTabs.value[section.type] = tab
  sectionTabOpen.value = true
  await nextTick()

  if (changed && settingsContentRef.value) {
    restoreOverlayScrollTop(settingsContentRef.value, 0)
  }
}

/**
 * Where the tabs stop fitting because the window narrowed, the open tab stays
 * open instead of giving way to the list. A category that opens or relabels
 * its tabs starts at the list.
 * @param {boolean} fits
 * @param {boolean} resized
 */
function handleSectionTabsFit(fits, resized) {
  if (!fits && resized && sectionTabsFit.value) sectionTabOpen.value = true
  sectionTabsFit.value = fits
}

/** @param {string} tab */
async function openSectionTab(tab) {
  clearPendingContentScrollTop()
  await activateSectionTab(tab)
  const content = settingsContentRef.value
  if (!content) return
  restoreOverlayScrollTop(content, 0)
  content.focus({ preventScroll: true })
  animateSettingsElement(settingsContentRef, settingsContentTransitionClass, 'settingsCompactSlideForward')
}

function closeSectionTab() {
  const tab = activeSectionTab.value
  clearPendingContentScrollTop()
  sectionTabOpen.value = false
  const content = settingsContentRef.value
  nextTick(() => {
    if (content) restoreOverlayScrollTop(content, 0)
    sectionTabListRef.value?.focusLink(tab)
  })
  animateSettingsElement(settingsContentRef, settingsContentTransitionClass, 'settingsCompactSlideBackward')
}

/** @returns {Record<string, string> | null} the category tab a legacy section opens */
function sectionTabFor(section) {
  if (section === null) return null
  const { category, tab } = resolveSettingsSection(section)
  return tab ? { [category]: tab } : null
}

/**
 * @param {Readonly<import('vue').ShallowRef<HTMLElement | {$el?: HTMLElement} | null>>} elementRef
 * @param {import('vue').Ref<string>} classRef
 * @param {string} className
 */
async function animateSettingsElement(elementRef, classRef, className) {
  // Restarting a running slide needs a layout without its class. Without one
  // to restart, that forced layout would only lay out the new page twice.
  if (classRef.value !== '') {
    classRef.value = ''
    await nextTick()
    const element = elementRef.value?.$el ?? elementRef.value
    element?.getBoundingClientRect()
  }
  classRef.value = className
  // Looking for the animation in the next frame reuses that frame's style and
  // layout, which looking right away would force a second time.
  await new Promise(resolve => requestAnimationFrame(resolve))
  const element = elementRef.value?.$el ?? elementRef.value

  // A class left in place keeps its animation attached to the element, so
  // anything that later has the browser start it over — rebuilding the overlay
  // scrollbars, for instance — replays the slide long after the navigation it
  // belonged to. Drop it once it has played.
  // Nothing to play, because reduced motion suppressed it. Leaving the class
  // behind would let it slide as soon as reduced motion is turned back off.
  const animations = element?.getAnimations() ?? []
  if (animations.length === 0) {
    if (classRef.value === className) {
      classRef.value = ''
    }
    return
  }

  const results = await Promise.allSettled(animations.map(animation => animation.finished))
  // Rejected means a newer navigation cancelled this one, and owns the class now.
  if (results.some(({ status }) => status === 'rejected')) return

  if (classRef.value === className) {
    classRef.value = ''
  }
}

async function openSearchResult(sectionType, match) {
  clearPendingContentScrollTop()
  preservedScrollPositions = preservedScrollPositions.filter(({ element }) => element !== settingsContentRef.value)
  navigateToSection(sectionType)
  // Results are on a tab, so a category that lists its tabs opens one to search it
  sectionTabOpen.value = true
  await nextTick()

  const { label } = match
  const normalizedLabel = normalizeSearchText(label.trim())
  if (match.tab) {
    await activateSectionTab(match.tab)
    await nextTick()
  }

  if (match.subpage) {
    settingsContentRef.value?.querySelector(`[data-settings-subpage="${match.subpage}"]`)?.click()
    await nextTick()
    if (match.subpageTab) {
      settingsSubpageContentRef.value?.querySelector(`[data-settings-subpage-tab="${match.subpageTab}"]`)?.click()
      // Tabs whose labels don't fit open as a subpage of their own, which is known once they are laid out.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
    if (match.subpagePreviewMode) {
      settingsSubpageContentRef.value?.querySelector(`[data-preview-mode="${match.subpagePreviewMode}"]`)?.click()
      await nextTick()
    }
  }
  // The opened category or subpage replaces the result and the search field,
  // so keep focus in the window for Escape.
  if (!settingsWindowRef.value?.contains(document.activeElement)) {
    settingsWindowRef.value?.focus({ preventScroll: true })
  }

  const content = subpageTitle.value ? settingsSubpageContentRef.value : settingsContentRef.value
  if (!content) return
  const findTarget = () => {
    const section = settingsSectionComponents.value.find(({ type }) => type === sectionType)
    // Tabbed categories hide their sections' headings, so a tab's label matches its panel.
    const isSectionMatch = [section?.title, section?.description]
      .some(value => normalizeSearchText(value ?? '') === normalizedLabel) ||
      section?.tabs?.some(tab => tab.id === activeSectionTab.value && normalizeSearchText(tab.label) === normalizedLabel)
    const settingControl = match.settingKey
      ? [...content.querySelectorAll('[data-setting-key]')].find(element =>
          element.dataset.settingKey === match.settingKey && isShown(element))
      : null
    let target = settingControl ?? (isSectionMatch
      ? content.querySelector(`.section[data-section="${sectionType}"]`)
      : null)
    // Labels that name the whole subpage, like its title, highlight its content.
    if (match.subpage && (match.targetsSubpage || normalizeSearchText(subpageTitle.value) === normalizedLabel)) {
      target = content.querySelector('.settingsSubpageContent')
    }
    if (match.targetsSubpageTab) {
      target = [...content.querySelectorAll(`[data-settings-subpage-tab="${match.subpageTab}"], .settingsSubpageContent`)]
        .findLast(isShown) ?? null
    }
    if (target === null) {
      const subsectionTarget = settingsSearchSubsectionTargets.value[sectionType]?.find(
        ({ search }) => normalizeSearchText(search) === normalizedLabel
      )
      if (subsectionTarget) {
        const targetHeading = normalizeSearchText(subsectionTarget.target)
        const headingElement = [...content.querySelectorAll('h1, h2, h3, h4')]
          .find(element => getSearchTargetText(element) === targetHeading)
        target = headingElement ? getHeadedSearchTarget(headingElement) : null
      }
    }
    if (target === null) {
      const visibleTextElements = [...content.querySelectorAll(
        'label, button, input[aria-label], p, h1, h2, h3, h4, span, legend, div'
      )]
        // Links to other settings show their labels too.
        .filter(element => isShown(element) && !element.closest('[data-settings-links]'))
      const ariaLabel = element => normalizeSearchText(element.getAttribute('aria-label') ?? '')
      const labelElement = visibleTextElements
        .find(element => ariaLabel(element) === normalizedLabel) ?? visibleTextElements
        .filter(element => getSearchTargetText(element) === normalizedLabel)
        .at(-1) ?? visibleTextElements
        .filter(element => getSearchTargetText(element).startsWith(`${normalizedLabel}:`))
        .at(-1) ??
        // Names that add what a control shows, like a chip's short label, or
        // the row of a list that repeats the control in each row, like the
        // color of each SponsorBlock category.
        visibleTextElements.find(element => ariaLabel(element).startsWith(`${normalizedLabel}:`)) ??
        visibleTextElements.find(element => ariaLabel(element).endsWith(`: ${normalizedLabel}`))
      const control = labelElement?.matches('h1, h2, h3, h4')
        ? getHeadedSearchTarget(labelElement)
        : labelElement?.closest(
          '.switch-ctn, .select, .ft-input-component, .pure-material-slider, ' +
          '.pure-checkbox > label, .pure-checkbox, .themePickerEntry, ' +
          '.settingChip, .settingsRow, button'
        ) ?? labelElement
      target = control?.classList.contains('ft-input-component')
        ? control.querySelector('.ft-input')
        : control
    }
    return target
  }
  // Technical settings sit in closed Advanced options disclosures. Opens the
  // one with the result, and leaves the others closed.
  const findTargetInDisclosures = () => {
    const target = findTarget()
    if (target) return target
    const closed = [...content.querySelectorAll('details[data-settings-advanced]:not([open])')]
    closed.forEach((details) => { details.open = true })
    const disclosedTarget = findTarget()
    closed.forEach((details) => {
      if (!disclosedTarget || !details.contains(disclosedTarget)) details.open = false
    })
    return disclosedTarget
  }
  let target = findTargetInDisclosures()
  // A control the search sources don't place on a tab can sit on another tab
  // of the category.
  const tabs = settingsSectionComponents.value.find(({ type }) => type === sectionType)?.tabs
  if (!target && !match.subpage && tabs) {
    const searchedTab = activeSectionTab.value
    for (const { id } of tabs) {
      if (id === searchedTab) continue
      await activateSectionTab(id)
      await nextTick()
      target = findTargetInDisclosures()
      if (target) break
    }
    if (!target) await activateSectionTab(searchedTab)
  }
  // A control can sit on another tab of the opened subpage, such as the
  // color settings of the theme gallery's other theme list.
  if (!target && match.subpage) {
    const selectedTab = content.querySelector('[data-settings-subpage-tab][aria-selected="true"]')
    for (const tab of content.querySelectorAll('[data-settings-subpage-tab]:not([aria-selected="true"])')) {
      tab.click()
      await nextTick()
      target = findTargetInDisclosures()
      if (target) break
    }
    // Keep the tab the user was on when no tab has the result.
    if (!target) selectedTab?.click()
  }
  if (!target) return

  const highlighted = getSearchHighlightTarget(target)
  if (highlighted.offsetHeight > content.clientHeight) {
    // Too long to center, so it starts at its title.
    const title = highlighted.previousElementSibling?.matches('.groupTitle') ? highlighted.previousElementSibling : highlighted
    title.scrollIntoView({ block: 'start', behavior: 'smooth' })
  } else {
    highlighted.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  // Clear the previous result's highlight, and restart the animation if the
  // same result is selected repeatedly.
  if (searchHighlightTimer !== null) clearTimeout(searchHighlightTimer)
  searchHighlightTarget?.classList.remove('settingsSearchTarget')
  highlighted.classList.remove('settingsSearchTarget')
  searchHighlightTarget = highlighted
  await new Promise(resolve => requestAnimationFrame(resolve))
  // A newer search took over during the frame.
  if (searchHighlightTarget !== highlighted) return target
  highlighted.classList.add('settingsSearchTarget')
  if (searchHighlightTimer !== null) clearTimeout(searchHighlightTimer)
  searchHighlightTimer = setTimeout(() => {
    highlighted.classList.remove('settingsSearchTarget')
    searchHighlightTimer = null
    searchHighlightTarget = null
  }, 2200)
  return target
}

/** Rendered and not hidden with visibility, which keeps layout space for controls that may return. */
function isShown(element) {
  return element.getClientRects().length > 0 && isRendered(element, { visibilityProperty: true, checkVisibilityCSS: true })
}

/**
 * A heading highlights what it titles: its row, checkbox list or labeled
 * group, the settings below a group title, or else its whole section.
 * @param {HTMLElement} heading
 * @returns {Element}
 */
function getHeadedSearchTarget(heading) {
  return heading.closest(`${SEARCH_HIGHLIGHT_ROWS}, .pure-checkbox, [role="group"]`) ??
    (heading.matches('.groupTitle') ? heading.nextElementSibling : heading.closest('.settingsSection')) ??
    heading
}

/**
 * A control highlights the whole row that names it. A chip, or a control with
 * its own label below a row's text, is a setting of its own and highlights alone.
 * @param {HTMLElement} control
 * @returns {HTMLElement}
 */
function getSearchHighlightTarget(control) {
  const isOwnSetting = control.matches(
    '.settingChip, :is(.settingsRowDetails, .storageSettingControl) :is(.switch-ctn, .select, .pure-material-slider, .ft-input)'
  )
  return isOwnSetting ? control : control.closest(SEARCH_HIGHLIGHT_ROWS) ?? control
}

function getSearchTargetText(element) {
  const clone = element.cloneNode(true)
  clone.querySelectorAll('.tooltip, .newSettingBadge, .changedSettingIndicator, .changedSettingIndicatorPlaceholder')
    .forEach(child => child.remove())
  return normalizeSearchText(clone.textContent.trim())
}

/**
 * Down moves from the search field to the results, and Enter opens the best one.
 * @param {KeyboardEvent} event
 */
function handleSettingsSearchKeydown(event) {
  if (isComposingKey(event) || settingsSearchResults.value.length === 0) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    settingsSearchResultListRef.value?.querySelector('button')?.focus()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const [{ section, match }] = settingsSearchResults.value
    openSearchResult(section.type, match)
  }
}

/**
 * Moves focus through the results with the arrow keys, Home and End, and
 * back to the search field above the first one.
 * @param {KeyboardEvent} event
 */
function handleSearchResultKeydown(event) {
  const buttons = [...settingsSearchResultListRef.value?.querySelectorAll('button') ?? []]
  const index = buttons.indexOf(event.target)
  if (index === -1) return
  const next = {
    ArrowDown: Math.min(index + 1, buttons.length - 1),
    ArrowUp: index - 1,
    Home: 0,
    End: buttons.length - 1
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  if (next === -1) {
    settingsSearchInputRef.value?.focus()
  } else {
    buttons[next].focus()
  }
}

function handleSettingsSearch(value) {
  clearPendingContentScrollTop()
  // FtInput emits the current text even while the keyboard is composing.
  settingsSearchQuery.value = value
  closeAllSubpages()
  activeSection.value = settingsSearchQuery.value === '' && isInDesktopView.value
    ? getRememberedSection()
    : null
  nextTick(() => {
    if (settingsContentRef.value) settingsContentRef.value.scrollTop = 0
  })
}

function goBack() {
  if (canReturnFromDownloads.value) {
    store.dispatch('showSettingsWindowRoot')
    nextTick(() => {
      const content = settingsContentRef.value
      if (!content) return
      restoreOverlayScrollTop(content, settingsReturnScrollTop)
      content.focus()
    })
  } else if (isKeyboardShortcutPromptOpen.value) {
    store.dispatch('hideKeyboardShortcutPrompt')
  } else if (isProfileManagerOpen.value) {
    returnToSettingsMenu()
  } else if (currentSubpage.value) {
    closeSubpagesFrom(subpageStack.value.length - 1)
  } else if (openSectionTabItem.value) {
    closeSectionTab()
  } else {
    returnToSettingsMenu()
  }
}

function returnToSettingsMenu() {
  if (isKeyboardShortcutPromptOpen.value) {
    store.dispatch('hideKeyboardShortcutPrompt')
    if (!isInDesktopView.value) {
      activeSection.value = null
    }
    return
  }
  if (isProfileManagerOpen.value) {
    const returnToSection = returnsToSettingsSection.value
    store.dispatch('showSettingsWindowRoot')
    if (returnToSection) {
      // The section remounts, so follow its growth back to the offset it had
      nextTick(() => {
        const content = settingsContentRef.value
        if (!content) return
        followContentScrollTop(content, settingsReturnScrollTop)
        content.focus()
      })
    } else if (!isInDesktopView.value) {
      activeSection.value = null
    }
    return
  }
  closeAllSubpages()
  if (!isInDesktopView.value) {
    const previousSection = activeSection.value
    const content = settingsContentRef.value
    // Clear retained offsets while the viewport is visible. Hidden viewports
    // report zero even when their scrollbar instance retains the old position.
    if (content && (content.scrollTop !== 0 || content.scrollLeft !== 0)) {
      restoreOverlayScrollTop(content, 0)
      content.scrollLeft = 0
    }
    activeSection.value = null
    // The predictive back gesture already brought the menu in.
    if (backRevealView !== (menuRef.value?.$el ?? menuRef.value)) {
      animateSettingsElement(menuRef, settingsMenuTransitionClass, 'settingsCompactSlideBackward')
    }
    nextTick(() => menuRef.value?.focusLink(previousSection))
  }
}

// Renders the scrim over the view the predictive back gesture shows behind the current one.
const backRevealing = ref(false)
/** @type {HTMLElement | null} */
let backRevealView = null

/** Back slides the current phone view off the view it returns to, when that view stays mounted. */
function getAndroidBackTarget() {
  const page = settingsPageRef.value
  const view = page && getVisibleSettingsView(page)
  if (!view) return null
  let element = view
  let previous = getAndroidBackReveal()
  let position = { top: 0, inline: 0 }
  const stack = subpageStack.value
  if (stack.length > 1 && view === settingsSubpageContentRef.value) {
    // A subpage that opened another one stays mounted underneath it in the
    // shared viewport. Show the parent where Back puts it: at its own scroll
    // position, inside the padding it has unless it is flush.
    const contents = [...view.querySelectorAll(':scope > .settingsSubpageContent')]
    const index = contents.findIndex(content => content instanceof HTMLElement && content.style.display !== 'none')
    if (index > 0) {
      const parent = stack.at(-2)
      const padding = parent.flush ? 0 : parseFloat(getComputedStyle(view).getPropertyValue('--settings-subpage-padding')) || 0
      element = contents[index]
      previous = contents[index - 1]
      position = { top: padding + view.scrollTop - parent.scrollTop, inline: padding }
    }
  }
  const elementRect = element.getBoundingClientRect()
  const field = getWindowFieldPlacement(elementRect.left, elementRect.top)
  return {
    element,
    area: page,
    // The window's own background, which the page area shows through. Sized to
    // the viewport instead of background-attachment: fixed so the transformed
    // back-slide does not repaint every frame.
    styles: {
      'background-color': 'var(--card-bg-color)',
      'background-image': 'var(--card-bg-image)',
      'background-size': field.size,
      'background-position': field.position,
      'background-repeat': 'no-repeat',
      position: 'relative',
      'z-index': '2'
    },
    reveal: previous ? shown => setBackReveal(shown ? previous : null, position) : undefined,
    getEntering: async () => {
      // The gesture slides in the view Back shows, like the tab list, so that view's own slide stays off.
      if (settingsContentTransitionClass.value === 'settingsCompactSlideBackward') settingsContentTransitionClass.value = ''
      await nextTick()
      return getVisibleSettingsView(page)
    }
  }
}

/** @param {HTMLElement} page */
function getVisibleSettingsView(page) {
  return [...page.children].find(child => child instanceof HTMLElement && child.style.display !== 'none' &&
    !child.matches('[data-settings-back-reveal], .settingsBackScrim')) ?? null
}

/** @returns {HTMLElement | null} */
function getAndroidBackReveal() {
  if (!protectedSettingsVisible.value || isProfileManagerOpen.value || isKeyboardShortcutPromptOpen.value) return null
  if (subpageStack.value.length > 0) return subpageStack.value.length === 1 ? settingsContentPaneRef.value : null
  // The tab list leaves the viewport the tab replaces it in
  if (openSectionTabItem.value) return null
  return activeSection.value !== null && settingsSearchQuery.value === '' ? menuRef.value?.$el ?? null : null
}

/**
 * @param {HTMLElement | null} view
 * @param {{ top: number, inline: number }} position Offsets of the view in the viewport that contains it.
 */
async function setBackReveal(view, position) {
  backRevealView?.removeAttribute('data-settings-back-reveal')
  backRevealView?.style.removeProperty('--settings-back-reveal-top')
  backRevealView?.style.removeProperty('--settings-back-reveal-inline')
  backRevealView = view
  backRevealing.value = view !== null
  if (!view) return null
  view.setAttribute('data-settings-back-reveal', '')
  view.style.setProperty('--settings-back-reveal-top', `${position.top}px`)
  view.style.setProperty('--settings-back-reveal-inline', `${position.inline}px`)
  await nextTick()
  return { page: view, scrim: settingsPageRef.value?.querySelector(':scope > .settingsBackScrim') ?? null }
}

function returnToCategory() {
  closeAllSubpages()
  if (openSectionTabItem.value) closeSectionTab()
}

function showKeyboardShortcutPrompt() {
  if (!canNavigateSettings.value) return
  store.dispatch('showKeyboardShortcutPrompt')
}

function handleResize(width) {
  if (width <= 0) return
  const desktop = width >= SETTINGS_DESKTOP_WIDTH_THRESHOLD
  if (desktop === isInDesktopView.value) return
  isInDesktopView.value = desktop
  if (desktop && activeSection.value === null && settingsSearchQuery.value === '') {
    activeSection.value = getRememberedSection()
  }
}

function closeSettings() {
  store.dispatch('closeSettingsWindowToIcon')
}

function minimizeSettings() {
  store.dispatch('minimizeSettingsWindow')
}

function preserveScrollPositions(standalone = isStandaloneViewOpen.value) {
  clearPendingContentScrollTop()
  if (!unlocked.value && !standalone) return
  const viewports = getCurrentScrollViewports(standalone)
  preservedScrollPositions = [
    ...preservedScrollPositions.filter(({ element }) => !viewports.has(element)),
    ...[...viewports].filter(element => element.scrollTop > 0)
      .map(element => ({ element, scrollTop: element.scrollTop }))
  ]
}

function getCurrentScrollViewports(standalone = isStandaloneViewOpen.value) {
  const content = standalone ? standaloneScrollRef.value : settingsPageRef.value
  if (!content) return new Set()
  const selector = '[data-overlayscrollbars-viewport]'
  return new Set([
    ...(content.matches(selector) ? [content] : []),
    ...content.querySelectorAll(selector)
  ])
}

function restorePreservedScrollPositions() {
  if (preservedScrollPositions.length === 0) return
  clearPendingContentScrollTop()
  const viewports = getCurrentScrollViewports()
  const pending = []
  for (const { element, scrollTop } of preservedScrollPositions) {
    if (!element.isConnected) continue
    if (element === settingsContentRef.value && props.searchTarget) continue
    if (viewports.has(element)) {
      if (element === settingsContentRef.value) {
        followContentScrollTop(element, scrollTop)
      } else {
        restoreOverlayScrollTop(element, scrollTop)
      }
    } else {
      pending.push({ element, scrollTop })
    }
  }
  preservedScrollPositions = pending
}

async function toggleMaximized() {
  // A gesture commits its bounds on release, so the restore bounds would be stale.
  if (isMaximizationForced.value || draggingPointerId !== null || resizeSession !== null) return
  cancelBoundsAnimation()
  const element = settingsWindowRef.value
  const from = getWindowAnimationState(element)
  if (isMaximized.value) {
    restoreSettingsWindow()
  } else {
    restoreBounds = { ...windowBounds.value }
    isMaximized.value = true
  }
  await nextTick()
  animateWindowBounds(element, from)
}

function getWindowAnimationState(element) {
  if (!element) return null
  const bounds = element.getBoundingClientRect()
  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    borderRadius: getComputedStyle(element).borderRadius
  }
}

// The window is already at its target bounds here, so the difference is played back
// with transforms only. Animating left/top/width/height instead would relayout the
// whole settings page and re-evaluate its container queries on every single frame.
function animateWindowBounds(element, from) {
  if (!element || !from || document.documentElement.dataset.reducedMotion === 'reduce') return
  const to = getWindowAnimationState(element)
  if (to.width === 0 || to.height === 0) return
  const animation = applyAnimationSpeed(element.animate([
    {
      transformOrigin: '0 0',
      transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
      borderRadius: from.borderRadius
    },
    {
      transformOrigin: '0 0',
      transform: 'none',
      borderRadius: to.borderRadius
    }
  ], {
    duration: 240,
    easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)'
  }))
  boundsAnimation = animation
  animation.finished.catch(() => {}).finally(() => {
    if (boundsAnimation === animation) boundsAnimation = null
  })
}

function cancelBoundsAnimation() {
  boundsAnimation?.cancel()
  boundsAnimation = null
}

function restoreSettingsWindow() {
  if (!isMaximized.value) return
  windowBounds.value = hasPlacedBounds ? clampBounds(restoreBounds ?? windowBounds.value) : getCenteredBounds()
  restoreBounds = null
  isMaximized.value = false
  scheduleBoundsSave()
}

function handleSettingsEscape(event) {
  // Popups in the window, such as icon button dropdowns and sheets, close themselves.
  if (event.target.closest('[aria-expanded="true"], [data-settings-escape-scope], .dropdownLayer, dialog[open]')) return
  event.preventDefault()
  event.stopPropagation()
  if (downloadsRef.value?.endSelection()) return
  if (!isInDesktopView.value && showBackButton.value) goBack()
  else closeSettings()
}

/**
 * The mouse's side buttons act on the window under the pointer, not on the tab
 * behind it: Back steps back like the header's Back button, or closes the
 * window where it has none. Popups inside it close first. Sheets inside it are
 * left to App, which closes them as Escape does.
 * @param {MouseEvent} event
 */
function handleSettingsAuxClick(event) {
  if (!USING_ELECTRON || (event.button !== 3 && event.button !== 4)) return
  if (event.target.closest('dialog[open]')) return
  event.preventDefault()
  event.stopPropagation()
  if (event.button !== 3) return
  // Over its button, a popup closes as a click on it closes it, and inside it,
  // as Escape does. Expanded disclosures are not popups, so Back passes them.
  const popupButton = event.target.closest('[aria-expanded="true"][aria-haspopup], [data-dropdown-open]')
  if (popupButton) {
    popupButton.click()
    return
  }
  if (event.target.closest('[data-settings-escape-scope], .dropdownLayer')) {
    event.target.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    }))
    return
  }
  if (downloadsRef.value?.endSelection()) return
  if (showBackButton.value) goBack()
  else closeSettings()
}

function handleHeaderDoubleClick(event) {
  if (
    isMaximizationForced.value ||
    event.button !== 0 ||
    event.target.closest('button, input, .settingsSearch')
  ) return
  toggleMaximized()
}

function startDragging(event) {
  if (
    isMaximizationForced.value ||
    event.button !== 0 ||
    draggingPointerId !== null ||
    resizeSession !== null ||
    event.target.closest('button, input, .settingsSearch')
  ) return
  cancelBoundsAnimation()
  const renderedBounds = settingsWindowRef.value.getBoundingClientRect()
  if (isMaximized.value) {
    const floatingBounds = clampBounds(restoreBounds ?? windowBounds.value)
    maximizedDragSession = {
      floatingBounds,
      horizontalPosition: renderedBounds.width > 0
        ? (event.clientX - renderedBounds.left) / renderedBounds.width
        : 0.5,
      pointerOffsetY: event.clientY - renderedBounds.top
    }
  } else {
    const bounds = windowBounds.value
    dragOffsetX = event.clientX - bounds.x
    dragOffsetY = event.clientY - bounds.y
  }
  draggingPointerId = event.pointerId
  capturePointer(event)
  document.documentElement.classList.add('draggingSettingsWindow')
  window.addEventListener('pointermove', dragWindow)
  window.addEventListener('pointerup', stopDragging)
  window.addEventListener('pointercancel', stopDragging)
  event.preventDefault()
}

/**
 * Keeps the handle's cursor and stops hover effects below the pointer while
 * it leaves the handle, without restyling the whole page, as a cursor rule
 * for every element would at the start and end of each gesture.
 */
function capturePointer(event) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId)
  } catch {
    // A pointer that is no longer active cannot be captured.
  }
}

function dragWindow(event) {
  if (event.pointerId !== draggingPointerId) return
  if (maximizedDragSession !== null) {
    const { floatingBounds, horizontalPosition, pointerOffsetY } = maximizedDragSession
    windowBounds.value = clampBounds({
      ...floatingBounds,
      x: event.clientX - floatingBounds.width * horizontalPosition,
      y: event.clientY - pointerOffsetY
    })
    dragOffsetX = event.clientX - windowBounds.value.x
    dragOffsetY = event.clientY - windowBounds.value.y
    maximizedDragSession = null
    restoreBounds = null
    isMaximized.value = false
    hasPlacedBounds = true
    return
  }
  liveBounds = clampBounds({
    ...windowBounds.value,
    x: event.clientX - dragOffsetX,
    y: event.clientY - dragOffsetY
  })
  // Updating reactive bounds here also rerenders the settings controls and their
  // scrollbar directives. Only commit the final bounds when the drag stops.
  liveBoundsWrite.schedule(() => applyLiveBounds(false))
}

// The window follows the latest drag or resize position once per frame.
const liveBoundsWrite = createFrameWrite()

function applyLiveBounds(includeSize = true) {
  if (!liveBounds || !settingsWindowRef.value) return
  const { style } = settingsWindowRef.value
  style.translate = getWindowTranslate(liveBounds)
  if (includeSize) {
    style.inlineSize = `${liveBounds.width}px`
    style.blockSize = `${liveBounds.height}px`
  }
}

function commitLiveBounds() {
  // The committed bounds render only where they differ from the last ones,
  // so the window must already show the final bounds.
  liveBoundsWrite.flush()
  if (liveBounds === null) return
  windowBounds.value = liveBounds
  liveBounds = null
  hasPlacedBounds = true
}

function stopDragging(event) {
  if (event && event.pointerId !== draggingPointerId) return
  if (draggingPointerId === null) return
  commitLiveBounds()
  draggingPointerId = null
  maximizedDragSession = null
  document.documentElement.classList.remove('draggingSettingsWindow')
  window.removeEventListener('pointermove', dragWindow)
  window.removeEventListener('pointerup', stopDragging)
  window.removeEventListener('pointercancel', stopDragging)
  scheduleBoundsSave()
}

function startResizing(event, direction) {
  if (event.button !== 0 || isWindowMaximized.value || draggingPointerId !== null || resizeSession !== null) return
  cancelBoundsAnimation()
  resizeSession = {
    direction,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    bounds: { ...windowBounds.value }
  }
  capturePointer(event)
  document.documentElement.classList.add('resizingSettingsWindow')
  window.addEventListener('pointermove', resizeWindow)
  window.addEventListener('pointerup', stopResizing)
  window.addEventListener('pointercancel', stopResizing)
  event.preventDefault()
  event.stopPropagation()
}

function resizeWindow(event) {
  if (resizeSession === null || event.pointerId !== resizeSession.pointerId) return
  const { direction, startX, startY, bounds } = resizeSession
  const deltaX = event.clientX - startX
  const deltaY = event.clientY - startY
  let left = bounds.x
  let right = bounds.x + bounds.width
  let top = bounds.y
  let bottom = bounds.y + bounds.height

  if (direction.includes('e')) right += deltaX
  if (direction.includes('w')) left += deltaX
  if (direction.includes('s')) bottom += deltaY
  if (direction.includes('n')) top += deltaY

  const maximumRight = getViewportWidth() - WINDOW_MARGIN
  const maximumBottom = getViewportHeight() - WINDOW_MARGIN
  const minimumWidth = Math.min(MINIMUM_WIDTH, maximumRight - WINDOW_MARGIN)
  const minimumHeight = Math.min(MINIMUM_HEIGHT, maximumBottom - WINDOW_MARGIN)
  left = Math.max(WINDOW_MARGIN, left)
  top = Math.max(WINDOW_MARGIN, top)
  right = Math.min(maximumRight, right)
  bottom = Math.min(maximumBottom, bottom)

  if (right - left < minimumWidth) {
    if (direction.includes('w')) left = Math.max(WINDOW_MARGIN, right - minimumWidth)
    else right = Math.min(maximumRight, left + minimumWidth)
  }
  if (bottom - top < minimumHeight) {
    if (direction.includes('n')) top = Math.max(WINDOW_MARGIN, bottom - minimumHeight)
    else bottom = Math.min(maximumBottom, top + minimumHeight)
  }

  liveBounds = {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  }
  // As with dragging, commit the reactive bounds only when the resize stops.
  liveBoundsWrite.schedule(() => applyLiveBounds())
}

function stopResizing(event) {
  if (resizeSession === null || (event && event.pointerId !== resizeSession.pointerId)) return
  commitLiveBounds()
  resizeSession = null
  document.documentElement.classList.remove('resizingSettingsWindow')
  window.removeEventListener('pointermove', resizeWindow)
  window.removeEventListener('pointerup', stopResizing)
  window.removeEventListener('pointercancel', stopResizing)
  scheduleBoundsSave()
  if (pendingContentScrollTop !== null && protectedSettingsVisible.value && settingsContentRef.value) {
    restoreOverlayScrollTop(settingsContentRef.value, pendingContentScrollTop)
    if (settingsContentRef.value.scrollTop >= pendingContentScrollTop - 1) {
      clearPendingContentScrollTop()
    }
  }
  clampWindowContentScroll()
  scheduleProfileManagerScrollClamp()
}

function handleViewportResize() {
  updateNarrowLayout()
  if (isMaximizationForced.value) {
    stopDragging()
    stopResizing()
  }
  clampWindowToViewport()
}

function updateNarrowLayout() {
  isNarrowLayout.value = getViewportWidth() < SETTINGS_DESKTOP_WIDTH_THRESHOLD
}

function clampWindowToViewport() {
  if (isWindowMaximized.value) return
  windowBounds.value = hasPlacedBounds || liveBounds !== null
    ? clampBounds(liveBounds ?? windowBounds.value)
    : getCenteredBounds()
  if (liveBounds !== null) liveBounds = windowBounds.value
}

// Whole CSS pixels still fall between device pixels at fractional UI or display
// scales. A window translated there blurs its borders across two pixel rows, and
// once a pane scrolls on its own layer it covers part of the header border.
function getWindowTranslate({ x, y }) {
  const ratio = window.devicePixelRatio || 1
  return `${Math.round(x * ratio) / ratio}px ${Math.round(y * ratio) / ratio}px`
}

function clampBounds(bounds) {
  const maximumWidth = Math.max(0, getViewportWidth() - WINDOW_MARGIN * 2)
  const maximumHeight = Math.max(0, getViewportHeight() - WINDOW_MARGIN * 2)
  const width = Math.min(Math.max(bounds.width, MINIMUM_WIDTH), maximumWidth)
  const height = Math.min(Math.max(bounds.height, MINIMUM_HEIGHT), maximumHeight)
  return {
    x: Math.min(Math.max(bounds.x, WINDOW_MARGIN), getViewportWidth() - width - WINDOW_MARGIN),
    y: Math.min(Math.max(bounds.y, WINDOW_MARGIN), getViewportHeight() - height - WINDOW_MARGIN),
    width,
    height
  }
}

function getCenteredBounds() {
  // Prefer wider margins, but not at the cost of the desktop layout when the
  // viewport has room for it. The layout measures inside the 1px borders.
  const width = Math.min(DEFAULT_WIDTH, Math.max(MINIMUM_WIDTH, getViewportWidth() - 48, SETTINGS_DESKTOP_WIDTH_THRESHOLD + 2))
  const height = Math.min(DEFAULT_HEIGHT, Math.max(MINIMUM_HEIGHT, getViewportHeight() - 80))
  return clampBounds({
    x: Math.round((getViewportWidth() - width) / 2),
    y: Math.round((getViewportHeight() - height) / 2),
    width,
    height
  })
}

function getInitialBounds() {
  const saved = readStoredJson(SETTINGS_BOUNDS_STORAGE_KEY)
  if (![saved?.x, saved?.y, saved?.width, saved?.height].every(Number.isFinite)) return getCenteredBounds()
  hasPlacedBounds = true
  return clampBounds(saved)
}

// Only a placement the user chose is remembered. Saving the default would pin it
// to the viewport it was first opened in.
function scheduleBoundsSave() {
  if (!hasPlacedBounds) return
  if (boundsSaveTimer !== null) clearTimeout(boundsSaveTimer)
  boundsSaveTimer = setTimeout(() => {
    boundsSaveTimer = null
    writeStored(SETTINGS_BOUNDS_STORAGE_KEY, JSON.stringify(windowBounds.value))
  }, 150)
}
</script>

<style scoped src="../../components/FtSettingsMenu/categoryIcon.css" />
<style src="../../components/recommendationOptions.css" />
<style scoped src="./Settings.css" />
