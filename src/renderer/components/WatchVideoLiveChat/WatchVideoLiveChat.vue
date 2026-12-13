<template>
  <FtCard
    class="card relative"
    :class="{ hasError, fullscreenChat: fullscreenOverlay }"
  >
    <header
      v-if="fullscreenOverlay"
      class="liveChatDockHeader"
    >
      <h3>
        <FtIcon
          class="liveChatDockTitleIcon"
          :icon="['fas', 'message']"
        />
        {{ isReplay ? t('Video.Live Chat Replay') : t('Video.Live Chat') }}
      </h3>
      <div
        ref="liveChatActionsRef"
        class="liveChatDockActions"
        @keydown.esc="closeSettingsMenu"
      >
        <button
          type="button"
          class="liveChatDockAction"
          :class="{ active: settingsMenuOpen }"
          :aria-label="t('Video.Live Chat Settings')"
          :title="t('Video.Live Chat Settings')"
          :aria-expanded="String(settingsMenuOpen)"
          @click="settingsMenuOpen = !settingsMenuOpen"
        >
          <FtIcon :icon="['fas', 'sliders']" />
        </button>
        <a
          v-if="!isReplay"
          :href="`https://www.youtube.com/live_chat?is_popout=1&v=${props.videoId}`"
          :aria-label="t('Video.Popout Live Chat')"
          :title="t('Video.Popout Live Chat')"
          target="_blank"
          class="liveChatDockAction"
        >
          <FtIcon :icon="['fas', 'arrow-up-right-from-square']" />
        </a>
        <button
          type="button"
          class="liveChatDockAction"
          :aria-label="closeButtonTitle"
          :title="closeButtonTitle"
          @click="emit('close')"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
        <div
          v-if="settingsMenuOpen"
          class="liveChatSettingsMenu panelMenu"
        >
          <FtToggleSwitch
            :label="t('Video.Show Live Chat Timestamps')"
            :default-value="showLiveChatTimestamps"
            :compact="true"
            @change="updateShowLiveChatTimestamps"
          />
          <FtRadioButton
            v-if="canFilter"
            :disabled="offline"
            class="liveChatFilter"
            :title="t('Video.Chat Filter')"
            :labels="[t('Video.Top Chat'), t('Video.All Messages')]"
            :values="['TOP_CHAT', 'LIVE_CHAT']"
            :model-value="liveChatFilter"
            @update:model-value="updateLiveChatFilter"
          />
        </div>
      </div>
    </header>
    <Teleport
      v-else
      :to="phonePanelHeader || 'body'"
      :disabled="!phonePanelHeader"
    >
      <div
        class="titleContainer"
      >
        <h4 class="title">
          <FtIcon
            v-if="phonePanelHeader"
            class="phonePanelTitleIcon"
            :icon="['fas', 'message']"
            aria-hidden="true"
          />{{ isReplay ? t('Video.Live Chat Replay') : t('Video.Live Chat') }}
          <span
            v-if="!hideVideoViews && watchingCount !== null"
            class="watchingCount"
          >
            {{ t('Global.Counts.Watching Count', { count: formattedWatchingCount }, watchingCount) }}
          </span>
        </h4>
        <div
          ref="liveChatActionsRef"
          class="liveChatActions"
          @keydown.esc="closeSettingsMenu"
        >
          <button
            type="button"
            class="liveChatActionButton"
            :class="{ active: settingsMenuOpen }"
            :aria-label="t('Video.Live Chat Settings')"
            :title="t('Video.Live Chat Settings')"
            :aria-expanded="String(settingsMenuOpen)"
            @click="settingsMenuOpen = !settingsMenuOpen"
          >
            <FtIcon :icon="['fas', 'sliders']" />
          </button>
          <a
            v-if="!isReplay"
            :href="`https://www.youtube.com/live_chat?is_popout=1&v=${props.videoId}`"
            :aria-label="t('Video.Popout Live Chat')"
            :title="t('Video.Popout Live Chat')"
            target="_blank"
            class="liveChatActionButton"
          >
            <FtIcon :icon="['fas', 'arrow-up-right-from-square']" />
          </a>
          <button
            v-if="!phonePanelHeader"
            type="button"
            class="liveChatActionButton"
            :aria-label="closeButtonTitle"
            :title="closeButtonTitle"
            @click="emit('close')"
          >
            <FtIcon :icon="['fas', 'xmark']" />
          </button>
          <div
            v-if="settingsMenuOpen"
            class="liveChatSettingsMenu panelMenu"
          >
            <FtToggleSwitch
              :label="t('Video.Show Live Chat Timestamps')"
              :default-value="showLiveChatTimestamps"
              :compact="true"
              @change="updateShowLiveChatTimestamps"
            />
            <FtRadioButton
              v-if="canFilter"
              :disabled="offline"
              class="liveChatFilter"
              :title="t('Video.Chat Filter')"
              :labels="[t('Video.Top Chat'), t('Video.All Messages')]"
              :values="['TOP_CHAT', 'LIVE_CHAT']"
              :model-value="liveChatFilter"
              @update:model-value="updateLiveChatFilter"
            />
          </div>
        </div>
      </div>
    </Teleport>
    <LiveChatSkeleton
      v-if="isLoading"
      :style="{ blockSize: chatHeight }"
      data-tab-loading-indicator
    />
    <FtStatusMessage
      v-else-if="hasError"
      class="liveChatError"
      :tone="chatFailed ? 'error' : 'neutral'"
      :icon="chatFailed ? ['fas', 'circle-exclamation'] : ['fas', 'comment-exclamation']"
      :message="errorMessage"
    >
      <FtButton
        v-if="showEnableChat"
        :label="t('Video.Enable Live Chat')"
        :icon="['fas', 'message']"
        variant="filled"
        theme="primary"
        @click="enableLiveChat"
      />
    </FtStatusMessage>
    <FtStatusMessage
      v-else-if="comments.length === 0"
      class="liveChatMessage"
      tone="neutral"
      :icon="['fas', 'comment']"
      :message="isReplay
        ? t(&quot;Video['Live chat replay is enabled. Chat messages will appear here as the video plays.']&quot;)
        : t(&quot;Video['Live chat is enabled. Chat messages will appear here once sent.']&quot;)"
    />
    <div
      v-else
      class="relative"
    >
      <div
        v-if="superChatComments.length > 0"
        v-overlay-scrollbars
        class="superChatComments"
      >
        <div
          v-for="comment in superChatComments"
          :key="comment.id"
          :aria-label="t('Video.Show Super Chat Comment')"
          class="superChat"
          :class="comment.superChat.colorClass"
          role="button"
          tabindex="0"
          @click="showSuperChatComment(comment)"
          @keydown.enter.space.prevent="showSuperChatComment(comment)"
        >
          <FtRetryImage
            :fallback-icon="['fas', 'circle-user']"
            :src="comment.author.thumbnailUrl"
            class="channelThumbnail"
          />
          <p
            class="superChatContent"
          >
            <bdi
              class="donationAmount"
            >
              {{ comment.superChat.amount }}
            </bdi>
          </p>
        </div>
      </div>
      <div class="liveChatBody">
        <!-- Each Super Chat starts at its top -->
        <div
          v-if="showSuperChat"
          :key="superChat.id"
          ref="openedSuperChatRef"
          v-overlay-scrollbars
          class="openedSuperChat"
          :class="superChat.superChat.colorClass"
          role="button"
          tabindex="0"
          @click.self="hideSuperChat"
          @keydown.enter.space.self.prevent="hideSuperChat"
        >
          <div
            ref="openedSuperChatContentRef"
            class="superChatMessage"
          >
            <div
              class="upperSuperChatMessage"
            >
              <FtRetryImage
                :fallback-icon="['fas', 'circle-user']"
                :src="superChat.author.thumbnailUrl"
                class="channelThumbnail"
              />
              <div class="superChatAuthor">
                <span
                  v-if="showLiveChatTimestamps"
                  class="liveChatTimestamp"
                >
                  {{ superChat.timestampText }}
                </span>
                <RouterLink
                  class="channelName"
                  dir="auto"
                  :to="`/channel/${superChat.author.id}`"
                  :data-tab-title="superChat.author.name"
                >
                  {{ superChat.author.name }}
                </RouterLink>
                <FtVerifiedBadge
                  :verified="superChat.author.isVerified"
                  class="liveChatVerifiedBadge"
                />
              </div>
              <p
                class="donationAmount"
                dir="auto"
              >
                {{ superChat.superChat.amount }}
              </p>
            </div>
            <p
              v-safer-html="superChat.message"
              class="chatMessage"
              dir="auto"
            />
          </div>
        </div>
        <div
          ref="commentsRef"
          v-overlay-scrollbars
          class="liveChatComments"
          :class="{ atLiveEdge: !showScrollToBottom, liveChatFadeTop }"
          :style="{ blockSize: chatHeight }"
          tabindex="0"
          @pointerdown="handleLiveChatPointerDown"
          @scroll.passive="onScroll"
          @scrollend="onScrollEnd"
          @keydown="handleLiveChatScrollKeydown"
          @wheel.passive="stopScrollingToBottom"
        >
          <div
            class="liveChatCommentList"
          >
            <div
              v-for="comment in comments"
              :key="comment.id"
              v-memo="[comment.id, comment.deleted, revealedComments.has(comment.id), showLiveChatTimestamps]"
              class="comment"
              :class="[comment.superChat ? `superChatMessage ${comment.superChat.colorClass}` : '', { deleted: comment.deleted }]"
            >
              <template
                v-if="comment.superChat"
              >
                <div
                  class="upperSuperChatMessage"
                >
                  <FtRetryImage
                    :fallback-icon="['fas', 'circle-user']"
                    :src="comment.author.thumbnailUrl"
                    :shimmer="false"
                    loading="lazy"
                    class="channelThumbnail"
                  />
                  <div class="superChatAuthor">
                    <span
                      v-if="showLiveChatTimestamps"
                      class="liveChatTimestamp"
                    >
                      {{ comment.timestampText }}
                    </span>
                    <a
                      class="channelName"
                      dir="auto"
                      :href="`#/channel/${comment.author.id}`"
                      :data-tab-title="comment.author.name"
                    >
                      {{ comment.author.name }}
                    </a>
                    <FtVerifiedBadge
                      v-if="comment.author.isVerified"
                      :verified="true"
                      class="liveChatVerifiedBadge"
                    />
                  </div>
                  <p
                    class="donationAmount"
                    dir="auto"
                  >
                    {{ comment.superChat.amount }}
                  </p>
                </div>
                <button
                  v-if="comment.deleted && !revealedComments.has(comment.id)"
                  type="button"
                  class="chatDeletedToggle"
                  @click="revealComment(comment)"
                >
                  <span v-safer-html="comment.message" />
                  <span class="chatDeletedHint">{{ t('Video.Click to Reveal') }}</span>
                </button>
                <p
                  v-else-if="comment.message"
                  v-safer-html="comment.deleted ? comment.deletedMessage : comment.message"
                  class="chatMessage"
                  dir="auto"
                />
              </template>
              <template
                v-else
              >
                <FtRetryImage
                  :fallback-icon="['fas', 'circle-user']"
                  :src="comment.author.thumbnailUrl"
                  :shimmer="false"
                  loading="lazy"
                  class="channelThumbnail"
                />
                <p
                  class="chatContent"
                >
                  <span
                    v-if="showLiveChatTimestamps"
                    class="liveChatTimestamp"
                  >
                    {{ comment.timestampText }}
                  </span>
                  <a
                    class="channelName"
                    :class="{
                      member: comment.author.isMember,
                      moderator: comment.author.isModerator,
                      owner: comment.author.isOwner
                    }"
                    dir="auto"
                    :href="`#/channel/${comment.author.id}`"
                    :data-tab-title="comment.author.name"
                  >
                    {{ comment.author.name }}
                  </a>
                  <FtVerifiedBadge
                    v-if="comment.author.isVerified"
                    :verified="true"
                    class="liveChatVerifiedBadge"
                  />
                  <span
                    v-if="comment.badge?.url"
                    class="badge"
                  >
                    <FtRetryImage
                      :fallback-icon="['fas', 'user-check']"
                      :src="comment.badge.url"
                      :shimmer="false"
                      loading="lazy"
                      alt=""
                      :title="comment.badge.tooltip"
                      class="badgeImage"
                    />
                  </span>
                  <button
                    v-if="comment.deleted && !revealedComments.has(comment.id)"
                    type="button"
                    class="chatDeletedToggle"
                    @click="revealComment(comment)"
                  >
                    <span v-safer-html="comment.message" />
                    <span class="chatDeletedHint">{{ t('Video.Click to Reveal') }}</span>
                  </button>
                  <bdi
                    v-else
                    v-safer-html="comment.deleted ? comment.deletedMessage : comment.message"
                    class="chatMessage"
                  />
                </p>
              </template>
            </div>
          </div>
        </div>
      </div>
      <div
        v-if="showScrollToBottom"
        class="scrollToBottom"
        :aria-label="t('Video.Scroll to Bottom')"
        role="button"
        tabindex="0"
        @click="scrollToBottom()"
        @keydown.enter.space.prevent="scrollToBottom()"
      >
        <FtIcon
          class="icon"
          :icon="['fas', 'arrow-down']"
        />
      </div>
    </div>
  </FtCard>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import Autolinker from 'autolinker'
import { inject, computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { YTNodes } from 'youtubei.js'

import FtCard from '../ft-card/ft-card.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import FtRadioButton from '../FtRadioButton/FtRadioButton.vue'
import LiveChatSkeleton from '../LiveChatSkeleton/LiveChatSkeleton.vue'
import { vSaferHtml } from '../../directives/vSaferHtml.js'

import store from '../../store/index'

import { formatNumber, showInvidiousFallbackToast } from '../../helpers/utils'
import { formatTime } from '../../helpers/dateFormat'
import { getRandomColorClass } from '../../helpers/colors'
import { getLocalVideoInfo, parseLocalTextRuns } from '../../helpers/api/local'
import { isRecoverableNetworkError } from '../../helpers/networkRecovery'
import { clampOverlayScrollTop, restoreOverlayScrollTop, scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { listenForOutsidePress } from '../../helpers/outsidePress'
import {
  createCoalescingPoller,
  parseReplayOffsetMs,
  shouldPrefetchReplay,
  takeDueReplayComments
} from './liveChatReplay.js'
import { isRendered } from '../../helpers/rendered'
import { getLiveChatRemoval, removesLiveChatComment } from './liveChatRemoval.js'
import { isAppHidden } from '../../helpers/appVisibility'
import { tabPresentedKey } from '../../tabs/TabContext'

const autolinker = new Autolinker()
const router = useRouter()
const isTabPresented = inject(tabPresentedKey, null)

const phonePanelHeader = inject('phonePanelHeader', null)
const props = defineProps({
  offline: {
    type: Boolean,
    default: false
  },
  fullscreenOverlay: {
    type: Boolean,
    default: false
  },
  /** @type {import('vue').PropType<import('youtubei.js').YT.LiveChat | null>} */
  liveChat: {
    type: Object,
    default: null
  },
  videoId: {
    type: String,
    required: true
  },
  channelId: {
    type: String,
    required: true
  },
  seekRequest: {
    type: Object,
    default: null
  },
  currentTime: {
    type: [Number, Function],
    default: 0
  }
})

const emit = defineEmits(['close', 'loaded'])

const { locale, t } = useI18n()
const timeFormat = computed(() => store.getters.getTimeFormat)

/** @type {import('youtubei.js').YT.LiveChat|null} */
let liveChatInstance = null
let hasEnded = false
let isUnmounted = false
let stayAtBottom = true
let isScrollingToBottom = false
/** Incremented by user scroll input so pending live-edge jumps can yield to it. */
let userScrollGeneration = 0
/** @type {number | null} */
let liveEdgeScrollFrame = null
/**
 * @typedef {object} ReadbackTrimRestore
 * @property {HTMLElement} viewport
 * @property {HTMLElement} contentElement
 * @property {number} previousScrollTop
 * @property {HTMLElement|null} anchorElement
 * @property {number} anchorOffset
 */
/** @type {ReadbackTrimRestore|null} */
let pendingReadbackTrimRestore = null
/** @type {any[]} */
let pendingLiveComments = []
/** @type {number | null} */
let liveCommentFrame = null
/** @type {ReturnType<typeof setTimeout> | null} */
let liveCommentTimer = null
let lastLiveFlushAt = 0
/** @type {number | null} */
let startLiveChatFrame = null
/** @type {ReturnType<typeof setTimeout> | null} */
let finishLoadingTimer = null
let skeletonShownAt = 0

/** Coalesce busy chat bursts into ~8 DOM updates/sec while keeping quiet chats next-frame instant. */
const LIVE_CHAT_BATCH_INTERVAL_MS = 120
/** Pace offscreen read-back updates more gently while the user reads older messages. */
const LIVE_CHAT_READBACK_BATCH_INTERVAL_MS = 500
/** Avoid replacing a fast-loading skeleton before it can be perceived. */
const MINIMUM_SKELETON_DURATION_MS = 1000
/** Coalesce the repeated viewport resizes produced by stacked dock transitions. */
const VIEWPORT_RESIZE_SETTLE_MS = 50
/** Keep the live edge light while retaining a larger, bounded read-back window. */
const MAX_LIVE_CHAT_COMMENTS = 150
const MAX_LIVE_CHAT_READBACK_COMMENTS = 500

/**
 * Replay messages, and their removals, that were fetched but that the player hasn't reached yet.
 * @type {{ offsetMs: number, comment?: any, removal?: import('./liveChatRemoval.js').LiveChatRemoval }[]}
 */
let pendingReplayComments = []
/** @type {number|null} */
let pendingReplaySeekSeconds = null

/**
 * The player position the replay has been fetched up to. Unlike the pending
 * messages this doesn't shrink as messages are shown, so stretches of the stream
 * without any chat activity don't look like an empty buffer.
 */
let replayFetchedUntilMs = 0

/**
 * Tops the replay buffer back up once it no longer reaches far enough ahead of the player.
 */
const requestMoreReplayComments = createCoalescingPoller(async () => {
  const currentTime = typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime
  if (liveChatInstance === null || !shouldPrefetchReplay(replayFetchedUntilMs, currentTime)) {
    return
  }

  await liveChatInstance.pollNext()
})

const isLoading = ref(true)
const isReplay = ref(Boolean(props.liveChat?.is_replay))
const closeButtonTitle = computed(() => isReplay.value
  ? t('Video.Close Live Chat Replay')
  : t('Video.Close Live Chat'))
const canFilter = ref(false)
const hasError = ref(false)
const showEnableChat = ref(false)
/** Whether loading the chat failed, rather than it being unavailable */
const chatFailed = ref(false)
const errorMessage = ref('')
const showSuperChat = ref(false)
const showScrollToBottom = ref(false)
// Fade the top edge only once messages have scrolled under it.
const liveChatFadeTop = ref(false)
const settingsMenuOpen = ref(false)

/**
 * Escape closes an open settings menu without also closing the sheet or
 * leaving fullscreen. Otherwise it keeps its usual meaning.
 * @param {KeyboardEvent} event
 */
function closeSettingsMenu(event) {
  if (!settingsMenuOpen.value) return
  event.stopPropagation()
  event.preventDefault()
  settingsMenuOpen.value = false
}
const liveChatActionsRef = useTemplateRef('liveChatActionsRef')
useScrollClamp(useTemplateRef('openedSuperChatRef'), useTemplateRef('openedSuperChatContentRef'))
const comments = shallowReactive([])
const superChatComments = shallowReactive([])
/** Expiry timers of the shown Super Chats, cleared with them. */
const superChatTimers = new Set()

function clearSuperChatTimers() {
  for (const timer of superChatTimers) clearTimeout(timer)
  superChatTimers.clear()
}
const superChat = ref({
  id: '',
  author: {
    id: '',
    name: '',
    thumbnailUrl: ''
  },
  message: '',
  superChat: {
    amount: '',
    colorClass: ''
  }
})

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)
/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

const chatHeight = computed(() => superChatComments.length > 0 ? '390px' : '445px')

const scrollingBehaviour = computed(() => {
  return store.getters.getDisableSmoothScrolling ? 'auto' : 'smooth'
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoViews = computed(() => store.getters.getHideVideoViews)
const showLiveChatTimestamps = computed(() => store.getters.getShowLiveChatTimestamps)

/** @type {import('vue').ComputedRef<'TOP_CHAT' | 'LIVE_CHAT'>} */
const liveChatFilter = computed(() => store.getters.getLiveChatFilter)

/** @type {import('vue').Ref<number | null>} */
const watchingCount = ref(null)

const formattedWatchingCount = computed(() => {
  return watchingCount.value !== null ? formatNumber(watchingCount.value) : '0'
})

onBeforeUnmount(() => {
  emit('loaded', false)
  isUnmounted = true
  pendingReadbackTrimRestore = null
  clearPendingLiveComments()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (liveEdgeScrollFrame !== null) {
    cancelAnimationFrame(liveEdgeScrollFrame)
    liveEdgeScrollFrame = null
  }
  stopOutsidePress?.()
  if (startLiveChatFrame !== null) {
    cancelAnimationFrame(startLiveChatFrame)
    startLiveChatFrame = null
  }
  if (finishLoadingTimer !== null) {
    clearTimeout(finishLoadingTimer)
    finishLoadingTimer = null
  }
  clearSuperChatTimers()
  handleEnd()
})

onMounted(() => {
  // Fullscreen docks stop pointer events from bubbling into the player. Capture
  // the event first so clicking another dock can still dismiss this menu.
  stopOutsidePress = listenForOutsidePress(handleChatSettingsClickOutside, true)
  document.addEventListener('visibilitychange', handleVisibilityChange)

  // Setup can finish after a cached continuation has already returned. Starting
  // on the next frame guarantees the loading skeleton is painted before chat
  // polling begins, so it covers the real request instead of flashing afterward.
  skeletonShownAt = performance.now()
  startLiveChatFrame = requestAnimationFrame(() => {
    startLiveChatFrame = null
    initializeLiveChat()
  })
})

function initializeLiveChat() {
  if (!process.env.SUPPORTS_LOCAL_API) {
    hasError.value = true
    errorMessage.value = t('Video["Live Chat is currently not supported in this build."]')
    isLoading.value = false
    return
  }

  switch (backendPreference.value) {
    case 'local':
      if (props.liveChat) {
        // Vue proxies the chat stored in Watch data; its private-field methods need the raw instance.
        liveChatInstance = toRaw(props.liveChat)
        startLiveChatLocal()
      } else {
        showLiveChatUnavailable()
      }
      break
    case 'invidious':
    case 'yattee':
      if (backendFallback.value) {
        showInvidiousFallbackToast(backendPreference.value)
        getLiveChatLocal()
      } else {
        hasError.value = true
        errorMessage.value = backendPreference.value === 'yattee'
          ? t('Video["Live Chat is currently not supported with the Yattee server. A direct connection to YouTube is required."]')
          : t('Video["Live Chat is currently not supported with the Invidious API. A direct connection to YouTube is required."]')
        showEnableChat.value = true
        isLoading.value = false
      }
      break
  }
}

function enableLiveChat() {
  if (backendPreference.value !== 'local') showInvidiousFallbackToast(backendPreference.value)
  hasError.value = false
  chatFailed.value = false
  showEnableChat.value = false
  isLoading.value = true
  skeletonShownAt = performance.now()
  getLiveChatLocal()
}

async function getLiveChatLocal() {
  let videoInfo
  try {
    videoInfo = await getLocalVideoInfo(props.videoId)
  } catch (error) {
    if (!isUnmounted) {
      console.error(error)
      errorMessage.value = `[${error.name}] ${error.message}`
      chatFailed.value = true
      hasError.value = true
      isLoading.value = false
    }
    return
  }

  // The component tears down while this request is pending when the video
  // changes or the chat closes; starting a chat now would poll forever.
  if (isUnmounted) {
    return
  }

  if (videoInfo.livechat) {
    liveChatInstance = videoInfo.getLiveChat()

    startLiveChatLocal()
  } else {
    showLiveChatUnavailable()
  }
}

function showLiveChatUnavailable() {
  hasError.value = true
  errorMessage.value = t('Video["Live Chat is unavailable for this stream. It may have been disabled by the uploader."]')
  isLoading.value = false
  showEnableChat.value = false
}

function startLiveChatLocal() {
  isReplay.value = liveChatInstance.is_replay

  // Replays emit `start` again after every seek, so this can't be a `once` listener.
  liveChatInstance.on('start', handleStart)
  liveChatInstance.on('chat-update', handleChatUpdate)
  liveChatInstance.on('metadata-update', handleMetadataUpdate)
  liveChatInstance.on('error', handleError)
  liveChatInstance.once('end', handleEnd)

  // Videos opened at a saved watch progress start midway through the replay.
  const startSeconds = pendingReplaySeekSeconds ?? (typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime)
  pendingReplaySeekSeconds = null
  if (isReplay.value && startSeconds > 0) {
    liveChatInstance.seekTo(startSeconds * 1000)
  }

  // A component remount (notably Vue HMR in development) can receive the same
  // chat instance after it has already advanced beyond its initial continuation.
  // Restarting that instance resumes polling, but it cannot emit `start` again
  // until a replay seek. Rehydrate from youtubei.js' cached initial payload so
  // loading and the chat filter UI do not wait forever.
  if (liveChatInstance.initial_info) {
    handleStart(liveChatInstance.initial_info)
  }

  liveChatInstance.start()
}

const commentsRef = useTemplateRef('commentsRef')

watch(() => props.fullscreenOverlay, () => {
  // Entering and leaving the dock both change the viewport height, so the
  // previous end offset no longer marks the live edge.
  if (stayAtBottom) {
    scrollToLiveAfterLayout()
  }
})

// Switching back from a background tab or restoring a retained player keeps the
// same box size under content-visibility:hidden, so ResizeObserver does not fire.
if (isTabPresented !== null) {
  watch(isTabPresented, presented => {
    if (presented && pendingLiveComments.length > 0) {
      scheduleLiveCommentFlush(true)
    }
  }, { flush: 'post' })
}

/**
 * Keep the live edge glued across dock open/close animations and height shares.
 * Content changes are synchronized immediately, while viewport changes settle
 * first so a dock transition does not force scrollbar layout on every frame.
 * A stale scrollTop past the content end would otherwise leave an empty view
 * until the user scrolls up (same failure mode as the comments dock).
 */
watch(commentsRef, (element, _previous, onCleanup) => {
  // A new viewport starts at the top without a scroll event.
  liveChatFadeTop.value = false
  if (element == null) {
    return
  }

  const contentElement = element.querySelector('.liveChatCommentList')
  let viewportResizeTimer = null
  const syncScrollPosition = () => {
    if (stayAtBottom) {
      if (liveEdgeScrollFrame !== null) {
        cancelAnimationFrame(liveEdgeScrollFrame)
        liveEdgeScrollFrame = null
      }
      scrollOverlayToEnd(element, contentElement)
    } else {
      clampOverlayScrollTop(element, contentElement)
    }
  }
  const viewportResizeObserver = new ResizeObserver(() => {
    if (pendingLiveComments.length > 0 && isRendered(element) && !isAppHidden()) {
      scheduleLiveCommentFlush()
    }
    if (viewportResizeTimer !== null) {
      clearTimeout(viewportResizeTimer)
    }
    viewportResizeTimer = setTimeout(() => {
      viewportResizeTimer = null
      syncScrollPosition()
    }, VIEWPORT_RESIZE_SETTLE_MS)
  })
  const contentResizeObserver = new ResizeObserver(syncScrollPosition)

  element.addEventListener('click', handleChannelLinkClick)
  viewportResizeObserver.observe(element)
  if (contentElement !== null) {
    contentResizeObserver.observe(contentElement)
  }
  onCleanup(() => {
    element.removeEventListener('click', handleChannelLinkClick)
    viewportResizeObserver.disconnect()
    contentResizeObserver.disconnect()
    if (viewportResizeTimer !== null) {
      clearTimeout(viewportResizeTimer)
    }
  })
}, { flush: 'post' })

/**
 * The viewport settles its size after Vue renders. Waiting through the
 * following frame ensures both sidebar creation and dock teleporting have
 * their final height before the chat is anchored to the live edge.
 */
function scrollToLiveAfterLayout() {
  const generation = userScrollGeneration
  nextTick(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        // Scrolling during these frames must not be snapped back to the live edge.
        if (generation === userScrollGeneration) {
          scrollToBottom('instant')
        }
      })
    })
  })
}

/**
 * @param {import ('youtubei.js/dist/src/parser/continuations').LiveChatContinuation} initialData
 */
function handleStart(initialData) {
  emit('loaded', true)
  const viewSelector = initialData.header?.view_selector ?? liveChatInstance?.initial_info?.header?.view_selector
  canFilter.value = (viewSelector?.sub_menu_items?.length ?? 0) > 1

  // A chat always starts on YouTube's default view, so switch away from it before
  // showing anything if the other one is the view that is wanted.
  if (!props.offline && canFilter.value && liveChatInstance.filter !== liveChatFilter.value) {
    applyChatFilter()
    return
  }

  const initialLiveComments = []
  for (const action of initialData.actions) {
    handleChatAction(action, undefined, initialLiveComments)
  }
  if (initialLiveComments.length > 0) {
    deliverComments(initialLiveComments)
  }

  finishLoading()

  if (isReplay.value) {
    releaseReplayComments()
    requestMoreReplayComments()
  }
}

function finishLoading() {
  const remainingDuration = MINIMUM_SKELETON_DURATION_MS - (performance.now() - skeletonShownAt)

  if (finishLoadingTimer !== null) {
    clearTimeout(finishLoadingTimer)
    finishLoadingTimer = null
  }

  if (remainingDuration <= 0) {
    isLoading.value = false
    scrollToLiveAfterLayout()
    return
  }

  finishLoadingTimer = setTimeout(() => {
    finishLoadingTimer = null
    isLoading.value = false
    scrollToLiveAfterLayout()
  }, remainingDuration)
}

/**
 * @param {import('youtubei.js/dist/src/parser/youtube/LiveChat').ChatAction} action
 */
function handleChatUpdate(action) {
  if (!hasEnded) {
    handleChatAction(action)
  }
}

/**
 * @param {import('youtubei.js/dist/src/parser/youtube/LiveChat').ChatAction} action
 * @param {number} [offsetMs] the player position this action belongs to, for replays
 * @param {any[]} [batch] optional array to collect initial live comments into one update
 */
function handleChatAction(action, offsetMs, batch) {
  if (action.is(YTNodes.ReplayChatItemAction)) {
    const actionOffsetMs = parseReplayOffsetMs(action.video_offset_time_msec)

    replayFetchedUntilMs = Math.max(replayFetchedUntilMs, actionOffsetMs)

    for (const replayedAction of action.actions) {
      handleChatAction(replayedAction, actionOffsetMs, batch)
    }

    return
  }

  // Most actions add messages, so they are checked first.
  if (!action.is(YTNodes.AddChatItemAction)) {
    const removal = getLiveChatRemoval(action)
    // Replays remove messages when the player reaches the removal, like they add them.
    if (removal !== null && offsetMs !== undefined) pendingReplayComments.push({ offsetMs, removal })
    else if (removal !== null) removeComments(removal, batch)
    return
  }

  let comment = null

  if (action.item.is(YTNodes.LiveChatTextMessage)) {
    comment = parseLiveChatComment(action.item)
  } else if (action.item.is(YTNodes.LiveChatPaidMessage)) {
    comment = parseLiveChatSuperChat(action.item)
  }

  if (comment === null) {
    return
  }

  if (offsetMs === undefined) {
    if (batch !== undefined) {
      batch.push(comment)
    } else {
      queueLiveComment(comment)
    }
  } else {
    pendingReplayComments.push({ offsetMs, comment })
  }
}

/**
 * Like on YouTube, the messages moderators remove disappear, and those YouTube
 * marks as deleted say so in place of what they said, which shows when clicked.
 * @param {import('./liveChatRemoval.js').LiveChatRemoval} removal
 * @param {any[]} [batch] the initial messages that are not shown yet
 */
function removeComments(removal, batch) {
  const deletedMessage = removal.deletedMessage ? parseLiveChatMessage(removal.deletedMessage) : null
  const update = comment => {
    if (!removesLiveChatComment(removal, comment)) return comment
    if (deletedMessage === null) return null
    return comment.deleted ? comment : { ...comment, message: deletedMessage, deletedMessage: comment.message, deleted: true }
  }
  for (const list of batch === undefined ? [comments] : [comments, batch]) {
    for (let index = list.length - 1; index >= 0; index--) {
      const next = update(list[index])
      if (next === list[index]) continue
      if (next === null) list.splice(index, 1)
      else list[index] = next
    }
  }
  // Replays apply removals once the player reaches them, which leaves the
  // replay messages that are still to come.
  pendingLiveComments = pendingLiveComments.flatMap(comment => update(comment) ?? [])
  // A removed Super Chat leaves the ticker too.
  for (const comment of superChatComments.filter(comment => removesLiveChatComment(removal, comment))) {
    removeFromSuperChat(comment)
  }
}

/** The deleted messages clicked to show what they said */
const revealedComments = shallowRef(new Set())

/**
 * @param {any} comment
 */
function revealComment(comment) {
  revealedComments.value = new Set(revealedComments.value).add(comment.id)
}

/**
 * Drops everything on screen, which is what switching to a different part of the
 * video or to a different view of the chat leaves behind.
 */
function clearChat() {
  pendingReadbackTrimRestore = null
  clearPendingLiveComments()
  comments.splice(0, comments.length)
  superChatComments.splice(0, superChatComments.length)
  clearSuperChatTimers()
  showSuperChat.value = false
  pendingReplayComments = []
  replayFetchedUntilMs = 0
}

/**
 * Moves the chat onto the currently selected view, keeping a replay at the
 * position the player is at.
 */
function applyChatFilter() {
  if (props.offline) return
  if (liveChatInstance === null || !canFilter.value || liveChatInstance.filter === liveChatFilter.value) {
    return
  }

  clearChat()
  liveChatInstance.setFilter(liveChatFilter.value)

  if (isReplay.value) {
    const currentTime = typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime
    liveChatInstance.seekTo(currentTime * 1000)
    requestMoreReplayComments()
  }
}

watch([liveChatFilter, () => props.offline], applyChatFilter)

/**
 * Shows every buffered replay message that the player has reached by now.
 */
function releaseReplayComments() {
  const currentTime = typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime
  const due = takeDueReplayComments(pendingReplayComments, currentTime)
  // Removals apply in order, to the messages shown before them.
  let batch = []
  for (const entry of due) {
    if (!entry.removal) {
      batch.push(entry.comment)
      continue
    }
    deliverComments(batch)
    batch = []
    removeComments(entry.removal)
  }
  deliverComments(batch)
}

watch([() => typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime, () => props.seekRequest, () => props.offline], ([currentTime, seekRequest], [, previousSeekRequest]) => {
  const seeked = seekRequest !== null && seekRequest !== previousSeekRequest
  if (liveChatInstance === null) {
    // Metadata loading can finish after a paused seek. Keep its precision, but
    // use the latest playback position if playback has since moved on.
    if (seeked) {
      pendingReplaySeekSeconds = seekRequest.seconds
    } else if (pendingReplaySeekSeconds !== null && currentTime !== Math.floor(pendingReplaySeekSeconds)) {
      pendingReplaySeekSeconds = null
    }
    return
  }
  if (!isReplay.value) {
    return
  }

  if (props.offline) {
    if (seeked) {
      pendingReplaySeekSeconds = seekRequest.seconds
    } else if (pendingReplaySeekSeconds !== null && currentTime !== Math.floor(pendingReplaySeekSeconds)) {
      pendingReplaySeekSeconds = currentTime
    }
    if (pendingReplaySeekSeconds !== null) return
  }

  if (seeked || pendingReplaySeekSeconds !== null) {
    // Only an actual player seek invalidates chat. Delayed time updates can span
    // many seconds on a busy or backgrounded renderer during ordinary playback.
    clearChat()
    liveChatInstance.seekTo((seeked ? seekRequest.seconds : pendingReplaySeekSeconds) * 1000)
    pendingReplaySeekSeconds = null
  } else {
    releaseReplayComments()
  }

  requestMoreReplayComments()
})

/**
 * @param {import('youtubei.js/dist/src/parser/youtube/LiveChat').LiveMetadata} metadata
 */
function handleMetadataUpdate(metadata) {
  if (metadata.views && !isNaN(metadata.views.original_view_count)) {
    watchingCount.value = metadata.views.original_view_count
  }
}

function handleEnd() {
  hasEnded = true

  if (liveChatInstance) {
    liveChatInstance.stop()
    liveChatInstance.off('start', handleStart)
    liveChatInstance.off('chat-update', handleChatUpdate)
    liveChatInstance.off('metadata-update', handleMetadataUpdate)
    liveChatInstance.off('error', handleError)
    liveChatInstance.off('end', handleEnd)
    liveChatInstance = null
  }
}

/**
 * @param {Error} error
 */
function handleError(error) {
  // Chat polling retries body-read failures, which happen after fetch recovery returns.
  if (isRecoverableNetworkError(error)) return
  handleEnd()

  console.error(error)
  errorMessage.value = `[${error.name}] ${error.message}`
  chatFailed.value = true
  hasError.value = true
  isLoading.value = false
}

/**
 * Live chat marks verified authors with a `VERIFIED` icon badge instead of a badge style.
 * @param {import('youtubei.js').Misc.Author} author
 */
function isLiveChatAuthorVerified(author) {
  return author.badges?.some(badge => badge.is(YTNodes.LiveChatAuthorBadge) && badge.icon_type === 'VERIFIED') ?? false
}

/**
 * @param {import('youtubei.js').YTNodes.LiveChatTextMessage} comment
 */
function parseLiveChatComment(comment) {
  /** @type {import('youtubei.js').YTNodes.LiveChatAuthorBadge | undefined} */
  const badge = comment.author.badges.find(badge => badge.is(YTNodes.LiveChatAuthorBadge) && badge.custom_thumbnail)

  const parsedComment = {
    id: comment.id,
    timestampText: formatLiveChatTimestamp(comment),
    message: parseLiveChatMessage(comment.message),
    author: {
      id: comment.author.id,
      name: comment.author.name,
      thumbnailUrl: comment.author.thumbnails.at(-1).url,
      isOwner: comment.author.id === props.channelId,
      isModerator: comment.author.is_moderator,
      isVerified: isLiveChatAuthorVerified(comment.author),
      isMember: !!badge
    }
  }

  if (badge) {
    parsedComment.badge = {
      url: badge.custom_thumbnail.at(-1)?.url,
      tooltip: badge.tooltip ?? ''
    }
  }

  return parsedComment
}

/**
 * @param {import('youtubei.js').YTNodes.LiveChatPaidMessage} superChat
 */
function parseLiveChatSuperChat(superChat) {
  const parsedComment = {
    id: superChat.id,
    timestampText: formatLiveChatTimestamp(superChat),
    message: parseLiveChatMessage(superChat.message),
    author: {
      id: superChat.author.id,
      name: superChat.author.name,
      thumbnailUrl: superChat.author.thumbnails[0].url,
      isVerified: isLiveChatAuthorVerified(superChat.author)
    },
    superChat: {
      amount: superChat.purchase_amount,
      colorClass: getRandomColorClass()
    }
  }

  return parsedComment
}

function parseLiveChatMessage(message) {
  const runs = message.runs ?? [{ text: message.text ?? '' }]
  const html = parseLocalTextRuns(runs, 20)
  // Endpoint runs can produce URLs even when their label has no punctuation;
  // skip Autolinker only when no run has an endpoint or linkable characters.
  const mightHaveLink = runs.some(run =>
    run.endpoint != null ||
    (!run.emoji && typeof run.text === 'string' && /[.@:]|\d{3}\D*\d{3}/.test(run.text))
  )
  return mightHaveLink ? autolinker.link(html) : html
}

function clearPendingLiveComments() {
  pendingLiveComments = []
  if (liveCommentFrame !== null) {
    cancelAnimationFrame(liveCommentFrame)
    liveCommentFrame = null
  }
  if (liveCommentTimer !== null) {
    clearTimeout(liveCommentTimer)
    liveCommentTimer = null
  }
}

function isChatHidden() {
  return commentsRef.value !== null && (!isRendered(commentsRef.value) || isAppHidden())
}

function handleVisibilityChange() {
  if (!isAppHidden() && pendingLiveComments.length > 0) {
    scheduleLiveCommentFlush()
  }
}

function scheduleLiveCommentFlush(immediate = false) {
  if (isUnmounted || pendingLiveComments.length === 0 || isChatHidden()) {
    return
  }
  if (immediate && liveCommentTimer !== null) {
    clearTimeout(liveCommentTimer)
    liveCommentTimer = null
  }
  if (liveCommentFrame !== null || liveCommentTimer !== null) {
    return
  }

  const interval = stayAtBottom ? LIVE_CHAT_BATCH_INTERVAL_MS : LIVE_CHAT_READBACK_BATCH_INTERVAL_MS
  const remaining = immediate ? 0 : interval - (performance.now() - lastLiveFlushAt)
  if (remaining <= 0) {
    liveCommentFrame = requestAnimationFrame(flushPendingLiveComments)
  } else {
    liveCommentTimer = setTimeout(() => {
      liveCommentTimer = null
      if (!isUnmounted && liveCommentFrame === null && pendingLiveComments.length > 0 && !isChatHidden()) {
        liveCommentFrame = requestAnimationFrame(flushPendingLiveComments)
      }
    }, remaining)
  }
}

function flushPendingLiveComments() {
  liveCommentFrame = null
  if (isUnmounted || pendingLiveComments.length === 0 || isChatHidden()) {
    return
  }

  lastLiveFlushAt = performance.now()
  const batch = pendingLiveComments
  pendingLiveComments = []
  deliverComments(batch, { recordSuperChats: false })
}

/**
 * Adds a Super Chat to the top ticker immediately so its presence and expiry
 * track real time instead of ordinary message batching or background-tab pauses.
 * @param {any} comment
 */
function recordSuperChat(comment) {
  if (!comment.superChat) {
    return
  }

  superChatComments.unshift(comment)

  const timer = setTimeout(() => {
    superChatTimers.delete(timer)
    removeFromSuperChat(comment)
  }, 120000)
  superChatTimers.add(timer)
}

/**
 * Coalesces bursts of live messages into paced batches so busy streams do not
 * force a full DOM update and layout on every incoming message.
 * @param {any} comment
 */
function queueLiveComment(comment) {
  recordSuperChat(comment)
  pendingLiveComments.push(comment)
  const cap = stayAtBottom ? MAX_LIVE_CHAT_COMMENTS : MAX_LIVE_CHAT_READBACK_COMMENTS
  if (pendingLiveComments.length > 2 * cap) {
    pendingLiveComments = pendingLiveComments.slice(-cap)
  }
  scheduleLiveCommentFlush()
}

/**
 * Adds parsed messages to the chat in a single reactive update.
 * @param {any[]} batch
 * @param {{ recordSuperChats?: boolean }} [options]
 */
function deliverComments(batch, { recordSuperChats = true } = {}) {
  if (batch.length === 0) {
    return
  }

  if (recordSuperChats) {
    for (const comment of batch) {
      recordSuperChat(comment)
    }
  }

  pushComments(batch)
}

/**
 * @param {any[]} batch
 */
function pushComments(batch) {
  const shouldStayAtBottom = stayAtBottom
  comments.push(...batch)

  // Trim before re-anchoring so the anchored scrollTop cannot point past
  // messages that were just removed from the top.
  const commentLimit = shouldStayAtBottom
    ? MAX_LIVE_CHAT_COMMENTS
    : MAX_LIVE_CHAT_READBACK_COMMENTS
  if (comments.length > commentLimit) {
    trimLiveChatComments(commentLimit, !shouldStayAtBottom)
  }

  if (!isLoading.value && shouldStayAtBottom) {
    scheduleLiveEdgeScroll()
  }
}

/**
 * Bounds chat memory even when the user reads older messages. When trimming a
 * read-back viewport, retain the first surviving DOM node as a scroll anchor so
 * removing its predecessors does not make the visible conversation jump.
 * @param {number} limit
 * @param {boolean} preserveScrollAnchor
 */
function trimLiveChatComments(limit, preserveScrollAnchor) {
  const removeCount = comments.length - limit
  const viewport = commentsRef.value
  /** @type {HTMLElement|null} */
  const contentElement = viewport?.querySelector('.liveChatCommentList') ?? null

  const needsRestore = preserveScrollAnchor && viewport && contentElement
    ? captureReadbackTrimRestore(viewport, contentElement, removeCount)
    : false

  comments.splice(0, removeCount)

  if (needsRestore) {
    nextTick(applyReadbackTrimRestore)
  }
}

/**
 * Records the first surviving message's position before Vue removes trimmed
 * nodes. Returns true when the caller should schedule `applyReadbackTrimRestore`
 * after mutating `comments`.
 * @param {HTMLElement} viewport
 * @param {HTMLElement} contentElement
 * @param {number} removeCount
 * @returns {boolean}
 */
function captureReadbackTrimRestore(viewport, contentElement, removeCount) {
  let restore = pendingReadbackTrimRestore

  if (restore == null || restore.viewport !== viewport) {
    const anchorElement = /** @type {HTMLElement|null} */ (contentElement.children[removeCount] ?? null)
    restore = {
      viewport,
      contentElement,
      previousScrollTop: viewport.scrollTop,
      anchorElement,
      anchorOffset: anchorElement?.offsetTop ?? 0
    }
    pendingReadbackTrimRestore = restore
    return true
  }

  const currentIndex = restore.anchorElement
    ? Array.prototype.indexOf.call(contentElement.children, restore.anchorElement)
    : -1
  const nextAnchor = /** @type {HTMLElement|null} */ (
    currentIndex >= 0 ? contentElement.children[currentIndex + removeCount] ?? null : null
  )
  restore.previousScrollTop = viewport.scrollTop
  restore.anchorElement = nextAnchor
  restore.anchorOffset = nextAnchor?.offsetTop ?? 0
  return false
}

function applyReadbackTrimRestore() {
  const restore = pendingReadbackTrimRestore
  pendingReadbackTrimRestore = null
  if (restore == null || isUnmounted || commentsRef.value !== restore.viewport) {
    return
  }

  const nextScrollTop = restore.anchorElement == null || !restore.anchorElement.isConnected
    ? restore.previousScrollTop
    : restore.previousScrollTop + restore.anchorElement.offsetTop - restore.anchorOffset
  restoreOverlayScrollTop(restore.viewport, Math.max(0, nextScrollTop), restore.contentElement)
}

/**
 * Delegated click handler for plain channel anchors so the message list avoids
 * mounting hundreds of RouterLink component instances.
 * @param {MouseEvent} event
 */
function handleChannelLinkClick(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) {
    return
  }
  const link = event.target instanceof Element ? event.target.closest('a.channelName[href^="#/channel/"]') : null
  if (link === null) {
    return
  }
  event.preventDefault()
  router.push({
    path: link.getAttribute('href').slice(1),
    state: link.dataset.tabTitle ? { tabTitle: link.dataset.tabTitle } : undefined
  })
}

/**
 * @param {any} comment
 */
function removeFromSuperChat(comment) {
  const index = superChatComments.indexOf(comment)

  // Seeking a replay clears the ticker while the removal timeouts are still pending.
  if (index !== -1) {
    superChatComments.splice(index, 1)
  }

  // The ticker chip is gone; don't leave its expanded card floating over chat.
  if (showSuperChat.value && superChat.value.id === comment.id) {
    showSuperChat.value = false
  }
}

/**
 * @param {any} comment
 */
function showSuperChatComment(comment) {
  if (superChat.value.id === comment.id && showSuperChat.value) {
    showSuperChat.value = false
  } else {
    superChat.value = comment
    showSuperChat.value = true
  }
}

function formatLiveChatTimestamp(comment) {
  if (comment.timestamp_text) {
    return comment.timestamp_text
  }

  if (Number.isFinite(comment.timestamp)) {
    return formatTime(comment.timestamp, locale.value, timeFormat.value, { timeStyle: 'short' })
  }

  return ''
}

let stopOutsidePress = null
function handleChatSettingsClickOutside(event) {
  if (settingsMenuOpen.value && !liveChatActionsRef.value?.contains(event.target)) {
    settingsMenuOpen.value = false
  }
}

function updateShowLiveChatTimestamps(value) {
  store.dispatch('updateShowLiveChatTimestamps', value)
}

function updateLiveChatFilter(value) {
  if (props.offline) return
  store.dispatch('updateLiveChatFilter', value)
}

function onScroll() {
  const liveChatComments = commentsRef.value
  if (liveChatComments === null || liveChatComments.clientHeight === 0) {
    return
  }

  liveChatFadeTop.value = liveChatComments.scrollTop > 1
  const isAtBottom = liveChatComments.scrollHeight - liveChatComments.scrollTop - liveChatComments.clientHeight <= 1

  if (isAtBottom) {
    const returningToLiveEdge = !stayAtBottom
    stayAtBottom = true
    isScrollingToBottom = false
    showScrollToBottom.value = false
    if (returningToLiveEdge && pendingLiveComments.length > 0) {
      scheduleLiveCommentFlush(true)
    }
  } else if (!isScrollingToBottom) {
    // Scroll events are also emitted while a replay seek replaces the list and
    // while dock animations reflow it. Only explicit user input should cancel
    // live-edge following; stopScrollingToBottom handles wheel, pointer, and
    // keyboard input before the resulting scroll event arrives.
    showScrollToBottom.value = !stayAtBottom && liveChatComments.scrollHeight > liveChatComments.clientHeight
  }
}

function onScrollEnd() {
  isScrollingToBottom = false
  onScroll()
}

function stopScrollingToBottom() {
  isScrollingToBottom = false
  stayAtBottom = false
  userScrollGeneration++
}

/**
 * Clicking links or selecting text in chat must not disable auto-follow. Pointer
 * input only expresses scroll intent when it pans the viewport or uses its
 * scrollbar; wheel and keyboard scrolling have their own handlers.
 * @param {PointerEvent} event
 */
function handleLiveChatPointerDown(event) {
  const clickedScrollbar = event.target instanceof Element && event.target.closest('.os-scrollbar-vertical') !== null
  if (event.button === 1 || clickedScrollbar) {
    stopScrollingToBottom()
    return
  }

  if (event.pointerType !== 'touch') {
    return
  }

  const element = event.currentTarget
  const pointerId = event.pointerId
  const startX = event.clientX
  const startY = event.clientY

  const finish = (finishEvent) => {
    if (finishEvent.pointerId !== pointerId) {
      return
    }

    element.removeEventListener('pointermove', handlePointerMove)
    element.removeEventListener('pointerup', finish)
    element.removeEventListener('pointercancel', finish)
  }

  const handlePointerMove = (moveEvent) => {
    if (moveEvent.pointerId !== pointerId || Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) {
      return
    }

    stopScrollingToBottom()
    finish(moveEvent)
  }

  element.addEventListener('pointermove', handlePointerMove, { passive: true })
  element.addEventListener('pointerup', finish, { passive: true })
  element.addEventListener('pointercancel', finish, { passive: true })
}

/**
 * Keyboard scrolling does not emit pointer or wheel events. Cancel the
 * auto-follow hold before the browser moves the viewport so it is not snapped
 * back to the live edge on a busy chat.
 * @param {KeyboardEvent} event
 */
function handleLiveChatScrollKeydown(event) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
    stopScrollingToBottom()
  }
}

function hideSuperChat() {
  showSuperChat.value = false
}

/**
 * Replay batches and live flushes coalesce into one scroll correction per frame,
 * after Vue renders the batch.
 */
function scheduleLiveEdgeScroll() {
  if (liveEdgeScrollFrame !== null || !stayAtBottom) {
    return
  }

  liveEdgeScrollFrame = requestAnimationFrame(() => {
    liveEdgeScrollFrame = null
    // Wheel/keyboard input or unmounting may have happened since scheduling.
    // A background tab keeps its layout without rendering it, and measuring
    // it would lay out the hidden tab. The comments report their new size
    // once it shows again, which scrolls them to the live edge.
    if (stayAtBottom && !isUnmounted && (commentsRef.value == null || isRendered(commentsRef.value))) {
      scrollToBottom('instant')
    }
  })
}

/**
 * @param {ScrollBehavior | 'instant'} [behavior]
 */
function scrollToBottom(behavior = scrollingBehaviour.value) {
  const liveChatComments = commentsRef.value
  if (!liveChatComments) {
    return
  }

  const returningToLiveEdge = !stayAtBottom
  stayAtBottom = true
  showScrollToBottom.value = false
  if (returningToLiveEdge && pendingLiveComments.length > 0) {
    scheduleLiveCommentFlush(true)
  }

  const contentElement = liveChatComments.querySelector('.liveChatCommentList')

  if (behavior === 'instant' || behavior === 'auto') {
    isScrollingToBottom = false
    // Jump straight to the rendered comments end and update the scrollbar once.
    scrollOverlayToEnd(liveChatComments, contentElement)
    return
  }

  isScrollingToBottom = true
  liveChatComments.scrollTo({
    top: liveChatComments.scrollHeight,
    behavior
  })
}

</script>

<style scoped src="./WatchVideoLiveChat.css" />
