// @ts-check
// What the app shows of a Twitch chat, and what the user does in it.
import { proxyRefs } from 'vue'
import store from '../../renderer/store/index'
import { getTwitchNameColor } from '../../renderer/views/ExternalMedia/twitchMessageParts'
import { formatNumber, t, watchingText } from '../format/text.js'
import { routeText } from '../format/routes.js'
import { imageUrl, toMessage } from './chatMessages.js'

/** @typedef {import('./MediaSession.js').MediaSession} MediaSession */

/** Of a thread, so that one of hundreds of replies doesn't cross with each new one. */
const MAX_THREAD_MESSAGES = 100
/** The entries of the emote picker that cross at once. */
const EMOTE_PAGE = 100
/** The message box counts down the last characters it has room for. */
const COUNTDOWN_FROM = 50

/** @param {MediaSession} session @param {string} name @returns {any} the bindings of a part, whose refs read as their values */
function readPart(session, name) {
  const part = session.parts[name]
  return part ? proxyRefs(part) : null
}

/** @param {MediaSession} session @returns {any} */
export function getChat(session) {
  const chat = readPart(session, 'chat')
  if (!chat) throw new Error('No Twitch chat is open')
  return chat
}

/** @param {MediaSession} session @returns {any} */
function getRewards(session) {
  const rewards = readPart(session, 'chatRewards')
  if (!rewards) throw new Error('The rewards are not open')
  return rewards
}

/** @param {any} chat */
function emptyText(chat) {
  if (chat.props.target.type === 'replay') return t("Video['Live chat replay is enabled. Chat messages will appear here as the video plays.']")
  return chat.chatCleared ? t('Twitch Chat.Chat Cleared') : t("Video['Live chat is enabled. Chat messages will appear here once sent.']")
}

/** @param {any} chat */
function settings(chat) {
  const { getters } = store
  return [
    { id: 'showLiveChatTimestamps', label: t('Video.Show Live Chat Timestamps'), on: getters.getShowLiveChatTimestamps },
    { id: 'showTwitchChatBadges', label: t('Video.Show Chat Badges'), on: getters.getShowTwitchChatBadges },
    ...(chat.translationEnabled ? [{ id: 'autoTranslateLiveChat', label: t('Video.Translate Chat Automatically'), on: getters.getAutoTranslateLiveChat }] : []),
    ...chat.emoteSettings.map((/** @type {any} */ { setting, label, getter }) => ({ id: setting, label, on: getters[getter] === true, isEmotes: true })),
  ]
}

/** @param {MediaSession} session */
export function chatState(session) {
  const chat = readPart(session, 'chat')
  if (!chat) return null
  const { account, replyTarget, threadView, tools } = chat
  const active = chat.activeRow?.dataset.messageId ?? null
  return {
    title: chat.title,
    closeLabel: chat.closeTitle,
    isReplay: chat.props.target.type === 'replay',
    status: chat.errorMessage
      ? { icon: 'comment-exclamation', text: chat.errorMessage }
      : chat.visibleMessages.length === 0 ? { icon: 'comment', text: emptyText(chat) } : null,
    settings: settings(chat),
    panelHeight: tools.panelSize.value,
    shared: chat.sharedChatEntries.map((/** @type {any} */ { channel, attributes }) => ({
      id: channel.id,
      name: channel.name,
      avatar: channel.avatar || null,
      viewers: chat.showSharedChatViewers && channel.viewers !== null ? watchingText(channel.viewers) : null,
      route: attributes.to ? routeText(attributes.to) : null,
      url: attributes.href ?? null,
    })),
    account: account && { name: account.name, placeholder: t('Twitch Account.Send a Message', { name: account.name }), joined: chat.joined },
    modes: account ? chat.chatModeLabels : [],
    notice: chat.chatNotice || null,
    reply: account && replyTarget && { id: replyTarget.id, label: t('Twitch Chat.Replying To', { name: `@${replyTarget.name}` }), text: replyTarget.text },
    thread: threadView && {
      id: threadView.id,
      missingStart: threadView.missingStart || threadView.items.length > MAX_THREAD_MESSAGES,
      messages: threadView.items.slice(-MAX_THREAD_MESSAGES).map(toMessage),
    },
    canTranslate: chat.translationEnabled,
    /** By the IDs of the messages. */
    translations: Object.fromEntries([...chat.chatTranslations].filter(([, { status }]) => status === 'loading' || status === 'shown')
      .map(([id, translation]) => [id, { loading: translation.status === 'loading', text: translation.text ?? '' }])),
    /** The tapped message, and whether it is in another language. */
    active: active === null ? null : { id: active, offersTranslation: chat.offersTranslation(active), label: chat.activeTranslateLabel },
    canPickEmotes: chat.canPickEmotes,
    /** Counts the changes to the emotes, which the app then reads again. */
    emotesRevision: tools.emotes.count.value,
    rewards: account && (chat.channelRewards || chat.rewardsError)
      ? { label: chat.rewardsLabel, open: chat.rewardsOpen }
      : null,
    showsUser: chat.userCard !== null,
  }
}

/** The message box and what helps to write in it. @param {MediaSession} session */
export function composerState(session) {
  const chat = readPart(session, 'chat')
  if (!chat?.account) return null
  const { text, caret, revision, focus } = chat.tools.composer.state
  const emotes = [...new Set(text.split(/\s+/))].flatMap(name => {
    const emote = chat.composerEmotes.get(name)
    return emote ? [[name, imageUrl(emote)]] : []
  })
  const translating = chat.translateOutgoing
  const preview = chat.outgoingPreview
  return {
    // What the shared code wrote into it, once the revision changed
    text,
    caret,
    revision,
    focusRequests: focus,
    /** The images of the emotes that the text names. */
    emotes: Object.fromEntries(emotes),
    charactersLeft: chat.charactersLeft <= COUNTDOWN_FROM
      ? { count: chat.charactersLeft, label: t('Twitch Chat.Characters Left', { count: formatNumber(chat.charactersLeft) }, chat.charactersLeft) }
      : null,
    suggestionsLabel: chat.suggestionsLabel,
    suggestions: chat.suggestions.map((/** @type {any} */ suggestion) => ({
      key: suggestion.key,
      name: suggestion.name,
      image: suggestion.src ? imageUrl(suggestion) : null,
      color: suggestion.color ?? null,
      detail: suggestion.description ?? (suggestion.login && suggestion.name.toLowerCase() !== suggestion.login ? suggestion.login : null),
    })),
    translation: translating
      ? {
          language: chat.outgoingLanguage,
          languages: chat.outgoingLanguages.map((/** @type {any} */ { code, name }) => ({ value: code, label: name })),
          loading: chat.outgoingLoading,
          sends: !chat.outgoingLoading && !chat.outgoingError && !chat.editedTranslation && preview ? preview.text : null,
          hint: chat.outgoingLoading
            ? t('Video.Translating Chat Message')
            : chat.outgoingError || (chat.editedTranslation
              ? t('Twitch Chat.Edited Translation Hint')
              : preview
                ? t('Twitch Chat.Sends As')
                : chat.translationService === 'device' ? t('Twitch Chat.Translation Preview Hint') : t('Twitch Chat.Translation Preview Hint YouTube')),
          canEdit: chat.canEditTranslation,
        }
      : null,
  }
}

/** @param {any} emote */
const toEmote = emote => ({ id: emote.id, name: emote.name, image: imageUrl(emote), label: emote.label ?? emote.name, locked: emote.locked === true })

/**
 * The entries of the emote picker: headings and emotes. A search shows the
 * matches of every section together, the closest first.
 * @param {any[]} sections
 * @param {{ query?: string, offset?: number, limit?: number }} input
 */
function emotePage(sections, { query = '', offset = 0, limit = EMOTE_PAGE }) {
  const wanted = query.trim().toLowerCase()
  /** @type {any[]} */
  let entries
  if (wanted === '') {
    entries = sections.flatMap(section => section.emotes.length === 0
      ? []
      : [{ key: section.id, title: section.title }, ...section.emotes.map((/** @type {any} */ emote) => ({ key: `${section.id}:${emote.id}`, emote }))])
  } else {
    const rank = (/** @type {string} */ name) => name === wanted ? 0 : name.startsWith(wanted) ? 1 : name.includes(wanted) ? 2 : -1
    entries = sections.flatMap(section => section.emotes.map((/** @type {any} */ emote) => ({ key: `${section.id}:${emote.id}`, emote, rank: rank(emote.name.toLowerCase()) })))
      .filter(entry => entry.rank !== -1).sort((a, b) => a.rank - b.rank)
  }
  return {
    count: entries.length,
    offset,
    items: entries.slice(offset, offset + Math.min(limit, EMOTE_PAGE)).map(({ key, title, emote }) => ({ key, title: title ?? null, emote: emote ? toEmote(emote) : null })),
  }
}

/** The account's points and what they buy. @param {MediaSession} session */
export function rewardsState(session) {
  const panel = readPart(session, 'chatRewards')
  if (!panel) return null
  const { rewards } = panel.props
  const { selected, chosenEmote } = panel
  return {
    title: selected ? panel.rewardTitle(selected) : panel.pointsName,
    balance: rewards ? formatNumber(rewards.balance) : null,
    balanceLabel: rewards ? t('Twitch Account.Points Balance', { name: panel.pointsName, points: formatNumber(rewards.balance) }) : null,
    pointsImage: rewards?.pointsImage ?? null,
    error: panel.props.loadError || null,
    empty: rewards?.rewards.length === 0 ? t('Twitch Account.No Rewards') : null,
    rewards: (rewards?.rewards ?? []).map((/** @type {any} */ reward) => ({
      id: reward.id,
      type: reward.type,
      title: panel.rewardTitle(reward),
      image: reward.image ?? null,
      color: reward.color ?? null,
      cost: formatNumber(reward.cost),
      status: panel.unavailableReason(reward) || null,
      enabled: panel.canRedeem(reward),
    })),
    selected: selected && {
      prompt: selected.prompt || null,
      needsText: selected.needsText === true,
      text: panel.text,
      // Without a chosen emote, the panel shows those to choose from
      picksEmote: selected.needsEmote === true && !chosenEmote,
      emote: chosenEmote ? toEmote(chosenEmote) : null,
      error: panel.redeemError || null,
      redeemLabel: t('Twitch Account.Redeem for', { points: formatNumber(selected.cost) }),
      canRedeem: !panel.redeeming && panel.canRedeem(selected) && !(selected.needsText && panel.text.trim() === ''),
      redeeming: panel.redeeming,
    },
  }
}

/** The card of a viewer. @param {MediaSession} session */
export function userState(session) {
  const chat = readPart(session, 'chat')
  const card = readPart(session, 'chatUser')
  if (!chat?.userCard || !card) return null
  const { attributes } = card.channelLink
  const { login } = card.props
  return {
    login,
    name: card.displayName,
    showsLogin: card.displayName.toLowerCase() !== login,
    color: card.props.color || getTwitchNameColor('', login, chat.darkTheme),
    avatar: card.profile?.avatar ?? null,
    badges: card.props.badges.map((/** @type {any} */ badge) => ({ title: badge.title, url: imageUrl(badge) })),
    facts: card.facts,
    canMention: card.props.canMention,
    route: attributes.to ? routeText(attributes.to) : null,
    url: attributes.href ?? null,
    messages: card.props.items.map(toMessage),
    empty: t('Twitch Chat.No Messages In This Chat', { name: card.displayName }),
  }
}

/** @param {any} chat @param {string} id */
const findMessage = (chat, id) => chat.findItem(id)?.message

/** What the user does. @type {Record<string, (session: MediaSession, input: any) => unknown>} */
export const chatActions = {
  /** Whether the list follows new messages. While the user reads older ones, it keeps more of them. @param {MediaSession} session @param {{ following: boolean }} input */
  follow(session, { following }) {
    const { liveChatList } = getChat(session)
    if (following) liveChatList.returnToLiveEdge()
    else liveChatList.stayAtEnd = false
  },
  /** Marks the message that the user tapped, or none. @param {MediaSession} session @param {{ id: string | null }} input */
  select(session, { id }) {
    // The shared code follows the row of the list, of which it only reads the message
    getChat(session).activeRow = id === null ? null : { dataset: { messageId: id } }
  },
  /** Translates a message, or shows only its original again. @param {MediaSession} session @param {{ id: string }} input */
  translate(session, { id }) {
    const chat = getChat(session)
    const item = chat.findItem(id)
    if (item) return chat.toggleTranslation(id, item.translationText)
  },
  /** The next message answers this one, or none. @param {MediaSession} session @param {{ id: string | null }} input */
  reply(session, { id }) {
    const chat = getChat(session)
    if (id === null) {
      chat.cancelReply()
      return
    }
    const message = findMessage(chat, id)
    if (message) return chat.startReply(message)
  },
  /** Shows the thread of a reply. @param {MediaSession} session @param {{ id: string }} input */
  openThread(session, { id }) {
    const chat = getChat(session)
    const message = findMessage(chat, id)
    if (message) return chat.openThread(message)
  },
  /** @param {MediaSession} session */
  closeThread: session => getChat(session).closeThread(),
  /** @param {MediaSession} session @param {{ login: string, name?: string, color?: string }} input */
  openUser: (session, { login, name = login, color = '' }) => getChat(session).openUserCard({ login, name, color }),
  /** @param {MediaSession} session */
  closeUser: session => getChat(session).closeUserCard(),
  /** Names the viewer of the card in the message box. @param {MediaSession} session */
  mention(session) {
    const card = readPart(session, 'chatUser')
    if (card) getChat(session).mentionUser({ login: card.props.login, name: card.displayName })
  },

  /** The user typed, or moved the caret. @param {MediaSession} session @param {{ text: string, caret: number }} input */
  type: (session, { text, caret }) => getChat(session).tools.composer.type(text, caret),
  /** @param {MediaSession} session */
  send(session) {
    const chat = getChat(session)
    return chat.sendComposerMessage(chat.tools.composer.state.text)
  },
  /** Takes a suggestion for the word being typed. @param {MediaSession} session @param {{ key: string }} input */
  suggest(session, { key }) {
    const chat = getChat(session)
    const suggestion = chat.suggestions.find((/** @type {any} */ candidate) => candidate.key === key)
    if (suggestion) chat.insertSuggestion(suggestion)
  },
  /** @param {MediaSession} session */
  dismissSuggestions(session) {
    const chat = getChat(session)
    chat.dismissedQueryStart = chat.completionQuery?.start ?? -1
  },
  /** Brings back a message sent before, 1 for an older one. @param {MediaSession} session @param {{ step: 1 | -1 }} input */
  recall: (session, { step }) => getChat(session).recallSent(step),
  /** @param {MediaSession} session @param {{ name: string }} input */
  insertEmote: (session, { name }) => getChat(session).insertEmote({ name }),

  /** @param {MediaSession} session */
  toggleTranslation: session => getChat(session).toggleOutgoingTranslation(),
  /** @param {MediaSession} session @param {{ language: string }} input */
  setLanguage: (session, { language }) => getChat(session).changeOutgoingLanguage(language),
  /** @param {MediaSession} session */
  editTranslation: session => getChat(session).editOutgoingTranslation(),

  /** @param {MediaSession} session */
  toggleRewards: session => getChat(session).toggleRewards(),
  /** @param {MediaSession} session @param {{ id: string, type: string }} input */
  selectReward(session, { id, type }) {
    const panel = getRewards(session)
    const reward = panel.props.rewards?.rewards.find((/** @type {any} */ candidate) => candidate.id === id && candidate.type === type)
    if (reward && panel.canRedeem(reward)) return panel.select(reward)
  },
  /** From a chosen emote to the emotes, and from a reward to the list. @param {MediaSession} session */
  rewardBack(session) {
    const panel = getRewards(session)
    if (panel.selected) return panel.goBack()
    return getChat(session).closeRewards()
  },
  /** @param {MediaSession} session @param {{ text: string }} input */
  setRewardText(session, { text }) { getRewards(session).text = text },
  /** @param {MediaSession} session @param {{ id: string }} input */
  chooseRewardEmote(session, { id }) {
    const panel = getRewards(session)
    const emote = panel.emoteSections.flatMap((/** @type {any} */ section) => section.emotes).find((/** @type {any} */ candidate) => candidate.id === id)
    if (emote) return panel.chooseEmote(emote)
  },
  /** @param {MediaSession} session */
  redeem: session => getRewards(session).redeem(),

  /** @param {MediaSession} session @param {{ height: number | null }} input */
  resize(session, { height }) { getChat(session).tools.panelSize.value = height },
}

/** @param {MediaSession} session @param {{ query?: string, offset?: number, limit?: number, forReward?: boolean }} input */
export function chatEmotes(session, { forReward = false, ...input }) {
  return emotePage(forReward ? getRewards(session).emoteSections : getChat(session).tools.emotes.value.value, input)
}
