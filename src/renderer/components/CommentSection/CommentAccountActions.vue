<template>
  <span class="commentAccountActions">
    <button
      type="button"
      class="commentAccountAction"
      :aria-pressed="rating === 'LIKE'"
      :aria-label="hideCount
        ? t('YouTube Account.Like')
        : t('Display Label', { label: t('YouTube Account.Like'), value: formattedLikeCount })"
      :title="t('YouTube Account.Like')"
      @click="rate('LIKE')"
    >
      <FtIcon
        :icon="['fas', rating === 'LIKE' ? 'thumbs-up-filled' : 'thumbs-up']"
        aria-hidden="true"
      />
      <span v-if="!hideCount">{{ formattedLikeCount }}</span>
    </button>
    <button
      type="button"
      class="commentAccountAction"
      :aria-pressed="rating === 'DISLIKE'"
      :aria-label="t('YouTube Account.Dislike')"
      :title="t('YouTube Account.Dislike')"
      @click="rate('DISLIKE')"
    >
      <FtIcon
        :icon="['fas', rating === 'DISLIKE' ? 'thumbs-down-filled' : 'thumbs-down']"
        aria-hidden="true"
      />
    </button>
    <button
      type="button"
      class="commentAccountAction"
      :aria-expanded="comments.replyingTo.value === comment.id"
      @click="toggleReply"
    >
      <FtIcon
        :icon="['fas', 'reply']"
        aria-hidden="true"
      />
      {{ t('YouTube Account.Reply') }}
    </button>
    <button
      v-if="isOwnComment"
      type="button"
      class="commentAccountAction"
      :aria-label="t('YouTube Account.Edit Comment')"
      :title="t('YouTube Account.Edit Comment')"
      :aria-expanded="comments.editing.value === comment.id"
      @click="toggleEdit"
    >
      <FtIcon
        :icon="['fas', 'pen-to-square']"
        aria-hidden="true"
      />
    </button>
    <button
      v-if="isOwnComment"
      type="button"
      class="commentAccountAction"
      :aria-label="t('YouTube Account.Delete Comment')"
      :title="t('YouTube Account.Delete Comment')"
      :disabled="deleting"
      @click="showDeletePrompt = true"
    >
      <FtIcon
        :icon="['fas', 'trash']"
        aria-hidden="true"
      />
    </button>
    <FtPrompt
      v-if="showDeletePrompt"
      :label="t('YouTube Account.Delete Comment Confirmation')"
      :option-names="[t('YouTube Account.Delete Comment'), t('Cancel')]"
      :option-values="['delete', 'cancel']"
      :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
      is-first-option-destructive
      autosize
      @click="handleDeletePrompt"
    />
  </span>
</template>

<script setup>
import { computed, inject, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtPrompt from '../FtPrompt/FtPrompt.vue'

import store from '../../store/index'
import { ERROR_TOAST_ICON, formatNumber, showToast } from '../../helpers/utils'
import { isRoundedNumber } from '../../helpers/viewCounts'
import { performYouTubeCommentAction } from '../../helpers/api/youtube-account'
import { getYouTubeChannelKey } from '../../helpers/youtube-account-state'
import { getCommentRating, getShownCommentLikeCount, rateComment } from '../../helpers/accountRatings'
import { youTubeCommentsKey } from './youTubeComments'

const props = defineProps({
  comment: { type: Object, required: true },
  hideCount: { type: Boolean, default: false },
  shortenViewCounts: { type: Boolean, default: false }
})
const { t } = useI18n()
const comments = inject(youTubeCommentsKey)

const rating = computed(() => getCommentRating(props.comment.id) ?? 'INDIFFERENT')
const likeCount = computed(() => getShownCommentLikeCount(props.comment.id, props.comment.likes ?? 0))
// A count YouTube rounded stays rounded with the likes made here, like on YouTube.
const formattedLikeCount = computed(() => formatNumber(likeCount.value,
  props.shortenViewCounts && isRoundedNumber(props.comment.likes ?? 0) ? { notation: 'compact' } : undefined))
const isOwnComment = computed(() => (comments.channelId.value !== null && props.comment.authorId === comments.channelId.value) ||
  (comments.postedBy.has(props.comment.id) && comments.postedBy.get(props.comment.id) === getYouTubeChannelKey(store.getters.getYouTubeAccount)))

const deleting = ref(false)
const showDeletePrompt = ref(false)

/** @param {'LIKE' | 'DISLIKE'} type */
function rate(type) {
  rateComment(props.comment.id, comments.target.value, type, props.comment.likes ?? 0)
}

function toggleReply() {
  comments.replyingTo.value = comments.replyingTo.value === props.comment.id ? null : props.comment.id
}

function toggleEdit() {
  comments.editing.value = comments.editing.value === props.comment.id ? null : props.comment.id
}

/** @param {'delete' | 'cancel' | null} value */
async function handleDeletePrompt(value) {
  showDeletePrompt.value = false
  if (value !== 'delete') return

  deleting.value = true
  try {
    await performYouTubeCommentAction('delete', props.comment.id, comments.target.value)
    comments.removeComment(props.comment.id)
    showToast({ message: t('YouTube Account.Comment Deleted'), icon: ['fas', 'trash'] })
  } catch (error) {
    console.error(error)
    showToast({
      message: t('YouTube Account.Delete Comment Failed', { error: error?.message ?? String(error) }),
      icon: ERROR_TOAST_ICON
    })
  } finally {
    deleting.value = false
  }
}
</script>

<style scoped>
.commentAccountActions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.commentAccountAction {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-block-size: 32px;
  padding-block: 4px;
  padding-inline: 8px;
  border: 0;
  border-radius: var(--shape-corner-full);
  background: none;
  color: inherit;
  cursor: pointer;
  font: inherit;
}

@media (hover: hover) {
  .commentAccountAction:hover:not(:disabled) {
    background-color: var(--side-nav-hover-color);
  }
}

.commentAccountAction:focus-visible {
  background-color: var(--side-nav-hover-color);
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.commentAccountAction[aria-pressed='true'] {
  color: var(--primary-color);
}

.commentAccountAction:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

@media (any-pointer: coarse), (width <= 680px) {
  .commentAccountAction {
    min-block-size: var(--phone-touch-target, 48px);
  }
}
</style>
