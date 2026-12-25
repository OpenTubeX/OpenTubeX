<template>
  <component
    :is="enableChannelLinks ? 'router-link' : 'div'"
    :to="`/channel/${comment.authorLink}`"
    :data-tab-title="comment.author"
    :aria-label="enableChannelLinks ? comment.author : null"
    tabindex="-1"
  >
    <!-- Hide comment photo only if it isn't the video uploader -->
    <div
      v-if="!comment.authorThumb || (hideCommentPhotos && !comment.isOwner)"
      class="commentThumbnailHidden"
      dir="auto"
    >
      {{ comment.author.substring(1, 2) }}
    </div>
    <FtRetryImage
      v-else
      :fallback-icon="['fas', 'circle-user']"
      :src="comment.authorThumb"
      class="commentThumbnail"
    />
  </component>
  <p
    v-if="comment.isPinned"
    class="commentPinned"
  >
    <FtIcon
      :icon="['fas', 'thumbtack']"
    />
    {{ $t("Comments.Pinned by") }} <bdi>{{ channelName }}</bdi>
  </p>
  <p
    v-if="isPersonallyPinned || hasPinnedReply"
    class="commentPinned commentPersonalPin"
  >
    <FtIcon
      :icon="['fas', 'thumbtack']"
      aria-hidden="true"
    />
    {{ isPersonallyPinned ? $t('Comments.Pinned by you') : $t('Comments.A reply is pinned') }}
  </p>
  <p
    class="commentAuthorWrapper"
  >
    <component
      :is="enableChannelLinks ? 'router-link' : 'span'"
      class="commentAuthor"
      dir="auto"
      :class="{
        commentOwner: comment.isOwner
      }"
      :to="`/channel/${comment.authorLink}`"
      :data-tab-title="comment.author"
    >
      <template
        v-for="(segment, segmentIndex) in authorSearchSegments"
        :key="segmentIndex"
      >
        <mark v-if="segment.highlighted">{{ segment.text }}</mark>
        <template v-else>
          {{ segment.text }}
        </template>
      </template>
    </component>
    <FtVerifiedBadge
      :verified="comment.authorVerified"
      :artist="comment.authorVerifiedArtist"
    />
    <FtRetryImage
      v-if="comment.isMember && typeof comment.memberIconUrl === 'string'"
      :fallback-icon="['fas', 'user-check']"
      :src="comment.memberIconUrl"
      :title="$t('Comments.Member')"
      :aria-label="$t('Comments.Member')"
      class="commentMemberIcon"
      alt=""
    />
    <FtIcon
      v-if="subscribedChannelIds.has(comment.authorId)"
      :icon="['fas', 'user-check-filled']"
      class="commentSubscribedIcon"
      role="img"
      :title="$t('Comments.Subscribed')"
      :aria-label="$t('Comments.Subscribed')"
    />
    <CommentDate :comment="comment" />
    <button
      type="button"
      class="commentPinButton"
      :class="{ active: isPersonallyPinned }"
      :title="personalPinActionLabel"
      :aria-label="personalPinActionLabel"
      :aria-pressed="isPersonallyPinned"
      @click="togglePersonalCommentPin(comment.id, rootComment)"
    >
      <FtIcon
        :icon="['fas', isPersonallyPinned ? 'thumbtack-slash' : 'thumbtack']"
      />
    </button>
    <button
      v-if="canWatchComments && comment.authorId"
      type="button"
      class="commentWatchButton"
      :class="{ active: isCommentWatched(comment) }"
      :title="watchLabel(comment)"
      :aria-label="watchLabel(comment)"
      :aria-pressed="isCommentWatched(comment)"
      @click="toggleCommentWatch(comment)"
    >
      <FtIcon
        :icon="['fas', isCommentWatched(comment) ? 'bell' : 'bell-outline']"
      />
    </button>
    <button
      type="button"
      class="commentCopyLink"
      :title="$t('Video.Copy YouTube Link')"
      :aria-label="$t('Video.Copy YouTube Link')"
      @click="copyCommentYoutubeLink(comment.id)"
    >
      <FtIcon
        :icon="['fas', 'link']"
      />
    </button>
  </p>
  <CommentComposer
    v-if="editing"
    class="editComposer"
    :edit-comment="comment"
    @done="youTubeComments.closeEdit(comment.id)"
  />
  <FtTimestampCatcher
    v-else
    class="commentText"
    :input-html="translationEnabled && comment.showTranslated && comment.translatedLanguage === translationLanguage
      ? comment.translatedText
      : comment.text"
    :highlight="searchQuery"
    @timestamp-event="onTimestamp"
  />
  <CommentTranslationButton
    v-if="translationEnabled && comment.translationText"
    :comment="comment"
    :loading="loadingTranslationIds.has(comment.id)"
    :target-language="translationLanguage"
    :target-language-name="translationLanguageName"
    :ignored-languages="commentTranslationIgnoredLanguages"
    :automatic="autoTranslateComments"
    @translate-comment="toggleCommentTranslation"
    @translate-comment-automatically="translateCommentAutomatically"
    @translation-unavailable="restoreCommentTranslation"
  />
  <CommentImageAttachment
    v-if="comment.imageAttachment"
    :attachment="comment.imageAttachment"
  />
  <p class="commentLikeCount">
    <CommentAccountActions
      v-if="canUseYouTubeComments"
      :comment="comment"
      :hide-count="hideCommentLikes"
      :shorten-view-counts="shortenViewCounts"
    />
    <template
      v-else-if="!hideCommentLikes"
    >
      <FtIcon
        :icon="['fas', 'thumbs-up']"
      />
      {{ formatViewCount(comment.likes, shortenViewCounts) }}
    </template>
    <span
      v-if="comment.isHearted"
      class="commentHeartBadge"
      role="img"
      :title="$t('Comments.Hearted')"
      :aria-label="$t('Comments.Hearted')"
    >
      <FtRetryImage
        :fallback-icon="['fas', 'circle-user']"
        :src="comment.creatorThumbnail && failedCreatorThumbnailComment !== comment ? comment.creatorThumbnail : channelThumbnail"
        class="commentHeartBadgeImg"
        alt=""
        @error="failedCreatorThumbnailComment = comment"
      />
      <FtIcon
        :icon="['fas', 'heart-filled']"
        class="commentHeartBadgeWhite"
      />
      <FtIcon
        :icon="['fas', 'heart-filled']"
        class="commentHeartBadgeRed"
      />
    </span>
  </p>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import CommentAccountActions from './CommentAccountActions.vue'
import CommentComposer from './CommentComposer.vue'
import CommentDate from './CommentDate.vue'
import CommentImageAttachment from './CommentImageAttachment.vue'
import CommentTranslationButton from './CommentTranslationButton.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtTimestampCatcher from '../FtTimestampCatcher.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'

import { commentThreadKey } from './commentThreads'
import { useCommentWatching } from './commentWatching'
import { youTubeCommentsKey } from './youTubeComments'
import { formatViewCount } from '../../helpers/utils'

// What a comment or reply shows, from its avatar to its likes.
const props = defineProps({
  comment: {
    type: Object,
    required: true
  },
  /** The top-level comment of the thread, which can be the comment itself */
  rootComment: {
    type: Object,
    required: true
  },
  hasPinnedReply: {
    type: Boolean,
    default: false
  }
})

const { t } = useI18n()
const youTubeComments = inject(youTubeCommentsKey)
const { canWatchComments, isCommentWatched, watchLabel, toggleCommentWatch } = useCommentWatching(youTubeComments)
const {
  channelName,
  channelThumbnail,
  enableChannelLinks,
  hideCommentPhotos,
  hideCommentLikes,
  shortenViewCounts,
  subscribedChannelIds,
  personalPinnedCommentIds,
  loadingTranslationIds,
  translationEnabled,
  translationLanguage,
  translationLanguageName,
  commentTranslationIgnoredLanguages,
  autoTranslateComments,
  searchQuery,
  canUseYouTubeComments,
  togglePersonalCommentPin,
  copyCommentYoutubeLink,
  onTimestamp,
  toggleCommentTranslation,
  translateCommentAutomatically,
  restoreCommentTranslation
} = inject(commentThreadKey)

const editing = computed(() => canUseYouTubeComments.value && youTubeComments.editing.value === props.comment.id)

// A pinned comment can keep a creator avatar from an Invidious instance that is gone.
// Fresh comment data, such as the live comment replacing a pinned snapshot, retries it.
const failedCreatorThumbnailComment = shallowRef(null)

const isPersonallyPinned = computed(() => personalPinnedCommentIds.value.has(props.comment.id))

const personalPinActionLabel = computed(() => {
  return isPersonallyPinned.value
    ? t('Comments.Unpin comment by author', { author: props.comment.author })
    : t('Comments.Pin comment by author', { author: props.comment.author })
})

const authorSearchSegments = computed(() => {
  const author = props.comment.author
  const query = searchQuery.value
  if (query === '') {
    return [{ text: author, highlighted: false }]
  }

  const normalizedAuthor = author.toLocaleLowerCase()
  const segments = []
  let start = 0
  let matchIndex = normalizedAuthor.indexOf(query)

  while (matchIndex !== -1) {
    if (matchIndex > start) {
      segments.push({ text: author.slice(start, matchIndex), highlighted: false })
    }
    segments.push({
      text: author.slice(matchIndex, matchIndex + query.length),
      highlighted: true
    })
    start = matchIndex + query.length
    matchIndex = normalizedAuthor.indexOf(query, start)
  }

  if (start < author.length) {
    segments.push({ text: author.slice(start), highlighted: false })
  }

  return segments
})
</script>

<style scoped src="./CommentBody.css" />
