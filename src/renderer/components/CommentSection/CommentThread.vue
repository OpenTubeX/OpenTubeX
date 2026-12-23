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
      @click="toggleCommentReplies(index)"
      @keydown.space.stop
      @keyup.space.stop
    />
    <p
      v-if="highlighted"
      class="highlightedCommentBadge"
    >
      {{ $t('Comments.Highlighted comment') }}
    </p>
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
      v-if="commentTreeHasPersonalPin(comment)"
      class="commentPinned commentPersonalPin"
    >
      <FtIcon
        :icon="['fas', 'thumbtack']"
        aria-hidden="true"
      />
      <template v-if="isPersonallyPinned">
        {{ $t('Comments.Pinned by you') }}
      </template>
      <template v-else>
        {{ $t('Comments.A reply is pinned') }}
      </template>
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
        @click="togglePersonalCommentPin(comment.id, comment)"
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
      v-if="canUseYouTubeComments && editing"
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
    <CommentComposer
      v-if="canUseYouTubeComments && replying"
      class="replyComposer"
      :parent-id="comment.id"
      @done="youTubeComments.closeReply(comment.id)"
    />
    <div
      v-if="index !== null && showReplyToggle"
      class="commentReplyContinuation commentReplyRootToggle"
    >
      <button
        type="button"
        class="commentReplyContinuationButton"
        aria-expanded="false"
        :aria-label="replyAccessibleLabel"
        :disabled="isReplyLoading"
        @click="toggleCommentReplies(index)"
      >
        <FtLoader
          v-if="isReplyLoading"
          inline
          size="18px"
          :label="$t('Comments.Getting comment replies, please wait')"
          :tab-loading-indicator="false"
        />
        <template v-else>
          <span class="commentReplyToggleLabel">
            <FtRetryImage
              v-if="comment.hasOwnerReplied && channelThumbnail"
              :fallback-icon="['fas', 'circle-user']"
              :src="channelThumbnail"
              class="commentReplyOwnerThumbnail"
              aria-hidden="true"
            />
            <span
              v-if="comment.hasOwnerReplied && channelThumbnail"
              class="commentReplyOwnerSeparator"
              aria-hidden="true"
            >•</span>
            <span class="commentReplyToggleText">{{ replyToggleText }}</span>
          </span>
          <FtIcon
            :icon="['fas', 'angle-down']"
            aria-hidden="true"
          />
        </template>
      </button>
    </div>
    <div
      v-if="showReplies"
      class="commentReplies"
    >
      <CommentReply
        v-for="node in replyNodes"
        :key="node.reply.id"
        :node="node"
        root-level
        :enable-channel-links="enableChannelLinks"
        :hide-comment-likes="hideCommentLikes"
        :hide-comment-photos="hideCommentPhotos"
        :subscribed-channel-ids="subscribedChannelIds"
        :channel-thumbnail="channelThumbnail"
        :loading-reply-ids="loadingReplyIds"
        :loading-translation-ids="loadingTranslationIds"
        :translation-enabled="translationEnabled"
        :translation-language="translationLanguage"
        :translation-language-name="translationLanguageName"
        :comment-translation-ignored-languages="commentTranslationIgnoredLanguages"
        :auto-translate="autoTranslateComments"
        :highlighted-comment-id="highlightedCommentId"
        :highlight="searchQuery"
        :personal-pinned-comment-ids="personalPinnedCommentIds"
        :filtering="filtering"
        :shorten-view-counts="shortenViewCounts"
        :parent-toggle-label="replyAccessibleLabel"
        :can-toggle-parent="index !== null && !filtering && !isReplyLoading"
        @toggle-parent="toggleCommentReplies(index)"
        @replies-toggled="clampScroll"
        @copy-youtube-link="copyCommentYoutubeLink"
        @get-more-replies="getCommentReplies(index, $event)"
        @toggle-personal-pin="togglePersonalCommentPin($event, comment)"
        @timestamp-event="onTimestamp"
        @translate-comment="toggleCommentTranslation"
        @translate-comment-automatically="translateCommentAutomatically"
        @translation-unavailable="restoreCommentTranslation"
      />
      <div
        v-if="index !== null && showReplyContinuation"
        class="commentReplyContinuation"
      >
        <button
          type="button"
          class="commentReplyContinuationButton"
          :disabled="isReplyLoading"
          @click="getCommentReplies(index)"
        >
          <FtLoader
            v-if="isReplyLoading"
            inline
            size="18px"
            :label="$t('Comments.Getting comment replies, please wait')"
            :tab-loading-indicator="false"
          />
          <template v-else>
            <span>{{ $t("Comments.Show More Replies") }}</span>
            <FtIcon
              :icon="['fas', 'angle-down']"
              aria-hidden="true"
            />
          </template>
        </button>
      </div>
      <div
        v-if="index !== null && !filtering && comment.numReplies > 0"
        class="commentReplyContinuation"
      >
        <button
          type="button"
          class="commentReplyContinuationButton"
          aria-expanded="true"
          @click="toggleCommentReplies(index)"
        >
          <span>{{ replyToggleText }}</span>
          <FtIcon
            :icon="['fas', 'angle-up']"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import CommentAccountActions from './CommentAccountActions.vue'
import CommentComposer from './CommentComposer.vue'
import CommentDate from './CommentDate.vue'
import CommentImageAttachment from './CommentImageAttachment.vue'
import CommentReply from './CommentReply.vue'
import CommentTranslationButton from './CommentTranslationButton.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtTimestampCatcher from '../FtTimestampCatcher.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'

import { commentThreadKey, commentThreadNearKey, observeNearViewport, vFilteredCommentThreadLine } from './commentThreads'
import { useCommentWatching } from './commentWatching'
import { youTubeCommentsKey } from './youTubeComments'
import { getCommentReplyAccessibleLabel, getCommentReplyCount } from '../../helpers/comment-replies'
import { formatViewCount } from '../../helpers/utils'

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
  },
  // Its comment box is open.
  replying: {
    type: Boolean,
    default: false
  },
  editing: {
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
  loadingReplyIds,
  loadingTranslationIds,
  translationEnabled,
  translationLanguage,
  translationLanguageName,
  commentTranslationIgnoredLanguages,
  autoTranslateComments,
  highlightedCommentId,
  searchQuery,
  filtering,
  creatorCommentsOnly,
  canUseYouTubeComments,
  commentTreeHasPersonalPin,
  togglePersonalCommentPin,
  toggleCommentReplies,
  getCommentReplies,
  copyCommentYoutubeLink,
  onTimestamp,
  toggleCommentTranslation,
  translateCommentAutomatically,
  restoreCommentTranslation,
  clampScroll
} = inject(commentThreadKey)

// A pinned comment can keep a creator avatar from an Invidious instance that is gone.
// Fresh comment data, such as the live comment replacing a pinned snapshot, retries it.
const failedCreatorThumbnailComment = shallowRef(null)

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

const isReplyLoading = computed(() => loadingReplyIds.has(props.comment.id))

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

<style scoped src="./CommentSection.css" />
