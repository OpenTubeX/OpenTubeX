<template>
  <Teleport to=".app">
    <div
      class="tutorialOverlay"
      :class="{ centered: targetRect === null }"
      role="presentation"
      @keydown="handleKeydown"
    >
      <div
        v-if="targetRect"
        class="tutorialHighlight"
        :style="highlightStyle"
        aria-hidden="true"
      />
      <FtCard
        ref="cardRef"
        class="tutorialCard"
        :class="{ tutorialWideCard: step.id === 'preferences' || currentSubpage !== null, tutorialFlushCard: currentSubpage?.flush }"
        :style="cardStyle"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="currentSubpage ? subpageTitleId : titleId"
        :aria-describedby="currentSubpage ? null : descriptionId"
      >
        <div
          v-show="currentSubpage === null"
          class="tutorialStepHeader"
        >
          <FtIconButton
            class="tutorialSkip"
            :title="t('Tutorial.Skip')"
            :icon="['fas', 'xmark']"
            :padding="8"
            :size="18"
            @click="finishTutorial"
          />
          <div
            class="tutorialProgress"
            aria-hidden="true"
          >
            <span
              v-for="(_, index) in steps"
              :key="index"
              :class="{ active: index === stepIndex }"
            />
          </div>
          <div
            class="tutorialIcon"
            aria-hidden="true"
          >
            <FtIcon :icon="step.icon" />
          </div>
          <h2
            :id="titleId"
            ref="titleRef"
            tabindex="-1"
          >
            {{ step.title }}
          </h2>
        </div>
        <!-- Settings pages opened from a step, like the theme gallery, replace
             it in the card until Back or Done returns to the step. -->
        <div
          v-show="currentSubpage !== null"
          class="tutorialSubpageHeader"
        >
          <FtIconButton
            :title="t('Back')"
            :icon="['fas', 'arrow-left']"
            :padding="8"
            :size="18"
            @click="closeSubpagesFrom(subpageStack.length - 1)"
          />
          <h2
            :id="subpageTitleId"
            ref="subpageTitleRef"
            tabindex="-1"
          >
            {{ currentSubpage?.title }}
          </h2>
          <span
            :id="subpageBreadcrumbTargetId"
            class="tutorialSubpageAction"
          />
        </div>
        <div
          ref="scrollRef"
          v-overlay-scrollbars
          class="tutorialScroll settingsSubpageScroll"
          :class="{ tutorialFlushScroll: currentSubpage?.flush }"
        >
          <div
            v-show="currentSubpage !== null"
            :id="subpageTargetId"
            ref="subpageRef"
            class="tutorialSubpage"
          />
          <div
            v-show="currentSubpage === null"
            ref="contentRef"
            class="tutorialContent"
          >
            <p :id="descriptionId">
              {{ step.description }}
            </p>
            <div
              v-if="step.id === 'preferences'"
              class="tutorialPreferences"
            >
              <ThemeModePicker />
              <ThemeGallery />
              <div class="tutorialSelectRow">
                <FtSelect
                  size-to-content
                  :placeholder="t('Settings.General Settings.Default Landing Page')"
                  :value="landingPage"
                  setting-key="landingPage"
                  :select-names="landingPageNames"
                  :select-values="landingPageValues"
                  :option-icons="landingPageIcons"
                  :icon="['fas', 'location-dot']"
                  @change="updateSetting('LandingPage', $event)"
                />
                <FtSelect
                  v-if="regionValues.length > 0"
                  size-to-content
                  :placeholder="t('Settings.General Settings.Region for Trending')"
                  :value="region"
                  setting-key="region"
                  :select-names="regionNames"
                  :select-values="regionValues"
                  :icon="['fas', 'globe']"
                  @change="updateSetting('Region', $event)"
                />
              </div>
            </div>
            <div
              v-if="step.id === 'platforms'"
              class="tutorialControls"
            >
              <FtFilterChips
                v-model="usedPlatforms"
                multiple
                :title="t('Settings.General Settings.Platforms You Use')"
                :labels="PLATFORM_NAMES"
                :values="PLATFORM_IDS"
                :icons="PLATFORM_CHIP_ICONS"
              />
            </div>
            <div
              v-if="step.id === 'playback'"
              class="tutorialControls"
            >
              <FtSelect
                :placeholder="t('Settings.Player Settings.Default Quality.Default Quality')"
                :value="defaultQuality"
                setting-key="defaultQuality"
                :select-names="qualityNames"
                :select-values="qualityValues"
                :icon="['fas', 'photo-film']"
                @change="updateSetting('DefaultQuality', $event)"
              />
              <div class="tutorialSwitches">
                <FtToggleSwitch
                  v-for="toggle in playbackToggles"
                  :key="toggle.settingKey"
                  :label="toggle.label"
                  :tooltip="toggle.tooltip"
                  :default-value="store.getters[`get${toggle.action}`]"
                  :disabled="toggle.disabled"
                  :setting-key="toggle.settingKey"
                  compact
                  @change="updateSetting(toggle.action, $event)"
                />
              </div>
            </div>
            <div
              v-if="step.id === 'tabs'"
              class="tutorialControls"
            >
              <FtSelect
                :placeholder="t('Settings.Theme Settings.Tab Layout.Tab Layout')"
                :value="tabBarPosition"
                setting-key="tabBarPosition"
                :select-names="tabBarPositionNames"
                :select-values="TAB_BAR_POSITIONS"
                :icon="['fac', 'horizontal-tabs']"
                @change="updateTabBarPosition"
              />
            </div>
            <div
              v-if="step.id === 'welcome'"
              class="tutorialActions tutorialChoices"
            >
              <FtButton
                ref="primaryButtonRef"
                :label="t('Tutorial.Welcome.Start Fresh')"
                :icon="['fas', 'arrow-right']"
                @click="advanceTutorial"
              />
              <FtButton
                :label="t('Tutorial.Welcome.Import Data')"
                :text-color="null"
                :background-color="null"
                :icon="['fas', 'import']"
                @click="showImport = true"
              />
              <FtSettingsSubpage
                :open="showImport"
                :title="t('Tutorial.Welcome.Import Data')"
                :icon="['fas', 'import']"
                grow-with-content
                @close="showImport = false"
              >
                <DataSettings
                  import-only
                  @busy="importBusy = $event"
                />
              </FtSettingsSubpage>
            </div>
            <div
              v-else
              class="tutorialActions"
            >
              <FtButton
                :label="t('Back')"
                :icon="['fas', 'arrow-left']"
                :text-color="null"
                :background-color="null"
                @click="retreatTutorial"
              />
              <FtButton
                ref="primaryButtonRef"
                :label="primaryButtonLabel"
                :icon="isLastStep ? ['fas', 'check'] : ['fas', 'arrow-right']"
                @click="advanceTutorial"
              />
            </div>
          </div>
        </div>
        <!-- Flush pages, like the theme editor, bring their own actions, and so
             do the pages that import a picked file: moving on from them would
             drop the selection without importing it, as would moving on while
             the picked file is still being read. -->
        <div
          v-show="currentSubpage !== null && !currentSubpage.flush && !(showImport && subpageStack.length > 1)"
          class="tutorialActions tutorialSubpageActions"
        >
          <!-- Importing is the welcome step's choice, so finishing it continues the tutorial -->
          <FtButton
            :label="showImport ? t('Tutorial.Next') : t('Tutorial.Done')"
            :icon="showImport ? ['fas', 'arrow-right'] : ['fas', 'check']"
            :disabled="showImport && importBusy"
            @click="finishSubpages"
          />
        </div>
      </FtCard>
    </div>
  </Teleport>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { profileMenuDescription } from '../../helpers/profileSwitching'
import store from '../../store/index'
import { normalizeTabBarPosition, TAB_BAR_POSITIONS } from '../../constants/tabBarPosition'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../helpers/player/autoQuality'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { placePopup } from '../../helpers/popupPlacement'
import { getViewportHeight, getViewportWidth } from '../../helpers/viewport'
import { useLandingPageOptions } from '../../composables/useLandingPageOptions'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { enabledPlatforms, setEnabledPlatforms } from '../../helpers/enabledPlatforms'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { PLATFORM_ICONS, PLATFORM_METADATA } from '../../../platforms/routes'

import FtButton from '../FtButton/FtButton.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtFilterChips from '../FtFilterChips/FtFilterChips.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtSettingsSubpage from '../FtSettingsSubpage/FtSettingsSubpage.vue'
import { settingsSubpageKey } from '../FtSettingsSubpage/settingsSubpage'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import ThemeGallery from '../Settings/Appearance/ThemeGallery.vue'
import ThemeModePicker from '../Settings/Appearance/ThemeModePicker.vue'
import { lockBodyScroll, unlockBodyScroll } from '../FtPrompt/scrollLock'
import { useRootClass } from '../../helpers/rootClasses'
import { isRendered } from '../../helpers/rendered'

useRootClass('appTutorialOverlayOpen', ref(true))

const props = defineProps({
  initialStep: { type: Number, default: 0 }
})

const DataSettings = defineAsyncComponent(() => import('../Settings/Data/DataSettings.vue'))

const emit = defineEmits(['close'])

const IS_ELECTRON = process.env.IS_ELECTRON

const { t } = useI18n()
const titleId = useId()
const descriptionId = useId()
const subpageTitleId = useId()
const subpageTargetId = `tutorial-subpage-${useId().replaceAll(':', '')}`
const subpageBreadcrumbTargetId = `tutorial-subpage-breadcrumb-${useId().replaceAll(':', '')}`
const promptId = useId()
const cardRef = useTemplateRef('cardRef')
const primaryButtonRef = useTemplateRef('primaryButtonRef')
const titleRef = useTemplateRef('titleRef')
const subpageTitleRef = useTemplateRef('subpageTitleRef')
const scrollRef = useTemplateRef('scrollRef')
const contentRef = useTemplateRef('contentRef')
const subpageRef = useTemplateRef('subpageRef')
const stepIndex = ref(props.initialStep)
const targetRect = ref(null)
const cardStyle = ref({})
let updateFrame = null
let lastActiveElement = null
let targetResizeObserver = null
let observedTarget = null

const showImport = ref(false)
const importBusy = ref(false)
// Closing the import drops the read it waits on
watch(showImport, open => { if (!open) importBusy.value = false })

/**
 * Settings pages that a step opens, like the theme gallery, show in the card
 * instead of the settings window. Each entry keeps its parent's scroll offset.
 * Flush pages, like theme discovery, scroll on their own.
 * @type {import('vue').ShallowRef<{ title: string, icon: string[] | null, flush: boolean, close: () => void, scrollTop: number }[]>}
 */
const subpageStack = shallowRef([])
const currentSubpage = computed(() => subpageStack.value.at(-1) ?? null)
// Hidden subpages and the hidden step leave only the shown view in the viewport
const shownTutorialView = () => currentSubpage.value === null ? contentRef.value : subpageRef.value
useScrollClamp(scrollRef, shownTutorialView)

provide(settingsSubpageKey, {
  isActive: computed(() => true),
  targetId: subpageTargetId,
  breadcrumbTargetId: subpageBreadcrumbTargetId,
  isCurrent: close => currentSubpage.value?.close === close,
  open(title, close, icon = null, flush = false) {
    const stack = subpageStack.value
    const index = stack.findIndex(entry => entry.close === close)
    if (index !== -1) {
      subpageStack.value = stack.with(index, { ...stack[index], title, icon, flush })
      return
    }
    subpageStack.value = [...stack, { title, icon, flush, close, scrollTop: scrollRef.value?.scrollTop ?? 0 }]
    showSubpage(0)
  },
  close(close) {
    const index = subpageStack.value.findIndex(entry => entry.close === close)
    if (index !== -1) closeSubpagesFrom(index, true)
  }
})

/**
 * Removes the subpages from `depth` on and asks them to close. `closedSelf`
 * skips the one at `depth`, which is already closing.
 */
function closeSubpagesFrom(depth, closedSelf = false) {
  if (depth < 0 || depth >= subpageStack.value.length) return

  const closing = subpageStack.value.slice(depth + (closedSelf ? 1 : 0))
  const { scrollTop } = subpageStack.value[depth]
  subpageStack.value = subpageStack.value.slice(0, depth)
  closing.reverse().forEach(({ close }) => close())
  showSubpage(scrollTop)
}

function finishSubpages() {
  const continueTutorial = showImport.value
  closeSubpagesFrom(0)
  if (continueTutorial) advanceTutorial()
}

async function showSubpage(scrollTop) {
  await nextTick()
  if (scrollRef.value) restoreOverlayScrollTop(scrollRef.value, scrollTop)
  clampTutorialScroll()
  await updatePosition()
  const heading = currentSubpage.value === null ? titleRef.value : subpageTitleRef.value
  heading?.focus()
}

const RESOLUTION_VALUES = ['2160', '1440', '1080', '720', '480', '360', '240', '144']
const PLATFORM_IDS = PLATFORM_METADATA.map(platform => platform.id)
const PLATFORM_NAMES = PLATFORM_METADATA.map(platform => platform.name)
const PLATFORM_CHIP_ICONS = PLATFORM_METADATA.map(platform => PLATFORM_ICONS[platform.id])

const steps = computed(() => [
  {
    id: 'welcome',
    icon: ['fas', 'play'],
    title: t('Tutorial.Welcome.Title'),
    description: t('Tutorial.Welcome.Description'),
    target: null
  },
  {
    id: 'preferences',
    icon: ['fas', 'palette'],
    title: t('Tutorial.Preferences.Title'),
    description: t('Tutorial.Preferences.Description'),
    target: null
  },
  // Other platforms play through yt-dlp
  ...(supportsYtDlp
    ? [{
        id: 'platforms',
        icon: ['fas', 'globe'],
        title: t('Tutorial.Platforms.Title'),
        description: t('Tutorial.Platforms.Description'),
        target: null
      }]
    : []),
  {
    id: 'playback',
    icon: ['fas', 'circle-play'],
    title: t('Tutorial.Playback.Title'),
    description: t('Tutorial.Playback.Description'),
    target: null
  },
  {
    id: 'navigation',
    icon: ['fas', 'rss'],
    title: t('Tutorial.Navigation.Title'),
    description: t('Tutorial.Navigation.Description'),
    // Watch pages can slide the side bar out of view; the menu button opens it there
    target: ['[data-tutorial="navigation"]', '[data-tutorial="navigation-toggle"]']
  },
  {
    id: 'search',
    icon: ['fas', 'magnifying-glass'],
    title: t('Tutorial.Search.Title'),
    description: t('Tutorial.Search.Description'),
    target: '.searchContainer[data-tutorial="search"] .ft-input, .navSearchButton[data-tutorial="search"]'
  },
  // Its target is the tab bar
  ...(IS_ELECTRON && store.getters.getTabsEnabled
    ? [{
        id: 'tabs',
        icon: ['fas', 'clone'],
        title: t('Tutorial.Tabs.Title'),
        description: t('Tutorial.Tabs.Description'),
        target: '[data-tutorial="tabs"]'
      }]
    : []),
  {
    id: 'profile',
    icon: ['fas', 'sliders'],
    title: t('Tutorial.Profile Menu.Title'),
    description: profileMenuDescription(store, t),
    target: '[data-tutorial="quick-settings"]'
  }
])

const step = computed(() => steps.value[stepIndex.value])
// Turning tabs off, also in another window, drops the tabs step, so the
// tutorial keeps the step it shows, or shows the next one in place of it.
watch(() => steps.value.map(item => item.id), (ids, previousIds) => {
  const index = ids.indexOf(previousIds[stepIndex.value])
  if (index !== -1) {
    stepIndex.value = index
  } else {
    setTutorialStep(Math.min(stepIndex.value, ids.length - 1))
  }
}, { flush: 'sync' })
const isLastStep = computed(() => stepIndex.value === steps.value.length - 1)
const primaryButtonLabel = computed(() => {
  return isLastStep.value ? t('Tutorial.Finish') : t('Tutorial.Next')
})
const tabBarPositionNames = computed(() => [
  t('Settings.Theme Settings.Tab Layout.Horizontal Top'),
  t('Settings.Theme Settings.Tab Layout.Horizontal Bottom'),
  t('Settings.Theme Settings.Tab Layout.Vertical Left'),
  t('Settings.Theme Settings.Tab Layout.Vertical Right')
])
const tabBarPosition = computed(() => normalizeTabBarPosition(store.getters.getTabBarPosition))
const autoQualityAvailable = computed(() => playbackEngineSupportsAutoQuality(store.getters.getVideoPlaybackEngine, store.getters.getBuiltInStreams))
const qualityValues = computed(() => autoQualityAvailable.value ? [...RESOLUTION_VALUES, 'auto'] : RESOLUTION_VALUES)
const qualityNames = computed(() => [
  t('Settings.Player Settings.Default Quality.4k'),
  t('Settings.Player Settings.Default Quality.1440p'),
  t('Settings.Player Settings.Default Quality.1080p'),
  t('Settings.Player Settings.Default Quality.720p'),
  t('Settings.Player Settings.Default Quality.480p'),
  t('Settings.Player Settings.Default Quality.360p'),
  t('Settings.Player Settings.Default Quality.240p'),
  t('Settings.Player Settings.Default Quality.144p'),
  ...(autoQualityAvailable.value ? [t('Settings.Player Settings.Default Quality.Auto')] : [])
])
const { landingPageNames, landingPageValues, landingPageIcons } = useLandingPageOptions()
const landingPage = computed(() => store.getters.getLandingPage)
const regionNames = computed(() => store.getters.getRegionNames)
const regionValues = computed(() => store.getters.getRegionValues)
const region = computed(() => store.getters.getRegion)

// Each action names both the store getter (get<Action>) and its update action (update<Action>)
const playbackToggles = computed(() => [
  {
    settingKey: 'playNextVideo',
    action: 'PlayNextVideo',
    label: t('Settings.Player Settings.Play Next Video'),
    disabled: store.getters.getHideRecommendedVideos
  },
  { settingKey: 'enableSubtitlesByDefault', action: 'EnableSubtitlesByDefault', label: t('Settings.Player Settings.Turn on Subtitles by Default') },
  { settingKey: 'rememberHistory', action: 'RememberHistory', label: t('Settings.Privacy Settings.Remember History') },
  { settingKey: 'useSponsorBlock', action: 'UseSponsorBlock', label: t('Settings.SponsorBlock Settings.Enable SponsorBlock') },
  {
    settingKey: 'useDeArrowTitles',
    action: 'UseDeArrowTitles',
    label: t('Settings.SponsorBlock Settings.UseDeArrowTitles'),
    tooltip: t('Tooltips.SponsorBlock Settings.UseDeArrowTitles')
  },
  {
    settingKey: 'useDeArrowThumbnails',
    action: 'UseDeArrowThumbnails',
    label: t('Settings.SponsorBlock Settings.UseDeArrowThumbnails'),
    tooltip: t('Tooltips.SponsorBlock Settings.UseDeArrowThumbnails')
  }
].map(toggle => ({ tooltip: '', disabled: false, ...toggle })))

const usedPlatforms = computed({
  get: () => enabledPlatforms.value.map(platform => platform.id),
  set: setEnabledPlatforms
})

const defaultQuality = computed(() => {
  const value = store.getters.getDefaultQuality
  return value === 'auto' && !autoQualityAvailable.value ? getAutoQualityFallback() : value
})

// The tabs step highlights the tab bar, which moves when its layout changes.
// Hiding it moves the other steps' targets too.
watch([tabBarPosition, () => store.getters.getShownTabBarPosition], schedulePositionUpdate, { flush: 'post' })

const highlightStyle = computed(() => {
  if (targetRect.value === null) return {}

  return {
    insetBlockStart: `${targetRect.value.top}px`,
    left: `${targetRect.value.left}px`,
    inlineSize: `${targetRect.value.width}px`,
    blockSize: `${targetRect.value.height}px`
  }
})

function focusPrimaryButton() {
  primaryButtonRef.value?.$el.focus()
}

onMounted(() => {
  lastActiveElement = document.activeElement
  lockBodyScroll()
  store.commit('addOpenPrompt', promptId)
  window.addEventListener('resize', schedulePositionUpdate)
  window.addEventListener('scroll', schedulePositionUpdate, true)
  document.addEventListener('keydown', handleDocumentKeydown, true)
  document.addEventListener('startup-splash-hidden', focusPrimaryButton)
  updatePosition()
  nextTick(() => {
    focusPrimaryButton()
  })
})

onBeforeUnmount(() => {
  if (updateFrame !== null) cancelAnimationFrame(updateFrame)
  window.removeEventListener('resize', schedulePositionUpdate)
  window.removeEventListener('scroll', schedulePositionUpdate, true)
  document.removeEventListener('keydown', handleDocumentKeydown, true)
  document.removeEventListener('startup-splash-hidden', focusPrimaryButton)
  targetResizeObserver?.disconnect()
  store.commit('removeOpenPrompt', promptId)
  unlockBodyScroll()
  nextTick(() => lastActiveElement?.focus({ preventScroll: true }))
})

function schedulePositionUpdate() {
  if (updateFrame !== null) cancelAnimationFrame(updateFrame)
  updateFrame = requestAnimationFrame(() => {
    updateFrame = null
    updatePosition()
  })
}

function clampTutorialScroll() {
  const content = shownTutorialView()
  if (scrollRef.value && content) {
    clampOverlayScrollTop(scrollRef.value, content)
  }
}

function observeTarget(target) {
  if (observedTarget === target) return

  targetResizeObserver?.disconnect()
  observedTarget = target

  if (target) {
    targetResizeObserver ??= new ResizeObserver(schedulePositionUpdate)
    targetResizeObserver.observe(target)
  }
}

/**
 * Whether the element takes up space and isn't hidden, like the side bar that watch pages slide out of view
 * @param {Element} element
 */
function isTargetVisible(element) {
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 && isRendered(element, { visibilityProperty: true, checkVisibilityCSS: true })
}

/** Returns the first visible match, trying the step's selectors in priority order */
function findTarget(selectors) {
  for (const selector of [selectors].flat()) {
    const target = Array.from(document.querySelectorAll(selector)).find(isTargetVisible)
    if (target) return target
  }
  return null
}

let positionRequest = 0
async function updatePosition() {
  const request = ++positionRequest
  const target = step.value.target === null ? null : findTarget(step.value.target)
  observeTarget(target)
  const rect = target?.getBoundingClientRect()
  targetRect.value = rect
    ? {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height
      }
    : null

  cardStyle.value = {}
  await nextTick()

  if (request !== positionRequest || targetRect.value === null) return

  const card = cardRef.value?.$el
  if (!card) return

  // The overlay dims the whole window, app chrome included, and steps point
  // at chrome controls, so the card can cover the chrome.
  const options = { gap: 14, margin: 12, belowTopChrome: false }
  const availableOnRight = getViewportWidth() - targetRect.value.left - targetRect.value.width
  const availableOnLeft = targetRect.value.left
  const minimumSideCardWidth = 240
  // Tall targets, like the side bar, leave no room below or above.
  const placeBesideTarget = targetRect.value.height > getViewportHeight() / 2 &&
    Math.max(availableOnLeft, availableOnRight) - options.gap - options.margin >= minimumSideCardWidth

  if (placeBesideTarget) {
    // A narrower card keeps fitting beside the target.
    const side = await placePopup(target, card, { ...options, placement: 'right', fallbackPlacements: ['left'], fitWidth: true })
    if (request !== positionRequest) return
    cardStyle.value = {
      inlineSize: `${side.width}px`,
      left: `${side.left}px`
    }
    await nextTick()
    if (request !== positionRequest) return

    // Narrowing the card makes it taller.
    const resized = await placePopup(target, card, { ...options, placement: side.placement, fallbackPlacements: [] })
    if (request !== positionRequest) return
    cardStyle.value = {
      ...cardStyle.value,
      insetBlockStart: `${resized.top}px`,
      maxBlockSize: resized.maxHeight === null ? undefined : `${resized.maxHeight}px`
    }
    return
  }

  const placement = await placePopup(target, card, { ...options, placement: 'bottom', fallbackPlacements: ['top'] })
  if (request !== positionRequest) return
  cardStyle.value = {
    insetBlockStart: `${placement.top}px`,
    left: `${placement.left}px`,
    maxBlockSize: placement.maxHeight === null ? undefined : `${placement.maxHeight}px`
  }
}

function handleDocumentKeydown(event) {
  if (event.key === 'Escape') {
    // A subpage's own popups close first; handleKeydown closes the subpage itself.
    // Dropdowns move their options outside the card.
    if (event.target.closest?.('.tutorialCard .select.open, .selectDropdownPanel') || currentSubpage.value !== null) return
    // Sheets and prompts opened above the tutorial, for example from a shared link, close themselves
    const layer = event.target.closest?.('dialog:modal, .prompt')
    if (layer && !layer.closest('.tutorialOverlay')) return

    event.preventDefault()
    event.stopPropagation()
  } else if (event.key === 'Tab' && (event.target === document.body || event.target.closest?.('.toast-holder'))) {
    // Toasts show above the tutorial, so Tab cycles from their buttons back into the
    // card, also once a dismissed toast took the focus with it
    moveTabFocus(event)
  }
}

function handleKeydown(event) {
  event.stopPropagation()

  if (event.key === 'Escape' && currentSubpage.value !== null && !event.defaultPrevented &&
    !event.target.closest?.('.select.open')) {
    event.preventDefault()
    closeSubpagesFrom(subpageStack.value.length - 1)
    return
  }

  // Select pickers open inside the card and handle their own Tab
  if (event.key !== 'Tab' || event.target.closest?.('.mobileSheet, .selectDropdown')) return

  moveTabFocus(event)
}

/**
 * Keeps Tab within the card and the toasts shown above the tutorial, such as
 * startup notices that need a button press to go away.
 * @param {KeyboardEvent} event
 */
function moveTabFocus(event) {
  // A radio group is one stop at its checked radio, and a tab list one at its
  // selected tab; arrow keys move within them. Hidden views keep their controls.
  const buttons = [
    ...(cardRef.value?.$el.querySelectorAll(
      'button:not(:disabled, [tabindex="-1"]), a[href], input[type="radio"]:checked, ' +
      'input:not([type="radio"], [type="hidden"]):not(:disabled), textarea:not(:disabled)'
    ) ?? []),
    ...document.querySelectorAll('.toast-holder :is(button:not(:disabled), .toast[tabindex="0"])')
  ].filter(element => isRendered(element, { visibilityProperty: true, checkVisibilityCSS: true }))
  if (buttons.length === 0) return

  const currentIndex = buttons.indexOf(document.activeElement)
  const nextIndex = event.shiftKey
    ? (currentIndex <= 0 ? buttons.length - 1 : currentIndex - 1)
    : (currentIndex === -1 || currentIndex === buttons.length - 1 ? 0 : currentIndex + 1)

  event.preventDefault()
  buttons[nextIndex].focus()
  store.dispatch('showOutlines')
}

async function updateTabBarPosition(value) {
  await store.dispatch('updateTabBarPosition', value)
}

function updateSetting(action, value) {
  store.dispatch(`update${action}`, value)
}

async function advanceTutorial() {
  if (isLastStep.value) {
    finishTutorial()
    return
  }

  await setTutorialStep(stepIndex.value + 1)
}

async function retreatTutorial() {
  await setTutorialStep(stepIndex.value - 1)
}

async function setTutorialStep(index) {
  stepIndex.value = index
  await nextTick()
  if (scrollRef.value) restoreOverlayScrollTop(scrollRef.value, 0)
  clampTutorialScroll()
  await updatePosition()
  titleRef.value?.focus()
}

function finishTutorial() {
  emit('close')
}
</script>

<style scoped src="./FtTutorialOverlay.css" />
