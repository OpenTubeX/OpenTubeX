<template>
  <FtCard
    ref="chatCard"
    class="card relative"
    :class="{ hasError, fullscreenChat: fullscreenOverlay, sidebarLiveChat: !fullscreenOverlay }"
    :style="{
      '--panel-resize-size': chatSize ? `${chatSize}px` : null,
      '--sidebar-panel-max-block-size': chatSize ? `${chatSize}px` : null
    }"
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
          <FtToggleSwitch
            v-if="translationEnabled"
            :label="t('Video.Translate Chat Automatically')"
            :default-value="autoTranslateChat"
            :compact="true"
            @change="store.dispatch('updateAutoTranslateLiveChat', $event)"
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
            <FtToggleSwitch
              v-if="translationEnabled"
              :label="t('Video.Translate Chat Automatically')"
              :default-value="autoTranslateChat"
              :compact="true"
              @change="store.dispatch('updateAutoTranslateLiveChat', $event)"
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
          tabindex="0"
          @pointerdown="handleLiveChatPointerDown"
          @scroll.passive="onScroll"
          @keydown="handleLiveChatScrollKeydown"
          @wheel.passive="handleLiveChatWheel"
        >
          <div
            ref="commentListRef"
            class="liveChatCommentList"
            @pointerover="activateRow"
            @focusin="activateRow"
            @pointerleave="leaveRows"
            @focusout="blurRows"
          >
            <div
              v-for="comment in comments"
              :key="comment.id"
              v-memo="[comment.id, comment.deleted, revealedComments.has(comment.id), showLiveChatTimestamps, translationEnabled, chatTranslations.get(comment.id)]"
              class="comment"
              :class="[comment.superChat ? `superChatMessage ${comment.superChat.colorClass}` : '', { deleted: comment.deleted }]"
              :data-message-id="comment.id"
              :data-translatable="translationEnabled && !comment.deleted && comment.translatable ? '' : null"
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
                <p
                  v-if="chatTranslations.get(comment.id)?.status === 'loading' && (!comment.deleted || revealedComments.has(comment.id))"
                  class="chatTranslation superChatTranslation"
                  role="status"
                >
                  {{ t('Video.Translating Chat Message') }}
                </p>
                <p
                  v-else-if="chatTranslations.get(comment.id)?.status === 'shown' && (!comment.deleted || revealedComments.has(comment.id))"
                  class="chatTranslation superChatTranslation"
                  dir="auto"
                >
                  <FtIcon
                    class="chatTranslationIcon"
                    :icon="['fas', 'language']"
                    aria-hidden="true"
                  />{{ chatTranslations.get(comment.id).text }}
                </p>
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
                <p
                  v-if="chatTranslations.get(comment.id)?.status === 'loading' && (!comment.deleted || revealedComments.has(comment.id))"
                  class="chatTranslation"
                  role="status"
                >
                  {{ t('Video.Translating Chat Message') }}
                </p>
                <p
                  v-else-if="chatTranslations.get(comment.id)?.status === 'shown' && (!comment.deleted || revealedComments.has(comment.id))"
                  class="chatTranslation"
                  dir="auto"
                >
                  <FtIcon
                    class="chatTranslationIcon"
                    :icon="['fas', 'language']"
                    aria-hidden="true"
                  />{{ chatTranslations.get(comment.id).text }}
                </p>
              </template>
            </div>
            <Teleport
              v-if="activeRow && translationEnabled && offersTranslation(activeRow.dataset.messageId)"
              :to="activeRow"
            >
              <button
                type="button"
                class="chatTranslateButton"
                :class="{ active: activeTranslation?.status === 'shown' }"
                :disabled="activeTranslation?.status === 'loading'"
                :aria-label="activeTranslateLabel"
                :title="activeTranslateLabel"
                @click="translateActiveRow"
              >
                <FtIcon
                  :icon="['fas', 'language']"
                  aria-hidden="true"
                />
              </button>
            </Teleport>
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
    <FtPanelResizeHandle
      v-model="chatSize"
      :target="chatCard?.$el"
      :scroller="commentsRef"
      :min="240"
      :disabled="fullscreenOverlay || hasError"
    />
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
import FtPanelResizeHandle from '../FtPanelResizeHandle/FtPanelResizeHandle.vue'
import { vSaferHtml } from '../../directives/vSaferHtml.js'

import store from '../../store/index'

import { formatNumber, showInvidiousFallbackToast } from '../../helpers/utils'
import { formatTime } from '../../helpers/dateFormat'
import { mightContainAutolink } from '../../helpers/descriptionLinks'
import { getRandomColorClass } from '../../helpers/colors'
import { getLocalVideoInfo, parseLocalTextRuns } from '../../helpers/api/local'
import { isRecoverableNetworkError } from '../../helpers/networkRecovery'
import { scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { usePanelSize } from '../../composables/usePanelSize'
import { MAX_LIVE_CHAT_ROWS, useLiveChatList } from '../../composables/useLiveChatList'
import { MAX_AUTOMATIC_CANDIDATES, useChatTranslation } from '../../composables/useChatTranslation'
import { likelyTextLanguageKey } from '../../helpers/comment-translations'
import { useActiveChatRow } from '../../composables/useActiveChatRow'
import { tabPresentedKey } from '../../tabs/TabContext'
import { listenForOutsidePress } from '../../helpers/outsidePress'
import {
  createCoalescingPoller,
  parseReplayOffsetMs,
  shouldPrefetchReplay,
  takeDueReplayComments
} from './liveChatReplay.js'
import { getLiveChatRemoval, removesLiveChatComment } from './liveChatRemoval.js'

const autolinker = new Autolinker()
const router = useRouter()

const phonePanelHeader = inject('phonePanelHeader', null)
const isTabPresented = inject(tabPresentedKey, null)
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
/** Incremented by user scroll input so pending live-edge jumps can yield to it. */
let userScrollGeneration = 0
/** @type {number | null} */
let startLiveChatFrame = null
/** @type {ReturnType<typeof setTimeout> | null} */
let finishLoadingTimer = null
let skeletonShownAt = 0

/** Avoid replacing a fast-loading skeleton before it can be perceived. */
const MINIMUM_SKELETON_DURATION_MS = 1000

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
const {
  enabled: translationEnabled,
  automatic: autoTranslateChat,
  translations: chatTranslations,
  toggleTranslation,
  translateAutomatically,
  checkOffer,
  offersTranslation,
} = useChatTranslation(() => isTabPresented?.value !== false, inject(likelyTextLanguageKey, null))

/** @param {any[]} batch */
function translateNewComments(batch) {
  for (const comment of batch.slice(-MAX_AUTOMATIC_CANDIDATES)) {
    if (comment.translatable && !comment.deleted) translateAutomatically(comment.id, comment.translationText)
  }
}

// Turning automatic translation on translates the newest messages already shown.
watch(autoTranslateChat, (automatic) => {
  if (automatic) translateNewComments(comments)
})

const { activeRow, activateRow, leaveRows, blurRows } = useActiveChatRow()
const activeTranslation = computed(() => activeRow.value ? chatTranslations.get(activeRow.value.dataset.messageId) : undefined)
const activeTranslateLabel = computed(() => {
  const status = activeTranslation.value?.status
  if (status === 'loading') return t('Video.Translating Chat Message')
  return status === 'shown' ? t('Video.Show Original Chat Message') : t('Video.Translate Chat Message')
})

function getActiveComment() {
  const id = activeRow.value?.dataset.messageId
  return id === undefined ? undefined : comments.find(comment => comment.id === id)
}

// The button shows once detection finds the message in another language.
watch([activeRow, translationEnabled], () => {
  const comment = getActiveComment()
  if (comment) checkOffer(comment.id, comment.translationText)
})

function translateActiveRow() {
  const comment = getActiveComment()
  if (comment) toggleTranslation(comment.id, comment.translationText)
}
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

const chatCard = useTemplateRef('chatCard')
/** The chat's height from its resize handle */
const chatSize = usePanelSize('opentubex-live-chat-panel-height')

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
const commentListRef = useTemplateRef('commentListRef')

const liveChatList = useLiveChatList({
  scroller: commentsRef,
  content: commentListRef,
  deliver: pushComments,
  trimToLiveEdge: () => {
    if (comments.length > MAX_LIVE_CHAT_ROWS) comments.splice(0, comments.length - MAX_LIVE_CHAT_ROWS)
  },
  onUserScroll: () => { userScrollGeneration++ }
})
const {
  showScrollToBottom,
  handleWheel: handleLiveChatWheel,
  handlePointerDown: handleLiveChatPointerDown,
  handleScrollKeydown: handleLiveChatScrollKeydown
} = liveChatList

watch(() => props.fullscreenOverlay, () => {
  // Entering and leaving the dock both change the viewport height, so the
  // previous end offset no longer marks the live edge.
  if (liveChatList.stayAtEnd) {
    scrollToLiveAfterLayout()
  }
})

watch(commentsRef, (element, _previous, onCleanup) => {
  // A new viewport starts at the top without a scroll event.
  liveChatFadeTop.value = false
  if (element == null) {
    return
  }

  element.addEventListener('click', handleChannelLinkClick)
  onCleanup(() => element.removeEventListener('click', handleChannelLinkClick))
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
  liveChatList.pending = liveChatList.pending.flatMap(comment => update(comment) ?? [])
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
  liveChatList.clear()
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

  const translationText = getLiveChatTranslationText(comment.message)
  const parsedComment = {
    id: comment.id,
    timestampText: formatLiveChatTimestamp(comment),
    message: parseLiveChatMessage(comment.message),
    translationText,
    translatable: /\p{L}/u.test(translationText),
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
  const translationText = getLiveChatTranslationText(superChat.message)
  const parsedComment = {
    id: superChat.id,
    timestampText: formatLiveChatTimestamp(superChat),
    message: parseLiveChatMessage(superChat.message),
    translationText,
    translatable: /\p{L}/u.test(translationText),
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

/**
 * The words of a message, without its emoji, to translate.
 * @param {{ runs?: { text?: string, emoji?: unknown }[], text?: string }} message
 */
function getLiveChatTranslationText(message) {
  if (!message.runs) return message.text ?? ''
  return message.runs.map(run => run.emoji ? ' ' : run.text ?? '').join('').replaceAll(/\s+/g, ' ').trim()
}

function parseLiveChatMessage(message) {
  const runs = message.runs ?? [{ text: message.text ?? '' }]
  const html = parseLocalTextRuns(runs, 20)
  // Endpoint runs can produce URLs even when their label has no punctuation;
  // skip Autolinker only when no run has an endpoint or linkable characters.
  const mightHaveLink = runs.some(run =>
    run.endpoint != null ||
    (!run.emoji && typeof run.text === 'string' && mightContainAutolink(run.text))
  )
  return mightHaveLink ? autolinker.link(html) : html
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
  liveChatList.queue(comment)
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
 * Adds messages and bounds chat memory even when the user reads older messages.
 * @param {any[]} batch
 */
function pushComments(batch) {
  const stayAtEnd = liveChatList.stayAtEnd
  comments.push(...batch)
  if (autoTranslateChat.value) translateNewComments(batch)

  // Trim before re-anchoring so the anchored scrollTop cannot point past
  // messages that were just removed from the top.
  const removeCount = comments.length - liveChatList.limit
  if (removeCount > 0) {
    liveChatList.keepScrollAnchor(removeCount, () => comments.splice(0, removeCount))
  }

  // Replay batches and live flushes coalesce into one scroll correction per
  // frame, after Vue renders the batch.
  if (!isLoading.value && stayAtEnd) {
    liveChatList.scheduleScrollSync()
  }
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
  if (liveChatComments !== null && liveChatComments.clientHeight !== 0) {
    liveChatFadeTop.value = liveChatComments.scrollTop > 1
  }
  liveChatList.handleScroll()
}

function hideSuperChat() {
  showSuperChat.value = false
}

/**
 * @param {ScrollBehavior | 'instant'} [behavior]
 */
function scrollToBottom(behavior = scrollingBehaviour.value) {
  const liveChatComments = commentsRef.value
  if (!liveChatComments) {
    return
  }

  liveChatList.returnToLiveEdge()

  if (behavior === 'instant' || behavior === 'auto') {
    // Jump straight to the rendered comments end and update the scrollbar once.
    scrollOverlayToEnd(liveChatComments, commentListRef.value)
    return
  }

  liveChatComments.scrollTo({
    top: liveChatComments.scrollHeight,
    behavior
  })
}

</script>

<style scoped src="./WatchVideoLiveChat.css" />
