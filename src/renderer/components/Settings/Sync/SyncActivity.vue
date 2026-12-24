<template>
  <section class="syncActivity settingsCard">
    <div
      ref="activityHeader"
      class="activityHeader"
      :class="{ activityStacked: actionLayout === 'stacked' }"
    >
      <div class="activityTitle">
        <span
          class="activityIcon"
          aria-hidden="true"
        >
          <FtIcon :icon="['fas', 'clock-rotate-left']" />
        </span>
        <h3>
          {{ t('Settings.Sync Settings.Activity') }}
          <span
            ref="titleMeasure"
            class="activityMeasure"
            aria-hidden="true"
          >{{ t('Settings.Sync Settings.Activity') }}</span>
        </h3>
      </div>
      <FtButton
        ref="clearButton"
        class="activityClear"
        :aria-label="t('Settings.Sync Settings.Clear Activity')"
        :title="t('Settings.Sync Settings.Clear Activity')"
        :icon="['fas', 'trash']"
        variant="tonal"
        background-color="var(--primary-color)"
        text-color="var(--text-with-main-color)"
        :disabled="loading || !entries.length"
        @click="showClearPrompt = true"
      >
        <template #label>
          <span class="activityClearLabel">{{ actionLayout === 'compact' ? t('Tab Organizer.Clear') : t('Settings.Sync Settings.Clear Activity') }}</span>
          <span
            ref="fullLabelMeasure"
            class="activityMeasure"
            aria-hidden="true"
          >{{ t('Settings.Sync Settings.Clear Activity') }}</span>
          <span
            ref="shortLabelMeasure"
            class="activityMeasure"
            aria-hidden="true"
          >{{ t('Tab Organizer.Clear') }}</span>
        </template>
      </FtButton>
      <FtIconButton
        ref="refreshButton"
        class="activityAction"
        :title="t('Theme Discovery.Refresh')"
        :icon="['fas', 'arrows-rotate']"
        :disabled="loading"
        :padding="11"
        :size="20"
        theme="primary"
        @click="refresh"
      />
    </div>
    <FtLoader v-if="loading" />
    <p
      v-if="!loading && error"
      role="alert"
    >
      {{ error }}
    </p>
    <p v-if="!loading && !error && !entries.length">
      {{ t('Settings.Sync Settings.No Activity') }}
    </p>
    <div
      v-if="!loading && entries.length"
      ref="activityScroller"
      v-overlay-scrollbars
      class="activityScroller"
      :class="{ activityExpanded: showAll }"
    >
      <ol
        :id="activityListId"
        ref="activityList"
        class="activityList"
        :class="{ activityPreview: hasHiddenEntries }"
      >
        <li
          v-for="entry in visibleEntries"
          :key="entry.id"
          tabindex="-1"
        >
          <span
            class="activityEntryIcon"
            aria-hidden="true"
          >
            <FtIcon :icon="entry.icon" />
          </span>
          <I18nT
            :keypath="entry.messageKey"
            tag="p"
            scope="global"
          >
            <template #device>
              {{ entry.deviceName }}
            </template>
            <template #setting>
              <button
                v-if="entry.target"
                type="button"
                class="activitySetting"
                @click="navigation.open(entry.target)"
              >
                {{ entry.setting }}
              </button>
              <span v-else>{{ entry.setting }}</span>
            </template>
            <template #item>
              {{ entry.item }}
            </template>
            <template #value>
              {{ entry.displayValue }}
            </template>
          </I18nT>
          <time
            :datetime="new Date(entry.createdAt).toISOString()"
            :title="dateLabel(entry.createdAt)"
          >
            {{ getRelativeTimeFromDate(entry.createdAt, true, true, relativeTimeNow) }}
          </time>
        </li>
      </ol>
    </div>
    <button
      v-if="!loading && entries.length > 3"
      type="button"
      class="activityDisclosure"
      :aria-controls="activityListId"
      :aria-expanded="showAll"
      @click="toggleActivity"
    >
      <span>{{ showAll ? t('Description.Collapse Description') : t('Settings.Sync Settings.Show More') }}</span>
      <FtIcon
        :icon="['fas', 'angle-down']"
        aria-hidden="true"
      />
    </button>
    <FtPrompt
      v-if="showClearPrompt"
      :autosize="true"
      card-class="readable-width"
      :label="t('Settings.Sync Settings.Clear Activity')"
      :extra-labels="[t('Settings.Sync Settings.Clear Activity Hint'), ...(clearError ? [clearError] : [])]"
      :option-names="[t('Settings.Sync Settings.Clear Activity'), t('Cancel')]"
      :option-values="['clear', 'cancel']"
      :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
      :is-first-option-destructive="true"
      :busy="clearing"
      @click="clearActivity"
    />
  </section>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, nextTick, onMounted, onBeforeUnmount, ref, useId, useTemplateRef } from 'vue'
import { Translation as I18nT, useI18n } from 'vue-i18n'
import store from '../../../store'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import { SYNC_SETTING_LABELS, SYNC_SETTING_VALUE_LABELS } from '../../../helpers/sync-setting-labels'
import { PLAYLIST_PREFERENCES_SYNC_KEYS } from '../../../helpers/playlist-preferences-sync'
import { SyncServerCancelledError } from '../../../helpers/sync-server-errors'
import {
  CAPTION_EDGE_STYLES,
  CAPTION_FONT_FAMILIES,
  CAPTION_POSITION_AREAS,
  LEGACY_ANCHORS,
  LEGACY_EDGE_STYLES,
} from '../../../helpers/player/caption-settings'
import {
  getCaptionColorName,
  getCaptionEdgeStyleName,
  getCaptionFontFamilyName,
  getCaptionPositionName,
} from '../../../helpers/player/caption-setting-names'

import { settingsSearchNavigationKey } from '../../../helpers/settingsSearch'
import { useScrollClamp } from '../../../composables/useScrollClamp'
import { useRelativeTimeClock } from '../../../composables/useRelativeTimeClock'
import { formatNumber, getRelativeTimeFromDate, getLocalizedShortcut } from '../../../helpers/utils'
import { getKeyboardShortcutLabelMappings } from '../../../helpers/keyboardShortcutLabels'
import { formatDate, formatDateTime } from '../../../helpers/dateFormat'

const navigation = inject(settingsSearchNavigationKey, null)
const relativeTimeNow = useRelativeTimeClock()
const { t, te, locale } = useI18n()
const entries = computed(() => store.getters.getSyncServerActivity)
const shortcutLabels = computed(() => new Map(
  getKeyboardShortcutLabelMappings(t)
    .flatMap(([label, codes]) => codes.map(code => [code, label]))
))
const activityListId = useId()
const activityList = useTemplateRef('activityList')
const activityScroller = useTemplateRef('activityScroller')
const refreshButton = useTemplateRef('refreshButton')
const activityHeader = useTemplateRef('activityHeader')
const clearButton = useTemplateRef('clearButton')
const titleMeasure = useTemplateRef('titleMeasure')
const fullLabelMeasure = useTemplateRef('fullLabelMeasure')
const shortLabelMeasure = useTemplateRef('shortLabelMeasure')
const actionLayout = ref('full')
let headerObserver

function updateActionLayout() {
  const header = activityHeader.value
  const headerStyle = getComputedStyle(header)
  const headerWidth = Number.parseFloat(headerStyle.width)
  // Client rects include transforms such as the settings window morph, which
  // ends without resizing anything, so measure in untransformed CSS pixels.
  const scale = header.getBoundingClientRect().width / headerWidth
  if (!scale) return
  const width = element => element.getBoundingClientRect().width / scale
  const button = clearButton.value.$el
  const title = header.querySelector('.activityTitle')
  const titleIcon = title.querySelector('.activityIcon')
  const buttonIcon = button.firstElementChild
  const buttonStyle = getComputedStyle(button)
  const titleIconWidth = width(titleIcon)
  const titleWidth = width(titleMeasure.value) + titleIconWidth +
    (titleIconWidth ? Number.parseFloat(getComputedStyle(title).columnGap) : 0)
  const controlsWidth = width(refreshButton.value.$el) + width(buttonIcon) +
    Number.parseFloat(buttonStyle.columnGap) +
    Number.parseFloat(buttonStyle.paddingLeft) + Number.parseFloat(buttonStyle.paddingRight) +
    Number.parseFloat(buttonStyle.borderLeftWidth) + Number.parseFloat(buttonStyle.borderRightWidth) +
    2 * Number.parseFloat(headerStyle.columnGap)
  const availableWidth = headerWidth - titleWidth - controlsWidth
  actionLayout.value = width(fullLabelMeasure.value) <= availableWidth
    ? 'full'
    : width(shortLabelMeasure.value) <= availableWidth ? 'compact' : 'stacked'
}

onMounted(() => {
  headerObserver = new ResizeObserver(updateActionLayout)
  for (const element of [
    activityHeader.value, titleMeasure.value, fullLabelMeasure.value, shortLabelMeasure.value,
    activityHeader.value.querySelector('.activityIcon'), clearButton.value.$el.firstElementChild,
    refreshButton.value.$el
  ]) {
    headerObserver.observe(element)
  }
  updateActionLayout()
})
onBeforeUnmount(() => headerObserver?.disconnect())

useScrollClamp(activityScroller, activityList)
const showAll = ref(false)
const hasHiddenEntries = computed(() => !showAll.value && entries.value.length > 3)
const loading = ref(true)
const error = ref('')
const showClearPrompt = ref(false)
const clearing = ref(false)
const clearError = ref('')
const collectionLabels = {
  subscriptions: 'Subscriptions.Subscriptions',
  playlists: 'Playlists',
  profiles: 'Settings.Sync Settings.Profiles',
  playlistBookmarks: 'Settings.Sync Settings.Saved Playlists',
  settings: 'Settings.Settings',
}
const detailLabels = {
  feedTypes: 'Channel.Show in subscription feed',
  notificationFeedTypes: 'Channel.Notify about new uploads',
  dailyVideoLimit: 'Channel.Videos per day',
  showMembersOnly: 'Search Listing.Label.Members Only',
  showRefreshErrors: 'Channel.Show refresh errors',
  trackRemovedVideos: 'Channel.Track removed videos',
  addVideosToTop: 'User Playlists.Add new videos to the top (custom order)',
  shuffleByDefault: 'User Playlists.Shuffle videos by default',
  removeWatchedVideos: 'User Playlists.Remove videos once watched',
  removeWatchedVideosThreshold: 'User Playlists.Removal threshold',
  audioOnly: 'User Playlists.Play audio only',
  musicMode: 'Video.Player.Music Mode',
}
const feedTypeLabels = {
  videos: 'Global.Videos', shorts: 'Global.Shorts', live: 'Global.Live', posts: 'Global.Posts',
}

/** @type {Map<string, Intl.DisplayNames>} */
const displayNamesCache = new Map()

function displayIntlName(value, type) {
  try {
    const key = `${locale.value}|${type}`
    let displayNames = displayNamesCache.get(key)
    if (!displayNames) {
      displayNames = new Intl.DisplayNames(locale.value, { type })
      displayNamesCache.set(key, displayNames)
    }
    return displayNames.of(value) || value
  } catch {
    return value
  }
}

function displayActivityValue(entry) {
  if (entry.key === 'keyboardShortcuts' && entry.detail && typeof entry.value === 'string') {
    return entry.value ? getLocalizedShortcut(entry.value) : t('KeyboardShortcutPrompt.Unassigned')
  }
  if (entry.detail === 'feedTypes' || entry.detail === 'notificationFeedTypes') {
    return typeof entry.value === 'string' && entry.value
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
      ? entry.value.split(',').map(type => feedTypeLabels[type] ? t(feedTypeLabels[type]) : type).join(', ')
      : t('Settings.Sync Settings.No Feed Types')
  }
  if (entry.detail === 'removeWatchedVideosThreshold') {
    return entry.value === null ? t('Channel.Use global setting') : `${entry.value}%`
  }
  if (entry.detail === 'dailyVideoLimit') {
    if (entry.value === 'global') return t('Channel.Use global setting')
    if (entry.value === 'unlimited') return t('Channel.Unlimited')
  }
  if (entry.key === 'defaultCaptionSettings') {
    const value = entry.value
    if (['Background Opacity', 'Text Opacity', 'Font Size', 'Vertical Position'].includes(entry.detail)) {
      if (typeof value === 'number') return `${Math.round(value * 100)}%`
      if (value === null) return t('Settings.Player Settings.Caption Appearance.Default')
    }
    if (['Text Color', 'Background Color'].includes(entry.detail) && typeof value === 'string') {
      return getCaptionColorName(value, t)
    }
    // Including the values of the settings before Shaka's style options
    if (entry.detail === 'Edge Style.Edge Style') {
      const edgeStyle = value === 'none' ? 'NONE' : LEGACY_EDGE_STYLES[value] ?? value
      if (CAPTION_EDGE_STYLES.includes(edgeStyle)) return getCaptionEdgeStyleName(edgeStyle, t)
    }
    if (entry.detail === 'Anchor.Anchor') {
      const positionArea = LEGACY_ANCHORS[value] ?? value
      if (CAPTION_POSITION_AREAS.includes(positionArea)) return getCaptionPositionName(positionArea, t)
    }
    if (entry.detail === 'Font Family.Font Family' && value in CAPTION_FONT_FAMILIES) {
      return getCaptionFontFamilyName(value, t)
    }
  }
  if (typeof entry.value === 'string' || typeof entry.value === 'number') {
    const valueKey = SYNC_SETTING_VALUE_LABELS[entry.key]?.[entry.value]
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    if (valueKey && te(valueKey)) return t(valueKey)
  }
  if (typeof entry.value === 'string') {
    if (entry.key === 'statsWeekStartsOn' && /^[0-6]$/.test(entry.value)) {
      return formatDate(new Date(Date.UTC(2023, 0, Number(entry.value) + 1)), locale.value, undefined, { weekday: 'long', timeZone: 'UTC' })
    }
    if (['subscriptionFeedAutoRefreshInterval', 'subscriptionShortsAutoRefreshInterval',
      'subscriptionLiveAutoRefreshInterval', 'subscriptionPostsAutoRefreshInterval',
      'rssFeedsAutoRefreshInterval', 'platformFeedAutoRefreshInterval'].includes(entry.key)) {
      if (entry.value === '0') return t('Settings.General Settings.Avoid translation.Disabled')
      const minutes = Number(entry.value) / 60000
      if ([30, 60, 120, 240, 360, 480].includes(minutes)) {
        return formatNumber(minutes === 30 ? minutes : minutes / 60, { style: 'unit', unit: minutes === 30 ? 'minute' : 'hour', unitDisplay: 'short' })
      }
    }
    if (entry.key === 'screenshotFormat') return { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', jxl: 'JPEG XL' }[entry.value] || entry.value
    if (entry.key === 'currentLocale' && entry.value) {
      return displayIntlName(entry.value, 'language')
    }
    if (entry.key === 'region' && entry.value) {
      return displayIntlName(entry.value, 'region')
    }
    if (['baseTheme', 'systemLightTheme', 'systemDarkTheme'].includes(entry.key) && entry.value.startsWith('custom:')) {
      return store.getters.getCustomThemes.find(theme => `custom:${theme.id}` === entry.value)?.name ||
        t('Settings.Theme Settings.Base Theme.Custom')
    }
  }
  return typeof entry.value === 'boolean' ? (entry.value ? t('Yes') : t('No')) : String(entry.value)
}

const visibleEntries = computed(() => (showAll.value ? entries.value : entries.value.slice(0, 3)).map(entry => {
  const labelKey = entry.key ? SYNC_SETTING_LABELS[entry.key] : collectionLabels[entry.collection]
  const labels = (Array.isArray(labelKey) ? labelKey : [labelKey])
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    .filter(key => key && te(key)).map(key => t(key))
  const target = entry.key ? navigation?.find(labels, entry.key) : null
  if (entry.key === 'keyboardShortcuts') {
    const shortcutLabel = shortcutLabels.value.get(entry.detail)
    if (shortcutLabel) labels.push(shortcutLabel)
  }
  const detailKey = ['subscriptionChannelSettings', ...PLAYLIST_PREFERENCES_SYNC_KEYS].includes(entry.key)
    ? detailLabels[entry.detail]
    : entry.key === 'defaultCaptionSettings' && entry.detail
      ? `Settings.Player Settings.Caption Appearance.${entry.detail}`
      : null
  if (entry.item && entry.key && (entry.key !== 'customThemes' || entry.action === 'updated')) labels.push(entry.item)
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  if (detailKey && te(detailKey)) labels.push(t(detailKey))
  // The caption opacities are null by default, and null removal thresholds use the global one
  const hasValue = entry.key && (entry.key !== 'keyboardShortcuts' || entry.detail) &&
    (['string', 'number', 'boolean'].includes(typeof entry.value) ||
      ((entry.key === 'defaultCaptionSettings' || entry.detail === 'removeWatchedVideosThreshold') && entry.value === null))
  const messageKey = entry.action === 'added'
    ? 'Settings.Sync Settings.Item Added'
    : entry.action === 'removed'
      ? 'Settings.Sync Settings.Item Removed'
      : entry.action === 'renamed'
        ? 'Settings.Sync Settings.Item Renamed'
        : hasValue ? 'Settings.Sync Settings.Setting Changed' : 'Settings.Sync Settings.Item Updated'
  const icon = { added: 'plus', removed: 'minus', renamed: 'pencil' }[entry.action] ??
    (hasValue ? 'sliders' : 'arrows-rotate')
  const setting = entry.parent || [labels.join(' · '),
    entry.action === 'updated' && !entry.key ? entry.item : null].filter(Boolean).join(' · ')
  return {
    ...entry,
    setting: setting || entry.key || entry.collection,
    target,
    messageKey,
    icon: ['fas', icon],
    displayValue: displayActivityValue(entry),
  }
}))

async function expandActivity() {
  showAll.value = true
  await nextTick()
  activityList.value?.children[3]?.focus()
}

async function toggleActivity() {
  if (showAll.value) {
    showAll.value = false
  } else {
    await expandActivity()
  }
}

function dateLabel(timestamp) {
  return formatDateTime(timestamp, locale.value, store.getters.getDateFormat,
    { dateStyle: 'medium' }, { timeStyle: 'medium' }, store.getters.getTimeFormat)
}

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    await store.dispatch('refreshSyncServerEvents')
  } catch (failure) {
    // A lost connection or an IP block recovery run cancels it quietly.
    if (!(failure instanceof SyncServerCancelledError)) error.value = failure.message
  } finally {
    loading.value = false
  }
}

async function clearActivity(option) {
  if (clearing.value && option !== null) return
  clearError.value = ''
  if (option !== 'clear') {
    showClearPrompt.value = false
    return
  }
  clearing.value = true
  try {
    await store.dispatch('clearSyncServerActivity')
    showAll.value = false
    error.value = ''
    showClearPrompt.value = false
    await nextTick()
    refreshButton.value?.$el.querySelector('button')?.focus()
  } catch (failure) {
    clearError.value = failure.message
  } finally {
    clearing.value = false
  }
}
onMounted(refresh)
</script>

<style scoped src="./SyncActivity.css" />
