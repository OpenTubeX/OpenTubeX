<template>
  <article
    class="breakdownCard"
    :aria-labelledby="headingId"
  >
    <div class="chartHeading wrappingHeading">
      <div>
        <p class="eyebrow">
          {{ t('Stats.Breakdown') }}
        </p>
        <h2 :id="headingId">
          {{ periodLabel }}
        </h2>
      </div>
      <div class="headingActions">
        <FtSelect
          v-if="rows.length > 1"
          class="headingSelect"
          :placeholder="t('Stats.Sort by')"
          size-to-content
          :value="selectedSort"
          :select-names="sortNames"
          :select-values="SORTS"
          :icon="['fas', 'arrow-down-wide-short']"
          @change="selectedSort = $event"
        />
        <span class="chartScale">
          {{ t('Stats.In total', { duration: formatDuration(totalSeconds) }) }}
        </span>
      </div>
    </div>

    <FtTabs
      v-if="groupSummaries.length > 0"
      class="breakdownTabs"
      variant="segmented"
      :aria-label="t('Stats.Breakdown')"
    >
      <button
        v-for="view in VIEWS"
        :id="`${panelId}-${view}`"
        :key="view"
        type="button"
        role="tab"
        :aria-controls="panelId"
        :aria-selected="selectedView === view"
        :tabindex="selectedView === view ? 0 : -1"
        @click="selectedView = view"
        @keydown.left.right.home.end="selectAdjacentTab"
      >
        <FtIcon
          :icon="view === 'channels' ? ['fas', 'users'] : ['fas', 'layer-group']"
        />
        {{ view === 'channels' ? t('Stats.Channels') : t('Stats.Groups') }}
      </button>
    </FtTabs>

    <div
      :id="panelId"
      :role="groupSummaries.length > 0 ? 'tabpanel' : null"
      :aria-labelledby="groupSummaries.length > 0 ? `${panelId}-${shownView}` : null"
    >
      <ol
        v-if="rows.length > 0"
        class="breakdownList"
      >
        <li
          v-for="row in shownRows"
          :key="row.id"
        >
          <component
            :is="row.to ? 'router-link' : row.groupId ? 'button' : 'div'"
            class="breakdownRow"
            :class="{ interactive: row.to || row.groupId }"
            v-bind="row.to ? { to: row.to, 'data-tab-title': row.tabTitle, 'data-tab-avatar': row.thumbnail || null } : row.groupId ? { type: 'button' } : {}"
            @click="row.groupId && openGroup(row.groupId)"
          >
            <span
              v-if="shownView === 'groups'"
              class="groupIcon"
              aria-hidden="true"
            >
              <FtIcon :icon="row.icon" />
            </span>
            <FtChannelAvatar
              v-else-if="showAvatars"
              class="rowAvatar"
              :thumbnail="row.thumbnail"
            />
            <span class="rowMain">
              <span class="rowTitle">
                <span
                  class="rowName"
                  dir="auto"
                >{{ row.name }}</span>
                <strong class="rowTime">{{ formatDuration(row.seconds) }}</strong>
              </span>
              <span
                class="rowBar"
                aria-hidden="true"
              >
                <span :style="{ inlineSize: `${row.share}%` }" />
              </span>
              <span class="rowMeta">{{ row.meta }}</span>
            </span>
          </component>
        </li>
      </ol>
      <p
        v-else
        class="breakdownEmpty"
      >
        {{ t('Stats.No channel data') }}
      </p>
    </div>

    <FtButton
      v-if="rows.length > COLLAPSED_ROWS"
      class="showAllButton"
      :label="showAll ? t('Stats.Show fewer') : t('Stats.Show all', { count: rows.length })"
      :icon="showAll ? ['fas', 'angle-up'] : ['fas', 'angle-down']"
      background-color="var(--secondary-card-bg-color)"
      text-color="var(--primary-text-color)"
      @click="showAll = !showAll"
    />

    <p
      v-if="shownView === 'groups' && rows.length > 0"
      class="breakdownNote"
    >
      {{ t('Stats.Group totals overlap') }}
    </p>
    <p
      v-if="unattributedSeconds >= 60"
      class="breakdownNote"
    >
      {{ t('Stats.Unattributed time', { duration: formatDuration(unattributedSeconds) }) }}
    </p>
  </article>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, reactive, ref, toRaw, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtChannelAvatar from '../../components/FtChannelAvatar/FtChannelAvatar.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import store from '../../store'
import { findPlatformMetadata, getPlatformChannelKey, getPlatformChannelRoute, parsePlatformChannelKey } from '../../../platforms/routes'
import { youtubeImageUrlToInvidious } from '../../helpers/api/invidious'
import { fetchChannelInfo, getCachedChannelInfo } from '../../helpers/channel-preferences'
import { getPlatformChannelPreferenceKey } from '../../helpers/platformChannelPreferenceKey'
import { findFollowedChannel } from '../../helpers/platformFeed'
import { getGroupIconProp } from '../../helpers/groups'
import { selectAdjacentTab } from '../../helpers/tabKeys'
import { summarizeChannelWatchTime, summarizeGroupWatchTime } from '../../helpers/watchStatsChannels'

const props = defineProps({
  /** The watch time per channel of each day in the period */
  channelsByDate: {
    type: Object,
    required: true
  },
  /** All watch time in the period, also the time without a known channel */
  totalSeconds: {
    type: Number,
    required: true
  },
  periodLabel: {
    type: String,
    required: true
  },
  formatDuration: {
    type: Function,
    required: true
  }
})

const { locale, t } = useI18n()
const router = useRouter()

const VIEWS = ['channels', 'groups']
const SORTS = ['time', 'videos', 'completion']
const COLLAPSED_ROWS = 8

const headingId = useId()
const panelId = useId()
const selectedView = ref('channels')
const selectedSort = ref('time')
const showAll = ref(false)

const sortNames = computed(() => [t('Stats.Watch time'), t('Stats.Videos'), t('Stats.Completion rate')])
const showAvatars = computed(() => !store.getters.getHideChannelAvatars)
const channelLinks = computed(() => !store.getters.getDisableChannelLinks)

const channelSummaries = computed(() => summarizeChannelWatchTime(props.channelsByDate))
// Watch time counts toward the ID in a channel's address, which can differ from the one it is followed by.
// It stays when a platform is turned off, so this includes the channels of those too.
const followedKeys = computed(() => new Map(store.getters.getFollowedChannels.map(channel => [getPlatformChannelPreferenceKey(channel), getPlatformChannelKey(channel)])))
const groupSummaries = computed(() => summarizeGroupWatchTime(channelSummaries.value, store.getters.getSubscriptionGroupList, followedKeys.value))
// Without groups that have watch time, the channels are all there is to show.
const shownView = computed(() => groupSummaries.value.length > 0 ? selectedView.value : 'channels')
const unattributedSeconds = computed(() => Math.max(0,
  props.totalSeconds - channelSummaries.value.reduce((total, channel) => total + channel.seconds, 0)))

const percentFormatter = computed(() => new Intl.NumberFormat(locale.value, { style: 'percent' }))

/**
 * @param {{ seconds: number, videos: number, completed: number }} summary
 */
function completionRate(summary) {
  return summary.videos > 0 ? summary.completed / summary.videos : 0
}

/** @param {import('../../helpers/watchStatsChannels').ChannelWatchSummary} summary */
function formatMeta(summary) {
  return [
    t('Stats.Video count', { count: summary.videos }, summary.videos),
    t('Stats.Completed share', { percent: percentFormatter.value.format(completionRate(summary)) }),
    t('Stats.Average per video', { duration: props.formatDuration(summary.videos > 0 ? summary.seconds / summary.videos : 0) }),
  ].join(' · ')
}

function thumbnailUrl(url) {
  if (typeof url !== 'string' || url === '') return null
  const absolute = url.startsWith('//') ? `https:${url}` : url
  return store.getters.getBackendPreference === 'invidious'
    ? youtubeImageUrlToInvidious(absolute, store.getters.getCurrentInvidiousInstanceUrl)
    : absolute
}

// External media saves the avatar of its channel with its history entries, which are newest first.
const historyAvatars = computed(() => {
  store.state.history.historyEntriesRevision // eslint-disable-line no-unused-expressions
  const avatars = new Map()
  for (const entry of toRaw(store.getters.getHistoryCacheSorted)) {
    if (entry.authorThumbnail && entry.authorId && !avatars.has(entry.authorId)) avatars.set(entry.authorId, entry.authorThumbnail)
  }
  return avatars
})

// Shown channels without a local avatar, loaded once per session
/** @type {Map<string, import('../../helpers/channel-preferences').ChannelInfo>} */
const loadedChannels = reactive(new Map())

/** @param {import('../../helpers/watchStatsChannels').ChannelWatchSummary} summary */
function channelRow(summary) {
  const platformChannel = parsePlatformChannelKey(summary.id)
  const known = platformChannel
    ? findFollowedChannel(platformChannel.platform, platformChannel.id)
    : getCachedChannelInfo(summary.id, store.getters.getSubscribedChannelsById)
  const loaded = loadedChannels.get(summary.id)
  const name = summary.name || known?.name || loaded?.name || t('Stats.Unknown channel')
  const thumbnail = thumbnailUrl((platformChannel ? known?.avatar : known?.thumbnail) ||
    historyAvatars.value.get(summary.id) || loaded?.thumbnail)
  return {
    to: !channelLinks.value
      ? null
      : platformChannel ? getPlatformChannelRoute(platformChannel.platform, platformChannel.id) : `/channel/${summary.id}`,
    thumbnail,
    tabTitle: summary.name || known?.name || loaded?.name || null,
    // Platforms with heavy channel pages don't load them for a list, like their result lists.
    loadAvatar: !thumbnail && !(platformChannel && findPlatformMetadata(platformChannel.platform)?.heavyChannels === true),
    name,
  }
}

const sortedBreakdown = computed(() => {
  const summaries = shownView.value === 'groups' ? groupSummaries.value : channelSummaries.value
  let maximum = 1
  for (const summary of summaries) {
    if (summary.seconds > maximum) maximum = summary.seconds
  }
  const compare = {
    time: (a, b) => b.seconds - a.seconds,
    videos: (a, b) => b.videos - a.videos || b.seconds - a.seconds,
    completion: (a, b) => completionRate(b) - completionRate(a) || b.seconds - a.seconds,
  }[selectedSort.value]
  return { sorted: summaries.toSorted(compare), maximum }
})

const rows = computed(() => sortedBreakdown.value.sorted)

const shownRows = computed(() => {
  const { sorted, maximum } = sortedBreakdown.value
  const visibleSummaries = showAll.value ? sorted : sorted.slice(0, COLLAPSED_ROWS)
  const isGroups = shownView.value === 'groups'
  const groupIcons = isGroups
    ? new Map(store.getters.getSubscriptionGroupList.map(group => [group.id, getGroupIconProp(group.icon) ?? ['fas', 'layer-group']]))
    : null
  return visibleSummaries.map(summary => {
    const details = isGroups
      ? { to: null, groupId: summary.id, icon: groupIcons.get(summary.id), name: summary.name }
      : channelRow(summary)
    const meta = isGroups
      ? `${t('Stats.Channel count', { count: summary.channels }, summary.channels)} · ${formatMeta(summary)}`
      : formatMeta(summary)
    return {
      ...details,
      id: summary.id,
      seconds: summary.seconds,
      share: summary.seconds / maximum * 100,
      meta,
    }
  })
})

watch(shownView, () => { showAll.value = false })

const missingAvatarIds = computed(() => showAvatars.value && shownView.value === 'channels'
  ? shownRows.value.filter(row => row.loadAvatar).map(row => row.id)
  : [])
const missingAvatarIdSet = computed(() => new Set(missingAvatarIds.value))
// Channels whose lookup ran without an avatar, so that other avatars arriving don't retry them
const unavailableAvatarIds = new Set()
const pendingAvatarIds = new Set()
let unmounted = false

watch(() => missingAvatarIds.value.join('\n'), () => {
  const backendOptions = { preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback }
  for (const id of missingAvatarIds.value) {
    if (pendingAvatarIds.has(id) || unavailableAvatarIds.has(id)) continue
    pendingAvatarIds.add(id)
    // A queued lookup is dropped when its row isn't shown anymore once its turn comes.
    fetchChannelInfo(id, backendOptions, { throttle: true, isWanted: () => !unmounted && missingAvatarIdSet.value.has(id) })
      .then(info => {
        pendingAvatarIds.delete(id)
        // Still shown without an avatar, so the lookup ran instead of being dropped
        if (!info?.thumbnail && missingAvatarIdSet.value.has(id)) unavailableAvatarIds.add(id)
        // A channel without an avatar can still have the name the row lacks
        if (info) loadedChannels.set(id, info)
      })
  }
}, { immediate: true })

onBeforeUnmount(() => { unmounted = true })

// Like pinned groups, which also open a feed that has the group's channels
function openGroup(groupId) {
  router.push({ path: '/subscriptions', query: { group: groupId } })
}
</script>

<style scoped src="./statsCard.css" />
<style scoped src="./StatsBreakdown.css" />
