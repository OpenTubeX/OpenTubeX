<template>
  <FtCard
    class="card"
    :class="{ fullscreenCommentCard: fullscreenOverlay, phoneCommentCard: phonePanelHeader }"
  >
    <Teleport
      :to="phonePanelHeader || 'body'"
      :disabled="!phonePanelHeader"
    >
      <header
        v-if="fullscreenOverlay || phonePanelHeader"
        ref="commentHeader"
        class="fullscreenCommentHeader"
        :class="{ phoneCommentHeader: phonePanelHeader }"
      >
        <!-- Phones show only the count, so the actions fit beside it. -->
        <h3 :aria-label="phonePanelHeader ? commentsTitle : null">
          <FtIcon
            :icon="['fas', 'comment']"
            aria-hidden="true"
          />
          <span
            class="commentHeaderTitle"
            :title="commentsTitle"
          >{{ phonePanelHeader ? (formattedCommentCount || $t('Comments.Comments')) : commentsTitle }}</span>
        </h3>
        <div
          class="fullscreenCommentActions"
          @focusout="handleFullscreenActionsFocusout"
          @keydown.esc.stop.prevent="closeCommentMenus"
        >
          <CommentFilterMenu
            v-if="canUseCommentTools"
            ref="commentFilterMenu"
            :open="commentFilterMenuOpen"
            fullscreen
            :channel-thumbnail="channelThumbnail"
            :creator-comments-only="creatorCommentsOnly"
            :can-filter-own-comments="canFilterOwnComments"
            :account-thumbnail="accountThumbnail"
            :own-comments-only="ownCommentsOnly"
            :timestamp-comments-only="timestampCommentsOnly"
            :search-open="commentSearchOpen"
            @update:open="setCommentFilterMenuOpen"
            @toggle-search="toggleCommentSearch"
            @toggle-creator="toggleCreatorCommentsFilter"
            @toggle-own="toggleOwnCommentsFilter"
            @toggle-timestamps="toggleTimestampCommentsFilter"
          />
          <button
            v-if="canSortComments && !commentsDisabled && phoneHeaderOverflow < 2"
            type="button"
            class="fullscreenCommentAction"
            :class="{ active: sortMenuOpen }"
            :aria-label="$t('Global.Sort By')"
            :title="$t('Global.Sort By')"
            :disabled="offline"
            :aria-expanded="String(sortMenuOpen)"
            @click="toggleSortMenu($event.currentTarget)"
          >
            <FtIcon :icon="['fas', 'arrow-down-short-wide']" />
          </button>
          <button
            v-if="!commentsDisabled && !phoneHeaderOverflow"
            type="button"
            class="fullscreenCommentAction"
            :aria-label="$t('Comments.Reload Comments')"
            :title="$t('Comments.Reload Comments')"
            :disabled="offline"
            @click="reloadCommentData"
          >
            <FtIcon :icon="['fas', 'arrows-rotate']" />
          </button>
          <button
            v-if="!phonePanelHeader || (!commentsDisabled && !phoneHeaderOverflow)"
            type="button"
            class="fullscreenCommentAction"
            :aria-label="phonePanelHeader && !showComments ? $t('Comments.Click to View Comments') : $t('Comments.Hide Comments')"
            @click="phonePanelHeader ? toggleCommentVisibility() : emit('close-comments')"
          >
            <FtIcon :icon="['fas', phonePanelHeader ? (showComments ? 'eye-slash' : 'eye') : 'xmark']" />
          </button>
          <button
            v-if="phonePanelHeader && !commentsDisabled && phoneHeaderOverflow"
            type="button"
            class="fullscreenCommentAction"
            :aria-label="$t('More')"
            :title="$t('More')"
            aria-haspopup="menu"
            @click="openPhoneHeaderOverflowMenu($event.currentTarget)"
          >
            <FtIcon
              :icon="['fas', 'ellipsis-vertical']"
              aria-hidden="true"
            />
          </button>
          <div
            v-if="sortMenuOpen"
            class="fullscreenSortMenu"
          >
            <button
              v-for="(name, index) in sortNames"
              :key="sortValues[index]"
              class="commentSortOption"
              :disabled="offline"
              type="button"
              :class="{ selected: currentSortValue === sortValues[index] }"
              @click="handleSortChange(sortValues[index])"
            >
              <span>{{ name }}</span>
              <FtIcon
                v-if="currentSortValue === sortValues[index]"
                :icon="['fas', 'check']"
              />
            </button>
          </div>
        </div>
      </header>
    </Teleport>
    <div
      v-if="!fullscreenOverlay && !phonePanelHeader && showComments && !isLoading && commentEntries.length > 0"
      class="commentHeader"
    >
      <h3
        v-if="!phonePanelHeader"
        class="commentsTitle"
      >
        <span>{{ commentsTitle }}</span>
        <FtButton
          class="commentTitleAction"
          type="button"
          variant="text"
          size="extra-small"
          :icon="['fas', 'eye-slash']"
          :label="$t('Comments.Hide Comments')"
          @click="showComments = false"
          @keydown.space.enter.stop
          @keyup.space.stop
        />
      </h3>
      <div
        class="commentHeaderActions"
      >
        <CommentFilterMenu
          v-if="canUseCommentTools"
          ref="commentFilterMenu"
          :open="commentFilterMenuOpen"
          :channel-thumbnail="channelThumbnail"
          :creator-comments-only="creatorCommentsOnly"
          :can-filter-own-comments="canFilterOwnComments"
          :account-thumbnail="accountThumbnail"
          :own-comments-only="ownCommentsOnly"
          :timestamp-comments-only="timestampCommentsOnly"
          :search-open="commentSearchOpen"
          @update:open="setCommentFilterMenuOpen"
          @toggle-search="toggleCommentSearch"
          @toggle-creator="toggleCreatorCommentsFilter"
          @toggle-own="toggleOwnCommentsFilter"
          @toggle-timestamps="toggleTimestampCommentsFilter"
        />
        <FtIconButton
          :title="$t('Comments.Reload Comments')"
          :disabled="offline"
          :icon="['fas', 'arrows-rotate']"
          :size="14"
          :padding="8"
          class="reloadComments"
          @click="reloadCommentData"
        />
        <FtSelect
          v-if="canSortComments"
          :disabled="offline"
          :placeholder="$t('Global.Sort By')"
          :value="currentSortValue"
          :select-names="sortNames"
          :select-values="sortValues"
          :icon="['fas', 'arrow-down-short-wide']"
          @change="handleSortChange"
        />
      </div>
    </div>
    <div
      v-if="canUseCommentTools && commentSearchOpen"
      ref="commentSearch"
      class="commentTools"
      @keydown.esc.stop.prevent="closeCommentSearch"
    >
      <div class="commentSearchRow">
        <FtInput
          input-type="search"
          :label="$t('Comments.Search loaded comments')"
          :icon="['fas', 'magnifying-glass']"
          :placeholder="$t('Form Inputs.Search Text Hint')"
          :show-action-button="false"
          :value="commentSearchQuery"
          @input="updateCommentSearchQuery"
        />
        <button
          type="button"
          class="commentSearchClose"
          :class="fullscreenOverlay ? 'fullscreenCommentAction' : 'commentHeaderIconAction'"
          :aria-label="$t('Comments.Close search')"
          :title="$t('Comments.Close search')"
          @click="closeCommentSearch"
        >
          <FtIcon
            :icon="['fas', 'angle-up']"
            aria-hidden="true"
          />
        </button>
      </div>
      <p
        v-if="hasActiveCommentFilters"
        class="commentFilterCount"
        aria-live="polite"
      >
        {{ $t('Comments.Loaded comment search result count', {
          count: matchingCommentCount,
          total: loadedCommentCount
        }, matchingCommentCount) }}
      </p>
    </div>
    <div
      ref="commentsContentWrapper"
      v-overlay-scrollbars="commentsScrollInPanel"
      class="commentsContentWrapper"
      @scroll.passive="rememberFullscreenScroll"
    >
      <p
        v-if="commentsRefused && canPerformInitialCommentLoading"
        class="commentsRefused"
        role="status"
      >
        {{ $t('Comments.YouTube refused comments') }}
      </p>
      <FtButton
        v-if="canPerformInitialCommentLoading"
        class="getCommentsTitle"
        type="button"
        variant="tonal"
        :icon="['fas', 'comment']"
        :label="$t('Comments.Click to View Comments')"
        @click="getCommentData"
        @keydown.space.enter.stop
        @keyup.space.stop
      />
      <FtButton
        v-if="commentEntries.length > 0 && !isLoading && !showComments"
        class="getCommentsTitle"
        type="button"
        variant="tonal"
        :icon="['fas', 'comment']"
        :label="$t('Comments.Click to View Comments')"
        @click="showComments = true"
        @keydown.space.enter.stop
        @keyup.space.stop
      />
      <CommentComposer
        v-if="canUseYouTubeComments && showComments && !isLoading"
        class="topCommentComposer"
      />
      <div
        v-if="commentEntries.length > 0 && showComments"
        ref="commentsList"
      >
        <p
          v-if="nextTimedCommentTime"
          class="timedCommentsHint"
        >
          {{ visibleCommentEntries.length === 0
            ? $t('Comments.Timed comments appear as the video plays', { time: nextTimedCommentTime })
            : $t('Comments.Next timed comment at', { time: nextTimedCommentTime }) }}
        </p>
        <div
          v-for="({ comment, index, replyNodes }) in visibleCommentEntries"
          :id="index === null ? `comment-pinned-${comment.id}` : 'comment' + index"
          :key="comment.id"
          v-filtered-comment-thread-line="hasActiveCommentFilters"
          class="comment commentThread"
          :class="{
            commentThreadExpanded: shouldShowCommentReplies(comment, replyNodes),
            commentThreadCollapsed: shouldShowCommentReplyToggle(comment, replyNodes),
            highlightedComment: comment.id === highlightedCommentId
          }"
        >
          <button
            v-if="index !== null && !hasActiveCommentFilters && (shouldShowCommentReplies(comment, replyNodes) || shouldShowCommentReplyToggle(comment, replyNodes))"
            type="button"
            class="commentThreadLineToggle"
            :aria-label="commentReplyAccessibleLabel(comment)"
            :aria-expanded="!!comment.showReplies"
            :disabled="isReplyLoading(comment.id)"
            @click="toggleCommentReplies(index)"
            @keydown.space.stop
            @keyup.space.stop
          />
          <p
            v-if="comment.id === highlightedCommentId"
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
            <template v-if="isCommentPersonallyPinned(comment.id)">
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
                v-for="(segment, segmentIndex) in getCommentAuthorSearchSegments(comment.author)"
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
              v-if="isSubscribedToChannel(comment.authorId)"
              :icon="['fas', 'user-check']"
              class="commentSubscribedIcon"
              role="img"
              :title="$t('Comments.Subscribed')"
              :aria-label="$t('Comments.Subscribed')"
            />
            <span class="commentDate">
              {{ formatCommentTime(comment) }}
              <template v-if="comment.isEdited">
                {{ $t("Comments.Edited") }}
              </template>
            </span>
            <button
              type="button"
              class="commentPinButton"
              :class="{ active: isCommentPersonallyPinned(comment.id) }"
              :title="personalPinActionLabel(comment)"
              :aria-label="personalPinActionLabel(comment)"
              :aria-pressed="isCommentPersonallyPinned(comment.id)"
              @click="togglePersonalCommentPin(comment.id, comment)"
            >
              <FtIcon
                :icon="['fas', isCommentPersonallyPinned(comment.id) ? 'thumbtack-slash' : 'thumbtack']"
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
            v-if="canUseYouTubeComments && youTubeEditing === comment.id"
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
            :highlight="normalizedCommentSearchQuery"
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
              {{ formatCommentLikeCount(comment.likes) }}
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
                :src="channelThumbnail"
                class="commentHeartBadgeImg"
                alt=""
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
            v-if="canUseYouTubeComments && youTubeReplyingTo === comment.id"
            class="replyComposer"
            :parent-id="comment.id"
            @done="youTubeComments.closeReply(comment.id)"
          />
          <div
            v-if="index !== null && shouldShowCommentReplyToggle(comment, replyNodes)"
            class="commentReplyContinuation commentReplyRootToggle"
          >
            <button
              type="button"
              class="commentReplyContinuationButton"
              aria-expanded="false"
              :aria-label="commentReplyAccessibleLabel(comment)"
              :disabled="isReplyLoading(comment.id)"
              @click="toggleCommentReplies(index)"
            >
              <FtLoader
                v-if="isReplyLoading(comment.id)"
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
                  <span class="commentReplyToggleText">{{ toggleCommentRepliesLinkText(comment) }}</span>
                </span>
                <FtIcon
                  :icon="['fas', 'angle-down']"
                  aria-hidden="true"
                />
              </template>
            </button>
          </div>
          <div
            v-if="shouldShowCommentReplies(comment, replyNodes)"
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
              :highlight="normalizedCommentSearchQuery"
              :personal-pinned-comment-ids="personalPinnedCommentIds"
              :filtering="hasActiveCommentFilters"
              :shorten-view-counts="shortenViewCounts"
              :parent-toggle-label="commentReplyAccessibleLabel(comment)"
              :can-toggle-parent="index !== null && !hasActiveCommentFilters && !isReplyLoading(comment.id)"
              @toggle-parent="toggleCommentReplies(index)"
              @replies-toggled="clampCommentsScrollAfterRender"
              @copy-youtube-link="copyCommentYoutubeLink"
              @get-more-replies="getCommentReplies(index, $event)"
              @toggle-personal-pin="togglePersonalCommentPin($event, comment)"
              @timestamp-event="onTimestamp"
              @translate-comment="toggleCommentTranslation"
              @translate-comment-automatically="translateCommentAutomatically"
              @translation-unavailable="restoreCommentTranslation"
            />
            <div
              v-if="index !== null && shouldShowCommentReplyContinuation(comment, replyNodes)"
              class="commentReplyContinuation"
            >
              <button
                type="button"
                class="commentReplyContinuationButton"
                :disabled="isReplyLoading(comment.id)"
                @click="getCommentReplies(index)"
              >
                <FtLoader
                  v-if="isReplyLoading(comment.id)"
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
              v-if="index !== null && !hasActiveCommentFilters && comment.numReplies > 0"
              class="commentReplyContinuation"
            >
              <button
                type="button"
                class="commentReplyContinuationButton"
                aria-expanded="true"
                @click="toggleCommentReplies(index)"
              >
                <span>{{ toggleCommentRepliesLinkText(comment) }}</span>
                <FtIcon
                  :icon="['fas', 'angle-up']"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </div>
        <p
          v-if="visibleCommentEntries.length === 0 && (hasActiveCommentFilters || !isTimedSort)"
          class="noCommentFilterResults"
        >
          {{ $t('Comments.No loaded comments match your filters') }}
        </p>
      </div>
      <div
        v-else-if="commentsDisabled || (showComments && !isLoading)"
        class="noComments"
        :class="{ noCommentsMessageOnly: commentsDisabled || fullscreenOverlay || phonePanelHeader }"
      >
        <h3
          v-if="commentsDisabled"
          class="noCommentMsg"
        >
          {{ $t("Comments.Comments are turned off") }}
        </h3>
        <h3
          v-else-if="isPostComments"
          class="noCommentMsg"
        >
          {{ $t("Comments.There are no comments available for this post") }}
        </h3>
        <h3
          v-else
          class="noCommentMsg"
        >
          {{ $t("Comments.There are no comments available for this video") }}
        </h3>
        <div
          v-if="!fullscreenOverlay && !phonePanelHeader && !commentsDisabled"
          class="noCommentActions"
        >
          <FtIconButton
            :title="$t('Comments.Reload Comments')"
            :disabled="offline"
            :icon="['fas', 'arrows-rotate']"
            :size="12"
            :padding="8"
            class="reloadComments"
            @click="reloadCommentData"
          />
          <FtSelect
            v-if="canSortComments"
            :placeholder="$t('Global.Sort By')"
            :value="currentSortValue"
            :select-names="sortNames"
            :select-values="sortValues"
            :icon="['fas', 'arrow-down-short-wide']"
            @change="handleSortChange"
          />
        </div>
      </div>
      <FtLoader
        v-if="shouldShowAutoLoadMoreCommentsSpinner"
        :label="$t('Comments.Load More Comments')"
        compact
        :tab-loading-indicator="false"
      />
      <FtButton
        v-else-if="shouldShowManualLoadMoreComments"
        class="getMoreComments"
        type="button"
        variant="tonal"
        :icon="['fas', 'arrow-down']"
        :label="$t('Comments.Load More Comments')"
        @click="getMoreComments"
        @keydown.space.enter.stop
        @keyup.space.stop
      />
      <FtLoader
        v-if="isLoading"
        :tab-loading-indicator="false"
        class="commentLoader"
      />
      <!--
        Hidden while comments are disabled, so re-enabling them mounts a new
        sentinel whose observer reports its visibility and starts the load.
      -->
      <div
        v-if="!isLoading && !isLoadingMoreComments && !commentsDisabled"
        v-observe-visibility="observeVisibilityOptions"
        class="commentAutoLoadSentinel"
        :class="{ commentAutoLoadSpace: canAutomaticallyLoadMoreComments }"
      >
      <!--
        Dummy element to be observed by Intersection Observer
      -->
      </div>
    </div>
  </FtCard>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { inject, computed, nextTick, onBeforeUnmount, provide, reactive, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { isRendered } from '../../helpers/rendered'
import { useI18n } from 'vue-i18n'
import { ObserveVisibility as vObserveVisibility } from 'vue-observe-visibility'

import FtButton from '../FtButton/FtButton.vue'
import FtCard from '../ft-card/ft-card.vue'
import CommentAccountActions from './CommentAccountActions.vue'
import CommentComposer from './CommentComposer.vue'
import CommentFilterMenu from './CommentFilterMenu.vue'
import CommentReply from './CommentReply.vue'
import CommentTranslationButton from './CommentTranslationButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtTimestampCatcher from '../FtTimestampCatcher.vue'
import CommentImageAttachment from './CommentImageAttachment.vue'

import store from '../../store/index'
import { usesInvidiousApi } from '../../../apiBackends'
import { getSelectedYouTubeProfile, getYouTubeChannelKey, isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { createPostedComment, getEditedCommentFields, getRootCommentId, youTubeCommentsKey } from './youTubeComments'
import { useCommentWatching } from './commentWatching'
import { getWatchedComments } from '../../helpers/commentReplyNotifications'

import { debounce, formatDurationAsTimestamp, getInvidiousApiErrorMessage, showInvidiousFallbackToast, copyToClipboard, formatViewCount, getRelativeTimeFromDate, showApiErrorToast, showToast } from '../../helpers/utils'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { useTextTranslationSettings } from '../../composables/useTextTranslation'
import { queueAutomaticTranslation } from '../../helpers/comment-translations'
import {
  getCommentReplyAccessibleLabel,
  getCommentReplyCount,
  getReplyContinuationToken,
  getReplyLoadState,
  isEmptyReplyContinuation,
  isMissingReplyResponseError,
  shouldLoadInitialReplies
} from '../../helpers/comment-replies'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { openMobileContextMenu, usesMobileContextSheet } from '../../helpers/buttonMenu'
import { getYoutubeCommunityPostCommentUrl, getYoutubeVideoCommentUrl } from '../../helpers/share'
import {
  createCommentPinSnapshot,
  getCommentPinStorageKey,
  getCommentReplyPinMarker,
  hasPinnedCommentReply,
  loadCommentPins,
  mergePinnedCommentSnapshots,
  saveCommentPins
} from '../../helpers/commentPins'
import {
  CommentsRefusedError,
  EmptyCommentsPageError,
  getLocalCommunityPostComments,
  getLocalComments,
  getLocalTimedComments,
  parseLocalComment,
  parseLocalSubscriberCount,
  translateCommentText
} from '../../helpers/api/local'
import { getRequestLanguage, parseInRequestLanguage, setRequestLanguage } from '../../helpers/youtube-text'
import {
  getInvidiousCommunityPostCommentReplies,
  getInvidiousCommunityPostComments,
  invidiousGetCommentReplies,
  invidiousGetComments
} from '../../helpers/api/invidious'

const phonePanelHeader = inject('phonePanelHeader', null)
// Only the fullscreen dock and the phone sheet scroll the comments themselves.
// Elsewhere the page scrolls them, and a scroll container around them would
// clip the margin in which Chromium renders the `content-visibility: auto`
// threads ahead of time, so they would show up blank while scrolling in.
const commentsScrollInPanel = computed(() => !!(props.fullscreenOverlay || phonePanelHeader?.value))
const { locale, t } = useI18n()
const relativeTimeNow = useRelativeTimeClock()
const shortenViewCounts = computed(() => store.getters.getShortenViewCounts)

function formatCommentLikeCount(likeCount) {
  return formatViewCount(likeCount, shortenViewCounts.value)
}

function formatCommentTime(comment) {
  return comment.published
    // A comment posted since the clock last ticked would read "in a few seconds".
    ? getRelativeTimeFromDate(comment.published, false, true, Math.max(relativeTimeNow.value, comment.published))
    : comment.time
}

const props = defineProps({
  id: {
    type: String,
    required: true
  },
  channelName: {
    type: String,
    required: true
  },
  channelThumbnail: {
    type: String,
    required: true
  },
  isPostComments: {
    type: Boolean,
    default: false,
  },
  offline: {
    type: Boolean,
    default: false,
  },
  commentsDisabled: {
    type: Boolean,
    default: false,
  },
  postAuthorId: {
    type: String,
    default: null
  },
  showSortBy: {
    type: Boolean,
    default: true,
  },
  initialCommentCount: {
    type: Number,
    default: null,
  },
  fullscreenOverlay: {
    type: Boolean,
    default: false,
  },
  highlightedCommentId: {
    type: String,
    default: null,
  },
  // Shown with the account's comments in the list of watched comments.
  videoTitle: {
    type: String,
    default: '',
  },
  // Playback position in seconds (or a reactive getter), which the Timed sort follows.
  currentTime: {
    type: [Number, Function],
    default: null,
  }
})

const isLoading = ref(false)
const isLoadingMoreComments = ref(false)
const loadingReplyIds = ref(new Set())
const loadingTranslationIds = ref(new Set())
const showComments = ref(false)
const areCommentsDisabled = ref(false)
const nextPageToken = shallowRef(null)

// Has to be ref not shallowRef, as the replies are stored in a property on the comments
// we need to react to new replies and showReplies being toggled
const commentData = ref([])
const commentCount = ref(props.initialCommentCount)

// Comments deleted or edited here, for comment lists that were loading meanwhile.
const deletedCommentIds = new Set()
/** @type {Map<string, { text: string, mentions: import('./youTubeComments').CommentMention[] }>} */
const editedCommentTexts = new Map()

/** @type {import('vue').ComputedRef<import('../../helpers/api/youtube-account-parsers').YouTubeCommentTarget | null>} */
const youTubeCommentTarget = computed(() => {
  if (!props.isPostComments) return { videoId: props.id }
  // YouTube identifies posts with their channel.
  return props.postAuthorId ? { postId: props.id, channelId: props.postAuthorId } : null
})

// The signed-in YouTube account can rate, write and delete comments.
const youTubeComments = {
  enabled: computed(() => youTubeCommentTarget.value !== null && !props.offline && !props.commentsDisabled &&
    !areCommentsDisabled.value && isSignedInToYouTube(store.getters)),
  target: youTubeCommentTarget,
  videoTitle: computed(() => props.videoTitle),
  // Saved comments cannot be watched for replies.
  watchable: computed(() => youTubeCommentTarget.value !== null && !props.offline),
  channelId: computed(() => store.getters.getYouTubeAccount?.channelId ?? null),
  replyingTo: ref(null),
  // The comment open for editing, one at a time like replies.
  editing: ref(null),
  ratings: reactive(new Map()),
  // The channel each comment posted here belongs to, as its author ID can be
  // missing. Kept in memory only, as the key contains the sign-in token.
  postedBy: reactive(new Map()),
  clampScroll: () => clampCommentsScrollAfterRender(),
  getMentionCandidates,
  // A reply that finishes posting late must not close another reply box.
  closeReply(commentId) {
    if (youTubeComments.replyingTo.value === commentId) youTubeComments.replyingTo.value = null
  },
  closeEdit(commentId) {
    if (youTubeComments.editing.value === commentId) youTubeComments.editing.value = null
  },
  addComment(posted, text, mentions, parentId, account) {
    const comment = createPostedComment(posted, text, mentions, account)
    youTubeComments.postedBy.set(comment.id, getYouTubeChannelKey(account))
    if (parentId === null) {
      // A reload while posting can have loaded it already.
      if (commentData.value.some(entry => entry.id === comment.id)) return
      commentData.value.unshift(comment)
      if (commentCount.value !== null) commentCount.value++
      return
    }

    const thread = commentData.value.find(entry => entry.id === getRootCommentId(parentId))
    if (!thread) {
      addReplyToPinnedSnapshot(parentId, comment)
      return
    }
    addReply(thread, parentId, comment)
  },
  updateComment(commentId, text, mentions) {
    editedCommentTexts.set(commentId, { text, mentions })
    const rootId = getRootCommentId(commentId)
    const thread = commentData.value.find(entry => entry.id === rootId)
    const parent = thread && rootId !== commentId ? findCommentParent(thread, commentId) : null
    const comment = rootId === commentId ? thread : parent?.replies.find(reply => reply.id === commentId)
    if (comment) Object.assign(comment, getEditedCommentFields(comment, text, mentions))
    // A new list, so the reply tree, which nests replies by their mentions, is rebuilt.
    if (parent) parent.replies = [...parent.replies]

    /** @param {Comment} entry */
    const edit = entry => entry.id === commentId
      ? { ...entry, ...getEditedCommentFields(entry, text, mentions) }
      : { ...entry, replies: (entry.replies ?? []).map(edit) }
    updatePinnedSnapshot(rootId, edit)
  },
  removeComment(commentId) {
    deletedCommentIds.add(commentId)
    const rootId = getRootCommentId(commentId)
    if (rootId === commentId) {
      commentData.value = commentData.value.filter(comment => comment.id !== commentId)
      if (commentCount.value !== null) commentCount.value = Math.max(0, commentCount.value - 1)
    } else {
      const thread = commentData.value.find(entry => entry.id === rootId)
      const parent = thread && findCommentParent(thread, commentId)
      if (parent) {
        parent.replies = parent.replies.filter(reply => reply.id !== commentId)
        if (parent !== thread) parent.numReplies = Math.max(0, (parent.numReplies ?? 0) - 1)
        thread.numReplies = Math.max(0, thread.numReplies - 1)
      }
    }
    forgetDeletedCommentPins(commentId, rootId)
    // Removing content can shorten the list below the scroll position.
    clampCommentsScrollAfterRender()
  }
}
provide(youTubeCommentsKey, youTubeComments)

const { canWatchComments, isCommentWatched, watchLabel, toggleCommentWatch } = useCommentWatching(youTubeComments)
// Loads which comments are watched, for the bells.
watch(canWatchComments, enabled => {
  if (enabled) getWatchedComments().catch(error => console.error('Failed to load the watched comments', error))
}, { immediate: true })
// Closing a comment box shortens the list too.
watch([youTubeComments.replyingTo, youTubeComments.editing], () => clampCommentsScrollAfterRender())
const canUseYouTubeComments = youTubeComments.enabled
const youTubeReplyingTo = youTubeComments.replyingTo
const youTubeEditing = youTubeComments.editing
// Separate sources, so a token refresh that replaces the account keeps drafts.
watch([() => props.id, () => getYouTubeChannelKey(store.getters.getYouTubeAccount)], () => {
  youTubeComments.replyingTo.value = null
  youTubeComments.editing.value = null
  youTubeComments.ratings.clear()
})

/**
 * Adds a posted reply to a thread. YouTube nests a reply to a reply under
 * it, like its loaded replies; replies from other sources are flat and nest
 * by their mentions instead.
 * @param {Comment} thread
 * @param {string} parentId the comment or reply it replies to
 * @param {Comment} reply
 */
function addReply(thread, parentId, reply) {
  const parent = (thread.dataType === 'local' && findComment(thread, parentId)) || thread
  if (parent.replies.some(entry => entry.id === reply.id)) return
  // A new list, so the cached reply tree is rebuilt.
  parent.replies = [...parent.replies, reply]
  parent.numReplies = (parent.numReplies ?? 0) + 1
  if (parent !== thread) thread.numReplies = (thread.numReplies ?? 0) + 1
  thread.showReplies = true
}

/**
 * A personally pinned thread can show from its saved snapshot when it is not
 * on the loaded pages, so a reply to it goes into the snapshot.
 * @param {string} parentId the comment or reply it replies to
 * @param {Comment} reply
 */
function addReplyToPinnedSnapshot(parentId, reply) {
  updatePinnedSnapshot(getRootCommentId(parentId), snapshot => {
    const thread = structuredClone(toRaw(snapshot))
    addReply(thread, parentId, reply)
    return thread
  })
}

/**
 * Changes the saved snapshot of a personally pinned thread, if it has one.
 * @param {string} rootId
 * @param {(snapshot: Comment) => Comment} update
 */
function updatePinnedSnapshot(rootId, update) {
  const snapshot = personalPinnedCommentSnapshots.value.find(comment => comment.id === rootId)
  if (!snapshot) return

  const updated = createCommentPinSnapshot(update(snapshot))
  const commentIds = new Set(personalPinnedCommentIds.value)
  const commentSnapshots = personalPinnedCommentSnapshots.value.map(comment => comment.id === rootId ? updated : comment)
  personalPinnedCommentSnapshots.value = commentSnapshots
  saveCommentPins(commentPinStorageKey.value, { commentIds, commentSnapshots })
}

/**
 * Replies posted here before the thread's replies loaded come back from
 * YouTube, so their loaded versions replace them. Replies deleted or edited
 * while loading stay that way. A loaded reply keeps the replies posted under
 * it here, as its own replies load separately, also when flat replies, as
 * from Invidious, move it.
 * @param {Comment[]} replies
 * @param {Comment[]} loadedReplies
 * @param {Set<string>} [incomingIds] every comment ID in the response
 * @param {Map<string, Comment>} [previous] every comment before the response, by ID
 * @returns {Comment[]}
 */
function mergeReplies(replies, loadedReplies, incomingIds = new Set(indexComments(loadedReplies).keys()), previous = indexComments(replies)) {
  const merged = withLocalCommentChanges(loadedReplies).map(reply => {
    // Replies the response has elsewhere show there instead.
    const kept = (previous.get(reply.id)?.replies ?? []).filter(child => !incomingIds.has(child.id) ||
      (reply.replies ?? []).some(loaded => loaded.id === child.id))
    return kept.length > 0 ? { ...reply, replies: mergeReplies(kept, reply.replies ?? [], incomingIds, previous) } : reply
  })
  return withoutComments(replies, incomingIds).concat(merged)
}

/**
 * Comments without the ones with these IDs, also among their replies.
 * Unchanged comments stay the same objects.
 * @param {Comment[]} comments
 * @param {Set<string>} ids
 * @returns {Comment[]}
 */
function withoutComments(comments, ids) {
  return comments.filter(comment => !ids.has(comment.id)).map(comment => {
    if (!comment.replies?.length) return comment
    const replies = withoutComments(comment.replies, ids)
    return replies.length === comment.replies.length && replies.every((reply, index) => reply === comment.replies[index])
      ? comment
      : { ...comment, replies }
  })
}

/**
 * Comments and all their replies, by ID.
 * @param {Comment[]} comments
 * @returns {Map<string, Comment>}
 */
function indexComments(comments) {
  const index = new Map()
  /** @param {Comment[]} list */
  const add = list => list.forEach(comment => {
    index.set(comment.id, comment)
    add(comment.replies ?? [])
  })
  add(comments)
  return index
}

/**
 * The people the comment box suggests for mentions: those in the thread for
 * a reply, as on YouTube, and those in the loaded comments otherwise.
 * @param {string | null} threadId
 * @returns {import('./youTubeComments').MentionCandidate[]}
 */
function getMentionCandidates(threadId) {
  const ownChannelId = youTubeComments.channelId.value
  /** @type {Map<string, import('./youTubeComments').MentionCandidate>} */
  const candidates = new Map()
  /** @param {Comment} comment */
  const add = (comment) => {
    if (comment.author.startsWith('@') && comment.authorId && comment.authorId !== ownChannelId && !candidates.has(comment.authorId)) {
      candidates.set(comment.authorId, {
        handle: comment.author,
        channelId: comment.authorId,
        thumbnail: hideCommentPhotos.value && !comment.isOwner ? '' : comment.authorThumb
      })
    }
    comment.replies?.forEach(add)
  }
  if (threadId) {
    // Includes the saved snapshot of a personally pinned thread that isn't loaded.
    const thread = commentEntries.value.find(({ comment }) => comment.id === threadId)?.comment
    if (thread) add(thread)
  } else {
    commentData.value.forEach(add)
  }
  return [...candidates.values()]
}

/**
 * YouTube can still return a comment as it was before it was deleted or
 * edited here, for example from a request that started before.
 * @param {Comment[]} comments
 */
/**
 * Keeps the comments posted here that a first page replacing the list leaves
 * out, such as one posted while the list reloaded.
 * @param {Comment[]} comments
 */
function withPostedComments(comments) {
  const listed = new Set(comments.map(comment => comment.id))
  const posted = commentData.value.filter(comment => youTubeComments.postedBy.has(comment.id) && !listed.has(comment.id))
  return posted.length > 0 ? [...posted, ...comments] : comments
}

function withLocalCommentChanges(comments) {
  if (deletedCommentIds.size === 0 && editedCommentTexts.size === 0) return comments
  return comments
    .filter(comment => !deletedCommentIds.has(comment.id))
    .map(comment => {
      const edit = editedCommentTexts.get(comment.id)
      const changed = edit === undefined ? comment : { ...comment, ...getEditedCommentFields(comment, edit.text, edit.mentions) }
      // A thread can come with its replies, as when it is the highlighted one.
      return comment.replies?.length > 0 ? { ...changed, replies: withLocalCommentChanges(comment.replies) } : changed
    })
}

/**
 * A personal pin would bring a deleted comment back from its saved snapshot.
 * @param {string} commentId
 * @param {string} rootId
 */
function forgetDeletedCommentPins(commentId, rootId) {
  const snapshot = personalPinnedCommentSnapshots.value.find(comment => comment.id === rootId)
  const commentIds = new Set(personalPinnedCommentIds.value)
  commentIds.delete(commentId)
  if (commentId !== rootId) commentIds.delete(getCommentReplyPinMarker(rootId, commentId))
  if (!snapshot && commentIds.size === personalPinnedCommentIds.value.size) return

  const commentSnapshots = personalPinnedCommentSnapshots.value.filter(comment => comment.id !== rootId)
  if (snapshot && commentId !== rootId && (commentIds.has(rootId) || hasPinnedCommentReply(commentIds, rootId))) {
    const thread = commentData.value.find(entry => entry.id === rootId) ?? withoutReply(snapshot, commentId)
    commentSnapshots.push(createCommentPinSnapshot(thread))
  }

  personalPinnedCommentIds.value = commentIds
  personalPinnedCommentSnapshots.value = commentSnapshots
  saveCommentPins(commentPinStorageKey.value, { commentIds, commentSnapshots })
}

/**
 * @param {Comment} comment
 * @param {string} replyId
 * @returns {Comment} the comment without the reply anywhere in its thread
 */
function withoutReply(comment, replyId) {
  return {
    ...comment,
    replies: (comment.replies ?? []).filter(reply => reply.id !== replyId).map(reply => withoutReply(reply, replyId))
  }
}

/**
 * @param {Comment} comment
 * @param {string} commentId
 * @returns {Comment | null} the comment whose replies contain the comment
 */
function findCommentParent(comment, commentId) {
  if (comment.replies.some(reply => reply.id === commentId)) return comment
  for (const reply of comment.replies) {
    const parent = findCommentParent(reply, commentId)
    if (parent) return parent
  }
  return null
}

const commentsContentWrapper = useTemplateRef('commentsContentWrapper')
const commentsList = useTemplateRef('commentsList')
const commentFilterMenu = useTemplateRef('commentFilterMenu')
const commentSearch = useTemplateRef('commentSearch')
const commentSearchOpen = ref(false)
const commentSearchQuery = ref('')
// Filtering rebuilds every loaded thread, so it follows typing after a pause.
const appliedCommentSearchQuery = ref('')
const commentFilterMenuOpen = ref(false)
const creatorCommentsOnly = ref(false)
const ownCommentsOnly = ref(false)
const timestampCommentsOnly = ref(false)
const activeProfileId = computed(() => store.getters.getActiveProfile._id)
const commentPinStorageKey = computed(() => {
  return getCommentPinStorageKey(activeProfileId.value, props.id, props.isPostComments)
})
const initialCommentPinState = loadCommentPins(commentPinStorageKey.value)
const personalPinnedCommentIds = ref(initialCommentPinState.commentIds)
const personalPinnedCommentSnapshots = ref(initialCommentPinState.commentSnapshots)
let fullscreenScrollTop = 0
// Bumped whenever the loaded list is replaced, so responses for the previous
// list (another sort order, a reload, another highlighted comment) are dropped.
let commentListGeneration = 0
const MAX_HIGHLIGHTED_REPLY_PAGES = 20

function rememberFullscreenScroll(event) {
  if (props.fullscreenOverlay) fullscreenScrollTop = event.target.scrollTop
}

watch(() => props.fullscreenOverlay, (fullscreenOverlay) => {
  if (fullscreenOverlay) {
    nextTick(() => {
      if (commentsContentWrapper.value != null) {
        restoreOverlayScrollTop(commentsContentWrapper.value, fullscreenScrollTop)
      }
    })
  }
})

/**
 * Sends the fullscreen dock back to the first comment, for the reloads and sort
 * changes that replace the whole list. The old offset points at comments that
 * are gone and would leave the dock parked past the end of the shorter list.
 */
function toggleCommentVisibility() {
  if (canPerformInitialCommentLoading.value) getCommentData()
  else showComments.value = !showComments.value
  closeCommentMenus()
  nextTick(resetCommentsScroll)
}

function resetCommentsScroll() {
  fullscreenScrollTop = 0

  if (commentsContentWrapper.value != null) {
    restoreOverlayScrollTop(commentsContentWrapper.value, 0)
  }
}

// A highlighted comment that loaded and still needs to be scrolled to. Only the
// comments' own panel scrolls to it, as in the phone sheet or the fullscreen
// dock; the page itself stays at the player.
let pendingHighlightedCommentScroll = false

function scrollToHighlightedComment() {
  const wrapper = commentsContentWrapper.value
  if (!pendingHighlightedCommentScroll || wrapper == null || wrapper.clientHeight === 0 ||
    !commentsScrollInPanel.value) return
  const target = wrapper.querySelector('.highlightedComment')
  if (target == null) return
  pendingHighlightedCommentScroll = false
  // Leaves a small gap above the highlighted comment's badge.
  const top = wrapper.scrollTop + target.getBoundingClientRect().top - wrapper.getBoundingClientRect().top - 8
  restoreOverlayScrollTop(wrapper, top)
  if (props.fullscreenOverlay) fullscreenScrollTop = wrapper.scrollTop
}

/**
 * Scrolls to the highlighted comment of a list that just loaded, now or once
 * its panel opens.
 * @param {number} generation the list that loaded
 */
async function armHighlightedCommentScroll(generation) {
  if (generation !== commentListGeneration || !props.highlightedCommentId) return
  pendingHighlightedCommentScroll = true
  await nextTick()
  scrollToHighlightedComment()
}

// The phone sheet and the fullscreen dock may open after the comments loaded.
let highlightedCommentResizeObserver = null
watch(commentsContentWrapper, (wrapper) => {
  highlightedCommentResizeObserver?.disconnect()
  highlightedCommentResizeObserver = null
  if (wrapper == null) return
  highlightedCommentResizeObserver = new ResizeObserver(scrollToHighlightedComment)
  highlightedCommentResizeObserver.observe(wrapper)
}, { immediate: true })
onBeforeUnmount(() => highlightedCommentResizeObserver?.disconnect())

const COMMENT_TIMESTAMP_PATTERN = /(?:(?:\d+):)?\d+:\d+/

// Filtering re-parses every loaded comment on each keystroke; keep the plain
// text per comment object until its HTML changes.
const commentPlainTextCache = new WeakMap()

function getCommentPlainText(comment) {
  const text = comment.text ?? ''
  if (!/[<&\r]/.test(text)) {
    return text
  }
  const cacheKey = toRaw(comment)
  const cached = commentPlainTextCache.get(cacheKey)
  if (cached !== undefined && cached.text === text) {
    return cached.plainText
  }

  const document = new DOMParser().parseFromString(text, 'text/html')
  const plainText = document.body.textContent ?? ''
  commentPlainTextCache.set(cacheKey, { text, plainText })
  return plainText
}

function getCommentSearchText(comment) {
  return `${comment.author ?? ''} ${getCommentPlainText(comment)}`.toLocaleLowerCase()
}

const normalizedCommentSearchQuery = computed(() => {
  return appliedCommentSearchQuery.value.trim().toLocaleLowerCase()
})

const filteredCommentThreadLineObservers = new WeakMap()

function updateFilteredCommentThreadLine(element, filtering) {
  if (!filtering) {
    element.style.removeProperty('--filtered-comment-thread-line-inset-block-end')
    return
  }

  const connectors = element.querySelectorAll(
    ':scope > .commentReplies > .commentReplyBranchRoot > .commentReplyConnector'
  )
  const lastConnector = connectors.item(connectors.length - 1)
  if (!lastConnector) {
    element.style.removeProperty('--filtered-comment-thread-line-inset-block-end')
    return
  }

  const inset = element.getBoundingClientRect().bottom - lastConnector.getBoundingClientRect().top
  element.style.setProperty('--filtered-comment-thread-line-inset-block-end', `${inset}px`)
}

function observeFilteredCommentThreadLine(element, filtering) {
  const state = filteredCommentThreadLineObservers.get(element)
  if (!state) return

  if (!filtering) {
    state.observer?.disconnect()
    state.observer = null
    updateFilteredCommentThreadLine(element, false)
    return
  }

  if (!state.observer) {
    state.observer = new ResizeObserver(() => {
      updateFilteredCommentThreadLine(element, true)
    })
    state.observer.observe(element)
  }
  updateFilteredCommentThreadLine(element, true)
}

const vFilteredCommentThreadLine = {
  mounted(element, binding) {
    filteredCommentThreadLineObservers.set(element, { observer: null })
    observeFilteredCommentThreadLine(element, binding.value)
  },
  updated(element, binding) {
    observeFilteredCommentThreadLine(element, binding.value)
  },
  unmounted(element) {
    filteredCommentThreadLineObservers.get(element)?.observer?.disconnect()
    filteredCommentThreadLineObservers.delete(element)
  }
}

const hasActiveCommentFilters = computed(() => {
  return normalizedCommentSearchQuery.value !== '' ||
    creatorCommentsOnly.value ||
    ownCommentsOnly.value ||
    timestampCommentsOnly.value
})

const canFilterOwnComments = computed(() => isSignedInToYouTube(store.getters))
const accountThumbnail = computed(() => getSelectedYouTubeProfile(store.getters.getYouTubeAccount)?.thumbnail ?? '')

// The signed-in account's channels: the one in use by its ID, the others by
// their handles, as only the ID of the one in use is known. Comments posted
// here match by the channel they were posted from.
const ownAccountChannels = computed(() => {
  const account = store.getters.getYouTubeAccount
  if (!canFilterOwnComments.value) return null

  const profiles = account.profiles ?? []
  return {
    channelId: account.channelId ?? null,
    handles: new Set(profiles.filter(profile => profile.handle).map(profile => normalizeCommentHandle(profile.handle))),
    postedByKeys: new Set([account, ...profiles.map(profile => ({ ...account, pageId: profile.pageId }))].map(getYouTubeChannelKey))
  }
})

/** @param {Comment} comment */
function isOwnAccountComment(comment) {
  const channels = ownAccountChannels.value
  if (channels === null) return false

  return (channels.channelId !== null && comment.authorId === channels.channelId) ||
    // A display name that reads like one of the handles belongs to someone else.
    channels.handles.has(normalizeCommentHandle(comment.author)) ||
    channels.postedByKeys.has(youTubeComments.postedBy.get(comment.id))
}

function commentMatchesActiveFilters(comment) {
  if (creatorCommentsOnly.value && !comment.isOwner && !comment.hasOwnerReplied) {
    return false
  }

  if (ownCommentsOnly.value && !isOwnAccountComment(comment)) {
    return false
  }

  if (timestampCommentsOnly.value && !COMMENT_TIMESTAMP_PATTERN.test(getCommentPlainText(comment))) {
    return false
  }

  return normalizedCommentSearchQuery.value === '' ||
    getCommentSearchText(comment).includes(normalizedCommentSearchQuery.value)
}

function replyNodeHasPersonalPin(node) {
  return isCommentPersonallyPinned(node.reply.id) || node.children.some(replyNodeHasPersonalPin)
}

function sortReplyNodesByPersonalPins(nodes) {
  // Without pins the order stays, and keeping the nodes lets unchanged replies
  // skip rendering when other comments load or change.
  if (!nodes.some(replyNodeHasPersonalPin)) return nodes

  return nodes
    .map(node => ({
      ...node,
      children: sortReplyNodesByPersonalPins(node.children)
    }))
    .sort((first, second) => {
      return Number(replyNodeHasPersonalPin(second)) - Number(replyNodeHasPersonalPin(first))
    })
}

function filterReplyNodes(nodes) {
  return sortReplyNodesByPersonalPins(nodes.flatMap(node => {
    const children = filterReplyNodes(node.children)
    if (!commentMatchesActiveFilters(node.reply) && children.length === 0) {
      return []
    }

    return [{ ...node, children }]
  }))
}

function getVisibleReplyNodes(comment) {
  const nodes = buildReplyTree(comment)
  return hasActiveCommentFilters.value
    ? filterReplyNodes(nodes)
    : sortReplyNodesByPersonalPins(nodes)
}

function commentTreeHasPersonalPin(comment) {
  if (personalPinnedCommentIds.value.size === 0) return false
  return isCommentPersonallyPinned(comment.id) ||
    hasPinnedCommentReply(personalPinnedCommentIds.value, comment.id) ||
    comment.replies.some(commentTreeHasPersonalPin)
}

const commentEntries = computed(() => {
  return mergePinnedCommentSnapshots(commentData.value, personalPinnedCommentSnapshots.value)
})

// The moment of the latest timed comment that playback has reached. It only
// changes when a comment appears or disappears, not on every time update.
const timedCommentCutoff = computed(() => {
  if (!isTimedSort.value) return Infinity
  const time = (typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime) ?? 0
  return commentData.value.reduce((cutoff, comment) => {
    return comment.timedSeconds <= time ? Math.max(cutoff, comment.timedSeconds) : cutoff
  }, -1)
})

const nextTimedCommentSeconds = computed(() => {
  if (!isTimedSort.value) return null
  const time = (typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime) ?? 0
  return commentData.value.reduce((next, comment) => {
    return comment.timedSeconds > time && (next === null || comment.timedSeconds < next) ? comment.timedSeconds : next
  }, null)
})

const nextTimedCommentTime = computed(() => {
  return nextTimedCommentSeconds.value === null ? '' : formatDurationAsTimestamp(nextTimedCommentSeconds.value)
})

// Comments posted here have no moment and stay at the top.
function getTimedCommentOrder(comment) {
  return comment.timedSeconds ?? Number.MAX_SAFE_INTEGER
}

const visibleCommentEntries = computed(() => {
  const timedCutoff = timedCommentCutoff.value
  const entries = commentEntries.value
    .filter(({ comment }) => !(comment.timedSeconds > timedCutoff))
    .map(({ comment, index }) => ({
      comment,
      index,
      replyNodes: getVisibleReplyNodes(comment)
    }))
    .filter(({ comment, replyNodes }) => {
      return !hasActiveCommentFilters.value ||
        commentMatchesActiveFilters(comment) ||
        replyNodes.length > 0
    })
  if (personalPinnedCommentIds.value.size === 0 && !isTimedSort.value) return entries
  // Each check walks the loaded replies, so check each thread once instead of in every comparison
  const pinned = new Set(entries.filter(({ comment }) => commentTreeHasPersonalPin(comment)).map(({ comment }) => comment))
  return entries.sort(({ comment: first }, { comment: second }) => {
    return Number(pinned.has(second)) - Number(pinned.has(first)) ||
      // Timed comments show the latest moment first, as the video reaches them.
      (isTimedSort.value ? getTimedCommentOrder(second) - getTimedCommentOrder(first) : 0)
  })
})

function countLoadedComments(comment) {
  return 1 + comment.replies.reduce((count, reply) => count + countLoadedComments(reply), 0)
}

function countMatchingComments(comment) {
  return Number(commentMatchesActiveFilters(comment)) +
    comment.replies.reduce((count, reply) => count + countMatchingComments(reply), 0)
}

const loadedCommentCount = computed(() => {
  return commentEntries.value.reduce((count, { comment }) => count + countLoadedComments(comment), 0)
})

const matchingCommentCount = computed(() => {
  if (!hasActiveCommentFilters.value) {
    return loadedCommentCount.value
  }

  return commentEntries.value.reduce((count, { comment }) => count + countMatchingComments(comment), 0)
})

function shouldLoadFilteredCreatorReplies(comment, replyNodes) {
  return creatorCommentsOnly.value &&
    comment.hasOwnerReplied &&
    replyNodes.length === 0
}

function shouldShowCommentReplyToggle(comment, replyNodes) {
  if (comment.numReplies <= 0 || comment.showReplies) {
    return false
  }

  return !hasActiveCommentFilters.value || shouldLoadFilteredCreatorReplies(comment, replyNodes)
}

function shouldShowCommentReplyContinuation(comment, replyNodes) {
  const canLoadMore = isReplyLoading(comment.id) || comment.hasReplyToken
  return canLoadMore && (
    !hasActiveCommentFilters.value || shouldLoadFilteredCreatorReplies(comment, replyNodes)
  )
}

function shouldShowCommentReplies(comment, replyNodes) {
  return (replyNodes.length > 0 && (comment.showReplies || hasActiveCommentFilters.value)) ||
    (comment.showReplies && shouldShowCommentReplyContinuation(comment, replyNodes))
}

function getCommentAuthorSearchSegments(author) {
  const query = normalizedCommentSearchQuery.value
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
}

const canUseCommentTools = computed(() => {
  return commentEntries.value.length > 0 && showComments.value && !isLoading.value
})

function clampCommentsScrollAfterRender() {
  nextTick(() => {
    if (commentsContentWrapper.value != null && commentsList.value != null) {
      clampOverlayScrollTop(commentsContentWrapper.value, commentsList.value)
    }
  })
}

const applyCommentSearchQueryDebounced = debounce(applyCommentSearchQuery, 200)

function applyCommentSearchQuery() {
  appliedCommentSearchQuery.value = commentSearchQuery.value
  clampCommentsScrollAfterRender()
}

function updateCommentSearchQuery(query) {
  commentSearchQuery.value = query
  if (query.trim() === '') {
    applyCommentSearchQueryDebounced.cancel()
    applyCommentSearchQuery()
  } else {
    applyCommentSearchQueryDebounced()
  }
}

function toggleCommentSearch() {
  commentSearchOpen.value = !commentSearchOpen.value
  commentFilterMenuOpen.value = false

  if (!commentSearchOpen.value) {
    updateCommentSearchQuery('')
    nextTick(() => commentFilterMenu.value?.focusTrigger())
    return
  }

  nextTick(() => commentSearch.value?.querySelector('input')?.focus())
}

function closeCommentSearch() {
  commentSearchOpen.value = false
  updateCommentSearchQuery('')
  nextTick(() => commentFilterMenu.value?.focusTrigger())
}

function isCommentPersonallyPinned(commentId) {
  return personalPinnedCommentIds.value.has(commentId)
}

function personalPinActionLabel(comment) {
  if (isCommentPersonallyPinned(comment.id)) {
    return t('Comments.Unpin comment by author', { author: comment.author })
  }

  return t('Comments.Pin comment by author', { author: comment.author })
}

function togglePersonalCommentPin(commentId, rootComment) {
  const commentIds = new Set(personalPinnedCommentIds.value)
  const isReply = commentId !== rootComment.id
  if (commentIds.has(commentId)) {
    commentIds.delete(commentId)
    if (isReply) {
      commentIds.delete(getCommentReplyPinMarker(rootComment.id, commentId))
    }
  } else {
    commentIds.add(commentId)
    if (isReply) {
      commentIds.add(getCommentReplyPinMarker(rootComment.id, commentId))
    }
  }

  const commentSnapshots = personalPinnedCommentSnapshots.value
    .filter(comment => comment.id !== rootComment.id)
  if (commentIds.has(rootComment.id) || hasPinnedCommentReply(commentIds, rootComment.id)) {
    commentSnapshots.push(createCommentPinSnapshot(rootComment))
  }

  personalPinnedCommentIds.value = commentIds
  personalPinnedCommentSnapshots.value = commentSnapshots
  saveCommentPins(commentPinStorageKey.value, { commentIds, commentSnapshots })
  clampCommentsScrollAfterRender()
}

function toggleCreatorCommentsFilter() {
  creatorCommentsOnly.value = !creatorCommentsOnly.value
  clampCommentsScrollAfterRender()
}

// Signing out leaves nothing to match.
watch(canFilterOwnComments, (enabled) => {
  if (!enabled) ownCommentsOnly.value = false
})

function toggleOwnCommentsFilter() {
  ownCommentsOnly.value = !ownCommentsOnly.value
  clampCommentsScrollAfterRender()
}

function toggleTimestampCommentsFilter() {
  timestampCommentsOnly.value = !timestampCommentsOnly.value
  clampCommentsScrollAfterRender()
}

function setCommentFilterMenuOpen(open) {
  commentFilterMenuOpen.value = open
  if (open) {
    sortMenuOpen.value = false
  }
}

function closeCommentMenus() {
  commentFilterMenuOpen.value = false
  sortMenuOpen.value = false
}

function closeSortSheet() {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: sortSheetActions }))
}

watch(commentPinStorageKey, (contentKey) => {
  const pinState = loadCommentPins(contentKey)
  personalPinnedCommentIds.value = pinState.commentIds
  personalPinnedCommentSnapshots.value = pinState.commentSnapshots
  commentFilterMenuOpen.value = false
  creatorCommentsOnly.value = false
  ownCommentsOnly.value = false
  timestampCommentsOnly.value = false
  commentSearchOpen.value = false
  commentSearchQuery.value = ''
  applyCommentSearchQueryDebounced.cancel()
  appliedCommentSearchQuery.value = ''
  clampCommentsScrollAfterRender()
})

/** Keeps the leading @, which tells handles apart from display names. */
function normalizeCommentHandle(author) {
  return String(author)
    .replaceAll(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .trim()
    .toLowerCase()
}

function normalizeCommentAuthor(author) {
  return normalizeCommentHandle(author).replace(/^@/, '')
}

/**
 * YouTube represents replies to replies as a leading channel mention rather
 * than exposing their parent comment ID through the comments APIs.
 *
 * @param {string} html
 * @returns {{ channelId: string, handle: string, author: string } | null}
 */
function getLeadingMention(html) {
  if (!/<a[\s>]/i.test(html)) {
    return null
  }
  const document = new DOMParser().parseFromString(html, 'text/html')
  const firstAnchor = document.body.querySelector('a')

  if (!firstAnchor) {
    return null
  }

  const precedingContent = document.createRange()
  precedingContent.setStart(document.body, 0)
  precedingContent.setEndBefore(firstAnchor)

  if (normalizeCommentAuthor(precedingContent.toString()) !== '') {
    return null
  }

  const href = firstAnchor.getAttribute('href') ?? ''
  const channelId = /\/channel\/([^/?#]+)/.exec(href)?.[1] ?? ''
  // Mentions can link via a handle URL (`/@handle`) rather than `/channel/…`,
  // in which case the anchor text is often the display name, not the handle
  const handle = /\/@([^/?#]+)/.exec(href)?.[1] ?? ''

  return {
    channelId,
    handle: normalizeCommentAuthor(handle),
    author: normalizeCommentAuthor(firstAnchor.textContent)
  }
}

/**
 * @param {Comment} comment
 * @param {{ channelId: string, handle: string, author: string }} mention
 */
function commentMatchesMention(comment, mention) {
  const channelIds = [comment.authorId, comment.authorLink].filter(Boolean)
  const author = normalizeCommentAuthor(comment.author)

  return (mention.channelId !== '' && channelIds.includes(mention.channelId)) ||
    (mention.handle !== '' && author === mention.handle) ||
    author === mention.author
}

/** @type {WeakMap<object, { replies: Comment[], children?: object[][], nodes: object[] }>} */
const replyTreeCache = new WeakMap()

/**
 * Builds the reply tree of a comment. Loaded replies are replaced, never
 * changed in place, so a tree stays valid while its reply lists are the same.
 * @param {Comment} comment
 */
function buildReplyTree(comment) {
  const replies = comment.replies
  const cached = replyTreeCache.get(toRaw(comment))

  if (comment.dataType === 'local') {
    const children = replies.map(buildReplyTree)
    if (cached?.replies === toRaw(replies) && cached.children.every((nodes, index) => nodes === children[index])) {
      return cached.nodes
    }

    const nodes = replies.some(reply => reply.isFlatReply)
      ? buildMentionReplyTree(comment, children)
      : replies.map((reply, index) => ({ reply, index, children: children[index] }))
    replyTreeCache.set(toRaw(comment), { replies: toRaw(replies), children, nodes })
    return nodes
  }

  if (cached?.replies === toRaw(replies)) return cached.nodes
  const nodes = buildMentionReplyTree(comment)
  replyTreeCache.set(toRaw(comment), { replies: toRaw(replies), nodes })
  return nodes
}

/**
 * Nests flat replies under the latest earlier reply by the author they mention.
 * @param {Comment} comment
 * @param {object[][]} [childNodes] the trees of the replies' own replies
 */
function buildMentionReplyTree(comment, childNodes = []) {
  const roots = []
  // The latest earlier reply for each channel ID and normalized author, which
  // is the one commentMatchesMention would find first when scanning backwards.
  const latestByChannelId = new Map()
  const latestByAuthor = new Map()

  comment.replies.forEach((reply, index) => {
    const node = { reply, index, children: [...(childNodes[index] ?? [])] }
    // Local replies YouTube nests itself, like ones posted here, stay where they are.
    const mention = (comment.dataType !== 'local' || reply.isFlatReply) && getCachedLeadingMention(reply)
    let parent = null

    // A linked channel decides alone, as another channel can have the same name.
    if (mention && mention.channelId !== '') {
      const linksComment = [comment.authorId, comment.authorLink].includes(mention.channelId)
      parent = linksComment ? null : latestByChannelId.get(mention.channelId) ?? null
    } else if (mention && !commentMatchesMention(comment, mention)) {
      const byHandle = mention.handle !== '' ? latestByAuthor.get(mention.handle) : undefined
      const byAuthor = latestByAuthor.get(mention.author)
      parent = (byHandle && byAuthor ? (byHandle.index > byAuthor.index ? byHandle : byAuthor) : byHandle ?? byAuthor) ?? null
    }

    if (parent) {
      parent.children.push(node)
    } else {
      roots.push(node)
    }

    for (const channelId of [reply.authorId, reply.authorLink]) {
      if (channelId) latestByChannelId.set(channelId, node)
    }
    latestByAuthor.set(normalizeCommentAuthor(reply.author), node)
  })

  return roots
}

/** @type {WeakMap<object, { text: string, mention: ReturnType<typeof getLeadingMention> }>} */
const leadingMentionCache = new WeakMap()

/**
 * Parsing the reply HTML is the costly part of building reply trees, which
 * rebuild whenever the visible comments change.
 * @param {Comment} reply
 */
function getCachedLeadingMention(reply) {
  const key = toRaw(reply)
  const cached = leadingMentionCache.get(key)
  if (cached?.text === reply.text) return cached.mention

  const mention = getLeadingMention(reply.text)
  leadingMentionCache.set(key, { text: reply.text, mention })
  return mention
}

/** @type {import('youtubei.js').YT.Comments | undefined} */
let localCommentsInstance

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

// Yattee servers always return the top comments
const canSortComments = computed(() => props.showSortBy && backendPreference.value !== 'yattee')

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => {
  return store.getters.getBackendFallback
})

const {
  enabled: translationEnabled,
  targetLanguage: translationLanguage,
  targetLanguageName: translationLanguageName,
  ignoredLanguages: commentTranslationIgnoredLanguages
} = useTextTranslationSettings('getEnableCommentTranslations')

/** @type {import('vue').ComputedRef<boolean>} */
const autoTranslateComments = computed(() => store.getters.getAutoTranslateComments)
/**
 * Automatic translations that waited for another request for the same comment.
 * @type {Map<string, { comment: Comment, isOffered: () => boolean }>}
 */
const waitingAutomaticTranslations = new Map()

/**
 * Translates a comment once its translation is offered, unless the user has
 * shown its original text after an earlier automatic translation.
 * @param {Comment} comment
 * @param {() => boolean} isOffered
 */
function translateCommentAutomatically(comment, isOffered) {
  const source = comment.translationText
  const targetLanguage = translationLanguage.value
  const key = `${targetLanguage}\n${source}`
  const isWanted = () => isOffered() && autoTranslateComments.value &&
    comment.automaticTranslationKey !== key && comment.translationText === source &&
    translationLanguage.value === targetLanguage
  if (!isWanted()) return

  queueAutomaticTranslation(isWanted, async () => {
    // Tried again once the comment's other request finishes
    if (loadingTranslationIds.value.has(comment.id)) {
      waitingAutomaticTranslations.set(comment.id, { comment, isOffered })
      return
    }
    comment.automaticTranslationKey = key
    if (comment.showTranslated && comment.translatedLanguage === targetLanguage) return
    await toggleCommentTranslation(comment, true)
  })
}

/**
 * @param {Comment} comment
 * @param {boolean} [automatically] failed automatic translations leave the Translate button without a toast
 */
async function toggleCommentTranslation(comment, automatically = false) {
  // A comment translated by hand is no longer translated automatically, so Show original sticks
  if (!automatically) comment.automaticTranslationKey = `${translationLanguage.value}\n${comment.translationText}`
  if (comment.showTranslated && comment.translatedLanguage === translationLanguage.value) {
    comment.showTranslated = false
    return
  }

  const targetLanguage = translationLanguage.value
  if (!targetLanguage || loadingTranslationIds.value.has(comment.id)) {
    return
  }

  if (comment.translatedText && comment.translatedLanguage === targetLanguage) {
    comment.showTranslated = true
    return
  }

  loadingTranslationIds.value = new Set(loadingTranslationIds.value).add(comment.id)

  const source = comment.translationText
  const request = Symbol('translation request')
  comment.translationRequest = request
  try {
    const translatedText = await translateCommentText(source, targetLanguage)
    // An edit saved meanwhile replaced the text this translates, or its translation is no longer offered.
    if (comment.translationText !== source || comment.translationRequest !== request) return
    comment.translatedText = translatedText
    comment.translatedLanguage = targetLanguage
    comment.showTranslated = true
  } catch (error) {
    console.error(error)
    if (!automatically) showApiErrorToast(t('Comments.Comment translation failed'), error)
  } finally {
    const nextLoadingTranslationIds = new Set(loadingTranslationIds.value)
    nextLoadingTranslationIds.delete(comment.id)
    loadingTranslationIds.value = nextLoadingTranslationIds

    // The comment may have been replaced meanwhile, so this retries the one that waited
    const waiting = waitingAutomaticTranslations.get(comment.id)
    if (waiting) {
      waitingAutomaticTranslations.delete(comment.id)
      translateCommentAutomatically(waiting.comment, waiting.isOffered)
    }
  }
}

/**
 * @param {Comment} comment
 */
function restoreCommentTranslation(comment) {
  comment.showTranslated = false
  comment.translationRequest = undefined
  // Translate it automatically again once it is offered again
  comment.automaticTranslationKey = undefined
}

/** @type {import('vue').ComputedRef<boolean>} */
const hideCommentLikes = computed(() => {
  return store.getters.getHideCommentLikes
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideCommentPhotos = computed(() => {
  return store.getters.getHideCommentPhotos
})

/** @type {import('vue').ComputedRef<boolean>} */
const autoLoadComments = computed(() => {
  return store.getters.getAutoLoadComments
})

const canPerformInitialCommentLoading = computed(() => {
  return !props.commentsDisabled && commentData.value.length === 0 && !isLoading.value && !showComments.value
})

/** @type {import('vue').Ref<'top' | 'newest' | 'timed'>} */
const sortOrder = ref('top')
const sortNewest = computed(() => sortOrder.value === 'newest')
const isTimedSort = computed(() => sortOrder.value === 'timed')

// Seeking back hides the comments for later moments.
watch(timedCommentCutoff, (cutoff, previousCutoff) => {
  if (cutoff < previousCutoff) clampCommentsScrollAfterRender()
})

// A failed load brings back the Load comments button and, with it, the
// auto-load sentinel, which reports itself visible again at once. Without this
// flag, a failing first load would retry in a loop instead of waiting for a click.
let automaticInitialLoadFailed = false
// A failed page brings back the sentinel the same way, so automatic loading
// stops until the user asks for the next page again.
const moreCommentsLoadFailed = ref(false)
// YouTube kept refusing the first page from this IP address. Explained in
// place of a toast, above the button that tries again.
const commentsRefused = ref(false)

/**
 * Shows why loading comments from the local API failed.
 * @param {unknown} error
 */
function showLocalCommentsError(error) {
  if (error instanceof CommentsRefusedError) {
    showToast({ message: t('Comments.YouTube refused comments'), time: 10000, icon: ['fas', 'comment'] })
  } else {
    showApiErrorToast(t('Local API Error (Click to copy)'), error)
  }
}

let commentLoadController = new AbortController()
onBeforeUnmount(() => {
  commentListGeneration++
  commentLoadController.abort()
})

watch(() => props.commentsDisabled, (disabled) => {
  if (!disabled) return
  commentListGeneration++
  commentLoadController.abort()
  commentLoadController = new AbortController()
  automaticInitialLoadFailed = false
  moreCommentsLoadFailed.value = false
  commentsRefused.value = false
  isLoading.value = false
  isLoadingMoreComments.value = false
  loadingReplyIds.value = new Set()
  showComments.value = false
  commentData.value = []
  nextPageToken.value = null
  localCommentsInstance = undefined
  replyTokens.clear()
  closeCommentMenus()
  closeSortSheet()
})

watch(() => props.highlightedCommentId, (commentId, previousCommentId) => {
  const targetChanged = previousCommentId !== undefined && previousCommentId !== commentId
  if (targetChanged) {
    commentListGeneration++
    automaticInitialLoadFailed = false
    moreCommentsLoadFailed.value = false
    commentsRefused.value = false
    isLoading.value = false
    isLoadingMoreComments.value = false
    loadingReplyIds.value = new Set()
    showComments.value = false
    commentData.value = []
    nextPageToken.value = null
    localCommentsInstance = undefined
    replyTokens.clear()
    resetCommentsScroll()
  }

  if ((commentId || targetChanged) && canPerformInitialCommentLoading.value) {
    getCommentData()
  }
}, { immediate: true })

watch(autoLoadComments, (autoLoadEnabled) => {
  automaticInitialLoadFailed = false
  if (autoLoadEnabled && canPerformInitialCommentLoading.value) {
    loadInitialCommentsAutomatically()
  }
}, { immediate: true })

const canPerformMoreCommentLoading = computed(() => {
  return commentData.value.length > 0 && !isLoading.value && !isLoadingMoreComments.value && showComments.value && !!nextPageToken.value
})

const canAutomaticallyLoadMoreComments = computed(() => {
  return autoLoadComments.value &&
    !hasActiveCommentFilters.value &&
    !moreCommentsLoadFailed.value &&
    canPerformMoreCommentLoading.value
})

const shouldShowManualLoadMoreComments = computed(() => {
  return canPerformMoreCommentLoading.value &&
    (!autoLoadComments.value || hasActiveCommentFilters.value || moreCommentsLoadFailed.value)
})

const shouldShowAutoLoadMoreCommentsSpinner = computed(() => {
  return commentData.value.length > 0 &&
    !isLoading.value &&
    showComments.value &&
    isLoadingMoreComments.value
})

const observeVisibilityOptions = computed(() => {
  if (!autoLoadComments.value || hasActiveCommentFilters.value) {
    return false
  }

  return {
    /**
     * @param {boolean} isVisible
     */
    callback: (isVisible) => {
      // This is also fired when **hidden**
      // No point doing anything if not visible
      if (!isVisible) { return }
      // It's possible the comments are being loaded/already loaded
      if (canPerformInitialCommentLoading.value) {
        loadInitialCommentsAutomatically()
      } else if (canAutomaticallyLoadMoreComments.value) {
        getMoreComments()
      }
    },
    intersection: {
      root: commentsScrollInPanel.value ? commentsContentWrapper.value : null,
      // Only when it intersects with N% above bottom
      rootMargin: '0% 0% 0% 0%',
    },
    // Callback responsible for loading multiple comment pages
    once: false,
  }
})

// Only YouTube's mobile apps offer the Timed sort, so Invidious cannot load it.
const canSortByTime = computed(() => {
  return !!process.env.SUPPORTS_LOCAL_API &&
    !props.isPostComments &&
    props.currentTime != null &&
    !usesInvidiousApi(backendPreference.value)
})

// Offline, the switch to Top waits until the connection returns.
watch([canSortByTime, () => props.offline], ([canSort, offline]) => {
  if (!canSort && !offline && isTimedSort.value) handleSortChange('top')
})

const sortValues = computed(() => canSortByTime.value ? ['top', 'newest', 'timed'] : ['top', 'newest'])

const sortNames = computed(() => sortValues.value.map(value => ({
  top: t('Comments.Top comments'),
  timed: t('Comments.Timed'),
  newest: t('Comments.Newest first')
})[value]))

const sortMenuOpen = ref(false)

const currentSortValue = computed(() => sortOrder.value)

// Phones show the sort options in the bottom sheet that context menus use.
const sortSheetActions = computed(() => sortValues.value.map((value, index) => {
  const selected = currentSortValue.value === value
  return {
    label: sortNames.value[index],
    icon: selected ? ['fas', 'check'] : undefined,
    type: 'radio',
    checked: selected,
    run: () => handleSortChange(value)
  }
}))

/** @param {HTMLElement} button */
function toggleSortMenu(button) {
  if (props.offline) return
  if (usesMobileContextSheet()) {
    commentFilterMenuOpen.value = false
    openMobileContextMenu({ title: t('Global.Sort By'), actions: sortSheetActions, trigger: button })
    return
  }
  sortMenuOpen.value = !sortMenuOpen.value
  if (sortMenuOpen.value) {
    commentFilterMenuOpen.value = false
  }
}

const phoneHeaderOverflowActions = computed(() => [
  ...phoneHeaderOverflow.value < 2 || !canSortComments.value
    ? []
    : [{ label: t('Global.Sort By'), icon: ['fas', 'arrow-down-short-wide'], enabled: !props.offline, submenu: sortSheetActions.value }],
  {
    label: t('Comments.Reload Comments'),
    icon: ['fas', 'arrows-rotate'],
    enabled: !props.offline,
    run: reloadCommentData
  },
  {
    label: showComments.value ? t('Comments.Hide Comments') : t('Comments.Click to View Comments'),
    icon: ['fas', showComments.value ? 'eye-slash' : 'eye'],
    run: toggleCommentVisibility
  }
])

/** @param {HTMLElement} button */
function openPhoneHeaderOverflowMenu(button) {
  closeCommentMenus()
  openMobileContextMenu({ title: t('More'), actions: phoneHeaderOverflowActions, trigger: button })
}

function handleSortChange(value) {
  if (props.offline) return
  closeCommentMenus()

  if (sortOrder.value === value) {
    return
  }

  sortOrder.value = value
  discardLoadedComments()
  getCommentData()
}

function reloadCommentData() {
  if (props.offline) return
  discardLoadedComments()
  localCommentsInstance = undefined
  replyTokens.clear()
  getCommentData()
}

function discardLoadedComments() {
  commentListGeneration++
  moreCommentsLoadFailed.value = false
  isLoadingMoreComments.value = false
  loadingReplyIds.value = new Set()
  commentData.value = []
  nextPageToken.value = null
  resetCommentsScroll()
}

function handleFullscreenActionsFocusout(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    closeCommentMenus()
  }
}

const emit = defineEmits(['timestamp-event', 'close-comments', 'loaded', 'loading', 'preview-comments'])

// Timed previews show only the comments playback has reached.
watch(() => (isTimedSort.value ? visibleCommentEntries.value.map(({ comment }) => comment) : commentData.value).slice(0, 5).map(comment => ({
  id: comment.id,
  author: comment.author,
  authorThumb: comment.authorThumb,
  isOwner: comment.isOwner,
  text: comment.translationText
})), comments => emit('preview-comments', comments), { immediate: true })

watch(() => commentData.value.length > 0, loaded => emit('loaded', loaded))
watch(isLoading, loading => emit('loading', loading), { immediate: true })
onBeforeUnmount(() => {
  emit('loaded', false)
  emit('loading', false)
  closeSortSheet()
  applyCommentSearchQueryDebounced.cancel()
})
watch(() => props.offline, offline => {
  if (!offline) return
  closeCommentMenus()
  closeSortSheet()
})

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

/**
 * @param {number} timestamp
 */
function onTimestamp(timestamp) {
  emit('timestamp-event', timestamp)
}

/**
 * @param {number} count
 */
function setCommentCount(count) {
  if (typeof count === 'number' && !isNaN(count)) {
    commentCount.value = count
  }
}

/**
 * @param {import('youtubei.js').Misc.Text | string | null | undefined} text
 */
function getCommentCountText(text) {
  return typeof text === 'string' ? text : text?.text ?? ''
}

/**
 * @param {import('youtubei.js').YT.Comments} comments
 */
function setLocalCommentCount(comments) {
  const countText = getCommentCountText(comments.header?.comments_count) || getCommentCountText(comments.header?.count)
  if (!countText) return
  const count = parseLocalSubscriberCount(countText)

  setCommentCount(count)
}

const formattedCommentCount = computed(() => {
  if (commentCount.value == null) {
    return ''
  }

  return formatViewCount(commentCount.value, shortenViewCounts.value)
})

const commentsTitle = computed(() => {
  if (!formattedCommentCount.value) {
    return t('Comments.Comments')
  }

  return t('Comments.Comment Count', { count: formattedCommentCount.value }, commentCount.value)
})

// Phone headers keep one row. When the count and every action do not fit,
// Reload and Hide move into a More menu (level 1), then Sort too (level 2).
const commentHeader = useTemplateRef('commentHeader')
const phoneHeaderOverflowLevel = ref(0)
const phoneHeaderOverflow = computed(() => phonePanelHeader?.value ? phoneHeaderOverflowLevel.value : 0)
const phoneHeaderSortable = computed(() => canSortComments.value && !props.commentsDisabled)
const phoneHeaderActionCount = computed(() => {
  return Number(canUseCommentTools.value) + Number(phoneHeaderSortable.value) + (props.commentsDisabled ? 0 : 2)
})

function updatePhoneHeaderOverflow() {
  const header = commentHeader.value
  if (!header || !phonePanelHeader?.value || !isRendered(header)) return
  const heading = header.querySelector('h3')
  const titleWidth = heading.firstElementChild.getBoundingClientRect().width +
    parseFloat(getComputedStyle(heading).columnGap) + heading.querySelector('.commentHeaderTitle').scrollWidth
  const actionWidth = parseFloat(getComputedStyle(header).getPropertyValue('--phone-touch-target')) || 48
  const actionSpace = header.clientWidth + 0.5 - titleWidth - parseFloat(getComputedStyle(header).columnGap)
  const actionCount = phoneHeaderActionCount.value
  if (props.commentsDisabled || actionCount * actionWidth <= actionSpace) phoneHeaderOverflowLevel.value = 0
  else if (!phoneHeaderSortable.value || (actionCount - 1) * actionWidth <= actionSpace) phoneHeaderOverflowLevel.value = 1
  else phoneHeaderOverflowLevel.value = 2
}

const phoneHeaderResizeObserver = new ResizeObserver(updatePhoneHeaderOverflow)
// The icon is observed too because icon packs can render it after the header.
watch(commentHeader, (header) => {
  phoneHeaderResizeObserver.disconnect()
  if (!header) return
  phoneHeaderResizeObserver.observe(header)
  phoneHeaderResizeObserver.observe(header.querySelector('h3').firstElementChild)
})
watch([() => phonePanelHeader?.value, formattedCommentCount, phoneHeaderActionCount, locale], updatePhoneHeaderOverflow, { flush: 'post' })
onBeforeUnmount(() => phoneHeaderResizeObserver.disconnect())

watch(() => props.initialCommentCount, (value) => {
  if (value == null) {
    commentCount.value = null
    return
  }

  setCommentCount(value)
})

/** @type {import('vue').ComputedRef<Set<string>>} */
const subscribedChannelIds = computed(() => {
  return store.getters.getActiveProfile.subscriptions.reduce((set, channel) => {
    return set.add(channel.id)
  }, new Set())
})

/**
 * @param {string} channelId
 */
function isSubscribedToChannel(channelId) {
  return subscribedChannelIds.value.has(channelId)
}

/**
 * @param {string} commentId
 */
function getCommentYoutubeLink(commentId) {
  if (props.isPostComments) {
    return getYoutubeCommunityPostCommentUrl(props.id, commentId)
  }

  return getYoutubeVideoCommentUrl(props.id, commentId)
}

/**
 * @param {string} commentId
 */
function copyCommentYoutubeLink(commentId) {
  copyToClipboard(getCommentYoutubeLink(commentId), {
    messageOnSuccess: t('Comments.YouTube comment link copied to clipboard')
  })
}

async function getCommentData() {
  if (props.commentsDisabled) return
  showComments.value = false
  isLoading.value = true
  areCommentsDisabled.value = false
  commentsRefused.value = false

  const useInvidious = !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)

  try {
    if (useInvidious) {
      return props.isPostComments ? await getPostCommentsInvidious() : await getCommentDataInvidious()
    }
    return isTimedSort.value ? await getTimedCommentDataLocal() : await getCommentDataLocal()
  } finally {
    automaticInitialLoadFailed = canPerformInitialCommentLoading.value
  }
}

async function loadInitialCommentsAutomatically() {
  if (automaticInitialLoadFailed) return
  await getCommentData()
}

function getMoreComments() {
  if (commentData.value.length === 0 || nextPageToken.value == null) {
    showToast({ message: t('Comments.There are no more comments for this video'), icon: ['fas', 'comment'] })
  } else {
    const generation = commentListGeneration
    isLoadingMoreComments.value = true
    moreCommentsLoadFailed.value = false
    let commentLoadPromise

    if (typeof nextPageToken.value === 'string') {
      if (!props.isPostComments) {
        commentLoadPromise = getCommentDataInvidious()
      } else {
        commentLoadPromise = getPostCommentsInvidious()
      }
    } else {
      commentLoadPromise = getCommentDataLocal(true)
    }

    commentLoadPromise?.finally(() => {
      if (generation === commentListGeneration) isLoadingMoreComments.value = false
    })
  }
}

/** @typedef {import('../../helpers/api/local').LocalComment | import('../../helpers/api/invidious').InvidiousComment} Comment */
/**
 * @param {Comment} comment
 */
function toggleCommentRepliesLinkText(comment) {
  const replyCount = getCommentReplyCount(comment)

  if (comment.showReplies) {
    return t('Comments.Hide {replyCount} replies', { replyCount }, replyCount)
  }

  return t('Comments.Reply Count', { replyCount }, replyCount)
}

/**
 * @param {Comment} comment
 */
function commentReplyAccessibleLabel(comment) {
  return getCommentReplyAccessibleLabel(comment, t, props.channelName)
}

/**
 * @param {number} index
 */
function toggleCommentReplies(index) {
  if (commentData.value[index].showReplies || commentData.value[index].replies.length > 0) {
    commentData.value[index].showReplies = !commentData.value[index].showReplies
    clampCommentsScrollAfterRender()
  } else {
    getCommentReplies(index)
  }
}

/** Loads of replies in progress, by the ID of the comment whose replies load. */
const replyLoads = new Map()

/**
 * @param {number} index
 * @param {string | null} commentId
 */
async function getCommentReplies(index, commentId = null) {
  const replyId = commentId ?? commentData.value[index].id
  if (loadingReplyIds.value.has(replyId)) {
    // Callers that check what loaded, such as the search for a highlighted reply, wait for the load in progress.
    await replyLoads.get(replyId)
    return
  }

  loadingReplyIds.value = new Set(loadingReplyIds.value).add(replyId)
  const load = loadCommentReplies(index, commentId, replyId)
  replyLoads.set(replyId, load)
  try {
    await load
  } finally {
    if (replyLoads.get(replyId) === load) replyLoads.delete(replyId)
  }
}

/**
 * @param {number} index
 * @param {string | null} commentId
 * @param {string} replyId the comment whose replies load
 */
async function loadCommentReplies(index, commentId, replyId) {
  const targetGeneration = commentListGeneration
  try {
    const comment = findComment(commentData.value[index], commentId)
    const replyToken = comment && replyTokens.get(comment.id)
    const useInvidious = !process.env.SUPPORTS_LOCAL_API ||
      commentData.value[index].dataType === 'invidious' ||
      typeof replyToken === 'string'

    if (useInvidious) {
      if (!props.isPostComments) {
        await getCommentRepliesInvidious(index, commentId)
      } else {
        await getPostCommentRepliesInvidious(index)
      }
    } else {
      await getCommentRepliesLocal(index, commentId)
    }
  } finally {
    if (targetGeneration === commentListGeneration) {
      const nextLoadingReplyIds = new Set(loadingReplyIds.value)
      nextLoadingReplyIds.delete(replyId)
      loadingReplyIds.value = nextLoadingReplyIds
    }
  }
}

function isReplyLoading(commentId) {
  return loadingReplyIds.value.has(commentId)
}

const TIMED_COMMENT_REPLIES = Symbol('timed comment replies')

/** @type {Map<string, (import('youtubei.js').YTNodes.CommentThread | import('youtubei.js').Misc.CommentsContinuation | string | typeof TIMED_COMMENT_REPLIES)>} */
const replyTokens = new Map()

/**
 * @param {import('youtubei.js').YTNodes.CommentThread} commentThread
 * @param {boolean} showReplies
 * @returns {import('../../helpers/api/local').LocalComment | null}
 */
function parseLocalCommentThread(commentThread, showReplies = true) {
  if (!commentThread.comment) {
    return null
  }

  const { replyToken, ...comment } = parseLocalComment(commentThread.comment, commentThread)
  comment.replies = (commentThread.replies ?? [])
    .map(reply => parseLocalCommentThread(reply))
    .filter(Boolean)
  const containsHighlightedComment = props.highlightedCommentId && (
    findComment(comment, props.highlightedCommentId) !== null ||
    comment.id === getHighlightedRootCommentId()
  )
  comment.showReplies = (showReplies || containsHighlightedComment) && comment.replies.length > 0

  const hasReplyToken = commentThread.has_replies &&
    (!commentThread.replies || commentThread.has_continuation)

  comment.hasReplyToken = hasReplyToken
  if (hasReplyToken) {
    replyTokens.set(comment.id, commentThread)
  } else {
    replyTokens.delete(comment.id)
  }

  return comment
}

/**
 * @param {Comment} comment
 * @param {string | null} commentId
 */
function findComment(comment, commentId) {
  if (commentId === null || comment.id === commentId) {
    return comment
  }

  for (const reply of comment.replies) {
    const match = findComment(reply, commentId)
    if (match) {
      return match
    }
  }

  return null
}

/**
 * A comment as it shows now. Loads that finish later update this one, as
 * merging other loaded replies can replace the objects of a thread meanwhile.
 * @param {string} rootId
 * @param {string} commentId
 */
function findShownComment(rootId, commentId) {
  const root = commentData.value.find(entry => entry.id === rootId)
  return root ? findComment(root, commentId) : null
}

function getHighlightedRootCommentId() {
  return props.highlightedCommentId?.split('.')[0] ?? null
}

/**
 * Keep pinned comments at the top, followed by the thread containing the
 * highlighted comment or reply.
 *
 * @param {Comment[]} comments
 * @returns {Comment[]}
 */
function prioritizeHighlightedComment(comments) {
  if (!props.highlightedCommentId) {
    return comments
  }

  const pinnedComments = comments.filter(comment => comment.isPinned)
  const unpinnedComments = comments.filter(comment => !comment.isPinned)
  const highlightedIndex = unpinnedComments.findIndex(comment => {
    return findComment(comment, props.highlightedCommentId) !== null ||
      comment.id === getHighlightedRootCommentId()
  })

  if (highlightedIndex > 0) {
    const [highlightedComment] = unpinnedComments.splice(highlightedIndex, 1)
    unpinnedComments.unshift(highlightedComment)
  }

  return pinnedComments.concat(unpinnedComments)
}

/**
 * The first comment of a thread, from the thread itself on, whose replies can
 * load further.
 * @param {Comment} comment
 * @param {Set<string>} skipped the comments not to load again
 * @returns {Comment | null}
 */
function findCommentWithReplyToken(comment, skipped) {
  if (comment.hasReplyToken && !skipped.has(comment.id)) {
    return comment
  }

  for (const reply of comment.replies) {
    const match = findCommentWithReplyToken(reply, skipped)
    if (match) {
      return match
    }
  }

  return null
}

async function loadHighlightedReply() {
  const highlightedCommentId = props.highlightedCommentId
  const rootCommentId = getHighlightedRootCommentId()
  if (!highlightedCommentId?.includes('.') || !rootCommentId) {
    return
  }

  const threadIndex = commentData.value.findIndex(comment => comment.id === rootCommentId)
  const thread = commentData.value[threadIndex]
  if (!thread) {
    return
  }

  // Replies nested under a reply can need pages of their own. Those whose
  // pages ran out, or did not load, are not loaded again.
  const exhausted = new Set()
  let loadedPageCount = 0
  let target
  while (
    !findComment(thread, highlightedCommentId) &&
    (target = findCommentWithReplyToken(thread, exhausted)) &&
    loadedPageCount < MAX_HIGHLIGHTED_REPLY_PAGES
  ) {
    const previousReplyCount = target.replies.length
    const previousReplyToken = replyTokens.get(target.id)

    if (highlightedCommentId !== props.highlightedCommentId || commentData.value[threadIndex] !== thread) {
      return
    }

    await getCommentReplies(threadIndex, target === thread ? null : target.id)
    loadedPageCount++

    const loaded = findComment(thread, target.id)
    if (!loaded || (loaded.replies.length === previousReplyCount && replyTokens.get(target.id) === previousReplyToken)) {
      exhausted.add(target.id)
    }
  }

  // Sorted by top comments, YouTube leaves out some replies, such as those
  // nested under a reply, which the newest comments include.
  if (
    !sortNewest.value &&
    !findCommentWithReplyToken(thread, exhausted) &&
    !findComment(thread, highlightedCommentId) &&
    highlightedCommentId === props.highlightedCommentId &&
    commentData.value[threadIndex] === thread
  ) {
    handleSortChange('newest')
  }
}

/**
 * @param {boolean | undefined} more
 */
async function getCommentDataLocal(more = false) {
  const generation = commentListGeneration

  try {
    /** @type {import('youtubei.js').YT.Comments} */
    let comments
    let loadedSortNewest
    if (more) {
      const previousPage = nextPageToken.value
      comments = setRequestLanguage(await previousPage.getContinuation(), getRequestLanguage(previousPage))
    } else if (localCommentsInstance?.header?.sort_menu?.sub_menu_items?.[sortNewest.value ? 1 : 0] && !props.highlightedCommentId) {
      const previousInstance = localCommentsInstance
      comments = setRequestLanguage(
        await previousInstance.applySort(sortNewest.value ? 'NEWEST_FIRST' : 'TOP_COMMENTS'),
        getRequestLanguage(previousInstance)
      )
    } else {
      const sortBy = sortNewest.value ? 'NEWEST_FIRST' : undefined
      const { signal } = commentLoadController
      if (props.isPostComments) {
        comments = await getLocalCommunityPostComments(props.id, props.postAuthorId, sortBy, getHighlightedRootCommentId() ?? undefined, undefined, { signal })
      } else {
        comments = await getLocalComments(props.id, sortBy, getHighlightedRootCommentId() ?? undefined, { signal })
      }

      const selectedSortIndex = comments.header?.sort_menu?.sub_menu_items?.findIndex(item => item.selected)
      if (selectedSortIndex === 0 || selectedSortIndex === 1) loadedSortNewest = selectedSortIndex === 1
    }

    if (generation !== commentListGeneration) {
      return
    }
    if (!comments.page.on_response_received_endpoints?.[1]) {
      throw new EmptyCommentsPageError()
    }
    if (loadedSortNewest !== undefined) sortOrder.value = loadedSortNewest ? 'newest' : 'top'

    if (!more) {
      localCommentsInstance = comments
    }

    parseInRequestLanguage(comments, () => setLocalCommentCount(comments))

    const parsedComments = prioritizeHighlightedComment(parseInRequestLanguage(comments, () => comments.contents
      .map(commentThread => parseLocalCommentThread(commentThread, false))
      .filter(Boolean)))

    if (more) {
      commentData.value = commentData.value.concat(withLocalCommentChanges(parsedComments))
    } else {
      commentData.value = withPostedComments(withLocalCommentChanges(parsedComments))
    }

    nextPageToken.value = comments.has_continuation ? comments : null
    isLoading.value = false
    showComments.value = true

    if (!more) {
      await loadHighlightedReply()
      await armHighlightedCommentScroll(generation)
    }
  } catch (err) {
    if (generation !== commentListGeneration) {
      return
    }

    // YouTube can send an empty page for a while, or for videos it treats as
    // private, so the comments stay retryable without a Local API error.
    const emptyPage = !more && err instanceof EmptyCommentsPageError
    // Without a fallback, the comment section explains it instead of a toast
    const refusedInPlace = !more && err instanceof CommentsRefusedError &&
      !(backendFallback.value && backendPreference.value === 'local')
    if (emptyPage) {
      console.warn(`No comments for ${props.id}:`, err.message)
    } else {
      console.error(err)
      if (refusedInPlace) commentsRefused.value = true
      else showLocalCommentsError(err)
    }
    if (more) {
      // Another backend can only start at the first page, so keep the loaded comments.
      moreCommentsLoadFailed.value = true
    } else if (backendFallback.value && backendPreference.value === 'local') {
      localCommentsInstance = undefined
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      if (props.isPostComments) {
        return getPostCommentsInvidious()
      } else {
        return getCommentDataInvidious()
      }
    } else {
      if (emptyPage) {
        showToast({ message: t('Comments.YouTube did not return comments'), icon: ['fas', 'comment'] })
      }
      isLoading.value = false
    }
  }
}

async function getTimedCommentDataLocal() {
  const generation = commentListGeneration

  try {
    const comments = await getLocalTimedComments(props.id, { signal: commentLoadController.signal })
    if (generation !== commentListGeneration) {
      return
    }

    if (comments.length === 0) {
      showToast({ message: t('Comments.This video has no timed comments'), icon: ['fas', 'comment'] })
      sortOrder.value = 'top'
      return getCommentDataLocal()
    }

    for (const comment of comments) {
      comment.hasReplyToken = comment.numReplies > 0
      if (comment.hasReplyToken) {
        replyTokens.set(comment.id, TIMED_COMMENT_REPLIES)
      } else {
        replyTokens.delete(comment.id)
      }
    }

    commentData.value = withPostedComments(withLocalCommentChanges(comments))
    nextPageToken.value = null
    isLoading.value = false
    showComments.value = true
  } catch (err) {
    if (generation !== commentListGeneration) {
      return
    }

    console.error(err)
    // Top comments explain the refusal if YouTube refuses them too
    if (!(err instanceof CommentsRefusedError)) showLocalCommentsError(err)
    sortOrder.value = 'top'
    return getCommentDataLocal()
  }
}

/**
 * Timed comments come without reply tokens, so the first time a timed
 * comment's replies open, its thread loads the way a linked comment does.
 * @param {string} commentId
 */
async function getTimedCommentThread(commentId) {
  const comments = await getLocalComments(props.id, undefined, commentId, { signal: commentLoadController.signal })
  const thread = comments.contents.find(thread => thread.comment?.comment_id === commentId)
  return thread?.has_replies ? setRequestLanguage(thread, getRequestLanguage(comments)) : null
}

/**
 * @param {number} index
 * @param {string | null} commentId
 */
async function getCommentRepliesLocal(index, commentId = null) {
  const targetGeneration = commentListGeneration
  const rootComment = commentData.value[index]
  const comment = rootComment ? findComment(rootComment, commentId) : null
  let continuation = comment && replyTokens.get(comment.id)
  /** @type {import('youtubei.js').YTNodes.CommentThread[] | null} */
  let prefetchedReplies = null

  if (continuation === TIMED_COMMENT_REPLIES) {
    try {
      continuation = await getTimedCommentThread(comment.id)
    } catch (err) {
      if (targetGeneration === commentListGeneration) {
        console.error(err)
        showLocalCommentsError(err)
      }
      return
    }
    if (targetGeneration !== commentListGeneration) {
      return
    }
    if (continuation === null) {
      replyTokens.delete(comment.id)
      comment.hasReplyToken = false
      comment.numReplies = 0
      showToast({
        message: t('Comments.YouTube did not provide advertised replies'),
        time: 10000,
        icon: ['fas', 'comment']
      })
      return
    }
    replyTokens.set(comment.id, continuation)
    // A linked-comment response can already carry the first reply batch.
    if (continuation.replies?.length) {
      prefetchedReplies = continuation.replies
    }
  }

  const invidiousReplyToken = continuation && typeof continuation !== 'string'
    ? getReplyContinuationToken(continuation)
    : null

  try {
    if (!comment || continuation == null || typeof continuation === 'string') {
      if (comment) {
        replyTokens.delete(comment.id)
        comment.hasReplyToken = false
      }
      return
    }

    let replyThreads
    let nextContinuation
    // Replies come from the session of the comments they answer, or of the thread a timed comment loaded
    const languageSource = getRequestLanguage(continuation) ? continuation : localCommentsInstance
    const hasLoadedReplyBatch = !!continuation.replies
    const loadInitialReplies = 'getReplies' in continuation &&
      shouldLoadInitialReplies(
        hasLoadedReplyBatch,
        comment.replies.length > 0,
        hasLoadedReplyBatch && continuation.has_continuation
      )

    if (prefetchedReplies) {
      replyThreads = prefetchedReplies
      nextContinuation = continuation.has_continuation ? continuation : null
    } else if (loadInitialReplies) {
      await continuation.getReplies()
      replyThreads = continuation.replies ?? []
      nextContinuation = continuation.has_continuation ? continuation : null
    } else {
      const response = setRequestLanguage(await continuation.getContinuation(), getRequestLanguage(languageSource))
      replyThreads = response.replies
      nextContinuation = response.has_continuation ? response : null
    }

    if (targetGeneration !== commentListGeneration) {
      return
    }
    const shown = findShownComment(getRootCommentId(comment.id), comment.id)
    if (!shown) return

    const parsedReplies = parseInRequestLanguage(languageSource, () => replyThreads
      .map(reply => parseLocalCommentThread(reply))
      .filter(Boolean))

    if (isEmptyReplyContinuation(parsedReplies.length, nextContinuation !== null)) {
      replyTokens.delete(shown.id)
      shown.hasReplyToken = false
      shown.numReplies = shown.replies.length
      shown.showReplies = shown.replies.length > 0
      showToast({
        message: t('Comments.YouTube did not provide advertised replies'),
        time: 10000,
        icon: ['fas', 'comment']
      })
      return
    }

    shown.replies = mergeReplies(shown.replies, parsedReplies)

    const replyLoadState = getReplyLoadState(
      shown.replies.length,
      shown.numReplies,
      nextContinuation !== null
    )

    if (replyLoadState.hasMore) {
      replyTokens.set(shown.id, nextContinuation ?? continuation)
      shown.hasReplyToken = true
    } else {
      replyTokens.delete(shown.id)
      shown.hasReplyToken = false
    }

    if (replyLoadState.hasMissingReplies) {
      shown.numReplies = shown.replies.length
    }

    shown.showReplies = replyLoadState.showReplies
  } catch (err) {
    if (targetGeneration !== commentListGeneration) {
      return
    }

    console.error(err)

    // Invidious can load a video comment's replies from the same token.
    const canFallBack = !props.isPostComments &&
      backendFallback.value &&
      backendPreference.value === 'local' &&
      invidiousReplyToken &&
      comment &&
      replyTokens.get(comment.id) === continuation

    if (isMissingReplyResponseError(err)) {
      if (canFallBack) {
        showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
        await getCommentRepliesInvidious(index, commentId, invidiousReplyToken, comment, continuation)
        return
      }

      const shown = comment && findShownComment(getRootCommentId(comment.id), comment.id)
      if (shown && replyTokens.get(shown.id) === continuation) {
        replyTokens.delete(shown.id)
        shown.hasReplyToken = false
        shown.numReplies = shown.replies.length
        shown.showReplies = shown.replies.length > 0
      }

      showToast({
        message: t('Comments.YouTube did not provide advertised replies'),
        time: 10000,
        icon: ['fas', 'comment']
      })
      return
    }

    showLocalCommentsError(err)
    if (canFallBack) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      await getCommentRepliesInvidious(index, commentId, invidiousReplyToken, comment, continuation)
    } else {
      // The comments stay, as another backend could only load them again from the first page.
      isLoading.value = false
    }
  }
}

async function getCommentDataInvidious() {
  const generation = commentListGeneration
  const more = nextPageToken.value != null

  try {
    let { response, commentData: comments } = await invidiousGetComments({
      id: props.id,
      nextPageToken: nextPageToken.value,
      sortNewest: sortNewest.value
    })

    if (generation !== commentListGeneration) {
      return
    }

    setCommentCount(response.commentCount)

    comments = comments.map(({ replyToken, ...comment }) => {
      if (comment.hasReplyToken) {
        replyTokens.set(comment.id, replyToken)
      } else {
        replyTokens.delete(comment.id)
      }

      return comment
    })
    comments = prioritizeHighlightedComment(comments)

    commentData.value = commentData.value.concat(withLocalCommentChanges(comments))
    nextPageToken.value = response.continuation
    isLoading.value = false
    showComments.value = true
    if (!more) await armHighlightedCommentScroll(generation)
  } catch (err) {
    if (generation !== commentListGeneration) {
      return
    }

    if (more) {
      console.error(err)
      showApiErrorToast(getInvidiousApiErrorMessage(backendPreference.value), err)
      // Another backend can only start at the first page, so keep the loaded comments.
      moreCommentsLoadFailed.value = true
      return
    }

    // region No comment detection
    // No comment related info when video info requested earlier in parent component
    // Invidious reports "Comments not found", Yattee servers "Comments are disabled"
    if (err.message.includes('Comments not found') || err.message.includes('Comments are disabled')) {
      // For videos without any comment (comment disabled?)
      // e.g. https://youtu.be/8NBSwDEf8a8
      commentData.value = []
      nextPageToken.value = null
      setCommentCount(0)
      isLoading.value = false
      showComments.value = true
      areCommentsDisabled.value = true
      return
    }
    // endregion No comment detection

    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (process.env.SUPPORTS_LOCAL_API && backendFallback.value && usesInvidiousApi(backendPreference.value)) {
      showInvidiousFallbackToast(backendPreference.value)
      return getCommentDataLocal()
    } else {
      isLoading.value = false
    }
  }
}

/**
 * @param {number} index
 * @param {string | null} commentId
 * @param {string | null} replyTokenOverride
 * @param {Comment | null} commentOverride
 * @param {import('youtubei.js').YTNodes.CommentThread | null} expectedReplyToken
 */
async function getCommentRepliesInvidious(
  index,
  commentId = null,
  replyTokenOverride = null,
  commentOverride = null,
  expectedReplyToken = null
) {
  const targetGeneration = commentListGeneration
  const rootComment = commentData.value[index]
  const comment = commentOverride ?? (rootComment ? findComment(rootComment, commentId) : null)
  if (!comment) {
    return
  }

  const replyToken = replyTokenOverride ?? replyTokens.get(comment.id)

  try {
    const { commentData, continuation } = await invidiousGetCommentReplies({ id: props.id, replyToken })

    if (
      targetGeneration !== commentListGeneration ||
      (expectedReplyToken && replyTokens.get(comment.id) !== expectedReplyToken)
    ) {
      return
    }
    const shown = findShownComment(getRootCommentId(comment.id), comment.id)
    if (!shown) return

    shown.replies = mergeReplies(shown.replies, commentData)
    const replyLoadState = getReplyLoadState(
      shown.replies.length,
      shown.numReplies,
      continuation !== null
    )
    shown.showReplies = replyLoadState.showReplies

    if (replyLoadState.hasMore) {
      replyTokens.set(shown.id, continuation ?? replyToken)
      shown.hasReplyToken = true
    } else {
      replyTokens.delete(shown.id)
      shown.hasReplyToken = false
    }

    if (replyLoadState.hasMissingReplies) {
      shown.numReplies = shown.replies.length
    }

    isLoading.value = false
  } catch (error) {
    if (targetGeneration !== commentListGeneration) {
      return
    }

    console.error(error)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, error)
    isLoading.value = false
  }
}

function getPostCommentsInvidious() {
  const generation = commentListGeneration
  const more = nextPageToken.value != null
  const fetchComments = nextPageToken.value == null
    ? getInvidiousCommunityPostComments({ postId: props.id, authorId: props.postAuthorId })
    : getInvidiousCommunityPostCommentReplies({ postId: props.id, replyToken: nextPageToken.value, authorId: props.postAuthorId })

  return fetchComments.then(({ response, commentData: comments, continuation }) => {
    if (generation !== commentListGeneration) return
    setCommentCount(response?.commentCount)

    comments = comments.map(({ replyToken, ...comment }) => {
      if (comment.hasReplyToken) {
        replyTokens.set(comment.id, replyToken)
      } else {
        replyTokens.delete(comment.id)
      }

      return comment
    })

    commentData.value = commentData.value.concat(withLocalCommentChanges(comments))
    nextPageToken.value = response?.continuation ?? continuation
    isLoading.value = false
    showComments.value = true
  }).catch((err) => {
    if (generation !== commentListGeneration) return
    console.error(err)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (more) {
      moreCommentsLoadFailed.value = true
    } else if (process.env.SUPPORTS_LOCAL_API && backendFallback.value && usesInvidiousApi(backendPreference.value)) {
      showInvidiousFallbackToast(backendPreference.value)
      return getCommentDataLocal()
    } else {
      isLoading.value = false
    }
  })
}

async function getPostCommentRepliesInvidious(index) {
  const targetGeneration = commentListGeneration
  const comment = commentData.value[index]
  const replyToken = replyTokens.get(comment.id)

  try {
    const { commentData: comments, continuation } = await getInvidiousCommunityPostCommentReplies({
      postId: props.id,
      replyToken: replyToken,
      authorId: props.postAuthorId
    })

    if (targetGeneration !== commentListGeneration) {
      return
    }

    comment.replies = mergeReplies(comment.replies, comments)
    const replyLoadState = getReplyLoadState(
      comment.replies.length,
      comment.numReplies,
      continuation !== null
    )
    comment.showReplies = replyLoadState.showReplies

    if (replyLoadState.hasMore) {
      replyTokens.set(comment.id, continuation ?? replyToken)
      comment.hasReplyToken = true
    } else {
      replyTokens.delete(comment.id)
      comment.hasReplyToken = false
    }

    if (replyLoadState.hasMissingReplies) {
      comment.numReplies = comment.replies.length
    }

    isLoading.value = false
  } catch (error) {
    if (targetGeneration !== commentListGeneration) {
      return
    }

    console.error(error)
    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, error)
    isLoading.value = false
  }
}
</script>

<style scoped src="./CommentSection.css" />
