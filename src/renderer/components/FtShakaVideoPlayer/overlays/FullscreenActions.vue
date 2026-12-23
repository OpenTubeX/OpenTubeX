<!-- The buttons beside the video in full screen and full window, such as sharing and saving to a playlist. -->
<template>
  <div
    v-if="visibleFullscreenActions.length > 0"
    ref="fullscreenActionsElement"
    v-overlay-scrollbars
    class="fullscreenActions shaka-no-propagation shaka-show-controls-on-mouse-over"
    @click.stop
    @dblclick.stop
    @pointerdown.stop
    @focusin="actionDockFocused = true"
    @focusout="actionDockFocused = $event.currentTarget.contains($event.relatedTarget)"
  >
    <div
      ref="fullscreenActionsContent"
      class="fullscreenActionsContent"
    >
      <template
        v-for="action in visibleFullscreenActions"
        :key="action"
      >
        <button
          v-if="action === 'queue'"
          type="button"
          class="fullscreenAction fullscreenQueueToggle"
          :class="{ open: dockedPanels.queue.shown }"
          :aria-label="$t('Video.Queue')"
          :title="$t('Video.Queue')"
          :aria-expanded="String(dockedPanels.queue.shown)"
          @click="toggleDockedPanel('queue')"
        >
          <FtIcon :icon="['fas', 'queue']" />
        </button>
        <button
          v-else-if="action === 'recommendations'"
          type="button"
          class="fullscreenAction fullscreenRecommendationsToggle"
          :class="{ open: dockedPanels.recommendations.shown }"
          :aria-label="$t('Settings.Fullscreen Actions.Recommended Videos')"
          :title="$t('Settings.Fullscreen Actions.Recommended Videos')"
          :aria-expanded="String(dockedPanels.recommendations.shown)"
          @click="toggleDockedPanel('recommendations')"
        >
          <FtIcon :icon="['fas', 'circle-play']" />
        </button>
        <button
          v-else-if="action === 'download'"
          type="button"
          class="fullscreenAction fullscreenDownloadAction"
          :aria-label="$t('Downloads.Download')"
          :title="$t('Downloads.Download')"
          @click="openDownload"
        >
          <FtIcon :icon="['fas', 'download']" />
        </button>
        <button
          v-else-if="action === 'playlist'"
          type="button"
          class="fullscreenAction fullscreenPlaylistToggle"
          :class="{ open: dockedPanels.playlist.shown }"
          :aria-label="$t('Playlist.Playlist')"
          :title="$t('Playlist.Playlist')"
          :aria-expanded="String(dockedPanels.playlist.shown)"
          @click="shortsPhonePanels ? requestShortsPhonePanel('playlist') : toggleDockedPanel('playlist')"
        >
          <FtIcon :icon="['fas', 'list']" />
        </button>
        <button
          v-else-if="action === 'liveChat'"
          type="button"
          class="fullscreenAction fullscreenLiveChatToggle"
          :class="{ open: dockedPanels.liveChat.shown }"
          :aria-label="$t('Video.Live Chat')"
          :title="$t('Video.Live Chat')"
          :aria-expanded="String(dockedPanels.liveChat.shown)"
          @click="shortsPhonePanels ? requestShortsPhonePanel('chat') : toggleDockedPanel('liveChat')"
        >
          <FtIcon :icon="['fas', 'message']" />
        </button>
        <button
          v-else-if="action === 'comments'"
          type="button"
          class="fullscreenAction fullscreenCommentsToggle"
          :class="{ open: dockedPanels.comments.shown }"
          :aria-label="$t('Comments.Comments')"
          :title="$t('Comments.Comments')"
          :aria-expanded="String(dockedPanels.comments.shown)"
          @click="shortsPhonePanels ? requestShortsPhonePanel('comments') : toggleDockedPanel('comments')"
        >
          <FtIcon :icon="['fas', 'comment']" />
        </button>
        <button
          v-else-if="action === 'sponsorBlock'"
          type="button"
          class="fullscreenAction fullscreenSponsorBlockToggle"
          :class="{ open: dockedPanels.sponsorBlock.shown }"
          :aria-label="dockedPanels.sponsorBlock.shown
            ? $t('Video.Player.SponsorBlock.CloseInfoPanel')
            : $t('Video.Player.SponsorBlock.OpenInfoPanel')"
          :title="dockedPanels.sponsorBlock.shown
            ? $t('Video.Player.SponsorBlock.CloseInfoPanel')
            : $t('Video.Player.SponsorBlock.OpenInfoPanel')"
          :aria-expanded="String(dockedPanels.sponsorBlock.shown)"
          @click="toggleFullscreenSponsorBlock"
        >
          <FtIcon :icon="['fas', 'shield-halved']" />
        </button>
        <button
          v-else-if="action === 'transcript'"
          type="button"
          class="fullscreenAction fullscreenTranscriptToggle"
          :class="{ open: dockedPanels.transcript.shown }"
          :aria-label="dockedPanels.transcript.shown
            ? $t('Video.Transcript.Hide')
            : $t('Video.Transcript.Show')"
          :title="dockedPanels.transcript.shown
            ? $t('Video.Transcript.Hide')
            : $t('Video.Transcript.Show')"
          :aria-expanded="String(dockedPanels.transcript.shown)"
          @click="toggleFullscreenTranscript"
        >
          <FtIcon :icon="['fas', 'file-lines']" />
        </button>
        <FtShareButton
          v-else-if="action === 'share'"
          :id="videoId"
          :external-url="externalUrl"
          class="fullscreenShareAction"
          :playlist-id="playlistId"
          :get-timestamp="externalUrl && isLive ? null : getShareTimestamp"
          dropdown-position-y="top"
        />
        <FtIconButton
          v-else-if="action === 'addToPlaylist'"
          class="fullscreenPlaylistAction"
          :class="{ open: isInAnyPlaylist }"
          :title="$t('User Playlists.Add to Playlist')"
          :icon="isInAnyPlaylist ? ['fac', 'playlist-check'] : ['fac', 'playlist-add']"
          force-dropdown
          dropdown-modal-on-mobile
          mobile-sheet
          dropdown-position-x="left"
          dropdown-position-y="top"
        >
          <FtAddToPlaylistDropdown
            :video-data="playlistVideoData"
            :below-player="false"
          />
        </FtIconButton>
        <button
          v-else-if="action === 'quickBookmark'"
          type="button"
          class="fullscreenAction fullscreenQuickBookmarkAction"
          :class="{ open: quickBookmarked }"
          :aria-label="quickBookmarkTitle"
          :title="quickBookmarkTitle"
          @click="toggleQuickBookmark"
        >
          <FtIcon :icon="quickBookmarkIcon" />
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
import FtShareButton from '../../FtShareButton/FtShareButton.vue'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtAddToPlaylistDropdown from '../../FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useFullscreenActions').FullscreenActions>} */
  fullscreenActions: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useFullscreenPanels').FullscreenPanels>} */
  fullscreenPanels: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/usePlayerInterface').PlayerInterface>} */
  playerInterface: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useShortsControls').ShortsControls>} */
  shortsControls: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useSponsorBlockSegments').SponsorBlockSegments>} */
  sponsorBlock: { type: Object, required: true },
  shortsPhonePanels: {
    type: Boolean,
    default: false
  },
  videoId: {
    type: String,
    default: ''
  },
  externalUrl: {
    type: String,
    default: ''
  },
  playlistId: {
    type: String,
    default: ''
  },
  isLive: {
    type: Boolean,
    default: false
  },
  playlistVideoData: {
    type: Object,
    default: null
  },
  quickBookmarked: {
    type: Boolean,
    default: false
  },
  quickBookmarkTitle: {
    type: String,
    default: ''
  },
  quickBookmarkIcon: {
    type: [Array, Object],
    default: () => ['far', 'bookmark']
  },
})

const { visibleFullscreenActions, openDownload, getShareTimestamp, isInAnyPlaylist, toggleQuickBookmark } = props.fullscreenActions

const {
  dockedPanels,
  toggleDockedPanel,
  toggleFullscreenTranscript,
  fullscreenActionsElement,
  fullscreenActionsContent,
} = props.fullscreenPanels

const { actionDockFocused } = props.playerInterface

const { requestShortsPhonePanel } = props.shortsControls

const { toggleFullscreenSponsorBlock } = props.sponsorBlock
</script>

<style scoped src="./FullscreenActions.css" />
