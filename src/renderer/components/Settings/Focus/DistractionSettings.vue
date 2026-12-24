<template>
  <FtSettingsSection
    :title="t('Settings.Distraction Free Settings.Distraction Free Settings')"
    hide-title
  >
    <div class="settingsRows">
      <FtSettingPresetRow
        :title="t('Settings.Distraction Free Settings.Level.Level')"
        :description="t('Settings.Distraction Free Settings.Level.Description')"
        :icon="['fas', 'eye-slash']"
        :presets="focusPresets"
        :names="focusLevelNames"
      />
    </div>
    <h4 class="groupTitle">
      {{ t('Settings.Distraction Free Settings.Sections.General') }}
    </h4>
    <div class="settingsRows">
      <FtSettingsRow
        v-slot="{ titleId }"
        :title="t('Settings.Distraction Free Settings.Rows.Video Lists')"
        :description="t('Settings.Distraction Free Settings.Rows.Video Lists Scope')"
        :icon="['fas', 'layer-group']"
        stacked
      >
        <FtSettingChips
          :items="videoListChips"
          :labelledby="titleId"
          @change="updateChip"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="t('Tooltips.Distraction Free Settings.Minimum Views in Search Results')"
        :title="t('Settings.Distraction Free Settings.Minimum Views in Search Results')"
        :icon="['fas', 'filter']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Distraction Free Settings.Minimum Views in Search Results')"
          :value="store.getters.getSearchMinimumViews"
          setting-key="searchMinimumViews"
          :select-names="searchMinimumViewsNames"
          :select-values="SEARCH_MINIMUM_VIEWS_VALUES"
          @change="store.dispatch('updateSearchMinimumViews', Number($event))"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-slot="{ titleId }"
        :title="t('Settings.Distraction Free Settings.Rows.App Interface')"
        :icon="['fas', 'display']"
        stacked
      >
        <FtSettingChips
          :items="appChips"
          :labelledby="titleId"
          @change="updateChip"
        />
      </FtSettingsRow>
    </div>
    <FtRelatedSettings topic="videoListDisplay" />
    <h4 class="groupTitle">
      {{ t('Settings.Distraction Free Settings.Sections.Subscriptions and Channels') }}
    </h4>
    <div class="settingsRows">
      <FtSettingsRow
        v-slot="{ titleId }"
        :title="t('Settings.Distraction Free Settings.Sections.Subscriptions Page')"
        :icon="['fas', 'subscriptions']"
        stacked
      >
        <FtSettingChips
          :items="subscriptionsPageChips"
          :labelledby="titleId"
          @change="updateChip"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-slot="{ titleId }"
        :title="t('Settings.Distraction Free Settings.Sections.Channel Page')"
        :icon="['fas', 'circle-user']"
        stacked
      >
        <FtSettingChips
          :items="channelPageChips"
          :labelledby="titleId"
          @change="updateChip"
        />
      </FtSettingsRow>
    </div>
    <h4 class="groupTitle">
      {{ t('Settings.Distraction Free Settings.Sections.Watch Page') }}
    </h4>
    <div class="settingsRows">
      <FtSettingsRow
        v-for="row in watchPageRows"
        :key="row.title"
        v-slot="{ titleId }"
        :title="row.title"
        :icon="row.icon"
        stacked
      >
        <FtSettingChips
          :items="row.chips"
          :labelledby="titleId"
          @change="updateChip"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Distraction Free Settings.AI Video Summaries')"
        :icon="['fas', 'robot']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Distraction Free Settings.AI Video Summaries')"
          :value="store.getters.getAiVideoSummaryMode"
          setting-key="aiVideoSummaryMode"
          :select-names="visibilityModeNames"
          :select-values="VISIBILITY_MODES"
          :option-icons="getOptionIcons(VISIBILITY_MODES, VISIBILITY_MODE_ICONS)"
          @change="store.dispatch('updateAiVideoSummaryMode', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Distraction Free Settings.Video Card AI Summaries.Video Card AI Summaries')"
        :icon="['fas', 'robot']"
      >
        <FtSelect
          hide-label
          multiple
          :placeholder="t('Settings.Distraction Free Settings.Video Card AI Summaries.Video Card AI Summaries')"
          :empty-label="t('Global.Off')"
          :value="store.getters.getVideoCardAiSummaries"
          setting-key="videoCardAiSummaries"
          :select-names="videoCardAiSummaryNames"
          :select-values="VIDEO_CARD_AI_SUMMARY_PLACES"
          :option-icons="[['fas', 'ellipsis-vertical'], ['fas', 'arrow-pointer']]"
          @change="store.dispatch('updateVideoCardAiSummaries', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Distraction Free Settings.Video Descriptions')"
        :icon="['fas', 'file-lines']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Distraction Free Settings.Video Descriptions')"
          :value="store.getters.getVideoDescriptionMode"
          setting-key="videoDescriptionMode"
          :select-names="videoDescriptionModeNames"
          :select-values="VISIBILITY_MODES"
          :option-icons="getOptionIcons(VISIBILITY_MODES, VISIBILITY_MODE_ICONS)"
          @change="store.dispatch('updateVideoDescriptionMode', $event)"
        />
      </FtSettingsRow>
    </div>
    <h4 class="groupTitle">
      {{ t('Settings.Distraction Free Settings.Sections.Blocked Content') }}
    </h4>
    <div class="settingsRows">
      <FtSettingsRow
        :description="t('Settings.Distraction Free Settings.Blocked Items.Description')"
        :tooltip="t('Tooltips.Distraction Free Settings.Blocked Items')"
        :title="t('Settings.Distraction Free Settings.Blocked Items.Blocked Items')"
        :icon="['fas', 'eye-slash']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Distraction Free Settings.Blocked Items.Blocked Items')"
          :value="store.getters.getBlockedItemsMode"
          setting-key="blockedItemsMode"
          :select-names="blockedItemsModeNames"
          :select-values="BLOCKED_ITEMS_MODES"
          :option-icons="getOptionIcons(BLOCKED_ITEMS_MODES, BLOCKED_ITEMS_MODE_ICONS)"
          @change="store.dispatch('updateBlockedItemsMode', $event)"
        />
      </FtSettingsRow>
    </div>
    <FtFlexBox>
      <FtInputTags
        :disabled="channelHiderDisabled"
        setting-key="channelsHidden"
        :disabled-msg="t('Settings.Distraction Free Settings.Hide Channels Disabled Message')"
        :label="t('Settings.Distraction Free Settings.Hide Channels')"
        :tag-name-placeholder="t('Settings.Distraction Free Settings.Hide Channels Placeholder')"
        :tag-list="channelsHidden"
        :tooltip="t('Tooltips.Distraction Free Settings.Hide Channels')"
        :validate-tag-name="checkYoutubeChannelId"
        :find-tag-info="findChannelTagInfoWrapper"
        :resolve-tag-address="resolvePlatformChannelAddress"
        :are-channel-tags="true"
        :show-tags="showAddedChannelsHidden"
        @invalid-name="handleInvalidChannel"
        @error-find-tag-info="handleChannelAPIError"
        @change="handleChannelsHidden"
        @already-exists="handleChannelsExists"
        @toggle-show-tags="handleAddedChannelsHidden"
      />
    </FtFlexBox>
    <FtFlexBox
      v-if="videosHidden.length > 0"
      class="containingTextFlexBox"
    >
      <FtInputTags
        :addable="false"
        setting-key="videosHidden"
        :label="t('Settings.Distraction Free Settings.Hide Videos')"
        :tag-list="videosHidden"
        :tooltip="t('Tooltips.Distraction Free Settings.Hidden Videos')"
        :are-channel-tags="true"
        :show-tags="showAddedVideosHidden"
        @change="handleVideosHidden"
        @toggle-show-tags="store.dispatch('updateShowAddedVideosHidden', !showAddedVideosHidden)"
      />
    </FtFlexBox>
    <FtFlexBox class="containingTextFlexBox">
      <FtInputTags
        :label="t('Settings.Distraction Free Settings.Hide Videos, Playlists and Channels Containing Text')"
        setting-key="forbiddenTitles"
        :tag-name-placeholder="t('Settings.Distraction Free Settings.Hide Videos, Playlists and Channels Containing Text Placeholder')"
        :show-tags="showAddedForbiddenTitles"
        :tag-list="forbiddenTitles"
        :min-input-length="1"
        :tooltip="t('Tooltips.Distraction Free Settings.Hide Videos, Playlists and Channels Containing Text')"
        @change="handleForbiddenTitles"
        @toggle-show-tags="handleAddedForbiddenTitles"
      />
    </FtFlexBox>
  </FtSettingsSection>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSettingPresetRow from '../../FtSettingPresetRow/FtSettingPresetRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingChips from '../../FtSettingChips/FtSettingChips.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtInputTags from '../../FtInputTags/FtInputTags.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'

import store from '../../../store/index'
import { DEFAULT_SETTINGS } from '../../../store/modules/settings'
import { getFocusPresets } from '../../../helpers/settingPresets'

import { formatNumber, showToast } from '../../../helpers/utils'
import { SEARCH_MINIMUM_VIEWS_VALUES } from '../../../helpers/search-minimum-views'
import { BLOCKED_ITEMS_MODE_ICONS, getOptionIcons, VISIBILITY_MODE_ICONS } from '../../../helpers/settingOptionIcons'
import { checkYoutubeChannelId, findChannelTagInfo } from '../../../helpers/channels'
import { findEnabledPlatformChannel } from '../../../helpers/enabledPlatforms'
import { getHiddenPlatformChannelName, getHiddenPlatformChannelTag } from '../../../helpers/hiddenPlatformChannels'
import { getPlatformFetch } from '../../../helpers/platformFetch'
import { getPlatform } from '../../../../platforms/index'
import { isYouTubeHostname } from '../../../../youTubeHostname'

const { t } = useI18n()
const SHOWS_STARTUP_SPLASH = !!process.env.IS_NATIVE
const VISIBILITY_MODES = ['hide', 'collapsed', 'expanded']

const channelHiderDisabled = ref(false)

/**
 * @param {string} settingKey
 * @returns {string}
 */
function upperFirst(settingKey) {
  return settingKey.charAt(0).toUpperCase() + settingKey.slice(1)
}

/**
 * A chip for a switch that hides something. The full label names the chip's
 * checkbox and finds it in Settings search; the short label is shown.
 * @param {string} settingKey
 * @param {string} label
 * @param {string} shortLabel
 * @param {{ value?: boolean, disabled?: boolean, tooltip?: string }} [overrides]
 * @returns {{ settingKey: string, label: string, shortLabel: string, value: boolean, disabled?: boolean, tooltip?: string }}
 */
function chip(settingKey, label, shortLabel, overrides = {}) {
  return {
    settingKey,
    label,
    shortLabel,
    value: store.getters[`get${upperFirst(settingKey)}`],
    ...overrides
  }
}

const hideLiveStreams = computed(() => store.getters.getHideLiveStreams)
const hideRecommendedVideos = computed(() => store.getters.getHideRecommendedVideos)
const hideComments = computed(() => store.getters.getHideComments)

const videoListChips = computed(() => [
  chip('hideVideoViews', t('Settings.Distraction Free Settings.Hide Video Views'), t('Video.Views')),
  chip('hideChannelAvatars', t('Settings.Distraction Free Settings.Hide Channel Avatars'), t('Settings.Distraction Free Settings.Chips.Channel Avatars')),
  chip('hideChannelSubscriptions', t('Settings.Distraction Free Settings.Hide Channel Subscribers'), t('Settings.Distraction Free Settings.Chips.Subscriber Counts')),
  chip('hideLiveStreams', t('Settings.Distraction Free Settings.Hide Live Streams'), t('Settings.Distraction Free Settings.Chips.Live Streams')),
  chip('hideUpcomingPremieres', t('Settings.Distraction Free Settings.Hide Upcoming Premieres'), t('Settings.Distraction Free Settings.Chips.Upcoming Premieres')),
  chip('hideRecommendationDetails', t('Settings.Distraction Free Settings.Hide Recommendation Details'), t('Settings.Distraction Free Settings.Chips.Recommendation Details'), {
    tooltip: t('Tooltips.Distraction Free Settings.Hide Recommendation Details')
  }),
  chip('hideWatchedInSearchAndRecommendations', t('Settings.Distraction Free Settings.Hide Watched in Search and Recommendations'), t('Settings.Distraction Free Settings.Chips.Watched in Search and Recommendations'), {
    tooltip: t('Tooltips.Distraction Free Settings.Hide Watched in Search and Recommendations')
  })
])

const appChips = computed(() => [
  ...(SHOWS_STARTUP_SPLASH ? [chip('hideStartupSplash', t('Settings.Distraction Free Settings.Hide Startup Splash'), t('Settings.Distraction Free Settings.Chips.Startup Splash'))] : []),
  chip('hideHeaderSyncIndicator', t('Settings.Distraction Free Settings.Hide Header Sync Indicator'), t('Settings.Distraction Free Settings.Chips.Header Sync Indicator')),
  // These hide actions and details outside video lists.
  chip('hidePlaylists', t('Settings.Distraction Free Settings.Hide Playlist Actions'), t('Settings.Distraction Free Settings.Chips.Playlist Actions'), {
    tooltip: t('Tooltips.Distraction Free Settings.Hide Playlist Actions')
  }),
  chip('hideSharingActions', t('Settings.Distraction Free Settings.Hide Sharing Actions'), t('Settings.Distraction Free Settings.Chips.Sharing Actions'), {
    tooltip: t('Tooltips.Distraction Free Settings.Hide Sharing Actions')
  }),
  chip('hidePlaylistStats', t('Settings.Distraction Free Settings.Hide Playlist Stats'), t('Settings.Distraction Free Settings.Chips.Playlist Stats'), {
    tooltip: t('Tooltips.Distraction Free Settings.Hide Playlist Stats')
  })
])

const hideSubscriptionsLiveTooltip = computed(() => {
  return t('Tooltips.Distraction Free Settings.Hide Subscriptions Live', {
    appWideSetting: t('Settings.Distraction Free Settings.Hide Live Streams'),
    subsection: t('Settings.Distraction Free Settings.Sections.General'),
    settingsSection: t('Settings.Distraction Free Settings.Distraction Free Settings')
  })
})

const subscriptionsPageChips = computed(() => [
  chip('hideSubscriptionsVideos', t('Settings.Distraction Free Settings.Hide Subscriptions Videos'), t('Global.Videos')),
  chip('hideSubscriptionsShorts', t('Settings.Distraction Free Settings.Hide Subscriptions Shorts'), t('Global.Shorts')),
  chip('hideSubscriptionsLive', t('Settings.Distraction Free Settings.Hide Subscriptions Live'), t('Global.Live'), hideLiveStreams.value
    ? { value: true, disabled: true, tooltip: hideSubscriptionsLiveTooltip.value }
    : {}),
  chip('hideSubscriptionsCommunity', t('Settings.Distraction Free Settings.Hide Subscriptions Posts'), t('Global.Posts')),
  chip('hideWatchedSubs', t('Settings.Distraction Free Settings.Hide Videos on Watch'), t('Settings.Distraction Free Settings.Chips.Watched in Subscriptions'), {
    tooltip: t('Tooltips.Distraction Free Settings.Hide Videos on Watch')
  })
])

const channelPageChips = computed(() => [
  chip('hideChannelHome', t('Settings.Distraction Free Settings.Hide Channel Home'), t('Channel.Home.Home')),
  chip('hideChannelShorts', t('Settings.Distraction Free Settings.Hide Channel Shorts'), t('Global.Shorts')),
  chip('hideChannelPlaylists', t('Settings.Distraction Free Settings.Hide Channel Playlists'), t('Channel.Playlists.Playlists')),
  chip('hideChannelPodcasts', t('Settings.Distraction Free Settings.Hide Channel Podcasts'), t('Channel.Podcasts.Podcasts')),
  chip('hideChannelShows', t('Settings.Distraction Free Settings.Hide Channel Shows'), t('Channel.Shows.Shows')),
  chip('hideChannelCommunity', t('Settings.Distraction Free Settings.Hide Channel Posts'), t('Global.Posts')),
  chip('hideChannelReleases', t('Settings.Distraction Free Settings.Hide Channel Releases'), t('Channel.Releases.Releases')),
  chip('hideChannelCourses', t('Settings.Distraction Free Settings.Hide Channel Courses'), t('Channel.Courses.Courses')),
  chip('hideFeaturedChannels', t('Settings.Distraction Free Settings.Hide Featured Channels'), t('Settings.Distraction Free Settings.Chips.Featured Channels'))
])

const watchPageRows = computed(() => [{
  title: t('Settings.Distraction Free Settings.Rows.Engagement'),
  icon: ['fas', 'thumbs-up'],
  chips: [
    chip('hideVideoLikesAndDislikes', t('Settings.Distraction Free Settings.Hide Video Likes And Dislikes'), t('Settings.Distraction Free Settings.Chips.Likes and Dislikes')),
    // Hidden comments hide their likes and profile pictures too.
    ...(hideComments.value ? [] : [chip('hideCommentLikes', t('Settings.Distraction Free Settings.Hide Comment Likes'), t('Settings.Distraction Free Settings.Chips.Comment Likes'))]),
    chip('hidePopularityGraph', t('Settings.Distraction Free Settings.Hide Popularity Graph'), t('Settings.Distraction Free Settings.Chips.Popularity Graph')),
    chip('hideRepeatStats', t('Settings.Distraction Free Settings.Hide Repeat Stats'), t('Settings.Distraction Free Settings.Chips.Repeat Stats'))
  ]
}, {
  title: t('Settings.Distraction Free Settings.Rows.Comments and Chat'),
  icon: ['fas', 'comment'],
  chips: [
    chip('hideComments', t('Settings.Distraction Free Settings.Hide Comments'), t('Comments.Comments')),
    ...(hideComments.value ? [] : [chip('hideCommentPhotos', t('Settings.Distraction Free Settings.Hide Profile Pictures in Comments'), t('Settings.Distraction Free Settings.Chips.Profile Pictures in Comments'))]),
    chip('hideLiveChat', t('Settings.Distraction Free Settings.Hide Live Chat'), t('Settings.Distraction Free Settings.Chips.Live Chat')),
    chip('hideLiveChatReplay', t('Settings.Distraction Free Settings.Hide Live Chat Replay'), t('Settings.Distraction Free Settings.Chips.Live Chat Replay'))
  ]
}, {
  title: t('Settings.Distraction Free Settings.Rows.Recommendations'),
  icon: ['fas', 'play-next'],
  chips: [
    chip('hideRecommendedVideos', t('Settings.Distraction Free Settings.Hide Recommended Videos'), t('Up Next'), {
      tooltip: t('Tooltips.Distraction Free Settings.Hide Recommended Videos')
    }),
    // Hiding Up Next hides the end-screen recommendations too.
    ...(hideRecommendedVideos.value
      ? []
      : [
          chip('hideEndScreenRecommendations', t('Settings.Distraction Free Settings.Hide End-Screen Recommendations'), t('Settings.Distraction Free Settings.Chips.End-Screen Recommendations')),
          chip('hideSubscribedInUpNext', t('Settings.Distraction Free Settings.Hide Subscribed in Up Next'), t('Settings.Distraction Free Settings.Chips.Subscribed Channels'), {
            tooltip: t('Tooltips.Distraction Free Settings.Hide Subscribed in Up Next')
          })
        ]),
    chip('hideEndScreenAnnotations', t('Settings.Distraction Free Settings.Hide End-Screen Annotations'), t('Settings.Distraction Free Settings.Chips.End-Screen Annotations')),
    chip('hidePaidPromotion', t('Settings.Distraction Free Settings.Hide Paid Promotion Badge'), t('Settings.Distraction Free Settings.Chips.Paid Promotion Badge'))
  ]
}, {
  title: t('Settings.Distraction Free Settings.Rows.Player Extras'),
  icon: ['fas', 'sliders'],
  chips: [
    chip('hideChapters', t('Settings.Distraction Free Settings.Hide Chapters'), t('Chapters.Chapters')),
    chip('disableAbRepeat', t('Settings.Distraction Free Settings.Disable A-B Repeat'), t('Settings.Distraction Free Settings.Chips.A-B Repeat')),
    chip('hideFullscreenVideoTitle', t('Settings.Distraction Free Settings.Hide Full Screen Video Title'), t('Settings.Distraction Free Settings.Chips.Full Screen Video Title'))
  ]
}])

const focusPresets = getFocusPresets(DEFAULT_SETTINGS)
const focusLevelNames = computed(() => ({
  off: t('Settings.Distraction Free Settings.Level.Off'),
  light: t('Settings.Distraction Free Settings.Level.Light'),
  strict: t('Settings.Distraction Free Settings.Level.Strict'),
  custom: t('Settings.Distraction Free Settings.Level.Custom')
}))

/**
 * @param {{ settingKey: string }} item
 * @param {boolean} value
 */
function updateChip({ settingKey }, value) {
  // Hiding all recommendations also stops playing them next.
  if (settingKey === 'hideRecommendedVideos' && value) {
    store.dispatch('updatePlayNextVideo', false)
  }
  store.dispatch(`update${upperFirst(settingKey)}`, value)
}

const searchMinimumViewsNames = computed(() => SEARCH_MINIMUM_VIEWS_VALUES.map(value => value === 0
  ? t('Global.Off')
  : t('Global.Counts.View Count', { count: formatNumber(value) }, value)))

const visibilityModeNames = computed(() => [
  t('Settings.Distraction Free Settings.Hide'),
  t('Settings.Distraction Free Settings.Collapsed'),
  t('Settings.Distraction Free Settings.Expanded'),
])

const VIDEO_CARD_AI_SUMMARY_PLACES = ['menu', 'hover']

const videoCardAiSummaryNames = computed(() => [
  t('Settings.Distraction Free Settings.Video Card AI Summaries.Context Menu'),
  t('Settings.Distraction Free Settings.Video Card AI Summaries.Hover'),
])

// Separate keys so languages can match the grammatical gender of "descriptions"
const videoDescriptionModeNames = computed(() => [
  t('Settings.Distraction Free Settings.Video Description Modes.Hide'),
  t('Settings.Distraction Free Settings.Video Description Modes.Collapsed'),
  t('Settings.Distraction Free Settings.Video Description Modes.Expanded'),
])

const BLOCKED_ITEMS_MODES = ['hide', 'blur', 'show']

const blockedItemsModeNames = computed(() => [
  t('Settings.Distraction Free Settings.Blocked Items.Hide'),
  t('Settings.Distraction Free Settings.Blocked Items.Blur'),
  t('Settings.Distraction Free Settings.Blocked Items.Show'),
])

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

const backendOptions = computed(() => ({
  preference: backendPreference.value,
  fallback: backendFallback.value
}))

/** @type {import('vue').ComputedRef<boolean>} */
const showAddedChannelsHidden = computed(() => store.getters.getShowAddedChannelsHidden)

function handleAddedChannelsHidden() {
  store.dispatch('updateShowAddedChannelsHidden', !showAddedChannelsHidden.value)
}

/** @type {import('vue').ComputedRef<any[]>} */
const channelsHidden = computed(() => store.getters.getChannelsHiddenParsed)

/**
 * @param {{ name: string }[]} value the list after adding or removing a tag
 */
function handleChannelsHidden(value) {
  const shown = new Set(channelsHidden.value.map(tag => tag.name))
  const kept = new Set(value.map(tag => tag.name))
  const removed = new Set([...shown].filter(name => !kept.has(name)))
  const added = value.filter(tag => !shown.has(tag.name))
  // Edit the saved list, which a menu, sync or another window may have changed.
  store.dispatch('updateChannelsHidden', saved => {
    const others = JSON.parse(saved).filter(channel => {
      const name = typeof channel === 'string' ? channel : channel?.name
      return !removed.has(name) && !added.some(tag => tag.name === name)
    })
    return JSON.stringify([...others, ...added])
  })
}

/** @type {import('vue').ComputedRef<boolean>} */
const showAddedVideosHidden = computed(() => store.getters.getShowAddedVideosHidden)

/** The hidden videos as tags named by their titles */
const videosHidden = computed(() => store.getters.getVideosHiddenParsed.map(video => ({
  name: video.videoId,
  preferredName: video.title || '',
})))

/**
 * @param {{ name: string }[]} value the videos that stay hidden
 */
function handleVideosHidden(value) {
  const kept = new Set(value.map(tag => tag.name))
  const removed = new Set(videosHidden.value.map(tag => tag.name).filter(videoId => !kept.has(videoId)))
  // Edit the saved list, which sync or another window may have changed.
  store.dispatch('updateVideosHidden', saved => JSON.stringify(JSON.parse(saved).filter(video => !removed.has(video?.videoId))))
}

/** @type {import('vue').ComputedRef<boolean>} */
const showAddedForbiddenTitles = computed(() => store.getters.getShowAddedForbiddenTitles)

function handleAddedForbiddenTitles() {
  store.dispatch('updateShowAddedForbiddenTitles', !showAddedForbiddenTitles.value)
}

/** @type {import('vue').ComputedRef<string[]>} */
const forbiddenTitles = computed(() => JSON.parse(store.getters.getForbiddenTitles))

/**
 * @param {string[]} value
 */
function handleForbiddenTitles(value) {
  store.dispatch('updateForbiddenTitles', JSON.stringify(value))
}

onMounted(() => {
  verifyChannelsHidden()
})

function handleInvalidChannel() {
  showToast({
    message: t('Settings.Distraction Free Settings.Hide Channels Invalid'),
    icon: ['fas', 'circle-exclamation'],
  })
}

function handleChannelAPIError() {
  showToast({
    message: t('Settings.Distraction Free Settings.Hide Channels API Error'),
    icon: ['fas', 'circle-exclamation'],
  })
}

function handleChannelsExists() {
  showToast({
    message: t('Settings.Distraction Free Settings.Hide Channels Already Exists'),
    icon: ['fas', 'circle-exclamation'],
  })
}

/**
 * @param {string} text
 */
async function findChannelTagInfoWrapper(text) {
  return await findChannelTagInfo(text, backendOptions.value)
}

/**
 * The tag of a channel's address on another site, which is keyed by platform
 * @param {string} text
 */
function resolvePlatformChannelAddress(text) {
  let hostname
  try {
    hostname = new URL(text).hostname
  } catch {
    return null
  }
  // PeerTube's channel paths also appear on YouTube
  if (isYouTubeHostname(hostname)) return null
  const channel = findEnabledPlatformChannel(text)
  if (!channel) return null
  return {
    name: getHiddenPlatformChannelName(channel),
    findTagInfo: async () => {
      try {
        const loaded = await getPlatform(channel.platform)?.getChannel(getPlatformFetch(channel.platform), channel.id)
        if (!loaded) return { err: new Error('The channel was not found') }
        return getHiddenPlatformChannelTag({ ...loaded, platform: channel.platform })
      } catch (err) {
        console.error(err)
        return { err }
      }
    }
  }
}

async function verifyChannelsHidden() {
  for (const tag of channelsHidden.value) {
    // if channel has been processed and confirmed as non existent, skip
    if (tag.invalid) continue

    // process if no preferred name and is possibly a YouTube ID
    if ((tag.preferredName === '' || !tag.icon) && checkYoutubeChannelId(tag.name)) {
      channelHiderDisabled.value = true

      const { preferredName, icon, iconHref, invalidId } = await findChannelTagInfoWrapper(tag.name)
      const info = invalidId
        ? { name: tag.name, invalid: invalidId }
        : { name: tag.name, preferredName, icon, iconHref }

      // Update on every tag in case it closes. Patch the saved list, which sync
      // or another window may have changed during the lookup.
      await store.dispatch('updateChannelsHidden', saved => JSON.stringify(JSON.parse(saved).map(channel => (
        (typeof channel === 'string' ? channel : channel.name) === tag.name ? info : channel
      ))))
    }
  }

  channelHiderDisabled.value = false
}
</script>

<style scoped src="./DistractionSettings.css" />
