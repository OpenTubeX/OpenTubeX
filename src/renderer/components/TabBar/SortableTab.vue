<template>
  <TabTooltip
    :title="accessibleTitle"
    :tabs="[tab]"
    :group="group"
    :is-active="tab.isActive"
    :tab-bar-position="tabBarPosition"
    :disable-tooltips="disableTooltips || isDragging"
    :show-preview="showPreview"
  >
    <template #anchor="{ bindings }">
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
      <div
        v-bind="bindings"
        class="tab tabBarReorderItem"
        :data-tab-id="tab.id"
        :data-reorder-id="tab.id"
        :class="tabClasses"
        :style="tabStyle"
        :aria-label="accessibleTitle"
        :aria-pressed="isSelected"
        role="button"
        tabindex="-1"
        @pointerdown="handlePointerDown"
        @click="handleClick"
        @mousedown.middle.prevent
        @auxclick.prevent="handleAuxClick"
      >
        <span class="tabTitle">
          <FtIcon
            v-if="tab.isIncognito"
            :icon="['fas', 'user-secret']"
            class="incognitoIcon"
            aria-hidden="true"
          />
          <FtIcon
            v-if="tab.isPinned && !showIconContainer"
            :icon="['fas', 'thumbtack']"
            class="pinIcon"
            aria-hidden="true"
          />
          <span
            v-if="showLoadingDot"
            class="tabLoadingDot"
            aria-hidden="true"
          />
          <component
            :is="canTogglePlayback ? 'button' : 'span'"
            v-else-if="showIconContainer"
            class="tabIconContainer"
            :class="{ tabPlaybackToggle: canTogglePlayback }"
            v-bind="playbackToggleAttributes"
          >
            <FtRetryImage
              v-if="usableTabAvatarUrl"
              :fallback-icon="tabPageIcon || ['fas', 'display']"
              :src="tabAvatarUrl"
              class="tabAvatar"
              alt=""
              draggable="false"
              @error="handleAvatarError"
            />
            <FtIcon
              v-else
              :icon="tabPageIcon"
              class="tabPageIcon"
              aria-hidden="true"
            />
            <FtIcon
              v-if="playbackIndicatorIcon"
              :icon="playbackIndicatorIcon"
              class="playingIcon playingBadge"
              aria-hidden="true"
            />
            <FtIcon
              v-else-if="tab.automaticallyUnloaded"
              :icon="['fas', 'memory']"
              class="autoUnloadIcon playingBadge"
              aria-hidden="true"
            />
            <FtIcon
              v-if="tab.isPinned"
              :icon="['fas', 'thumbtack']"
              class="pinIcon pinBadge"
              aria-hidden="true"
            />
          </component>
          <button
            v-else-if="canTogglePlayback"
            class="tabPlaybackToggle"
            v-bind="playbackToggleAttributes"
          >
            <FtIcon
              :icon="playbackIndicatorIcon"
              class="playingIcon"
              aria-hidden="true"
            />
          </button>
          <FtIcon
            v-else-if="tab.isPlaying"
            :icon="['fas', 'play']"
            class="playingIcon"
            aria-hidden="true"
          />
          <FtIcon
            v-else-if="tab.automaticallyUnloaded"
            :icon="['fas', 'memory']"
            class="autoUnloadIcon"
            aria-hidden="true"
          />
          <span class="tabTitleText">{{ tab.title }}</span>
        </span>
        <FtEmbeddedProgress
          v-if="showLoadingIndicator && !showLoadingDot"
          class="tabLoadingLine"
          :corner-radius="16 * store.getters.getUiRoundness / 100"
          :progress="70"
          :start-arc-fraction="0.5"
          :end-arc-fraction="0.5"
        />
        <button
          class="closeButton"
          :aria-label="closeLabel"
          :title="closeLabel"
          @click.stop="$emit('close', tab.id)"
          @pointerdown.stop
        >
          <FtIcon
            :icon="['fas', 'xmark']"
            class="closeIcon"
          />
        </button>
      </div>
    </template>
  </TabTooltip>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import FtEmbeddedProgress from '../FtEmbeddedProgress/FtEmbeddedProgress.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import store from '../../store/index'
import { getTabAccentColor } from '../../constants/tabColors'
import { getTabAvatarUrl, getTabPageIcon, getTabPreviewFallbackUrl } from '../../tabs/tabPreview'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'
import TabTooltip from './TabTooltip.vue'

const props = defineProps({
  tab: {
    type: Object,
    required: true
  },
  group: {
    type: Object,
    default: null
  },
  isGroupEnd: {
    type: Boolean,
    default: false
  },
  closeLabel: {
    type: String,
    default: 'Close Tab'
  },
  index: {
    type: Number,
    required: true
  },
  offset: {
    type: Number,
    default: 0
  },
  vertical: {
    type: Boolean,
    default: false
  },
  tabBarPosition: {
    type: String,
    default: 'top',
    validator: value => ['top', 'bottom', 'left', 'right'].includes(value)
  },
  isDragging: {
    type: Boolean,
    default: false
  },
  isSettling: {
    type: Boolean,
    default: false
  },
  suppressTransition: {
    type: Boolean,
    default: false
  },
  disableTooltips: {
    type: Boolean,
    default: false
  },
  showIcon: {
    type: Boolean,
    default: true
  },
  showPreview: {
    type: Boolean,
    default: true
  },
  isSelected: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['activate', 'press', 'close', 'middleClick'])

const failedAvatarUrl = ref(null)

const tabColor = computed(() => getTabAccentColor(props.tab.color))
const groupColor = computed(() => getTabAccentColor(props.group?.color))
const showLoadingIndicator = computed(() => (
  props.tab.isLoading && !/^\/(?:subscriptions\/?)?$/i.test(props.tab.route?.path ?? '')
))
const showLoadingDot = computed(() => showLoadingIndicator.value && store.getters.getTabLoadingIndicator === 'dot')

const tabClasses = computed(() => ({
  active: props.tab.isActive,
  loading: showLoadingIndicator.value,
  unloaded: props.tab.isUnloaded,
  playing: props.tab.isPlaying,
  pinned: props.tab.isPinned,
  colored: tabColor.value != null,
  grouped: props.group != null,
  groupEnd: props.isGroupEnd,
  selected: props.isSelected,
  dragging: props.isDragging,
  settling: props.isSettling,
  noTransition: props.suppressTransition,
  vertical: props.vertical,
  bottom: props.tabBarPosition === 'bottom'
}))

const tabStyle = computed(() => {
  /** @type {Record<string, string | undefined>} */
  const style = {
    '--tab-accent-color': tabColor.value || undefined,
    '--tab-group-color': groupColor.value || 'var(--secondary-text-color)'
  }
  // The tab bar moves dragged tabs directly on every frame, so leave their
  // transform alone until the drag ends.
  if (!props.isDragging && props.offset !== 0) {
    const translation = props.vertical ? `0, ${props.offset}px` : `${props.offset}px, 0`
    style.transform = `translate3d(${translation}, 0)`
  } else if (!props.isDragging) {
    style.transform = undefined
  }

  return style
})

const { t } = useI18n()
const accessibleTitle = computed(() => [
  props.tab.title,
  ...(props.tab.isIncognito ? [t('Incognito Tab')] : []),
  ...(props.tab.automaticallyUnloaded ? [t('Automatically unloaded to free memory')] : [])
].join(' — '))

// When a tab points at a channel page and no screenshot has been captured yet,
// fall back to the channel's profile picture (cached by the Channel view).
const tabAvatarUrl = computed(() => getTabAvatarUrl(props.tab))
const previewFallbackUrl = computed(() => getTabPreviewFallbackUrl(props.tab))
const usableTabAvatarUrl = computed(() => {
  const avatarUrl = tabAvatarUrl.value || previewFallbackUrl.value
  return avatarUrl !== failedAvatarUrl.value ? avatarUrl : null
})
const tabPageIcon = computed(() => getTabPageIcon(props.tab))
const showIconContainer = computed(() => (
  !showLoadingDot.value && props.showIcon && !!(usableTabAvatarUrl.value || tabPageIcon.value)
))

// Opt-in: clicking the icon of a tab with a playing or paused video pauses or
// resumes it instead of switching to the tab.
const togglePlaybackState = computed(() => {
  if (!store.getters.getToggleTabPlaybackWithIcon) return null
  const playbackState = tabMediaCoordinator.getPlaybackState(props.tab.id)
  return ['playing', 'paused'].includes(playbackState) ? playbackState : null
})
const canTogglePlayback = computed(() => togglePlaybackState.value !== null)
const playbackIndicatorIcon = computed(() => {
  if (togglePlaybackState.value === 'paused') return ['fas', 'pause']
  return togglePlaybackState.value === 'playing' || props.tab.isPlaying ? ['fas', 'play'] : null
})
const playbackToggleAttributes = computed(() => canTogglePlayback.value
  ? {
      type: 'button',
      'aria-label': togglePlaybackState.value === 'playing' ? t('Video.Player.Scroll Mini Player.Pause') : t('Video.Player.Scroll Mini Player.Play'),
      onClick: togglePlayback,
      onPointerdown: stopPropagation,
      onMousedown: stopPropagation,
      onKeydown: stopActivationKeys
    }
  : {})

/**
 * @param {MouseEvent} event
 */
function togglePlayback(event) {
  event.stopPropagation()
  tabMediaCoordinator.togglePlayback(props.tab.id)
}

/**
 * @param {Event} event
 */
function stopPropagation(event) {
  event.stopPropagation()
}

/**
 * Keeps the active tab's player shortcuts from handling the keys that press
 * this button.
 * @param {KeyboardEvent} event
 */
function stopActivationKeys(event) {
  if (event.key === ' ' || event.key === 'Enter') event.stopPropagation()
}

function handleAvatarError() {
  failedAvatarUrl.value = usableTabAvatarUrl.value
}

/**
 * Like browsers, mouse presses switch tabs right away instead of waiting for
 * the release, which kept every switch a press slower than Ctrl+1..9. Touch
 * and pen keep switching on click, so a scroll or drag never switches, and
 * so does the mouse when the user prefers that drags never switch.
 * @param {PointerEvent} event
 */
function handlePointerDown(event) {
  if (
    store.getters.getSwitchTabsOnMouseRelease ||
    event.pointerType !== 'mouse' || event.button !== 0 ||
    event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
  ) return
  emit('press', event, props.tab.id)
}

function handleClick(event) {
  emit('activate', event, props.tab.id)
}

/**
 * @param {MouseEvent} event
 */
function handleAuxClick(event) {
  if (event.button === 1) {
    emit('middleClick', event, props.tab.id)
  }
}

watch(tabAvatarUrl, (avatarUrl) => {
  if (avatarUrl !== failedAvatarUrl.value) {
    failedAvatarUrl.value = null
  }
})
</script>

<style scoped src="./TabLoadingDot.css" />

<style scoped>
.tab {
  --tab-background-color: var(--tab-surface-color, var(--inactive-tab-color));
  --tab-accent-mix: 18%;
  --tab-accent-border-mix: 55%;

  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-inline: 10px;
  padding-block: 6px;
  background-color: var(--tab-background-color);
  border-radius: var(--shape-corner-large);
  cursor: pointer;
  block-size: 30px;

  /* Without a configured fixed width, tabs size to their content within these
     bounds. `--fixed-tab-width` (set by the tab bar) pins both ends together. */
  min-inline-size: var(--fixed-tab-width, 100px);
  max-inline-size: var(--fixed-tab-width, 200px);
  flex-shrink: 0;
  border: 1px solid transparent;
  transition: transform 0.2s ease;
  position: relative;
  touch-action: none;
}

.tab.noTransition {
  transition: none;
}

.tab.vertical {
  block-size: var(--vertical-tab-height, 30px);
  inline-size: calc(100% - 1px);
  min-inline-size: 0;
  max-inline-size: none;
  border-radius: var(--shape-corner-large);
  border-block-end: 1px solid transparent;
}

.tab.bottom {
  border-radius: var(--shape-corner-large);
  border-block-end: 1px solid transparent;
}

.tab.vertical.active {
  border-color: var(--tab-border-color, var(--border-color));
}

.tab.vertical.pinned {
  inline-size: calc(100% - 1px);
  min-inline-size: 0;
  max-inline-size: none;
}

/* A dragged tab keeps its hover look when it stops at the end of the strip
   and the pointer moves past it. */
.tab:is(:hover, .dragging) {
  --tab-background-color: var(--tab-hover-color, var(--card-bg-color));
}

.tab.active {
  --tab-background-color: var(--tab-active-color, var(--card-bg-color));

  border-color: var(--tab-border-color, var(--border-color));
}

.tab.selected {
  --tab-background-color: color-mix(in srgb, var(--accent-color) 22%, var(--card-bg-color));

  outline: 2px solid var(--accent-color, var(--primary-text-color));
  outline-offset: -2px;
}

.tab.selected:is(:hover, .dragging) {
  --tab-background-color: color-mix(in srgb, var(--accent-color) 28%, var(--card-bg-color));
}

.tab.colored {
  --tab-surface-color: color-mix(in srgb, var(--tab-accent-color) var(--tab-accent-mix), var(--inactive-tab-color));
  --tab-hover-color: color-mix(in srgb, var(--tab-accent-color) 22%, var(--card-bg-color));
  --tab-active-color: color-mix(in srgb, var(--tab-accent-color) 26%, var(--card-bg-color));
  --tab-border-color: color-mix(in srgb, var(--tab-accent-color) var(--tab-accent-border-mix), var(--border-color));
}

.tab.pinned {
  inline-size: var(--fixed-tab-width, 72px);
  min-inline-size: var(--fixed-tab-width, 72px);
  max-inline-size: var(--fixed-tab-width, 72px);
  padding-inline: 9px 7px;
  gap: 4px;
}

.tab.dragging {
  z-index: 10;
  cursor: grabbing;
  transition: none;
  box-shadow: 0 4px 12px rgb(0 0 0 / 18%);
  will-change: transform;
}

.tab.settling {
  z-index: 10;
  will-change: transform;
}

.tabTitle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-inline-size: 0;
  block-size: 16px;
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
  color: var(--primary-text-color);
}

.tab.unloaded .tabTitle {
  color: var(--secondary-text-color);
  opacity: 0.72;
}

.tab.unloaded:is(:hover, .dragging) .tabTitle,
.tab.unloaded.active .tabTitle,
.tab.unloaded.loading .tabTitle {
  opacity: 1;
}

/* The group header carries the group's icon and name, and grouped tabs show
   the group's color in a line along their edge. The tab bar sets
   data-drop-group on dragged tabs to show the group they join where they are
   dropped. The line uses ::after because the custom title bar takes ::before
   to extend the tab's hit area (see TabBar.css). */
.tab:is(.grouped, [data-drop-group='in'])::after {
  content: '';
  position: absolute;
  pointer-events: none;
}

/* In a row, the line runs from the header's icon along the edge of the
   group's tabs, across each tab and the gap before it so it stays unbroken,
   and curves up the end of the last tab. The offsets include the tab's 1px
   border, the strip's 2px gap, and 1px under the line before it, which keeps
   the two from leaving a seam where they meet at a fraction of a pixel while
   the tabs open or close. */
.tab:not(.vertical):is(.grouped, [data-drop-group='in'])::after {
  inset-inline: -4px -1px;
  inset-block-end: -1px;
  block-size: 2px;
  background-color: var(--drop-group-color, var(--tab-group-color));
}

.tab.bottom:is(.grouped, [data-drop-group='in'])::after {
  inset-block: -1px auto;
}

/* One border draws the last tab's line and its curve, so they meet without a
   seam. Its corner matches the tab's own, and the curve stops 50 degrees up
   it, about as high as the line drops from the chip. The clip cuts it along
   the corner's radius, square to the line. */
.tab:not(.vertical).groupEnd:is(.grouped, [data-drop-group='in'])::after {
  --tab-group-end-center: max(min(var(--shape-corner-large), 15px), 2px);

  box-sizing: border-box;
  inset-block-start: 50%;
  block-size: auto;
  border-block-end: 2px solid var(--drop-group-color, var(--tab-group-color));
  border-inline-end: 2px solid var(--drop-group-color, var(--tab-group-color));
  border-end-end-radius: inherit;
  background-color: transparent;
  clip-path: polygon(
    0 calc(100% - var(--tab-group-end-center)),
    calc(100% - var(--tab-group-end-center)) calc(100% - var(--tab-group-end-center)),
    calc(100% - var(--tab-group-end-center) + 31px) calc(100% - var(--tab-group-end-center) + 26px),
    0 calc(100% - var(--tab-group-end-center) + 26px)
  );
}

.tab:not(.vertical).groupEnd:is(.grouped, [data-drop-group='in']):dir(rtl)::after {
  clip-path: polygon(
    100% calc(100% - var(--tab-group-end-center)),
    var(--tab-group-end-center) calc(100% - var(--tab-group-end-center)),
    calc(var(--tab-group-end-center) - 31px) calc(100% - var(--tab-group-end-center) + 26px),
    100% calc(100% - var(--tab-group-end-center) + 26px)
  );
}

.tab.bottom.groupEnd:is(.grouped, [data-drop-group='in'])::after {
  inset-block: -1px 50%;
  border-block-start: 2px solid var(--drop-group-color, var(--tab-group-color));
  border-block-end: 0;
  border-start-end-radius: inherit;
  border-end-end-radius: 0;
  clip-path: polygon(
    0 var(--tab-group-end-center),
    calc(100% - var(--tab-group-end-center)) var(--tab-group-end-center),
    calc(100% - var(--tab-group-end-center) + 31px) calc(var(--tab-group-end-center) - 26px),
    0 calc(var(--tab-group-end-center) - 26px)
  );
}

.tab.bottom.groupEnd:is(.grouped, [data-drop-group='in']):dir(rtl)::after {
  clip-path: polygon(
    100% var(--tab-group-end-center),
    var(--tab-group-end-center) var(--tab-group-end-center),
    calc(var(--tab-group-end-center) - 31px) calc(var(--tab-group-end-center) - 26px),
    100% calc(var(--tab-group-end-center) - 26px)
  );
}

/* In the column, grouped tabs are indented below their header, and the line
   runs down the indent from the header's icon, across each tab and the gap
   before it so it stays unbroken. The offsets include the tab's 1px border,
   the strip's 2px gap, and 1px under the line before it, as in a row. */
.tab.vertical:is(.grouped, [data-drop-group='in']) {
  margin-inline-start: var(--tab-group-indent);
  inline-size: calc(100% - 1px - var(--tab-group-indent));
}

.tab.vertical:is(.grouped, [data-drop-group='in'])::after {
  inset-block: -4px -1px;
  inset-inline: calc(var(--tab-group-line-center) - var(--tab-group-indent) - 2px) auto;
  inline-size: 2px;
  background-color: var(--drop-group-color, var(--tab-group-color));
}

/* The group's last tab ends the line in a curve into its middle. */
.tab.vertical.groupEnd:is(.grouped, [data-drop-group='in'])::after {
  box-sizing: border-box;
  inset-block-end: calc(50% - 1px);
  inline-size: calc(var(--tab-group-indent) - var(--tab-group-line-center) + 1px);
  border-block-end: 2px solid var(--drop-group-color, var(--tab-group-color));
  border-inline-start: 2px solid var(--drop-group-color, var(--tab-group-color));
  border-end-start-radius: var(--tab-group-elbow-radius);
  background-color: transparent;
}

.tab.vertical[data-drop-group='out'] {
  margin-inline-start: 0;
  inline-size: calc(100% - 1px);
}

.tab[data-drop-group='out']::after {
  content: none;
}

.tabIconContainer {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.tabPlaybackToggle {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

/* Widens the click target into the gaps around the icon without moving it. */
.tabPlaybackToggle::before {
  content: '';
  position: absolute;
  inset: -4px;
}

.tabPlaybackToggle:not(.tabIconContainer) {
  position: relative;
  inline-size: 14px;
  block-size: 14px;
}

.tabPlaybackToggle:hover {
  background-color: color-mix(in srgb, var(--primary-text-color) 14%, transparent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-text-color) 14%, transparent);
}

.tabPlaybackToggle:focus-visible {
  outline: 2px solid var(--accent-color, var(--primary-text-color));
  outline-offset: 1px;
}

.tabAvatar {
  inline-size: 16px;
  block-size: 16px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}

.tabPageIcon {
  inline-size: 13px;
  font-size: 12px;
  color: var(--secondary-text-color);
  flex-shrink: 0;
}

.tabTitleText {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab.loading .tabTitleText {
  opacity: 0.8;
}

.incognitoIcon {
  font-size: 12px;
  color: var(--primary-text-color);
  flex-shrink: 0;
}

.autoUnloadIcon {
  font-size: 12px;
  color: var(--primary-text-color);
  flex-shrink: 0;
}

.pinIcon,
.playingIcon {
  font-size: 8px;
  color: var(--accent-color, var(--primary-text-color));
  flex-shrink: 0;
}

.playingBadge,
.pinBadge {
  position: absolute;
  inset-inline-end: -3px;
  inset-block-end: -2px;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 10px;
  block-size: 10px;
  border-radius: 50%;
  background-color: var(--tab-background-color);
  font-size: 7px;
}

.autoUnloadIcon.playingBadge {
  inline-size: 12px;
  block-size: 12px;
  font-size: 10px;
}

.tab.pinned .playingBadge {
  inset-inline: -3px auto;
}

.closeButton {
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: 0;
  cursor: pointer;
  padding: 2px;
  border-radius: var(--shape-corner-medium);
  color: var(--tertiary-text-color);
  opacity: 0;
  transition: opacity var(--motion-fast-effects), background-color var(--motion-fast-effects), color var(--motion-fast-effects);
  flex-shrink: 0;
}

.closeButton:hover {
  background-color: var(--destructive-color);
  color: var(--destructive-text-color);
}

.tab:is(:hover, .dragging) .closeButton,
.tab.active .closeButton {
  opacity: 1;
}

.tab.pinned .closeButton {
  position: absolute;
  inset-inline-end: 3px;
  inset-block-start: 50%;
  transform: translateY(-50%);
  background-color: var(--tab-active-color, var(--card-bg-color));
}

.tab.vertical.pinned .closeButton {
  inset-inline-end: 10px;
}

.tab.pinned:is(:hover, .dragging) .tabTitle {
  padding-inline-end: 12px;
}

.tab.pinned .closeButton:hover {
  background-color: var(--destructive-color);
  color: var(--destructive-text-color);
}

.tab.pinned.active:not(:hover, .dragging) .closeButton {
  opacity: 0;
  pointer-events: none;
}

.closeIcon {
  font-size: 10px;
}

.tabLoadingLine {
  /* Above the group line, which runs along the same edge. */
  z-index: 1;
  border-radius: inherit;
  overflow: hidden;

  /* A window 70% as wide as the line sweeps along it. Moving the window with a
     clip path runs on the compositor, while moving a dash along the stroke
     would render the page on every frame for as long as the tab loads. */
  animation: tab-loading-sweep 1.5s ease-in-out infinite;
}

.tabLoadingLine :deep(.embeddedProgressPath) {
  stroke: var(--accent-color);
  filter: drop-shadow(0 0 2px var(--accent-color));
  stroke-dasharray: none !important;
}

@keyframes tab-loading-sweep {
  from {
    clip-path: inset(0 100% 0 -70%);
  }

  to {
    clip-path: inset(0 -70% 0 100%);
  }
}

:root[data-reduced-motion='reduce'] .tabLoadingLine {
  animation: none;
}
</style>
