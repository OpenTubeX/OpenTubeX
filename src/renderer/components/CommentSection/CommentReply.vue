<template>
  <div
    :id="`comment-${node.reply.id}`"
    class="commentReplyBranch"
    :class="{
      commentReplyBranchRoot: rootLevel,
      commentReplyBranchCapped: depth >= MAX_INDENTED_REPLY_DEPTH,
      highlightedCommentBranch: reply.id === highlightedCommentId
    }"
  >
    <component
      :is="canToggleParent ? 'button' : 'span'"
      class="commentReplyConnector"
      :class="{ commentReplyConnectorToggle: canToggleParent }"
      :type="canToggleParent ? 'button' : undefined"
      :aria-hidden="canToggleParent ? undefined : true"
      :aria-label="canToggleParent ? parentToggleLabel : undefined"
      :tabindex="canToggleParent ? -1 : undefined"
      @click="canToggleParent && emit('toggle-parent')"
      @keydown.space.stop
      @keyup.space.stop
    />
    <button
      v-if="hasReplyChildren && !filtering"
      type="button"
      class="commentThreadLineToggle commentReplyLineToggle"
      :aria-label="replyToggleLabel"
      :aria-expanded="showReplyChildren"
      @click="toggleReplyChildren"
      @keydown.space.stop
      @keyup.space.stop
    />
    <div
      class="comment commentReplyContent"
      :class="{ highlightedComment: reply.id === highlightedCommentId }"
    >
      <p
        v-if="reply.id === highlightedCommentId"
        class="highlightedCommentBadge"
      >
        {{ $t('Comments.Highlighted reply') }}
      </p>
      <span
        v-if="hasReplyChildren"
        class="commentReplyChildStem"
        aria-hidden="true"
      />
      <CommentBody
        :comment="reply"
        :root-comment="rootComment"
      />
      <!-- Replies to replies nest under them, mentioning the author, as on YouTube. -->
      <CommentComposer
        v-if="replying"
        class="replyComposer"
        :parent-id="reply.id"
        :initial-mention="reply.author.startsWith('@') && reply.authorId ? { handle: reply.author, channelId: reply.authorId } : null"
        @posted="childrenCollapsed = false"
        @done="youTubeComments.closeReply(reply.id)"
      />
    </div>
    <div
      v-if="hasReplyChildren"
      class="commentReplyChildren"
    >
      <template v-if="showReplyChildren">
        <CommentReply
          v-for="child in node.children"
          :key="child.reply.id"
          :node="child"
          :depth="depth + 1"
          :root-comment="rootComment"
          :parent-toggle-label="replyToggleLabel"
          :can-toggle-parent="!filtering"
          @toggle-parent="toggleReplyChildren"
        />
        <CommentReplyButton
          v-if="!filtering && (replyLoads.has(reply.id) || (reply.dataType === 'local' && reply.hasReplyToken))"
          :loading="replyLoads.has(reply.id)"
          @click="getCommentReplies(rootComment, reply.id)"
        />
      </template>
      <CommentReplyButton
        v-if="!filtering && !showReplyChildren"
        aria-expanded="false"
        @click="toggleReplyChildren"
        @keydown.space.stop
        @keyup.space.stop
      >
        <span>{{ replyToggleLabel }}</span>
      </CommentReplyButton>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import CommentBody from './CommentBody.vue'
import CommentComposer from './CommentComposer.vue'
import CommentReplyButton from './CommentReplyButton.vue'
import { commentThreadKey } from './commentThreads'
import { youTubeCommentsKey } from './youTubeComments'
import { getCommentReplyCount } from '../../helpers/comment-replies'

// Narrow comment sections stop indenting replies below this depth.
const MAX_INDENTED_REPLY_DEPTH = 3

const { t } = useI18n()
const youTubeComments = inject(youTubeCommentsKey)
const { canUseYouTubeComments, replyLoads, highlightedCommentId, filtering, getCommentReplies } = inject(commentThreadKey)

const props = defineProps({
  node: {
    type: Object,
    required: true
  },
  /** The top-level comment of the thread */
  rootComment: {
    type: Object,
    required: true
  },
  rootLevel: {
    type: Boolean,
    default: false
  },
  depth: {
    type: Number,
    default: 1
  },
  parentToggleLabel: {
    type: String,
    required: true
  },
  canToggleParent: {
    type: Boolean,
    required: true
  }
})

const emit = defineEmits(['toggle-parent'])

// The reply list keys by ID, so a saved edit can hand this component a new reply object.
const reply = computed(() => props.node.reply)
const childrenCollapsed = ref(false)
const replying = computed(() => canUseYouTubeComments.value && youTubeComments.replyingTo.value === reply.value.id)
const hasReplyChildren = computed(() => {
  return props.node.children.length > 0 ||
    (!filtering.value && (
      (reply.value.dataType === 'local' && reply.value.hasReplyToken) ||
      replyLoads.has(reply.value.id)
    ))
})
const showReplyChildren = computed(() => hasReplyChildren.value && (!childrenCollapsed.value || filtering.value))
/** @param {{ children: object[] }} node */
function countReplyNodes(node) {
  return node.children.reduce((count, child) => count + 1 + countReplyNodes(child), 0)
}

const replyToggleLabel = computed(() => {
  // Replies nested by their mentions are only in the node's children.
  const replyCount = Math.max(getCommentReplyCount(reply.value), countReplyNodes(props.node))
  return showReplyChildren.value
    ? t('Comments.Hide {replyCount} replies', { replyCount }, replyCount)
    : t('Comments.Reply Count', { replyCount }, replyCount)
})

function toggleReplyChildren() {
  childrenCollapsed.value = !childrenCollapsed.value
}
</script>

<style scoped src="./Comment.css" />
<style scoped src="./CommentReply.css" />
