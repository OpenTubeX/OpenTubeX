<template>
  <FtCard
    class="card relative twitchChat"
    :class="{ fullscreenChat: fullscreenOverlay }"
  >
    <header
      v-if="fullscreenOverlay"
      class="liveChatDockHeader"
    >
      <h3>
        <FtIcon
          class="liveChatDockTitleIcon"
          :icon="['fas', 'message']"
          aria-hidden="true"
        />
        {{ title }}
      </h3>
      <div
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
        <button
          type="button"
          class="liveChatDockAction"
          :aria-label="closeTitle"
          :title="closeTitle"
          @click="emit('close')"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
        <div
          v-if="settingsMenuOpen"
          class="liveChatSettingsMenu"
        >
          <FtToggleSwitch
            :label="t('Video.Show Live Chat Timestamps')"
            :default-value="showLiveChatTimestamps"
            :compact="true"
            @change="store.dispatch('updateShowLiveChatTimestamps', $event)"
          />
          <FtToggleSwitch
            :label="t('Video.Show Chat Badges')"
            :default-value="showBadges"
            :compact="true"
            @change="store.dispatch('updateShowTwitchChatBadges', $event)"
          />
          <div class="chatEmoteSettings">
            <FtToggleSwitch
              v-for="option in emoteSettings"
              :key="option.setting"
              :label="option.label"
              :default-value="store.getters[option.getter]"
              :compact="true"
              @change="store.dispatch(option.updater, $event)"
            />
          </div>
        </div>
      </div>
    </header>
    <div class="twitchChatInner relative">
      <!-- A phone sheet shows the header in its own title bar, like the watch page's chat. -->
      <Teleport
        v-if="!fullscreenOverlay"
        :to="phonePanelHeader || 'body'"
        :disabled="!phonePanelHeader"
      >
        <header class="titleContainer">
          <h4 class="title">
            <FtIcon
              v-if="phonePanelHeader"
              class="phonePanelTitleIcon"
              :icon="['fas', 'message']"
              aria-hidden="true"
            />{{ title }}
          </h4>
          <div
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
            <button
              v-if="!phonePanelHeader"
              type="button"
              class="liveChatActionButton"
              :aria-label="closeTitle"
              :title="closeTitle"
              @click="emit('close')"
            >
              <FtIcon :icon="['fas', 'xmark']" />
            </button>
            <div
              v-if="settingsMenuOpen"
              class="liveChatSettingsMenu"
            >
              <FtToggleSwitch
                :label="t('Video.Show Live Chat Timestamps')"
                :default-value="showLiveChatTimestamps"
                :compact="true"
                @change="store.dispatch('updateShowLiveChatTimestamps', $event)"
              />
              <FtToggleSwitch
                :label="t('Video.Show Chat Badges')"
                :default-value="showBadges"
                :compact="true"
                @change="store.dispatch('updateShowTwitchChatBadges', $event)"
              />
              <div class="chatEmoteSettings">
                <FtToggleSwitch
                  v-for="option in emoteSettings"
                  :key="option.setting"
                  :label="option.label"
                  :default-value="store.getters[option.getter]"
                  :compact="true"
                  @change="store.dispatch(option.updater, $event)"
                />
              </div>
            </div>
          </div>
        </header>
      </Teleport>
      <TwitchRewards
        v-if="rewardsOpen && account && (channelRewards || rewardsError)"
        ref="rewardsPanel"
        :rewards="channelRewards"
        :load-error="rewardsError"
        :account="account"
        :owned-emotes="ownedEmoteIds"
        :owned-emotes-failed="twitchEmotesFailed"
        :dark-theme="darkTheme"
        @close="closeRewards"
        @reload="loadRewards"
        @redeemed="handleRedeemed"
      />
      <!-- Hidden rather than removed while the rewards show, so the messages keep their scroll position -->
      <FtStatusMessage
        v-if="errorMessage"
        v-show="!rewardsOpen"
        class="liveChatError"
        role="alert"
        tone="neutral"
        :icon="['fas', 'comment-exclamation']"
        :message="errorMessage"
      />
      <FtStatusMessage
        v-else-if="visibleMessages.length === 0"
        v-show="!rewardsOpen"
        class="liveChatMessage"
        tone="neutral"
        :icon="['fas', 'comment']"
        :message="props.target.type === 'replay'
          ? t(&quot;Video['Live chat replay is enabled. Chat messages will appear here as the video plays.']&quot;)
          : t(&quot;Video['Live chat is enabled. Chat messages will appear here once sent.']&quot;)"
      />
      <div
        v-else
        v-show="!rewardsOpen"
        class="liveChatBody"
      >
        <div
          ref="scrollport"
          v-overlay-scrollbars
          class="liveChatComments"
          :class="{ atLiveEdge: !showScrollToBottom }"
          tabindex="0"
          @scroll.passive="handleScroll"
          @wheel.passive="handleWheel"
          @pointerdown="handlePointerDown"
          @keydown="handleScrollKeydown"
        >
          <div class="liveChatCommentList">
            <div
              v-for="item in renderedMessages"
              :key="item.message.id"
              v-memo="[item]"
              class="comment"
            >
              <p class="chatContent">
                <span
                  v-if="item.timestamp"
                  class="liveChatTimestamp"
                >{{ item.timestamp }}</span>
                <img
                  v-for="badge in item.badges"
                  :key="badge.src"
                  class="chatBadge"
                  :src="badge.src"
                  :srcset="badge.srcset"
                  :alt="badge.title"
                  :title="badge.title"
                  referrerpolicy="no-referrer"
                  decoding="async"
                >
                <span
                  class="channelName"
                  :style="item.nameStyle"
                  dir="auto"
                >{{ item.message.name }}</span>
                <bdi
                  v-if="item.parts === null"
                  class="chatMessage"
                >{{ item.message.text }}</bdi>
                <bdi
                  v-else
                  class="chatMessage"
                ><template
                  v-for="(part, index) in item.parts"
                  :key="index"
                ><span
                  v-if="part.type === 'emote'"
                  class="chatEmote"
                  :title="part.title"
                ><img
                  v-for="(emote, layer) in part.layers"
                  :key="layer"
                  class="chatEmoteImage"
                  :src="emote.src"
                  :srcset="emote.srcset || undefined"
                  :alt="emote.name"
                  referrerpolicy="no-referrer"
                  decoding="async"
                ></span><template v-else>{{ part.text }}</template></template></bdi>
              </p>
            </div>
          </div>
        </div>
      </div>
      <div
        v-if="showScrollToBottom"
        v-show="!rewardsOpen"
        class="scrollToBottom"
        :aria-label="t('Video.Scroll to Bottom')"
        role="button"
        tabindex="0"
        @click="scrollToBottom"
        @keydown.enter.space.prevent="scrollToBottom"
      >
        <FtIcon
          class="icon"
          :icon="['fas', 'arrow-down']"
        />
      </div>
    </div>
    <!-- The notice stays after signing out, as it can be about the last message sent -->
    <div
      v-if="account || chatNotice"
      class="twitchChatComposer"
    >
      <p
        v-if="chatNotice"
        class="twitchChatNotice"
        role="status"
      >
        {{ chatNotice }}
      </p>
      <FtEmotePicker
        v-if="account && showEmotePicker"
        :id="emotePickerId"
        ref="emotePicker"
        class="twitchEmotePicker"
        :label="t('Emote Picker.Emotes')"
        :sections="emotePickerSections"
        @select="insertEmote"
        @keydown.esc="closeEmotePicker"
      />
      <div
        v-if="account"
        class="twitchChatComposerRow"
      >
        <FtInput
          ref="composer"
          variant="rounded"
          :icon="['fas', 'message']"
          :show-label="false"
          :label="t('Twitch Account.Send a Message', { name: account.name })"
          :placeholder="t('Twitch Account.Send a Message', { name: account.name })"
          :maxlength="MAX_MESSAGE_LENGTH"
          :disabled="!joined"
          :action-button-label="t('Twitch Account.Send')"
          :force-action-button-icon-name="['fas', 'paper-plane']"
          @input="updateDraft"
          @click="sendMessage"
        />
        <button
          v-if="canPickEmotes"
          ref="emotePickerButton"
          type="button"
          class="liveChatActionButton twitchEmotePickerButton"
          :class="{ active: showEmotePicker }"
          :aria-label="t('Emote Picker.Emotes')"
          :title="t('Emote Picker.Emotes')"
          :aria-expanded="String(showEmotePicker)"
          :aria-controls="showEmotePicker ? emotePickerId : undefined"
          @click="toggleEmotePicker"
        >
          <FtIcon :icon="['fas', 'face-smile']" />
        </button>
        <button
          v-if="channelRewards || rewardsError"
          ref="rewardsButton"
          type="button"
          class="liveChatActionButton"
          :class="{ active: rewardsOpen }"
          :aria-label="rewardsLabel"
          :title="rewardsLabel"
          :aria-expanded="String(rewardsOpen)"
          @click="toggleRewards"
        >
          <FtIcon :icon="['fas', 'coins']" />
        </button>
      </div>
    </div>
  </FtCard>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import { clampOverlayScrollTop, restoreOverlayScrollTop, scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { isComposingKey } from '../../helpers/imeComposition'
import { formatTime } from '../../helpers/dateFormat'
import { formatDurationAsTimestamp, formatNumber } from '../../helpers/utils'
import store from '../../store/index'
import { parseTwitchIrcCommand, parseTwitchIrcMessage, parseTwitchReplayPage, parseTwitchRoomId } from './twitchChat'
import { findTwitchEmotesByName, loadEmoteMap, splitTwitchMessage } from './twitchEmotes'
import { loadTwitchBadges, parseTwitchBadgesTag } from './twitchBadges'
import { getTwitchAccount, getTwitchChannelEmotes, handleEndedTwitchSignIn, withTwitchAccount } from '../../helpers/twitchAccount'
import { getTwitchEmoteImage } from '../../../twitchChannelEmotes'
import FtEmotePicker from '../../components/FtEmotePicker/FtEmotePicker.vue'
import { appFetch } from '../../helpers/rssHub'
import { getTwitchReplayPage } from './twitchChatReplay'
import TwitchRewards from './TwitchRewards.vue'
import { fetchTwitchChannelRewards } from '../../../twitchAccount.js'
import { isRendered } from '../../helpers/rendered'
import { tabPresentedKey } from '../../tabs/TabContext'

const phonePanelHeader = inject('phonePanelHeader', null)
const isTabPresented = inject(tabPresentedKey, null)
const props = defineProps({
  target: { type: Object, required: true },
  fullscreenOverlay: { type: Boolean, default: false },
  currentTime: { type: [Number, Function], default: 0 },
  seekCount: { type: Number, default: 0 },
  seeking: { type: Boolean, default: false }
})

const replaySecond = computed(() => {
  if (props.target.type !== 'replay') return 0
  return Math.floor(typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime)
})

const { t, locale } = useI18n()
const title = computed(() => props.target.type === 'replay' ? t('Video.Live Chat Replay') : t('Video.Live Chat'))
const closeTitle = computed(() => props.target.type === 'replay' ? t('Video.Close Live Chat Replay') : t('Video.Close Live Chat'))
const showLiveChatTimestamps = computed(() => store.getters.getShowLiveChatTimestamps)
const timeFormat = computed(() => store.getters.getTimeFormat)
const emit = defineEmits(['close'])
const errorMessage = ref('')
// Messages never change, so only the list itself needs to be reactive.
const messages = shallowRef([])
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
const showScrollToBottom = ref(false)
const scrollport = useTemplateRef('scrollport')
const visibleMessages = computed(() => {
  if (props.target.type === 'live') return messages.value
  if (props.seeking) return []
  return messages.value.filter(message => message.offset <= replaySecond.value).slice(-500)
})

let socket = null
/** Twitch's longest chat message */
const MAX_MESSAGE_LENGTH = 500
// The account that writes in a live chat
const account = computed(() => props.target.type === 'live' ? getTwitchAccount() : null)
const joined = ref(false)
const chatNotice = ref('')
const composer = useTemplateRef('composer')
const emotePickerId = useId()

/** @type {import('vue').Ref<import('../../../twitchAccount.js').TwitchChannelRewards | null>} null on channels without channel points */
const channelRewards = ref(null)
const rewardsOpen = ref(false)
const rewardsError = ref('')
const rewardsPanel = useTemplateRef('rewardsPanel')
const rewardsButton = useTemplateRef('rewardsButton')
let rewardsGeneration = 0
const rewardsLabel = computed(() => channelRewards.value
  ? t('Twitch Account.Points Balance', {
      name: channelRewards.value.pointsName || t('Twitch Account.Channel Points'),
      points: formatNumber(channelRewards.value.balance)
    })
  : t('Twitch Account.Channel Points'))
function refreshRewards() {
  loadRewards()
  if (twitchEmotesFailed.value) loadTwitchEmotes(false)
}
// Points arrive and cooldowns end while the rewards show.
const REWARDS_REFRESH_MS = 60_000
let rewardsTimer = null
watch(rewardsOpen, open => {
  clearInterval(rewardsTimer)
  rewardsTimer = open ? setInterval(refreshRewards, REWARDS_REFRESH_MS) : null
})

/**
 * Loads the account's points and the channel's rewards, as both change while watching.
 */
async function loadRewards() {
  const signedIn = account.value
  const generation = ++rewardsGeneration
  if (!signedIn) {
    channelRewards.value = null
    rewardsOpen.value = false
    return
  }
  try {
    const rewards = await withTwitchAccount(current => fetchTwitchChannelRewards(appFetch, current.accessToken, props.target.id), signedIn)
    if (generation !== rewardsGeneration || stopped) return
    channelRewards.value = rewards
    rewardsError.value = ''
    if (!rewards) rewardsOpen.value = false
  } catch (error) {
    if (generation !== rewardsGeneration || stopped) return
    console.warn('Could not load the Twitch channel rewards', error)
    rewardsError.value = t('Twitch Account.Rewards Failed', { error: error?.message ?? String(error) })
  }
}

async function toggleRewards() {
  if (rewardsOpen.value) {
    closeRewards()
    return
  }
  rewardsOpen.value = true
  showEmotePicker.value = false
  const loading = loadRewards()
  // The emote rewards wait for the account's emotes, which can have failed to load.
  if (twitchEmotesFailed.value) loadTwitchEmotes(false)
  await nextTick()
  rewardsPanel.value?.focus()
  // After a failed load, the rewards only show once they load again.
  if (document.activeElement !== rewardsButton.value) return
  await loading
  await nextTick()
  if (rewardsOpen.value && document.activeElement === rewardsButton.value) rewardsPanel.value?.focus()
}

async function closeRewards() {
  rewardsOpen.value = false
  await nextTick()
  rewardsButton.value?.focus()
}

/**
 * @param {string} notice
 * @param {boolean} unlockedEmote whether the account can now send another emote
 */
function handleRedeemed(notice, unlockedEmote) {
  chatNotice.value = notice
  closeRewards()
  loadRewards()
  if (unlockedEmote) loadTwitchEmotes(true)
}
/**
 * The message sent, until Twitch confirms or refuses it. Twitch drops some
 * messages without saying so, and its confirmations don't name the message,
 * so only one is on its way at a time.
 * @type {string | null}
 */
let pendingMessage = null
let pendingTimer = null
/** @type {string | null} the message sent while another was on its way, which follows it */
let queuedMessage = null
/** What the message box holds */
let draft = ''
const CONFIRMATION_TIMEOUT_MS = 10_000
/** IDs Twitch confirmed, as it can send a confirmation again */
let confirmedIds = new Set()
let ownColor = ''
let retryTimer = null
let stopped = false
let replayGeneration = 0
let nextOffset = null
let fetchedUntil = 0
let fetching = false
let exhausted = false
let stayAtEnd = true
/** Keep the live edge light while retaining a larger, bounded read-back window. */
const MAX_LIVE_MESSAGES = 150
const MAX_READBACK_MESSAGES = 500
const MAX_REPLAY_BUFFER_MESSAGES = 1000
/** Coalesce busy chat bursts into ~8 DOM updates/sec while keeping quiet chats next-frame instant. */
const LIVE_CHAT_BATCH_INTERVAL_MS = 120
/** Pace offscreen read-back updates more gently while the user reads older messages. */
const LIVE_CHAT_READBACK_BATCH_INTERVAL_MS = 500
/** @type {{ viewport: HTMLElement, contentElement: HTMLElement, previousScrollTop: number, anchorElement: HTMLElement | null, anchorOffset: number } | null} */
let pendingReadbackTrimRestore = null

/** Each emote service is opt-in, as it learns the channel and the user's IP address. */
const emoteSettings = computed(() => [
  { setting: 'showTwitchChatEmotes', label: t('Video.Chat Emotes.Twitch'), getter: 'getShowTwitchChatEmotes', updater: 'updateShowTwitchChatEmotes', provider: null },
  { setting: 'showBttvChatEmotes', label: t('Video.Chat Emotes.BetterTTV'), getter: 'getShowBttvChatEmotes', updater: 'updateShowBttvChatEmotes', provider: 'bttv' },
  { setting: 'showFfzChatEmotes', label: t('Video.Chat Emotes.FrankerFaceZ'), getter: 'getShowFfzChatEmotes', updater: 'updateShowFfzChatEmotes', provider: 'ffz' },
  { setting: 'show7tvChatEmotes', label: t('Video.Chat Emotes.SevenTV'), getter: 'getShow7tvChatEmotes', updater: 'updateShow7tvChatEmotes', provider: '7tv' }
])
const showTwitchEmotes = computed(() => store.getters.getShowTwitchChatEmotes)
const emoteProviders = computed(() => emoteSettings.value
  .filter(option => option.provider !== null && store.getters[option.getter])
  .map(option => option.provider))
/** The channel's Twitch user ID, which names its emotes on the other services */
const channelId = ref(null)
/** The other services' emotes by name */
const emotes = shallowRef(new Map())
let emoteGeneration = 0
watch([() => emoteProviders.value.join(), channelId], async () => {
  const generation = ++emoteGeneration
  const providers = emoteProviders.value
  // A service turned off stops showing its emotes while the others load.
  if ([...emotes.value.values()].some(emote => !providers.includes(emote.provider))) {
    emotes.value = new Map([...emotes.value].filter(([, emote]) => providers.includes(emote.provider)))
  }
  const loaded = providers.length === 0 ? new Map() : await loadEmoteMap(appFetch, providers, channelId.value)
  if (generation === emoteGeneration && !stopped) emotes.value = loaded
}, { immediate: true })

/** Like the emotes, the badges are opt-in, as their images tell Twitch's image servers the user's IP address. */
const showBadges = computed(() => store.getters.getShowTwitchChatBadges)
/** @type {import('vue').ShallowRef<import('./twitchBadges').TwitchBadgeMap>} */
const badgeMap = shallowRef(new Map())
let badgeGeneration = 0
watch([showBadges, channelId], async () => {
  const generation = ++badgeGeneration
  if (!showBadges.value) {
    badgeMap.value = new Map()
    return
  }
  try {
    const loaded = await loadTwitchBadges(appFetch, channelId.value)
    if (generation === badgeGeneration && !stopped) badgeMap.value = loaded
  } catch (error) {
    console.warn('Could not load the Twitch chat badges', error)
  }
}, { immediate: true })

// Twitch draws some emotes differently on dark backgrounds.
const isDarkTheme = () => getComputedStyle(document.body).getPropertyValue('--native-color-scheme').trim() === 'dark'
const darkTheme = ref(isDarkTheme())
const themeObserver = new MutationObserver(() => { darkTheme.value = isDarkTheme() })
themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-system-theme', 'data-custom-theme'] })

let partsCache = { key: '', emotes: null, ownEmotes: null, badges: null, rendered: new WeakMap() }
const renderedMessages = computed(() => {
  const thirdParty = emotes.value
  const twitch = showTwitchEmotes.value
  const dark = darkTheme.value
  const own = ownEmotes.value
  const badges = badgeMap.value
  const showTimestamps = showLiveChatTimestamps.value
  const currentLocale = showTimestamps ? locale.value : ''
  const currentTimeFormat = showTimestamps ? timeFormat.value : ''
  const cacheKey = `${twitch}|${dark}|${showTimestamps}|${currentLocale}|${currentTimeFormat}`
  // Each message's parts, badges, style, and timestamp are computed once per display configuration.
  if (partsCache.key !== cacheKey || partsCache.emotes !== thirdParty || partsCache.ownEmotes !== own || partsCache.badges !== badges) {
    partsCache = { key: cacheKey, emotes: thirdParty, ownEmotes: own, badges, rendered: new WeakMap() }
  }
  const cache = partsCache.rendered
  return visibleMessages.value.map(message => {
    let rendered = cache.get(message)
    if (rendered === undefined) {
      // The account's own messages find their emotes by name, once the account's emotes load.
      const twitchEmotes = message.own ? findTwitchEmotesByName(message.text, own) : message.emotes
      const rawParts = splitTwitchMessage(message.text, twitch ? twitchEmotes : undefined, thirdParty, dark)
      const parts = rawParts === null
        ? null
        : rawParts.map(part => {
            if (part.type !== 'emote') return part
            const layers = part.overlays.length > 0 ? [part.emote, ...part.overlays] : [part.emote]
            return {
              type: 'emote',
              layers,
              title: part.overlays.length > 0 ? layers.map(emote => emote.name).join(' ') : part.emote.name
            }
          })
      rendered = {
        message,
        parts,
        badges: message.badges.flatMap(key => badges.get(key) ?? []),
        nameStyle: message.color ? { color: message.color } : undefined,
        timestamp: showTimestamps ? formatMessageTime(message) : ''
      }
      cache.set(message, rendered)
    }
    return rendered
  })
})

/**
 * The channel's own Twitch emotes, and those the account can send there. Only
 * a signed-in chat loads them: to show its own messages' emotes and the picker,
 * and for the rewards to leave out the emotes the account already has.
 * @type {import('vue').ShallowRef<import('../../../twitchChannelEmotes.js').TwitchChannelEmotes | null>}
 */
const twitchEmoteData = shallowRef(null)
const twitchEmotesFailed = ref(false)
let twitchEmoteGeneration = 0
const needsTwitchEmotes = computed(() => showTwitchEmotes.value || rewardsOpen.value)

/**
 * @param {boolean} fresh true to ask Twitch again, after the account unlocked an emote
 */
async function loadTwitchEmotes(fresh) {
  const generation = ++twitchEmoteGeneration
  const id = channelId.value
  const needed = needsTwitchEmotes.value && id !== null && account.value !== null
  // A fresh load keeps showing the emotes until it is done.
  if (!needed || !fresh) twitchEmoteData.value = null
  // Even when they don't show, the next load must not get the emotes from before the unlock.
  if (id === null || account.value === null || (!needed && !fresh)) return
  twitchEmotesFailed.value = false
  try {
    const loaded = await getTwitchChannelEmotes(id, fresh)
    if (needed && generation === twitchEmoteGeneration && !stopped) twitchEmoteData.value = loaded
  } catch (error) {
    console.warn('Could not load the Twitch emotes of the channel', error)
    if (generation === twitchEmoteGeneration && !stopped) twitchEmotesFailed.value = true
  }
}
watch([needsTwitchEmotes, channelId, () => account.value?.accessToken ?? null], () => loadTwitchEmotes(false), { immediate: true })

/** The IDs of the Twitch emotes the account can send, null until they load */
const ownedEmoteIds = computed(() => twitchEmoteData.value?.available
  ? new Set(twitchEmoteData.value.available.flatMap(group => group.emotes.map(emote => emote.id)))
  : null)

/** The names and IDs of the Twitch emotes the account can send, for the messages it sends */
const ownEmotes = computed(() => new Map((twitchEmoteData.value?.available ?? [])
  .flatMap(group => group.emotes.map(emote => [emote.name, emote.id]))))

const showEmotePicker = ref(false)
const emotePicker = useTemplateRef('emotePicker')
const emotePickerButton = useTemplateRef('emotePickerButton')
const canPickEmotes = computed(() => account.value !== null && (showTwitchEmotes.value || emoteProviders.value.length > 0))
watch(canPickEmotes, canPick => { if (!canPick) showEmotePicker.value = false })

const THIRD_PARTY_SECTIONS = [['7tv', '7TV'], ['bttv', 'BetterTTV'], ['ffz', 'FrankerFaceZ']]

/** The channel's emotes, the account's other Twitch emotes, then the other services' */
const emotePickerSections = computed(() => {
  const dark = darkTheme.value
  const sections = []
  const data = twitchEmoteData.value
  if (showTwitchEmotes.value && data) {
    const pickerEmote = (emote, label) => ({ id: emote.id, name: emote.name, ...getTwitchEmoteImage(emote.id, dark), ...(label ? { label } : {}) })
    const channelGroup = data.available?.find(group => group.ownerId === channelId.value)
    const channelEmotes = data.channel.map(emote => ({
      ...pickerEmote(emote, emote.usable
        ? ''
        : emote.type === 'follower'
          ? t('Emote Picker.Follower Emote', { name: emote.name })
          : t('Emote Picker.Subscriber Emote', { name: emote.name, tier: emote.tier })),
      locked: !emote.usable
    }))
    // Emotes of the channel that are neither for subscribers nor followers, such as Bits rewards
    const listed = new Set(data.channel.map(emote => emote.id))
    for (const emote of channelGroup?.emotes ?? []) {
      if (!listed.has(emote.id)) channelEmotes.push(pickerEmote(emote))
    }
    if (channelEmotes.length > 0) {
      // The emotes the account can send come before the locked ones, like on Twitch.
      const ordered = [...channelEmotes.filter(emote => !emote.locked), ...channelEmotes.filter(emote => emote.locked)]
      sections.push({ id: 'channel', title: channelGroup?.ownerName || props.target.id, emotes: ordered })
    }
    const others = (data.available ?? []).filter(group => group !== channelGroup)
    // Twitch's own emotes come after the other channels'.
    for (const group of others.toSorted((a, b) => Number(a.ownerId === null) - Number(b.ownerId === null))) {
      sections.push({
        id: `twitch-${group.ownerId ?? 'global'}`,
        title: group.ownerId === null || !group.ownerName ? 'Twitch' : group.ownerName,
        emotes: group.emotes.map(emote => pickerEmote(emote))
      })
    }
  }
  const thirdParty = [...emotes.value.values()]
  for (const [provider, title] of THIRD_PARTY_SECTIONS) {
    const list = thirdParty.filter(emote => emote.provider === provider)
      .map(emote => ({ id: emote.name, name: emote.name, src: emote.src, srcset: emote.srcset }))
    if (list.length > 0) sections.push({ id: provider, title, emotes: list })
  }
  return sections
})

async function toggleEmotePicker() {
  showEmotePicker.value = !showEmotePicker.value
  if (!showEmotePicker.value) return
  rewardsOpen.value = false
  // The picker renders on the next update.
  await nextTick()
  emotePicker.value?.focus()
}

/**
 * Escape closes the picker and returns to its button.
 * @param {KeyboardEvent} event
 */
function closeEmotePicker(event) {
  if (!showEmotePicker.value) return
  event.stopPropagation()
  // Escape in the search can cancel text that an input method composes.
  if (isComposingKey(event)) return
  event.preventDefault()
  showEmotePicker.value = false
  emotePickerButton.value?.focus()
}

/**
 * @param {{ name: string }} emote
 */
function insertEmote(emote) {
  composer.value?.insertText(emote.name, true)
}

function formatMessageTime(message) {
  return props.target.type === 'replay'
    ? formatDurationAsTimestamp(message.offset)
    : formatTime(message.timestamp, locale.value, timeFormat.value, { timeStyle: 'short' })
}

function captureReadbackTrimRestore(viewport, contentElement, removeCount) {
  let restore = pendingReadbackTrimRestore
  if (restore === null || restore.viewport !== viewport) {
    const anchorElement = /** @type {HTMLElement | null} */ (contentElement.children[removeCount] ?? null)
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
  const nextAnchor = /** @type {HTMLElement | null} */ (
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
  if (restore === null || stopped || scrollport.value !== restore.viewport) return
  const nextScrollTop = restore.anchorElement === null || !restore.anchorElement.isConnected
    ? restore.previousScrollTop
    : restore.previousScrollTop + restore.anchorElement.offsetTop - restore.anchorOffset
  restoreOverlayScrollTop(restore.viewport, Math.max(0, nextScrollTop), restore.contentElement)
}

function addMessages(incoming) {
  if (incoming.length === 0) return
  let added = incoming
  if (props.target.type === 'replay') {
    const seen = new Set(messages.value.map(message => message.id))
    added = incoming.filter(message => {
      if (seen.has(message.id)) return false
      seen.add(message.id)
      return true
    })
  }
  const limit = props.target.type === 'replay'
    ? MAX_REPLAY_BUFFER_MESSAGES
    : (stayAtEnd ? MAX_LIVE_MESSAGES : MAX_READBACK_MESSAGES)
  const total = messages.value.length + added.length
  const removeCount = total > limit ? total - limit : 0
  let needsRestore = false
  if (removeCount > 0 && props.target.type === 'live' && !stayAtEnd) {
    const viewport = scrollport.value
    const contentElement = viewport?.querySelector('.liveChatCommentList') ?? null
    if (viewport && contentElement) {
      needsRestore = captureReadbackTrimRestore(viewport, contentElement, removeCount)
    }
  }
  const combined = [...messages.value, ...added]
  messages.value = removeCount > 0 ? combined.slice(-limit) : combined
  if (needsRestore) {
    nextTick(applyReadbackTrimRestore)
  }
}

// Busy channels send many messages per second; coalesce bursts into paced batches
// while keeping quiet chats and the user's own messages next-frame instant.
let pendingLiveMessages = []
let liveMessageFrame = null
let liveMessageTimer = null
let lastLiveFlushAt = 0

function isChatHidden() {
  return scrollport.value !== null && (!isRendered(scrollport.value) || document.hidden)
}

function flushPendingLiveMessages() {
  liveMessageFrame = null
  if (stopped || pendingLiveMessages.length === 0 || isChatHidden()) return
  lastLiveFlushAt = performance.now()
  const batch = pendingLiveMessages
  pendingLiveMessages = []
  addMessages(batch)
}

function scheduleLiveMessageFlush(immediate = false) {
  if (stopped || pendingLiveMessages.length === 0 || isChatHidden()) return
  if (immediate && liveMessageTimer !== null) {
    clearTimeout(liveMessageTimer)
    liveMessageTimer = null
  }
  if (liveMessageFrame !== null || liveMessageTimer !== null) return
  const interval = stayAtEnd ? LIVE_CHAT_BATCH_INTERVAL_MS : LIVE_CHAT_READBACK_BATCH_INTERVAL_MS
  const remaining = immediate ? 0 : interval - (performance.now() - lastLiveFlushAt)
  if (remaining <= 0) {
    liveMessageFrame = requestAnimationFrame(flushPendingLiveMessages)
  } else {
    liveMessageTimer = setTimeout(() => {
      liveMessageTimer = null
      if (!stopped && liveMessageFrame === null && pendingLiveMessages.length > 0 && !isChatHidden()) {
        liveMessageFrame = requestAnimationFrame(flushPendingLiveMessages)
      }
    }, remaining)
  }
}

function handleVisibilityChange() {
  if (!document.hidden && pendingLiveMessages.length > 0) {
    scheduleLiveMessageFlush()
  }
}

function queueLiveMessage(message) {
  pendingLiveMessages.push(message)
  // Frames stop while hidden, so drop what the list would drop.
  const cap = stayAtEnd ? MAX_LIVE_MESSAGES : MAX_READBACK_MESSAGES
  if (pendingLiveMessages.length > 2 * cap) pendingLiveMessages = pendingLiveMessages.slice(-cap)
  scheduleLiveMessageFlush(Boolean(message.own))
}

function trimLiveMessagesToLiveEdge() {
  if (props.target.type === 'live' && messages.value.length > MAX_LIVE_MESSAGES) {
    messages.value = messages.value.slice(-MAX_LIVE_MESSAGES)
  }
}

function handleScroll() {
  const viewport = scrollport.value
  if (!viewport) return
  const atEnd = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1
  if (atEnd) {
    const returningToLiveEdge = !stayAtEnd
    stayAtEnd = true
    if (returningToLiveEdge) {
      if (pendingLiveMessages.length > 0) scheduleLiveMessageFlush(true)
      else trimLiveMessagesToLiveEdge()
    }
  }
  showScrollToBottom.value = !stayAtEnd
}

function handleWheel(event) {
  if (event.deltaY < 0) stayAtEnd = false
}

function handlePointerDown(event) {
  const clickedScrollbar = event.target instanceof Element && event.target.closest('.os-scrollbar-vertical') !== null
  if (event.button === 1 || clickedScrollbar) {
    stayAtEnd = false
    return
  }
  if (event.pointerType !== 'touch') return

  const element = event.currentTarget
  const pointerId = event.pointerId
  const startX = event.clientX
  const startY = event.clientY
  const finish = finishEvent => {
    if (finishEvent.pointerId !== pointerId) return
    element.removeEventListener('pointermove', handlePointerMove)
    element.removeEventListener('pointerup', finish)
    element.removeEventListener('pointercancel', finish)
  }
  const handlePointerMove = moveEvent => {
    if (moveEvent.pointerId !== pointerId || Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) return
    stayAtEnd = false
    finish(moveEvent)
  }
  element.addEventListener('pointermove', handlePointerMove, { passive: true })
  element.addEventListener('pointerup', finish, { passive: true })
  element.addEventListener('pointercancel', finish, { passive: true })
}

function handleScrollKeydown(event) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) stayAtEnd = false
}

function scrollToBottom() {
  const viewport = scrollport.value
  if (!viewport) return
  const returningToLiveEdge = !stayAtEnd
  stayAtEnd = true
  showScrollToBottom.value = false
  if (returningToLiveEdge) {
    if (pendingLiveMessages.length > 0) scheduleLiveMessageFlush(true)
    else trimLiveMessagesToLiveEdge()
  }
  scrollOverlayToEnd(viewport, viewport.querySelector('.liveChatCommentList'))
}

let scrollSyncFrame = null
function scheduleScrollSync() {
  if (scrollSyncFrame !== null) return
  scrollSyncFrame = requestAnimationFrame(() => {
    scrollSyncFrame = null
    if (!stopped) syncScrollPosition()
  })
}

function syncScrollPosition() {
  if (scrollSyncFrame !== null) {
    cancelAnimationFrame(scrollSyncFrame)
    scrollSyncFrame = null
  }
  const viewport = scrollport.value
  // A background tab keeps its layout without rendering it, and measuring it
  // would lay out the hidden tab. The messages report their new size once it
  // shows again.
  if (!viewport || !isRendered(viewport)) return
  const content = viewport.querySelector('.liveChatCommentList')
  if (stayAtEnd) {
    scrollOverlayToEnd(viewport, content)
  } else {
    clampOverlayScrollTop(viewport, content)
  }
}

/** @returns {string | null} the message that was on its way */
function settlePendingMessage() {
  const text = pendingMessage
  pendingMessage = null
  if (pendingTimer !== null) clearTimeout(pendingTimer)
  pendingTimer = null
  return text
}

function reconnect() {
  const previous = socket
  socket = null
  previous?.close()
  connect()
}

function connect() {
  if (stopped || socket) return
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  const connection = new WebSocket('wss://irc-ws.chat.twitch.tv:443')
  socket = connection
  // Signed out, chat is read anonymously.
  const signedIn = account.value
  joined.value = false
  // A message on its way over the previous connection is not sent again, as it may have arrived.
  if (settlePendingMessage() !== null) chatNotice.value = t('Twitch Account.Message Unconfirmed')
  // It stays in the message box.
  queuedMessage = null
  confirmedIds = new Set()
  connection.addEventListener('open', () => {
    if (signedIn) {
      connection.send('CAP REQ :twitch.tv/tags twitch.tv/commands\r\n')
      connection.send(`PASS oauth:${signedIn.accessToken}\r\n`)
      connection.send(`NICK ${signedIn.login}\r\n`)
    } else {
      connection.send('CAP REQ :twitch.tv/tags\r\n')
      connection.send(`NICK justinfan${Math.floor(Math.random() * 90000 + 10000)}\r\n`)
    }
    connection.send(`JOIN #${props.target.id}\r\n`)
    errorMessage.value = ''
  })
  connection.addEventListener('message', event => {
    for (const line of event.data.split('\r\n')) {
      if (line.startsWith('PING ')) connection.send(`PONG ${line.slice(5)}\r\n`)
      const message = parseTwitchIrcMessage(line)
      if (channelId.value === null) {
        const roomId = parseTwitchRoomId(line)
        if (roomId !== null) channelId.value = roomId
      }
      if (message) queueLiveMessage(message)
      else if (signedIn && socket === connection) handleChatCommand(parseTwitchIrcCommand(line), signedIn)
    }
  })
  connection.addEventListener('close', () => {
    if (socket !== connection) return
    socket = null
    joined.value = false
    if (!stopped) retryTimer = setTimeout(connect, 5000)
  })
  connection.addEventListener('error', () => {
    errorMessage.value = t('Video["Live Chat is unavailable for this stream. It may have been disabled by the uploader."]')
  })
}

/**
 * @param {ReturnType<typeof parseTwitchIrcCommand>} command
 * @param {import('../../helpers/twitchAccount').TwitchAccount} signedIn
 */
function handleChatCommand(command, signedIn) {
  if (command === null) return
  if (command.command === 'USERSTATE') {
    // Twitch sends one when the user joins, and confirms each message they
    // send with one that has the message's ID, without sending it back.
    joined.value = true
    if (/^#[\da-f]{6}$/i.test(command.tags.color ?? '')) ownColor = command.tags.color
    const id = command.tags.id
    if (!id || confirmedIds.has(id)) return
    confirmedIds.add(id)
    const text = settlePendingMessage()
    if (text !== null) {
      queueLiveMessage({
        id,
        name: command.tags['display-name'] || signedIn.name,
        text,
        color: ownColor,
        timestamp: Date.now(),
        badges: parseTwitchBadgesTag(command.tags.badges),
        own: true
      })
    }
    sendQueuedMessage()
    return
  }
  if (command.channel === '*') {
    // Twitch no longer accepts the sign-in, so chat reconnects without it.
    if (/authentication failed|improperly formatted auth/i.test(command.text)) handleEndedTwitchSignIn(signedIn)
    return
  }
  // Twitch refused a message, for example in a followers-only chat, or a
  // command it no longer takes in chat.
  const noticeId = command.tags['msg-id'] ?? ''
  chatNotice.value = command.text
  if (noticeId.startsWith('msg_') || noticeId === 'unrecognized_cmd') {
    settlePendingMessage()
    // Sending it would hide the reason. It stays in the message box.
    queuedMessage = null
  }
}

function sendQueuedMessage() {
  const text = queuedMessage
  queuedMessage = null
  if (text !== null) sendMessage(text, true)
}

/**
 * @param {string} text
 */
function updateDraft(text) {
  draft = text
}

/**
 * @param {string} text
 */
function toChatMessage(text) {
  // IRC ends a message at a line break.
  return text.replaceAll(/[\r\n]+/g, ' ').trim().slice(0, MAX_MESSAGE_LENGTH)
}

/**
 * @param {string} text
 * @param {boolean} [queued] sent after waiting for the previous message
 */
function sendMessage(text, queued = false) {
  const message = toChatMessage(text)
  if (!message || !joined.value || socket?.readyState !== WebSocket.OPEN) return
  if (pendingMessage !== null) {
    queuedMessage = message
    return
  }
  socket.send(`PRIVMSG #${props.target.id} :${message}\r\n`)
  pendingMessage = message
  // Twitch dropped it, so a new connection starts over without it.
  pendingTimer = setTimeout(reconnect, CONFIRMATION_TIMEOUT_MS)
  chatNotice.value = ''
  // A message that waited leaves what the user typed since.
  if (!queued || toChatMessage(draft) === message) composer.value?.clear()
  // Shows the message once Twitch confirms it.
  stayAtEnd = true
}

async function fetchReplay() {
  const currentTime = replaySecond.value
  if (props.seeking || fetching || retryTimer || exhausted || stopped || fetchedUntil >= currentTime + 20) return
  fetching = true
  const generation = replayGeneration
  let failed = false
  try {
    const position = nextOffset ?? currentTime
    const payload = await getTwitchReplayPage(props.target.id, position)
    if (generation !== replayGeneration || stopped || props.seeking) return
    const page = parseTwitchReplayPage(payload)
    if (page.channelId !== null) channelId.value = page.channelId
    addMessages(page.messages)
    fetchedUntil = page.messages.at(-1)?.offset ?? currentTime
    nextOffset = page.cursor ? Math.max(position + 1, Math.floor(fetchedUntil)) : null
    exhausted = !page.cursor
    errorMessage.value = ''
  } catch (error) {
    if (generation === replayGeneration) {
      console.error('Twitch chat replay failed', error)
      errorMessage.value = t('Video["Live Chat is unavailable for this stream. It may have been disabled by the uploader."]')
      failed = true
    }
  } finally {
    fetching = false
    if (generation !== replayGeneration && !stopped) fetchReplay()
    else if (failed && !stopped) {
      retryTimer = setTimeout(() => {
        retryTimer = null
        fetchReplay()
      }, 5000)
    } else if (nextOffset !== null && !stopped && fetchedUntil < replaySecond.value + 20) fetchReplay()
  }
}

function resetReplay() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  replayGeneration++
  messages.value = []
  stayAtEnd = true
  showScrollToBottom.value = false
  nextTick(() => {
    if (!scrollport.value) return
    restoreOverlayScrollTop(scrollport.value, 0)
    clampOverlayScrollTop(scrollport.value, scrollport.value.querySelector('.liveChatCommentList'))
  })
  nextOffset = null
  fetchedUntil = 0
  exhausted = false
  fetchReplay()
}

watch(replaySecond, () => { if (props.target.type === 'replay') fetchReplay() })
watch(() => [visibleMessages.value[0]?.id, visibleMessages.value.at(-1)?.id, visibleMessages.value.length], scheduleScrollSync, { flush: 'post' })
watch([showLiveChatTimestamps, badgeMap, () => props.fullscreenOverlay], scheduleScrollSync, { flush: 'post' })
watch(scrollport, (viewport, _previous, onCleanup) => {
  if (!viewport) return
  const content = viewport.querySelector('.liveChatCommentList')
  let resizeTimer = null
  const viewportObserver = new ResizeObserver(() => {
    if (pendingLiveMessages.length > 0 && isRendered(viewport) && !document.hidden) {
      scheduleLiveMessageFlush()
    }
    if (resizeTimer !== null) clearTimeout(resizeTimer)
    resizeTimer = setTimeout(syncScrollPosition, 50)
  })
  const contentObserver = new ResizeObserver(syncScrollPosition)
  viewportObserver.observe(viewport)
  if (content) contentObserver.observe(content)
  onCleanup(() => {
    viewportObserver.disconnect()
    contentObserver.disconnect()
    if (resizeTimer !== null) clearTimeout(resizeTimer)
  })
}, { flush: 'post' })
watch(rewardsOpen, open => {
  if (!open && pendingLiveMessages.length > 0) scheduleLiveMessageFlush(true)
}, { flush: 'post' })
// Switching back from a background tab or restoring a retained player keeps the
// same box size under content-visibility:hidden, so ResizeObserver does not fire.
if (isTabPresented !== null) {
  watch(isTabPresented, presented => {
    if (presented && pendingLiveMessages.length > 0) {
      scheduleLiveMessageFlush(true)
    }
  }, { flush: 'post' })
}
watch(() => props.seekCount, () => { if (props.target.type === 'replay') resetReplay() })
// Signing in or out reconnects, so chat continues as the account in use.
watch(() => account.value?.accessToken ?? null, () => {
  if (props.target.type !== 'live' || stopped) return
  chatNotice.value = ''
  reconnect()
  loadRewards()
})
document.addEventListener('visibilitychange', handleVisibilityChange)
if (props.target.type === 'live') {
  connect()
  loadRewards()
} else {
  fetchReplay()
}

onBeforeUnmount(() => {
  stopped = true
  pendingReadbackTrimRestore = null
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  themeObserver.disconnect()
  replayGeneration++
  if (retryTimer) clearTimeout(retryTimer)
  clearInterval(rewardsTimer)
  if (pendingTimer !== null) clearTimeout(pendingTimer)
  if (liveMessageFrame !== null) cancelAnimationFrame(liveMessageFrame)
  if (liveMessageTimer !== null) clearTimeout(liveMessageTimer)
  if (scrollSyncFrame !== null) cancelAnimationFrame(scrollSyncFrame)
  socket?.close()
})
</script>

<style scoped src="../../components/WatchVideoLiveChat/WatchVideoLiveChat.css" />
<style scoped src="./TwitchChat.css" />
