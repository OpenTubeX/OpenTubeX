<template>
  <section
    class="twitchUserCard"
    :aria-labelledby="titleId"
    @keydown.esc="close"
  >
    <!-- The header stays above what scrolls, like the thread's. -->
    <header class="twitchUserCardHeader">
      <FtRetryImage
        v-if="profile?.avatar"
        class="twitchUserCardAvatar"
        :src="profile.avatar"
        :fallback-icon="['fas', 'circle-user']"
        referrerpolicy="no-referrer"
      />
      <FtIcon
        v-else
        class="twitchUserCardAvatar"
        :icon="['fas', 'circle-user']"
        aria-hidden="true"
      />
      <div class="twitchUserCardNames">
        <h4
          :id="titleId"
          class="twitchUserCardName"
          :style="{ color }"
          dir="auto"
        >
          {{ displayName }}
        </h4>
        <span
          v-if="displayName.toLowerCase() !== login"
          class="twitchUserCardLogin"
        >{{ login }}</span>
      </div>
      <button
        ref="closeButton"
        type="button"
        class="twitchUserCardClose"
        :aria-label="t('Twitch Chat.Close User Card')"
        :title="t('Twitch Chat.Close User Card')"
        @click="close"
      >
        <FtIcon :icon="['fas', 'xmark']" />
      </button>
    </header>
    <div
      ref="scrollport"
      v-overlay-scrollbars
      class="twitchUserCardScroller"
      tabindex="0"
    >
      <div class="twitchUserCardContent">
        <p
          v-if="badges.length > 0"
          class="twitchUserCardBadges"
        >
          <img
            v-for="badge in badges"
            :key="badge.src"
            class="twitchUserCardBadge"
            :src="badge.src"
            :srcset="badge.srcset"
            :alt="badge.title"
            :title="badge.title"
            referrerpolicy="no-referrer"
            decoding="async"
          >
        </p>
        <ul
          v-if="facts.length > 0"
          class="twitchUserCardFacts"
        >
          <li
            v-for="fact in facts"
            :key="fact.icon"
            class="twitchUserCardFact"
          >
            <FtIcon
              :icon="['fas', fact.icon]"
              aria-hidden="true"
            />
            {{ fact.text }}
          </li>
        </ul>
        <div class="twitchUserCardActions">
          <FtButton
            v-if="canMention"
            :icon="['fas', 'comment']"
            :label="t('Twitch Chat.Mention')"
            @click="emit('mention', { login, name: displayName })"
          />
          <component
            :is="channelLink.tag"
            v-bind="channelLink.attributes"
            class="twitchUserCardChannel"
          >
            <FtIcon
              :icon="['fas', 'circle-user']"
              aria-hidden="true"
            />
            {{ t('Twitch Chat.Open Channel') }}
          </component>
        </div>
        <h5 class="twitchUserCardHeading">
          {{ t('Twitch Chat.Messages In This Chat') }}
        </h5>
        <p
          v-if="items.length === 0"
          class="twitchUserCardNote"
        >
          {{ t('Twitch Chat.No Messages In This Chat', { name: displayName }) }}
        </p>
        <div
          v-else
          class="twitchUserCardMessages"
        >
          <TwitchChatMessage
            v-for="item in items"
            :key="item.message.id"
            :item="item"
            @open-user="(user, opener) => emit('open-user', user, opener)"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtRetryImage from '../../components/FtRetryImage.vue'
import TwitchChatMessage from './TwitchChatMessage.vue'
import store from '../../store/index'
import { appFetch } from '../../helpers/rssHub'
import { formatDate } from '../../helpers/dateFormat'
import { formatNumber } from '../../helpers/utils'
import { clampOverlayScrollTop, scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { getTwitchAccount, withTwitchAccount } from '../../helpers/twitchAccount'
import { isPlatformEnabled } from '../../helpers/enabledPlatforms'
import { getPlatformChannelRoute } from '../../../platforms/index'
import { getTwitchChannelUrl } from '../../../twitchFollows'
import { fetchTwitchChatUser } from './twitchChat'

const props = defineProps({
  login: { type: String, required: true },
  /** The name the chat knows, until the profile loads */
  name: { type: String, default: '' },
  color: { type: String, default: '' },
  /** The Twitch user ID of the channel, which the follow is of, null while it is unknown */
  channelId: { type: String, default: null },
  /** Their messages in the chat, as TwitchChat renders them */
  items: { type: Array, default: () => [] },
  badges: { type: Array, default: () => [] },
  subscriberMonths: { type: Number, default: null },
  canMention: { type: Boolean, default: false }
})
const emit = defineEmits(['close', 'mention', 'open-user'])
const { t, locale } = useI18n()
const titleId = useId()
const closeButton = useTemplateRef('closeButton')
const scrollport = useTemplateRef('scrollport')

/** @type {import('vue').Ref<import('./twitchChat').TwitchChatUser | null>} */
const profile = ref(null)
let generation = 0
let controller = null

async function loadProfile() {
  const current = ++generation
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  profile.value = null
  const signedIn = getTwitchAccount()
  try {
    // Signed in, Twitch can tell when they followed the channel.
    const loaded = signedIn
      ? await withTwitchAccount(account => fetchTwitchChatUser(appFetch, account.accessToken, props.login, props.channelId, signal), signedIn)
      : await fetchTwitchChatUser(appFetch, null, props.login, props.channelId, signal)
    if (current === generation) profile.value = loaded
  } catch (error) {
    // The card still shows what the chat knows.
    if (current === generation && !signal.aborted) console.warn('Could not load the Twitch user', error)
  }
}
// The channel's ID can arrive after the card opened.
watch(() => [props.login, props.channelId], loadProfile, { immediate: true })
onBeforeUnmount(() => controller?.abort())

const displayName = computed(() => profile.value?.name || props.name || props.login)

const facts = computed(() => {
  const list = []
  const dateFormat = store.getters.getDateFormat
  const date = time => formatDate(time, locale.value, dateFormat, { dateStyle: 'long' })
  if (profile.value?.createdAt) list.push({ icon: 'calendar-days', text: t('Twitch Chat.Account Created', { date: date(profile.value.createdAt) }) })
  if (profile.value?.followedAt) list.push({ icon: 'heart', text: t('Twitch Chat.Following Since', { date: date(profile.value.followedAt) }) })
  if (props.subscriberMonths) {
    list.push({ icon: 'star', text: t('Twitch Chat.Subscribed Months', { count: formatNumber(props.subscriberMonths) }, props.subscriberMonths) })
  }
  return list
})

/** Their channel, in the app when it shows Twitch's channels */
const channelLink = computed(() => {
  const id = profile.value?.id
  return id && isPlatformEnabled('twitch')
    ? { tag: 'router-link', attributes: { to: getPlatformChannelRoute('twitch', id), 'data-tab-title': displayName.value } }
    : { tag: 'a', attributes: { href: getTwitchChannelUrl(props.login), target: '_blank', rel: 'noopener noreferrer' } }
})

// The card opens at their latest messages, also when it shows someone else.
watch(() => props.login, () => {
  const viewport = scrollport.value
  if (viewport) scrollOverlayToEnd(viewport, viewport.querySelector('.twitchUserCardContent'))
}, { flush: 'post' })
watch(scrollport, (viewport, _previous, onCleanup) => {
  if (!viewport) return
  const content = viewport.querySelector('.twitchUserCardContent')
  scrollOverlayToEnd(viewport, content)
  // A narrower chat, or fewer messages, shortens the scroll range.
  const observer = new ResizeObserver(() => clampOverlayScrollTop(viewport, content))
  observer.observe(viewport)
  if (content) observer.observe(content)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

/**
 * @param {KeyboardEvent} [event]
 */
function close(event) {
  event?.stopPropagation()
  event?.preventDefault()
  emit('close')
}

function focus() {
  closeButton.value?.focus()
}

defineExpose({ focus })
</script>

<style scoped src="./TwitchUserCard.css" />
