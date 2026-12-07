<template>
  <div
    class="comment"
    :class="{ mention: item.mention }"
  >
    <!-- Like on Twitch, a reply shows the message it answers, which opens their
         thread. In the thread, only the replies to other replies show it. -->
    <component
      :is="threadId === null ? 'button' : 'p'"
      v-if="item.message.reply && item.message.reply.id !== threadId"
      :type="threadId === null ? 'button' : null"
      class="chatReplyParent"
      :class="{ inThread: threadId !== null }"
      :title="threadId === null ? t('Twitch Chat.Show Thread') : null"
      @click="threadId === null && emit('open-thread', item.message)"
    >
      <FtIcon
        class="chatReplyParentIcon"
        :icon="['fas', 'reply']"
        aria-hidden="true"
      />
      <span class="chatReplyParentName">{{ t('Twitch Chat.Replying To', { name: `@${item.message.reply.name}` }) }}</span>
      <bdi class="chatReplyParentText">{{ item.message.reply.text }}</bdi>
    </component>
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
      >{{ item.text }}</bdi>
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
    <button
      v-if="canReply"
      type="button"
      class="chatReplyButton"
      :aria-label="t('Twitch Chat.Reply To', { name: item.message.name })"
      :title="t('Twitch Chat.Reply To', { name: item.message.name })"
      @click="emit('reply', item.message)"
    >
      <FtIcon
        :icon="['fas', 'reply']"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

defineProps({
  /** A message as TwitchChat renders it */
  item: { type: Object, required: true },
  canReply: { type: Boolean, default: false },
  /** The thread that shows the message, null in the chat */
  threadId: { type: String, default: null }
})
const emit = defineEmits(['reply', 'open-thread'])
const { t } = useI18n()
</script>

<style scoped src="./TwitchChatMessage.css" />
