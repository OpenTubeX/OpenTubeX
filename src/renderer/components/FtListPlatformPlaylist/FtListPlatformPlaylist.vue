<template>
  <div
    ref="card"
    class="ft-list-video ft-list-item"
    :class="{ list: layout === 'list', grid: layout !== 'list' }"
    @contextmenu="openContextMenu"
    @keydown="handleMenuKeydown"
    @pointerdown="startMenuHold"
    @pointermove="moveMenuHold"
    @pointerup="cancelMenuHold"
    @pointercancel="cancelMenuHold"
    @dragstart="handleMenuHoldDragStart"
  >
    <div class="videoThumbnail">
      <RouterLink
        class="thumbnailLink"
        :to="route"
        :data-tab-title="playlist.title"
        tabindex="-1"
        aria-hidden="true"
      >
        <FtRetryImage
          :src="playlist.thumbnail"
          :fallback-icon="['fas', 'list']"
          class="thumbnailImage"
          :class="{ blur: blurThumbnails }"
          alt=""
        />
      </RouterLink>
      <div
        v-if="playlist.itemCount != null"
        class="videoCountContainer"
      >
        <div class="background" />
        <div class="inner">
          <div>{{ playlist.itemCount }}</div>
          <div>
            <FtIcon
              :icon="['fas', 'list']"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
    </div>
    <div class="info">
      <RouterLink
        class="title"
        :to="route"
        :data-tab-title="playlist.title"
        :title="titleLineLimit > 0 ? playlist.title : null"
      >
        <h3
          class="h3Title"
          dir="auto"
        >
          {{ playlist.title }}
        </h3>
      </RouterLink>
      <div class="infoLine">
        <component
          :is="channelRoute && enableChannelLinks ? 'router-link' : 'bdi'"
          class="channelName"
          dir="auto"
          :to="channelRoute && enableChannelLinks ? channelRoute : undefined"
          :data-tab-title="playlist.author"
        >
          <FtChannelAvatar
            v-if="showChannelAvatar"
            :thumbnail="channelAvatar"
          />
          <span class="channelNameText"><FtVerifiedBadge
            :name="playlist.author || t('Platforms.Anonymous')"
            :subscribed="channelFollowed"
            :subscribed-label="t('Subscriptions.Platforms.Following')"
          /></span>
        </component>
        <FtIcon
          v-if="platform"
          class="platformIcon"
          :icon="PLATFORM_ICONS[platform.id]"
          role="img"
          :aria-label="platform.name"
          :title="platform.name"
        />
      </div>
      <div class="buttonStack playlistButtonStack">
        <FtIconButton
          v-if="store.getters.getShowVideoMenuButton"
          ref="menuButton"
          class="optionsButton"
          :title="t('Video.More Options')"
          :icon="['fas', 'ellipsis-vertical']"
          theme="base-no-default"
          :size="16"
          :aria-expanded="false"
          @click="openOptionsMenu(menuButton.$el.querySelector('button'))"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtChannelAvatar from '../FtChannelAvatar/FtChannelAvatar.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtRetryImage from '../FtRetryImage.vue'

import store from '../../store/index'
import { followsItemChannel } from '../../helpers/platformFeed'
import { subscribedBadgesKey } from '../../helpers/subscribedBadges'
import { useCardContextMenu } from '../../composables/useCardContextMenu'
import { usePlatformChannelAvatar } from '../../composables/usePlatformChannelAvatar'
import { copyToClipboard, openExternalLink, openInternalPath } from '../../helpers/utils'
import { share } from '../../platform/share'
import { findPlatformMetadata, getPlatformChannelRoute, getPlatformPlaylistRoute, PLATFORM_ICONS } from '../../../platforms/routes'

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../platforms/types').PlatformPlaylist>} */
  playlist: {
    type: Object,
    required: true
  },
  layout: {
    type: String,
    default: 'grid'
  }
})

const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
// Titles cut to a few lines show in full on hover
const titleLineLimit = computed(() => store.getters.getTitleLineLimit)
const platform = computed(() => findPlatformMetadata(props.playlist.platform))
const route = computed(() => getPlatformPlaylistRoute(props.playlist.platform, props.playlist.id))
const showSubscribedBadge = inject(subscribedBadgesKey, false)
const channelFollowed = computed(() => showSubscribedBadge && followsItemChannel(props.playlist))
// Like on YouTube playlists, the setting turns the channel's link into text
const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)
const channelRoute = computed(() => props.playlist.channelId
  ? getPlatformChannelRoute(props.playlist.platform, props.playlist.channelId)
  : null)
const hideChannelAvatars = computed(() => store.getters.getHideChannelAvatars)
const channelAvatar = usePlatformChannelAvatar(
  () => ({ platform: props.playlist.platform, channelId: props.playlist.channelId, avatar: props.playlist.authorAvatar }),
  { enabled: () => !hideChannelAvatars.value }
)
const showChannelAvatar = computed(() => !hideChannelAvatars.value && Boolean(channelAvatar.value || channelRoute.value))

const { t } = useI18n()

const menuItems = computed(() => {
  const items = []
  if (store.getters.getTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in a New Tab'),
      shortLabel: t('New Tab'),
      icon: ['fas', 'arrow-up-right-from-square'],
      quickAction: true,
      run: () => openInternalPath({ ...route.value, title: props.playlist.title, doCreateNewTab: true, makeActive: !store.getters.getOpenNewTabsInBackground, morphFrom: card.value })
    })
  }
  if (process.env.IS_ELECTRON) {
    items.push({
      label: t('Context Menu.Open in a New Window'),
      shortLabel: t('New Window'),
      icon: ['fas', 'up-right-from-square'],
      quickAction: true,
      run: () => openInternalPath({ ...route.value, title: props.playlist.title, doCreateNewWindow: true })
    })
  }
  if (store.getters.getIncognitoTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in an Incognito Tab'),
      icon: ['fas', 'user-secret'],
      run: () => openInternalPath({ ...route.value, title: props.playlist.title, doCreateNewTab: true, incognito: true, morphFrom: card.value })
    })
  }
  if (items.length > 0) items.push({ type: 'separator' })
  items.push({
    label: t('Share.Copy Link'),
    icon: ['fas', 'link'],
    run: () => copyToClipboard(props.playlist.url)
  }, {
    label: t('Platforms.Open Website', { platform: platform.value?.name ?? props.playlist.platform }),
    icon: PLATFORM_ICONS[props.playlist.platform] ?? ['fas', 'up-right-from-square'],
    run: () => openExternalLink(props.playlist.url)
  })
  if (process.env.IS_CAPACITOR) {
    items.push({ label: t('Share.Share Link'), icon: ['fas', 'share-nodes'], run: () => share.shareLink(props.playlist.url) })
  }
  return items.map(item => item.type === 'separator' ? item : { enabled: true, ...item })
})

const menuButton = useTemplateRef('menuButton')
const card = useTemplateRef('card')
const {
  startMenuHold, moveMenuHold, cancelMenuHold, handleMenuHoldDragStart,
  openContextMenu, openOptionsMenu, handleMenuKeydown,
} = useCardContextMenu({ items: menuItems, title: () => props.playlist.title })
</script>

<style scoped lang="scss" src="../FtListPlaylist/FtListPlaylist.scss" />

<style scoped>
.platformIcon {
  margin-inline-start: 6px;
}
</style>
