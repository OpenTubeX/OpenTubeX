<template>
  <div>
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <FtStatusMessage
      v-else-if="!playlist"
      card
      class="card"
      v-bind="platformErrorAppearance(null, notFound)"
      :message="notFound ? t('Platforms.Playlist Not Found') : t('Platforms.Load Error', { platform: platform?.name ?? '' })"
    >
      <FtButton
        :label="t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
        @click="loadPlaylist"
      />
    </FtStatusMessage>
    <FtCard
      v-else
      class="card"
    >
      <div class="playlistHeader">
        <div class="playlistInfo">
          <h2
            class="playlistTitle"
            dir="auto"
          >
            {{ playlist.title }}
          </h2>
          <p class="playlistMeta">
            <span>
              <FtIcon
                :icon="PLATFORM_ICONS[platform.id]"
                aria-hidden="true"
              />
              {{ platform.name }}
            </span>
            <component
              :is="channelRoute ? 'router-link' : 'span'"
              v-if="playlist.author"
              :to="channelRoute ?? undefined"
              :data-tab-title="playlist.author"
              dir="auto"
            >
              {{ playlist.author }}
            </component>
            <span v-if="playlist.itemCount != null">
              {{ t('Global.Counts.Video Count', { count: playlist.itemCount }, playlist.itemCount) }}
            </span>
          </p>
        </div>
        <FtIconButton
          :title="t('Platforms.Open Website', { platform: platform.name })"
          :icon="['fas', 'arrow-up-right-from-square']"
          theme="base-no-default"
          :size="20"
          :padding="8"
          @click="openExternalLink(playlist.url)"
        />
      </div>
      <!-- The next page button below tries again -->
      <FtStatusMessage
        v-if="moreError"
        compact
        :message="t('Platforms.Load Error', { platform: platform.name })"
      />
      <FtStatusMessage
        v-else-if="results.length === 0"
        tone="neutral"
        :icon="['fas', 'box-archive']"
        :message="t('Platforms.Empty Tab')"
      />
      <PlatformResultList
        appear
        :results="results"
        :hide-forbidden-titles="false"
      />
      <!-- After a failed page, the button tries again -->
      <FtAutoLoadNextPageWrapper
        v-if="continuation !== null"
        :key="autoLoadRevision"
        :loading="moreLoading"
        :paused="moreError"
        @load-next-page="loadMore"
      >
        <div
          class="getNextPage"
          role="button"
          tabindex="0"
          @click="loadMore"
          @keydown.enter.space.prevent="loadMore"
        >
          <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ t('Search Filters.Fetch more results') }}
        </div>
      </FtAutoLoadNextPageWrapper>
    </FtCard>
  </div>
</template>

<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { FtIcon } from '@opentubex/icons'

import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import PlatformResultList from '../../components/PlatformResultList/PlatformResultList.vue'

import { getPlatformFetch, platformErrorAppearance } from '../../helpers/platformFetch'
import { usePagedResults } from '../../composables/usePagedResults'
import { rememberPlatformPageLink } from '../../helpers/platformPageLinks'
import { openExternalLink } from '../../helpers/utils'
import { useTabTitle } from '../../tabs/TabContext'
import { getPlatform } from '../../../platforms/index'
import { getPlatformChannelRoute, PLATFORM_ICONS } from '../../../platforms/routes'

const { t } = useI18n()
const route = useRoute()
const setTabTitle = useTabTitle()

const platform = computed(() => getPlatform(route.query.platform))
const playlistId = computed(() => typeof route.query.id === 'string' ? route.query.id : '')

/** @type {import('vue').ShallowRef<import('../../../platforms/types').PlatformPlaylist | null>} */
const playlist = shallowRef(null)
// A playlist can hold the same item more than once
const { results, continuation, moreLoading, moreError, autoLoadRevision, startOver, loadMore } = usePagedResults(
  async (next, signal) => (await platform.value.getPlaylist(getPlatformFetch(platform.value.id), playlistId.value, next, signal)).page,
  (shown, page) => [...shown, ...page]
)
const isLoading = ref(true)
const notFound = ref(false)
const channelRoute = computed(() => playlist.value?.channelId
  ? getPlatformChannelRoute(playlist.value.platform, playlist.value.channelId)
  : null)

async function loadPlaylist() {
  const signal = startOver()
  isLoading.value = true
  notFound.value = false
  playlist.value = null
  if (!platform.value || !playlistId.value) {
    notFound.value = true
    setTabTitle(platform.value?.name ?? t('Playlist.Playlist Title Unavailable'))
    isLoading.value = false
    return
  }
  setTabTitle(platform.value.name, { placeholder: true })
  const pageRoute = route.fullPath
  try {
    const result = await platform.value.getPlaylist(getPlatformFetch(platform.value.id), playlistId.value, null, signal)
    if (signal.aborted) return
    playlist.value = result.playlist
    notFound.value = result.playlist === null
    results.value = result.page.results
    continuation.value = result.page.continuation
    if (result.playlist) {
      setTabTitle(result.playlist.title)
      rememberPlatformPageLink(pageRoute, result.playlist.url)
    }
  } catch (error) {
    if (signal.aborted) return
    console.error('Failed to load the playlist', error)
  } finally {
    if (!signal.aborted) isLoading.value = false
  }
}

watch([() => route.query.platform, () => route.query.id], loadPlaylist, { immediate: true })
</script>

<style scoped src="../ExternalChannel/ExternalChannel.css" />
<style scoped>
.playlistHeader {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.playlistInfo {
  flex: 1;
  min-inline-size: 0;
}

.playlistTitle {
  margin-block-end: 0;
  overflow-wrap: anywhere;
}

.playlistMeta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-block: 4px 16px;
  color: var(--tertiary-text-color);
}
</style>
