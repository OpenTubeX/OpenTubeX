<template>
  <div
    class="comment"
    :class="[{ mention: item.mention, deleted: item.deleted, highlighted: item.highlighted, accented: Boolean(item.accent) || item.highlighted }, item.accent ? `accent-${item.accent}` : null]"
    :data-message-id="item.message.id"
    :data-translatable="canTranslate ? '' : null"
  >
    <!-- Like on Twitch, subscriptions, raids, and other events say what happened above what the viewer added. -->
    <p
      v-if="item.notice"
      class="chatNotice"
    >
      <span
        v-if="item.timestamp && !item.showContent"
        class="liveChatTimestamp"
      >{{ item.timestamp }}</span>
      <FtIcon
        class="chatNoticeIcon"
        :icon="['fas', item.notice.icon]"
        aria-hidden="true"
      />
      <span class="chatNoticeText">{{ item.notice.before }}<button
        v-if="item.notice.target"
        type="button"
        class="chatName"
        :style="{ color: item.notice.target.color }"
        dir="auto"
        @click="openUser(item.notice.target, $event)"
      >{{ item.notice.target.name }}</button>{{ item.notice.after }}</span>
    </p>
    <p
      v-if="item.label"
      class="chatLabel"
    >
      <FtIcon
        class="chatNoticeIcon"
        :icon="['fas', item.label.icon]"
        aria-hidden="true"
      />
      {{ item.label.text }}
    </p>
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
      <bdi
        class="chatReplyParentText"
        :class="{ deleted: item.message.reply.deleted }"
      >{{ item.message.reply.deleted ? t('Twitch Chat.Message Deleted') : item.message.reply.text }}</bdi>
    </component>
    <p
      v-if="item.showContent"
      class="chatContent"
    >
      <span
        v-if="item.timestamp"
        class="liveChatTimestamp"
      >{{ item.timestamp }}</span>
      <!-- A message sent in another channel that shares the chat shows that channel's avatar, like on Twitch. -->
      <img
        v-if="item.source?.avatar"
        class="chatSource"
        :src="item.source.avatar"
        :alt="t('Twitch Chat.Sent In', { name: item.source.name })"
        :title="t('Twitch Chat.Sent In', { name: item.source.name })"
        referrerpolicy="no-referrer"
        decoding="async"
      >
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
      <!-- The name opens the card of who wrote it. Spaces around it would show underlined. -->
      <!-- eslint-disable vue/multiline-html-element-content-newline -->
      <button
        type="button"
        class="chatName channelName"
        :style="{ color: item.nameColor }"
        dir="auto"
        @click="openUser({ login: item.message.login, name: item.message.name, color: item.nameColor }, $event)"
      >{{ item.message.name }}</button>
      <!-- eslint-enable vue/multiline-html-element-content-newline -->
      <button
        v-if="item.deleted && !revealed"
        type="button"
        class="chatDeletedToggle"
        @click="revealed = true"
      >
        {{ t('Twitch Chat.Message Deleted') }}
        <span class="chatDeletedHint">{{ t('Video.Click to Reveal') }}</span>
      </button>
      <bdi
        v-else-if="item.parts === null"
        class="chatMessage"
        :class="{ action: item.action }"
        :style="item.action ? { color: item.nameColor } : null"
      >{{ item.text }}</bdi>
      <bdi
        v-else
        class="chatMessage"
        :class="{ action: item.action }"
        :style="item.action ? { color: item.nameColor } : null"
      ><template
        v-for="(part, index) in item.parts"
        :key="index"
      ><span
        v-if="part.type === 'emote'"
        class="chatEmote"
        :class="{ giant: part.giant }"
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
      ></span><a
        v-else-if="part.type === 'link'"
        class="chatLink"
        :href="part.href"
        target="_blank"
        rel="noopener noreferrer"
      >{{ part.text }}</a><button
        v-else-if="part.type === 'mention'"
        type="button"
        class="chatMentionPart"
        @click="openUser({ login: part.login, name: part.text.slice(1), color: '' }, $event)"
      >{{ part.text }}</button><span
        v-else-if="part.type === 'cheer'"
        class="chatCheer"
        :style="{ color: part.color }"
        :title="part.text"
      ><img
        v-if="part.image"
        class="chatCheerImage"
        :src="part.image.src"
        :srcset="part.image.srcset"
        :alt="part.text"
        referrerpolicy="no-referrer"
        decoding="async"
      >{{ part.image ? part.bits : part.text }}</span><template v-else>{{ part.text }}</template></template></bdi>
    </p>
    <!-- Like the original, the translation of a deleted message shows only once revealed. -->
    <p
      v-if="translation?.status === 'loading' && (!item.deleted || revealed)"
      class="chatTranslation"
      role="status"
    >
      {{ t('Video.Translating Chat Message') }}
    </p>
    <p
      v-else-if="translation?.status === 'shown' && (!item.deleted || revealed)"
      class="chatTranslation"
      dir="auto"
    >
      <FtIcon
        class="chatTranslationIcon"
        :icon="['fas', 'language']"
        aria-hidden="true"
      />{{ translation.text }}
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
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

defineProps({
  /** A message as TwitchChat renders it */
  item: { type: Object, required: true },
  canReply: { type: Boolean, default: false },
  /** Whether the chat's Translate button can move into the message */
  canTranslate: { type: Boolean, default: false },
  /** @type {import('vue').PropType<import('../../composables/useChatTranslation').ChatTranslation | undefined>} */
  translation: { type: Object, default: undefined },
  /** The thread that shows the message, null in the chat */
  threadId: { type: String, default: null }
})
const emit = defineEmits(['reply', 'open-thread', 'open-user'])
const { t } = useI18n()
/** A deleted message shows what it said once clicked. */
const revealed = ref(false)

/**
 * @param {{ login: string, name: string, color: string }} user
 * @param {MouseEvent} event
 */
function openUser(user, event) {
  if (user.login) emit('open-user', user, event.currentTarget)
}
</script>

<style scoped src="../../components/WatchVideoLiveChat/chatRowButton.css" />
<style scoped src="./TwitchChatMessage.css" />
<style scoped src="../../components/WatchVideoLiveChat/chatMessage.css" />
