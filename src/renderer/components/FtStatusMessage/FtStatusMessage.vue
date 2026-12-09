<template>
  <component
    :is="card ? FtCard : 'div'"
    class="statusMessage"
    :class="[`tone-${tone}`, { compact, small, statusMessageCard: card, skipsEntrance }]"
  >
    <span
      class="statusMessageShape"
      aria-hidden="true"
    >
      <FtIcon
        :icon="icon"
        class="statusMessageIcon"
      />
    </span>
    <div class="statusMessageBody">
      <p
        class="statusMessageText"
        :class="{ longMessage }"
        :role="role || undefined"
      >
        {{ message }}
      </p>
      <p
        v-if="description"
        class="statusMessageDescription"
      >
        {{ description }}
      </p>
      <div
        v-if="hasActions()"
        class="statusMessageActions"
      >
        <slot />
      </div>
    </div>
  </component>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { Comment, computed, onBeforeUnmount, onDeactivated, onMounted, ref, useSlots } from 'vue'

import FtCard from '../ft-card/ft-card.vue'

const props = defineProps({
  message: {
    type: String,
    required: true
  },
  /** Supporting text below the message */
  description: {
    type: String,
    default: ''
  },
  /** A live region role, such as `alert`, that announces the message without its actions */
  role: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    default: () => ['fas', 'circle-exclamation']
  },
  /**
   * `error` for failures. `neutral` for empty states and content that is
   * missing, restricted, or unsupported, which retrying does not fix.
   */
  tone: {
    type: String,
    default: 'error',
    validator: value => ['error', 'neutral'].includes(value)
  },
  /** Renders its own card, for states that replace a whole page. */
  card: {
    type: Boolean,
    default: false
  },
  /** Smaller, for popovers and other narrow panels */
  small: {
    type: Boolean,
    default: false
  },
  /** A row beside other content, such as results loaded before a later page failed. */
  compact: {
    type: Boolean,
    default: false
  }
})

/** What the message shows, to recognize the same message in another component */
const content = () => JSON.stringify([props.message, props.description, props.icon, props.tone, props.card, props.compact, props.small])

/**
 * Doesn't enter again when it takes the place of the same message without a
 * frame in between, such as when tabs switch between two empty feeds that each
 * show it, or when its page returns from KeepAlive, whose reinserted elements
 * would restart their animations.
 */
const skipsEntrance = ref(replacesRemovedMessage(content()))

// KeepAlive keeps the previous page and only lets the message know after the
// render, when the next page's message has been set up already
onMounted(() => {
  if (replacesRemovedMessage(content())) skipsEntrance.value = true
})

onDeactivated(() => {
  skipsEntrance.value = true
  rememberRemovedMessage(content())
})

onBeforeUnmount(() => rememberRemovedMessage(content()))

/** Longer than a headline, such as a message that explains what to do */
const longMessage = computed(() => props.message.length > 80)

const slots = useSlots()

/** Actions behind a false `v-if` leave only a comment, which needs no row. */
function hasActions() {
  return slots.default?.().some(vnode => vnode.type !== Comment) ?? false
}
</script>

<script>
/** @type {{ content: string } | null} The message that the current render removed */
let removedMessage = null

/**
 * @param {string} content
 */
function replacesRemovedMessage(content) {
  return removedMessage?.content === content
}

/**
 * Remembers a removed message until the render that removed it ends.
 * @param {string} content
 */
function rememberRemovedMessage(content) {
  const removed = { content }
  removedMessage = removed
  // A replacement mounts in the same render
  queueMicrotask(() => {
    if (removedMessage === removed) removedMessage = null
  })
}
</script>

<style scoped src="./FtStatusMessage.css" />
