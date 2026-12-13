<template>
  <section
    class="twitchRewards"
    :aria-label="pointsName"
    @keydown.esc="handleEscape"
  >
    <header class="twitchRewardsHeader">
      <button
        v-if="selected"
        ref="backButton"
        type="button"
        class="twitchRewardsAction"
        :aria-label="t('Back')"
        :title="t('Back')"
        @click="goBack"
      >
        <FtIcon :icon="['fas', 'arrow-left']" />
      </button>
      <h4 class="twitchRewardsTitle">
        {{ selected ? rewardTitle(selected) : pointsName }}
      </h4>
      <span
        v-if="rewards"
        class="twitchRewardsBalance"
        :title="t('Twitch Account.Points Balance', { name: pointsName, points: formatNumber(rewards.balance) })"
      >
        <PointsIcon :image="rewards.pointsImage" />
        {{ formatNumber(rewards.balance) }}
      </span>
    </header>
    <!-- The emotes scroll below their own search, so they fill the panel. -->
    <FtEmotePicker
      v-if="selected?.needsEmote && !chosenEmote"
      ref="emotePicker"
      class="twitchRewardEmotePicker"
      :label="rewardTitle(selected)"
      :sections="emoteSections"
      @select="chooseEmote"
    />
    <!-- A long message grows its field, so Redeem can scroll into view. -->
    <div
      v-else-if="selected"
      ref="detailScroller"
      v-overlay-scrollbars
      class="twitchRewardDetailScroller"
    >
      <div class="twitchRewardDetail">
        <p
          v-if="selected.prompt"
          class="twitchRewardPrompt"
          dir="auto"
        >
          {{ selected.prompt }}
        </p>
        <FtInput
          v-if="selected.needsText"
          ref="textInput"
          class="twitchRewardInput"
          multiline
          :show-action-button="false"
          :label="t('Twitch Account.Reward Message')"
          :placeholder="t('Twitch Account.Reward Message')"
          :maxlength="MAX_TEXT_LENGTH"
          :disabled="redeeming"
          @input="text = $event"
        />
        <div
          v-if="chosenEmote"
          class="twitchRewardChosenEmote"
        >
          <img
            :src="chosenEmote.src"
            :srcset="chosenEmote.srcset"
            alt=""
            referrerpolicy="no-referrer"
          >
          <span dir="auto">{{ chosenEmote.name }}</span>
        </div>
        <p
          v-if="redeemError"
          class="twitchRewardsError"
          role="alert"
        >
          {{ redeemError }}
        </p>
        <FtButton
          ref="redeemButton"
          class="twitchRewardRedeem"
          :icon="['fas', 'coins']"
          :label="t('Twitch Account.Redeem for', { points: formatNumber(selected.cost) })"
          :disabled="redeeming || !canRedeem(selected) || (selected.needsText && text.trim() === '')"
          @click="redeem"
        />
      </div>
    </div>
    <template v-else>
      <p
        v-if="loadError"
        class="twitchRewardsError"
        role="alert"
      >
        {{ loadError }}
      </p>
      <p
        v-else-if="rewards && rewards.rewards.length === 0"
        class="twitchRewardsEmpty"
      >
        {{ t('Twitch Account.No Rewards') }}
      </p>
      <div
        v-if="rewards && rewards.rewards.length > 0"
        ref="scroller"
        v-overlay-scrollbars
        class="twitchRewardList"
      >
        <ul class="twitchRewardItems">
          <li
            v-for="reward in rewards.rewards"
            :key="`${reward.type}:${reward.id}`"
          >
            <button
              type="button"
              class="twitchReward"
              :data-reward-id="reward.id"
              :disabled="!canRedeem(reward)"
              @click="select(reward)"
            >
              <span
                class="twitchRewardImage"
                :style="reward.color ? { backgroundColor: reward.color } : undefined"
              >
                <img
                  v-if="reward.image"
                  :src="reward.image"
                  alt=""
                >
                <FtIcon
                  v-else
                  :icon="['fas', 'coins']"
                  aria-hidden="true"
                />
              </span>
              <span class="twitchRewardText">
                <span
                  class="twitchRewardName"
                  dir="auto"
                >{{ rewardTitle(reward) }}</span>
                <span
                  v-if="unavailableReason(reward)"
                  class="twitchRewardStatus"
                >{{ unavailableReason(reward) }}</span>
              </span>
              <span class="twitchRewardCost">
                <PointsIcon :image="rewards.pointsImage" />
                {{ formatNumber(reward.cost) }}
              </span>
            </button>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, h, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtEmotePicker from '../../components/FtEmotePicker/FtEmotePicker.vue'
import { appFetch } from '../../helpers/rssHub'
import { withTwitchAccount } from '../../helpers/twitchAccount'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { formatNumber } from '../../helpers/utils'
import { isComposingKey } from '../../helpers/imeComposition'
import { redeemTwitchReward, TwitchRewardError } from '../../../twitchAccount.js'
import { getTwitchEmoteImage } from '../../../twitchChannelEmotes.js'

/** The channel's own picture for its points, or a coin */
function PointsIcon({ image }) {
  return image
    ? h('img', { class: 'twitchPointsIcon', src: image, alt: '' })
    : h(FtIcon, { class: 'twitchPointsIcon', icon: ['fas', 'coins'], 'aria-hidden': 'true' })
}
PointsIcon.props = ['image']

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../twitchAccount.js').TwitchChannelRewards | null>} */
  rewards: { type: Object, default: null },
  loadError: { type: String, default: '' },
  /** @type {import('vue').PropType<import('../../helpers/twitchAccount').TwitchAccount>} */
  account: { type: Object, required: true },
  /** @type {import('vue').PropType<Set<string> | null>} The IDs of the emotes the account can send, null while unknown */
  ownedEmotes: { type: Set, default: null },
  /** Whether the account's emotes failed to load. Opening the rewards again, or their next refresh, tries again. */
  ownedEmotesFailed: { type: Boolean, default: false },
  /** Twitch draws some emotes differently on dark backgrounds. */
  darkTheme: { type: Boolean, default: false }
})
const emit = defineEmits(['close', 'reload', 'redeemed'])
const { t } = useI18n()

/** Twitch's longest text for a reward */
const MAX_TEXT_LENGTH = 500

/** @type {import('vue').Ref<import('../../../twitchAccount.js').TwitchReward | null>} */
const selected = ref(null)
const text = ref('')
const redeeming = ref(false)
const redeemError = ref('')
const scroller = useTemplateRef('scroller')
const backButton = useTemplateRef('backButton')
const textInput = useTemplateRef('textInput')
const redeemButton = useTemplateRef('redeemButton')
const emotePicker = useTemplateRef('emotePicker')
const detailScroller = useTemplateRef('detailScroller')
let listScrollTop = 0

/**
 * @typedef {{ id: string, name: string, src: string, srcset: string, label?: string }} EmoteChoice
 * @typedef {{ id: string, title: string, emotes: EmoteChoice[] }} EmoteChoices
 */
/**
 * The emote the viewer chose for an emote reward
 * @type {import('vue').Ref<EmoteChoice | null>}
 */
const chosenEmote = ref(null)

const pointsName = computed(() => props.rewards?.pointsName || t('Twitch Account.Channel Points'))

/** @param {import('../../../twitchAccount.js').TwitchReward} reward */
function rewardTitle(reward) {
  switch (reward.type) {
    case 'SEND_HIGHLIGHTED_MESSAGE': return t('Twitch Account.Highlight My Message')
    case 'SINGLE_MESSAGE_BYPASS_SUB_MODE': return t('Twitch Account.Send a Message in Sub-Only Mode')
    case 'RANDOM_SUB_EMOTE_UNLOCK': return t('Twitch Account.Unlock a Random Sub Emote')
    case 'CHOSEN_SUB_EMOTE_UNLOCK': return t('Twitch Account.Choose an Emote to Unlock')
    case 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK': return t('Twitch Account.Modify a Single Emote')
    default: return reward.title
  }
}

/** @param {string} modifier */
function modifierName(modifier) {
  switch (modifier) {
    case 'MOD_BW': return t('Twitch Account.Emote Modifiers.Black and White')
    case 'MOD_HF': return t('Twitch Account.Emote Modifiers.Horizontal Flip')
    case 'MOD_SG': return t('Twitch Account.Emote Modifiers.Sunglasses')
    case 'MOD_SQ': return t('Twitch Account.Emote Modifiers.Squished')
    case 'MOD_TK': return t('Twitch Account.Emote Modifiers.Thinking')
    default: return ''
  }
}

/**
 * @param {import('../../../twitchAccount.js').TwitchEmoteChoice} emote
 * @param {string} [label]
 * @returns {EmoteChoice}
 */
function pickerEmote(emote, label = '') {
  return { id: emote.id, name: emote.name, ...getTwitchEmoteImage(emote.id, props.darkTheme), ...(label ? { label } : {}) }
}

/**
 * What the viewer can choose for an emote reward, without the emotes the account already has
 * @param {import('../../../twitchAccount.js').TwitchReward} reward
 * @returns {EmoteChoices[]}
 */
function emoteChoices(reward) {
  const owned = props.ownedEmotes
  // Until the account's emotes load, the choices could include emotes it has.
  if (owned === null) return []
  const emotes = props.rewards?.emotes ?? []
  if (reward.type === 'CHOSEN_SUB_EMOTE_UNLOCK') {
    const choices = emotes.filter(emote => !owned?.has(emote.id)).map(emote => pickerEmote(emote))
    return choices.length === 0 ? [] : [{ id: 'emotes', title: t('Emote Picker.Emotes'), emotes: choices }]
  }
  if (reward.type === 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK') {
    // Each emote's modifications, under the emote's name
    return emotes.flatMap(emote => {
      const choices = emote.modifications.filter(modification => !owned?.has(modification.id))
        .map(modification => pickerEmote(modification, modifierName(modification.modifier)))
      return choices.length === 0 ? [] : [{ id: emote.id, title: emote.name, emotes: choices }]
    })
  }
  return []
}

const emoteSections = computed(() => selected.value ? emoteChoices(selected.value) : [])

/** @param {import('../../../twitchAccount.js').TwitchReward} reward */
function unavailableReason(reward) {
  if (reward.paused) return t('Twitch Account.Reward Paused')
  if (reward.soldOut) return t('Twitch Account.Reward Sold Out')
  if (reward.cooldownUntil !== null && reward.cooldownUntil > Date.now()) return t('Twitch Account.Reward Cooldown')
  if (reward.subOnly) return t('Twitch Account.Reward Subscribers Only')
  if (reward.needsEmote && props.ownedEmotes === null) {
    return props.ownedEmotesFailed ? t('Twitch Account.Reward Emotes Failed') : t('Twitch Account.Reward Loading')
  }
  if (reward.needsEmote && emoteChoices(reward).length === 0) return t('Twitch Account.Reward No Emotes')
  return ''
}

/** @param {import('../../../twitchAccount.js').TwitchReward} reward */
function canRedeem(reward) {
  return !!props.rewards && reward.cost <= props.rewards.balance && unavailableReason(reward) === ''
}

/** @param {import('../../../twitchAccount.js').TwitchReward} reward */
async function select(reward) {
  listScrollTop = scroller.value?.scrollTop ?? 0
  selected.value = reward
  text.value = ''
  chosenEmote.value = null
  redeemError.value = ''
  await focusDetail()
}

/** @param {EmoteChoice} emote */
async function chooseEmote(emote) {
  chosenEmote.value = emote
  redeemError.value = ''
  await focusDetail()
}

/**
 * Focuses what comes next for the selected reward. Redeeming disables the
 * controls, which loses their focus.
 */
async function focusDetail() {
  await nextTick()
  if (selected.value?.needsText) textInput.value?.focus()
  else if (selected.value?.needsEmote && !chosenEmote.value) emotePicker.value?.focus()
  else if (redeemButton.value?.$el && !redeemButton.value.$el.disabled) redeemButton.value.$el.focus()
  else backButton.value?.focus()
}

async function showList() {
  const id = selected.value?.id
  selected.value = null
  redeemError.value = ''
  await nextTick()
  if (!scroller.value) return
  restoreOverlayScrollTop(scroller.value, listScrollTop)
  clampOverlayScrollTop(scroller.value, scroller.value.querySelector('.twitchRewardItems'))
  const button = [...scroller.value.querySelectorAll('.twitchReward')].find(element => element.dataset.rewardId === id)
  button?.focus()
}

/** Returns from a chosen emote to the emotes, and from a reward to the list. */
async function goBack() {
  if (!chosenEmote.value) {
    showList()
    return
  }
  chosenEmote.value = null
  redeemError.value = ''
  await focusDetail()
}

/**
 * Escape goes back one step before it closes the panel, and neither closes
 * the sheet or leaves fullscreen.
 * @param {KeyboardEvent} event
 */
function handleEscape(event) {
  event.stopPropagation()
  // Escape can cancel text that an input method composes.
  if (isComposingKey(event)) return
  event.preventDefault()
  if (selected.value) goBack()
  else emit('close')
}

/** @param {unknown} error */
function describeRedeemError(error) {
  if (error instanceof TwitchRewardError) {
    // Emote unlocks name it differently.
    if (error.code === 'NOT_ENOUGH_POINTS' || error.code === 'INSUFFICIENT_POINTS') return t('Twitch Account.Not Enough Points')
    // The channel changed the reward, so its new version loads.
    if (error.code === 'PROPERTIES_MISMATCH') return t('Twitch Account.Reward Changed')
    return t('Twitch Account.Redeem Failed', { error: error.code })
  }
  return t('Twitch Account.Redeem Failed', { error: error instanceof Error ? error.message : String(error) })
}

async function redeem() {
  const reward = selected.value
  const channelId = props.rewards?.channelId
  // Going back while Twitch answers must not change what the notice names.
  const emoteChoice = chosenEmote.value
  const message = text.value
  if (!reward || !channelId || redeeming.value) return
  redeeming.value = true
  redeemError.value = ''
  try {
    const { emote } = await withTwitchAccount(
      account => redeemTwitchReward(appFetch, account.accessToken, channelId, reward, { text: message, emoteId: emoteChoice?.id }),
      props.account
    )
    const unlocked = emote ?? emoteChoice?.name ?? null
    emit('redeemed', unlocked
      ? t('Twitch Account.Emote Unlocked', { emote: unlocked })
      : t('Twitch Account.Reward Redeemed', { reward: rewardTitle(reward) }), unlocked !== null)
  } catch (error) {
    console.error('Could not redeem the Twitch reward', error)
    redeemError.value = describeRedeemError(error)
    if (error instanceof TwitchRewardError) emit('reload')
    redeeming.value = false
    focusDetail()
  } finally {
    redeeming.value = false
  }
}

// A reload replaces the selected reward with its current version, or returns
// to the list once the channel removed it.
watch(() => props.rewards, rewards => {
  if (!selected.value || !rewards) return
  const current = rewards.rewards.find(reward => reward.type === selected.value.type && reward.id === selected.value.id)
  if (!current) {
    showList()
    return
  }
  selected.value = current
  // The channel may no longer offer the chosen emote.
  const chosen = chosenEmote.value
  if (chosen && !emoteSections.value.some(section => section.emotes.some(emote => emote.id === chosen.id))) {
    chosenEmote.value = null
    focusDetail()
  }
})
/**
 * Keeps a scroller within its range as its content shrinks: reloads can remove
 * rewards, and deleting text shrinks the message field.
 * @param {import('vue').Ref<HTMLElement | null>} scrollerRef
 * @param {string} contentSelector
 */
function clampWhenShrinking(scrollerRef, contentSelector) {
  watch(scrollerRef, (element, _previous, onCleanup) => {
    if (!element) return
    const content = element.querySelector(contentSelector)
    const observer = new ResizeObserver(() => clampOverlayScrollTop(element, content))
    if (content) observer.observe(content)
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  }, { flush: 'post' })
}
clampWhenShrinking(scroller, '.twitchRewardItems')
clampWhenShrinking(detailScroller, '.twitchRewardDetail')

defineExpose({
  /** Focuses the first reward the account can redeem. Without one, the focus stays on the button that opened the rewards. */
  focus: () => scroller.value?.querySelector('.twitchReward:not(:disabled)')?.focus()
})
</script>

<style scoped src="./TwitchRewards.css" />
