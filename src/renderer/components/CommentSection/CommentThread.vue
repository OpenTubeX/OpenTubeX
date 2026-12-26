<template>
  <div
    :id="index === null ? `comment-pinned-${comment.id}` : 'comment' + index"
    ref="root"
    v-filtered-comment-thread-line="filtering"
    class="comment commentThread"
    :class="{
      commentThreadExpanded: showReplies,
      commentThreadCollapsed: showReplyToggle,
      highlightedComment: highlighted
    }"
  >
    <button
      v-if="index !== null && !filtering && (showReplies || showReplyToggle)"
      type="button"
      class="commentThreadLineToggle"
      :aria-label="replyAccessibleLabel"
      :aria-expanded="!!comment.showReplies"
      :disabled="isReplyLoading"
      @click="toggleCommentReplies(comment)"
      @keydown.space.stop
      @keyup.space.stop
    />
    <p
      v-if="highlighted"
      class="highlightedCommentBadge"
    >
      {{ $t('Comments.Highlighted comment') }}
    </p>
    <CommentBody
      :comment="comment"
      :root-comment="comment"
      :has-pinned-reply="commentTreeHasPersonalPin(comment)"
    />
    <CommentComposer
      v-if="replying"
      class="replyComposer"
      :parent-id="comment.id"
      @done="youTubeComments.closeReply(comment.id)"
    />
    <CommentReplyButton
      v-if="index !== null && showReplyToggle"
      root-toggle
      :loading="isReplyLoading"
      aria-expanded="false"
      :aria-label="replyAccessibleLabel"
      @click="toggleCommentReplies(comment)"
    >
      <span class="commentReplyToggleLabel">
        <template v-if="comment.hasOwnerReplied && channelThumbnail">
          <FtRetryImage
            :fallback-icon="['fas', 'circle-user']"
            :src="channelThumbnail"
            class="commentReplyOwnerThumbnail"
            aria-hidden="true"
          />
          <span
            class="commentReplyOwnerSeparator"
            aria-hidden="true"
          >•</span>
        </template>
        <span class="commentReplyToggleText">{{ replyToggleText }}</span>
      </span>
    </CommentReplyButton>
    <div
      v-if="showReplies"
      class="commentReplies"
    >
      <CommentReply
        v-for="node in replyNodes"
        :key="node.reply.id"
        :node="node"
        :root-comment="comment"
        root-level
        :parent-toggle-label="replyAccessibleLabel"
        :can-toggle-parent="index !== null && !filtering && !isReplyLoading"
        @toggle-parent="toggleCommentReplies(comment)"
      />
      <CommentReplyButton
        v-if="index !== null && showReplyContinuation"
        :loading="isReplyLoading"
        @click="getCommentReplies(comment)"
      />
      <CommentReplyButton
        v-if="index !== null && !filtering && comment.numReplies > 0"
        icon="angle-up"
        aria-expanded="true"
        @click="toggleCommentReplies(comment)"
      >
        <span>{{ replyToggleText }}</span>
      </CommentReplyButton>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, provide, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import CommentBody from './CommentBody.vue'
import CommentComposer from './CommentComposer.vue'
import CommentReply from './CommentReply.vue'
import CommentReplyButton from './CommentReplyButton.vue'
import FtRetryImage from '../FtRetryImage.vue'

import { commentThreadKey, commentThreadNearKey, observeNearViewport, vFilteredCommentThreadLine } from './commentThreads'
import { youTubeCommentsKey } from './youTubeComments'
import { getCommentReplyAccessibleLabel, getCommentReplyCount } from '../../helpers/comment-replies'

// A top-level comment with its replies. Each thread renders on its own, so
// loading, translating or expanding one thread leaves the other loaded threads
// as they are.
const props = defineProps({
  comment: {
    type: Object,
    required: true
  },
  // The thread's position in the loaded comments, or null for a personally
  // pinned thread that only shows from its saved snapshot.
  index: {
    type: Number,
    default: null
  },
  replyNodes: {
    type: Array,
    required: true
  },
  highlighted: {
    type: Boolean,
    default: false
  }
})

const { t } = useI18n()
const youTubeComments = inject(youTubeCommentsKey)
const {
  channelName,
  channelThumbnail,
  replyLoads,
  filtering,
  creatorCommentsOnly,
  canUseYouTubeComments,
  commentTreeHasPersonalPin,
  toggleCommentReplies,
  getCommentReplies
} = inject(commentThreadKey)

const replying = computed(() => canUseYouTubeComments.value && youTubeComments.replyingTo.value === props.comment.id)

// The relative times in the thread and its replies follow the clock only
// while the thread is near the viewport.
const near = ref(true)
provide(commentThreadNearKey, near)
const root = useTemplateRef('root')
let stopObservingNear = null
onMounted(() => {
  stopObservingNear = observeNearViewport(root.value, isNear => { near.value = isNear })
})
onBeforeUnmount(() => stopObservingNear?.())

const isReplyLoading = computed(() => replyLoads.has(props.comment.id))

const shouldLoadFilteredCreatorReplies = computed(() => {
  return creatorCommentsOnly.value &&
    props.comment.hasOwnerReplied &&
    props.replyNodes.length === 0
})

const showReplyToggle = computed(() => {
  if (props.comment.numReplies <= 0 || props.comment.showReplies) {
    return false
  }

  return !filtering.value || shouldLoadFilteredCreatorReplies.value
})

const showReplyContinuation = computed(() => {
  const canLoadMore = isReplyLoading.value || props.comment.hasReplyToken
  return canLoadMore && (!filtering.value || shouldLoadFilteredCreatorReplies.value)
})

const showReplies = computed(() => {
  return (props.replyNodes.length > 0 && (props.comment.showReplies || filtering.value)) ||
    (props.comment.showReplies && showReplyContinuation.value)
})

const replyToggleText = computed(() => {
  const replyCount = getCommentReplyCount(props.comment)

  if (props.comment.showReplies) {
    return t('Comments.Hide {replyCount} replies', { replyCount }, replyCount)
  }

  return t('Comments.Reply Count', { replyCount }, replyCount)
})

const replyAccessibleLabel = computed(() => getCommentReplyAccessibleLabel(props.comment, t, channelName.value))
</script>

<style scoped src="./Comment.css" />
