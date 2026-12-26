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
          v-if="action in DOCK_ICONS"
          type="button"
          class="fullscreenAction"
          :class="[`${DOCKED_PANELS[action].className}Toggle`, { open: dockedPanels[action].shown }]"
          :aria-label="getDockLabel(action)"
          :title="getDockLabel(action)"
          :aria-expanded="String(dockedPanels[action].shown)"
          @click="toggleDock(action)"
        >
          <FtIcon :icon="DOCK_ICONS[action]" />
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
import { useI18n } from 'vue-i18n'
import { DOCKED_PANELS } from '../opentubex/dockedPanels'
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

const { t } = useI18n()

const DOCK_ICONS = {
  queue: ['fas', 'queue'],
  recommendations: ['fas', 'circle-play'],
  playlist: ['fas', 'list'],
  liveChat: ['fas', 'message'],
  comments: ['fas', 'comment'],
  sponsorBlock: ['fas', 'shield-halved'],
  transcript: ['fas', 'file-lines'],
}
// What the phone layout of Shorts opens instead of a dock
const PHONE_PANELS = { playlist: 'playlist', liveChat: 'chat', comments: 'comments' }

/** @param {string} panel */
function getDockLabel(panel) {
  const { shown } = dockedPanels[panel]
  if (panel === 'sponsorBlock') return shown ? t('Video.Player.SponsorBlock.CloseInfoPanel') : t('Video.Player.SponsorBlock.OpenInfoPanel')
  if (panel === 'transcript') return shown ? t('Video.Transcript.Hide') : t('Video.Transcript.Show')
  return DOCKED_PANELS[panel].title(t)
}

/** @param {string} panel */
function toggleDock(panel) {
  if (panel === 'sponsorBlock') toggleFullscreenSponsorBlock()
  else if (panel === 'transcript') toggleFullscreenTranscript()
  else if (props.shortsPhonePanels && panel in PHONE_PANELS) requestShortsPhonePanel(PHONE_PANELS[panel])
  else toggleDockedPanel(panel)
}
</script>

<style scoped src="./FullscreenActions.css" />
