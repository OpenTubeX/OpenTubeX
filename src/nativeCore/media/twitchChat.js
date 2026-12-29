// @ts-check
// Twitch chat without its interface: the connection, threads, viewer cards and
// rewards of src/renderer/views/ExternalMedia/TwitchChat.vue. The app draws
// the list and the message box, so this stands in for the parts of the
// interface that the shared code asks about them.
import { computed, h, proxyRefs, ref, shallowReactive, watch } from 'vue'
import { usePanelSize } from '../../renderer/composables/usePanelSize'
import { isAppHidden } from '../../renderer/helpers/appVisibility'
import { headless } from '../watch/headless.js'
import { useMessageFeed } from './chatMessages.js'
import { TwitchChat, TwitchRewards, TwitchUserCard } from './components.js'

/** Twitch's longest chat message */
const MAX_MESSAGE_LENGTH = 500

/**
 * The message box, whose text and caret the app reports. What the shared code
 * writes into it reaches the app as a new revision.
 * @param {(text: string) => void} onInput
 */
function createComposer(onInput) {
  const state = shallowReactive({ text: '', caret: 0, revision: 0, focus: 0 })

  /** @param {string} text @param {number} caret */
  function write(text, caret) {
    Object.assign(state, { text, caret, revision: state.revision + 1 })
    onInput(text)
  }

  return {
    state,
    editor: null,
    focus() { state.focus++ },
    clear: () => write('', 0),
    /** With the spaces that separate it from the text around it, unless it would not fit. @param {string} word */
    insertWord(word) {
      const { text, caret } = state
      const before = caret > 0 && !/\s/.test(text[caret - 1]) ? ' ' : ''
      const after = /\s/.test(text[caret] ?? '') ? '' : ' '
      this.replaceText(caret, caret, before + word + after)
    },
    /** @param {number} start @param {number} end @param {string} insertion */
    replaceText(start, end, insertion) {
      const next = state.text.slice(0, start) + insertion + state.text.slice(end)
      if (next.length <= MAX_MESSAGE_LENGTH) write(next, start + insertion.length)
    },
    getCaret: () => state.caret,
    /**
     * The user typed, or moved the caret.
     * @param {string} text
     * @param {number} caret
     */
    type(text, caret) {
      Object.assign(state, { text, caret })
      onInput(text)
    },
  }
}

/** @typedef {ReturnType<typeof createComposer>} ChatComposer */

/** @param {{ layout: { lightTheme: boolean }, onPart: (part: string, bindings: Record<string, any> | null) => void }} host */
export function createTwitchChatComponent(host) {
  const Rewards = headless(TwitchRewards, bindings => host.onPart('chatRewards', bindings))
  const UserCard = headless(TwitchUserCard, bindings => host.onPart('chatUser', bindings))
  const { setup, unmounted, ...component } = /** @type {any} */ (TwitchChat)

  return {
    ...component,
    /** @param {any} props @param {any} context */
    setup(props, context) {
      const bindings = setup(props, context)
      const chat = proxyRefs(bindings)
      // The core's page has no colors of its own.
      bindings.themeObserver.disconnect()
      watch(() => host.layout.lightTheme, isLight => { chat.darkTheme = !isLight }, { immediate: true })
      // The app keeps the keyboard and tells the caret with each change, so the suggestions follow it.
      chat.composerFocused = true

      const composer = createComposer(text => chat.updateDraft(text))
      const feed = useMessageFeed(chat)
      // New messages wait while the app does not show them.
      watch(feed.shown, isShown => { if (isShown) bindings.liveChatList.scheduleFlush(true) })

      bindings.tools = {
        composer,
        feed,
        panelSize: usePanelSize('opentubex-twitch-chat-panel-height'),
        /** The parts of the emote picker, and how often they changed. */
        emotes: countChanges(() => chat.emotePickerSections),
      }
      host.onPart('chat', bindings)
      return bindings
    },
    unmounted() {
      host.onPart('chat', null)
      unmounted?.call(this)
    },
    /**
     * Like a compiled template, which reads the bindings of the script from its last parameter.
     * @param {any} _context
     * @param {any} _cache
     * @param {any} _props
     * @param {any} vm
     */
    render(_context, _cache, _props, vm) {
      const { tools } = vm
      return [
        h(Stand, { ref: 'composer', methods: tools.composer }),
        h(Stand, {
          ref: 'chatInner',
          // What shared code asks an element for to tell whether it shows
          methods: { closest: () => null, checkVisibility: () => tools.feed.shown.value && !isAppHidden() },
        }),
        vm.rewardsOpen && vm.account && (vm.channelRewards || vm.rewardsError) && h(Rewards, {
          ref: 'rewardsPanel',
          rewards: vm.channelRewards,
          loadError: vm.rewardsError,
          account: vm.account,
          ownedEmotes: vm.ownedEmoteIds,
          ownedEmotesFailed: vm.twitchEmotesFailed,
          darkTheme: vm.darkTheme,
          onClose: vm.closeRewards,
          onReload: vm.loadRewards,
          onRedeemed: vm.handleRedeemed,
        }),
        vm.userCard && h(UserCard, {
          ref: 'userCardPanel',
          login: vm.userCard.login,
          name: vm.userCardMessages.at(-1)?.name || vm.userCard.name,
          color: vm.userCardItems.at(-1)?.nameColor || vm.userCard.color || '',
          channelId: vm.channelId,
          items: vm.userCardItems,
          badges: vm.userCardItems.at(-1)?.badges ?? [],
          subscriberMonths: vm.userCardMessages.at(-1)?.subscriberMonths ?? null,
          canMention: vm.canReply,
          onMention: vm.mentionUser,
          onClose: vm.closeUserCard,
          onOpenUser: vm.openUserCard,
        }),
      ]
    },
  }
}

/** A part of the interface that the shared code reaches through a template ref. */
const Stand = {
  props: ['methods'],
  /**
   * @param {{ methods: Record<string, unknown> }} props
   * @param {{ expose: (methods: object) => void }} context
   */
  setup(props, { expose }) {
    expose(props.methods)
    return () => null
  },
}

/** @param {() => unknown} read */
function countChanges(read) {
  const count = ref(0)
  const value = computed(read)
  watch(value, () => { count.value++ })
  return { count, value }
}
