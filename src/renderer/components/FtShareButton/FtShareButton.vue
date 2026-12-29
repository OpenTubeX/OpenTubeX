<template>
  <FtIconButton
    ref="iconButton"
    class="shareButton"
    :title="shareTitle"
    :theme="theme"
    :size="size"
    :icon="['fas', 'share-nodes']"
    :dropdown-modal-on-mobile="true"
    dropdown-position-x="left"
    dropdown-class="content-width"
    :dropdown-position-y="dropdownPositionY"
    :dropdown-portal="dropdownPortal"
    :force-dropdown="true"
  >
    <div class="linkMenu">
      <div
        v-if="isVideo && (!externalUrl || getTimestamp)"
        class="linkTimestamp"
      >
        <FtIcon
          class="linkTimestampIcon"
          :icon="['fas', 'clock']"
        />
        <FtToggleSwitch
          :label="t('Share.Include Timestamp')"
          compact
          trailing
          :default-value="includeTimestamp"
          @change="updateIncludeTimestamp"
        />
      </div>
      <div class="linkSections">
        <template
          v-for="(section, sectionIndex) in shareSections"
          :key="section.id"
        >
          <div
            v-if="sectionIndex > 0"
            class="linkSectionDivider"
          />
          <section
            class="linkSection"
            :aria-labelledby="section.id"
          >
            <div
              :id="section.id"
              class="linkSectionHeader"
            >
              <img
                v-if="section.kind === 'youtube'"
                class="youtubeLogo"
                src="~../../assets/img/yt_logo_mono_dark.png"
                alt="YouTube"
                width="794"
                height="178"
              >
              <template v-else-if="section.kind === 'invidious'">
                <span class="invidiousLogo" /> Invidious
              </template>
              <template v-else>
                {{ section.label }}
              </template>
            </div>
            <template
              v-for="action in section.actions"
              :key="action.label"
            >
              <div
                v-if="action.embedStart"
                class="linkActionDivider"
              />
              <button
                type="button"
                class="menuAction linkAction promptAction"
                @click="action.run"
              >
                <FtIcon
                  :icon="action.icon"
                />
                <span>{{ action.label }}</span>
              </button>
            </template>
          </section>
        </template>
      </div>
    </div>
  </FtIconButton>
</template>

<script setup>
import { computed, ref, useId, useTemplateRef } from 'vue'
import { copyToClipboard, openExternalLink } from '../../helpers/utils'
import { share as platformShare } from '../../platform/share'
import { appendTimestamp, getInvidiousVideoUrl, getYoutubeVideoShareUrl } from '../../helpers/share'
import { useI18n } from 'vue-i18n'

import { FtIcon } from '@opentubex/icons'

import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import store from '../../store/index'
import { usesInvidiousInstance } from '../../../apiBackends'
import { removeTrackingParameters } from '../../../trackingParameters'

const { t } = useI18n()
const canShare = platformShare.isSupported

const props = defineProps({
  shareTargetType: {
    /**
     * Allows to render the dropdown conditionally
     * 'Channel' will exclude embed links
     * 'Video' (default) keeps the original behaviour
     */
    type: String,
    default: 'Video'
  },
  id: {
    type: String,
    required: true
  },
  externalUrl: {
    type: String,
    default: ''
  },
  playlistId: {
    type: String,
    default: ''
  },
  getTimestamp: {
    type: Function,
    default: null
  },
  dropdownPositionY: {
    type: String,
    default: 'bottom'
  },
  dropdownPortal: {
    type: Boolean,
    default: false
  },
  size: {
    type: Number,
    default: 20
  },
  theme: {
    type: String,
    default: 'secondary'
  }
})

const sectionId = useId()
const includeTimestamp = ref(false)
const iconButton = useTemplateRef('iconButton')

const isChannel = computed(() => {
  return props.shareTargetType === 'Channel'
})

const isPlaylist = computed(() => {
  return props.shareTargetType === 'Playlist'
})

const isPost = computed(() => {
  return props.shareTargetType === 'Post'
})

const isVideo = computed(() => {
  return props.shareTargetType === 'Video'
})

const externalHostname = computed(() => URL.parse(props.externalUrl)?.hostname ?? '')

const shareTitle = computed(() => {
  if (isChannel.value) {
    return t('Share.Share Channel')
  }
  if (isPlaylist.value) {
    return t('Share.Share Playlist')
  }
  if (isPost.value) {
    return t('Share.Share Post')
  }
  return t('Share.Share Video')
})

const currentInvidiousInstanceUrl = computed(() => {
  return store.getters.getCurrentInvidiousInstanceUrl
})

const showInvidiousOptions = computed(() => {
  return usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback)
})

const selectedUserPlaylist = computed(() => {
  if (props.playlistId == null || props.playlistId === '') { return null }

  return store.getters.getPlaylist(props.playlistId)
})

const playlistSharable = computed(() => {
  // `playlistId` can be undefined
  // User playlist ID should not be shared
  return props.playlistId && props.playlistId.length !== 0 && selectedUserPlaylist.value == null
})

const invidiousURL = computed(() => {
  if (isChannel.value) {
    return `${currentInvidiousInstanceUrl.value}/channel/${props.id}`
  }
  if (isPlaylist.value) {
    return `${currentInvidiousInstanceUrl.value}/playlist?list=${props.id}`
  }
  if (isPost.value) {
    return `${currentInvidiousInstanceUrl.value}/post/${props.id}`
  }
  return getInvidiousVideoUrl(
    currentInvidiousInstanceUrl.value,
    props.id,
    playlistSharable.value ? props.playlistId : ''
  )
})

const invidiousEmbedURL = computed(() => {
  if (isPlaylist.value) {
    return `${currentInvidiousInstanceUrl.value}/embed/videoseries?list=${props.id}`
  }
  return `${currentInvidiousInstanceUrl.value}/embed/${props.id}`
})

const youtubeChannelUrl = computed(() => {
  return `https://www.youtube.com/channel/${props.id}`
})

const youtubePlaylistUrl = computed(() => {
  return `https://youtube.com/playlist?list=${props.id}`
})

const youtubeURL = computed(() => {
  if (isChannel.value) {
    return youtubeChannelUrl.value
  }
  if (isPlaylist.value) {
    return youtubePlaylistUrl.value
  }
  if (isPost.value) {
    return `https://www.youtube.com/post/${props.id}`
  }
  let videoUrl = `https://www.youtube.com/watch?v=${props.id}`
  if (playlistSharable.value) {
    // `index` seems can be ignored
    videoUrl += `&list=${props.playlistId}`
  }
  return videoUrl
})

const youtubeShareURL = computed(() => {
  if (isChannel.value) {
    return youtubeChannelUrl.value
  }
  if (isPlaylist.value) {
    return youtubePlaylistUrl.value
  }
  if (isPost.value) {
    return `https://www.youtube.com/post/${props.id}`
  }
  return getYoutubeVideoShareUrl(props.id, playlistSharable.value ? props.playlistId : '')
})

const youtubeEmbedURL = computed(() => {
  if (isPlaylist.value) {
    return `https://www.youtube-nocookie.com/embed/videoseries?list=${props.id}`
  }
  return `https://www.youtube-nocookie.com/embed/${props.id}`
})

/**
 * @param {string} url
 */
function shareLink(url) {
  const link = getFinalUrl(url)
  iconButton.value.hideDropdown()
  return platformShare.shareLink(link)
}

/**
 * @param {string} url
 * @param {string | null} message
 */
function copyLink(url, message) {
  copyToClipboard(getFinalUrl(url), { messageOnSuccess: includeTimestamp.value ? t('Share.Timestamp Link Copied') : message })
  iconButton.value.hideDropdown()
}

/**
 * @param {string} url
 */
function openLink(url) {
  openExternalLink(getFinalUrl(url))
  iconButton.value.hideDropdown()
}

/**
 * @param {{ url: string, shareUrl?: string, copied?: string | null, embed?: { url: string, copied: string } | null }} link
 */
function linkActions({ url, shareUrl = url, copied = null, embed = null }) {
  return [
    ...(canShare ? [{ icon: ['fas', 'share-nodes'], label: t('Share.Share Link'), run: () => shareLink(shareUrl) }] : []),
    { icon: ['fas', 'copy'], label: t('Share.Copy Link'), run: () => copyLink(shareUrl, copied) },
    { icon: ['fas', 'globe'], label: t('Share.Open Link'), run: () => openLink(url) },
    ...(embed
      ? [
          { icon: ['fas', 'copy'], label: t('Share.Copy Embed'), run: () => copyLink(embed.url, embed.copied), embedStart: true },
          { icon: ['fas', 'globe'], label: t('Share.Open Embed'), run: () => openLink(embed.url) }
        ]
      : [])
  ]
}

const shareSections = computed(() => {
  if (props.externalUrl) {
    return [{ id: `${sectionId}-external`, kind: 'external', label: externalHostname.value, actions: linkActions({ url: removeTrackingParameters(props.externalUrl) }) }]
  }
  const hasEmbed = isVideo.value || isPlaylist.value
  const sections = [{
    id: `${sectionId}-youtube`,
    kind: 'youtube',
    actions: linkActions({
      url: youtubeURL.value,
      shareUrl: youtubeShareURL.value,
      copied: t('Share.YouTube URL copied to clipboard'),
      embed: hasEmbed ? { url: youtubeEmbedURL.value, copied: t('Share.YouTube Embed URL copied to clipboard') } : null
    })
  }]
  if (showInvidiousOptions.value) {
    sections.push({
      id: `${sectionId}-invidious`,
      kind: 'invidious',
      actions: linkActions({
        url: invidiousURL.value,
        copied: t('Share.Invidious URL copied to clipboard'),
        embed: hasEmbed ? { url: invidiousEmbedURL.value, copied: t('Share.Invidious Embed URL copied to clipboard') } : null
      })
    })
  }
  return sections
})

if (isVideo.value && !props.externalUrl && !props.getTimestamp) {
  console.error('Error in props validation: A Video FtShareButton requires a valid get-timestamp function.')
}

function updateIncludeTimestamp() {
  includeTimestamp.value = !includeTimestamp.value
}

function getFinalUrl(url) {
  if (isChannel.value || isPlaylist.value || isPost.value) {
    return url
  }
  return includeTimestamp.value && props.getTimestamp ? appendTimestamp(url, Math.floor(props.getTimestamp())) : url
}
</script>
<style scoped src="../menuAction.css" />
<style scoped src="./FtShareButton.css" />
