<template>
  <div
    class="ft-list-post"
    :appearance="appearance"
    :class="embedded ? 'sharedPostCard' : ['ft-list-item', 'outside', { list: listType === 'list', grid: listType !== 'list' }]"
    @keydown="handleTileKeydown"
  >
    <div
      class="author-div"
    >
      <template
        v-if="authorThumbnail"
      >
        <router-link
          v-if="enableChannelLinks && authorId"
          :to="`/channel/${authorId}`"
          :data-tab-title="author"
          class="authorThumbnailLink"
          tabindex="-1"
          aria-hidden="true"
        >
          <FtRetryImage
            :fallback-icon="['fas', 'circle-user']"
            :src="authorThumbnail"
            class="communityThumbnail"
            alt=""
          />
        </router-link>
        <FtRetryImage
          v-else
          :fallback-icon="['fas', 'circle-user']"
          :src="authorThumbnail"
          class="communityThumbnail"
          alt=""
        />
      </template>
      <p
        class="authorName"
        dir="auto"
      >
        <FtNewContentDot v-if="showNewSubscriptionFeedIndicator" />
        <router-link
          v-if="authorId && enableChannelLinks"
          :to="`/channel/${authorId}`"
          :data-tab-title="author"
          class="authorNameLink"
        >
          {{ author }}
        </router-link>
        <template
          v-else
        >
          {{ author }}
        </template>
      </p>
      <p
        class="publishedText"
      >
        {{ publishedText }}
      </p>
    </div>
    <p
      v-safer-html="shownPostText"
      class="postText"
      dir="auto"
    />
    <FtTranslationButton
      v-if="translationAvailable"
      class="postTranslationButton"
      :loading="translationLoading"
      :translated="translatedText !== null"
      :language-name="translationLanguageName"
      :loading-label="$t('Text Translation.Translating, please wait')"
      @click="toggleTranslation"
    />
    <swiper-container
      v-if="postType === 'multiImage' && postContent.content.length > 0"
      ref="swiperContainerRef"
      :init="false"
      class="sliderContainer"
    >
      <swiper-slide
        v-for="(img, index) in postContent.content"
        :key="index"
      >
        <FtRetryImage
          :src="getBestQualityImage(img, { preserveYouTubeCrop: true })"
          class="communityImage"
          alt=""
          loading="lazy"
        />
      </swiper-slide>
      <!-- Swiper wires up these light DOM controls, so they can use the
           theme and icon pack. Its a11y module makes them buttons; real
           buttons would get disabled and drop keyboard focus at either end. -->
      <div
        ref="swiperPrevRef"
        slot="container-end"
        class="sliderButton swiper-button-prev"
      >
        <FtIcon
          :icon="['fas', 'angle-left']"
          aria-hidden="true"
        />
      </div>
      <div
        ref="swiperNextRef"
        slot="container-end"
        class="sliderButton swiper-button-next"
      >
        <FtIcon
          :icon="['fas', 'angle-right']"
          aria-hidden="true"
        />
      </div>
      <div
        ref="swiperPaginationRef"
        slot="container-end"
        class="sliderPagination"
      />
    </swiper-container>
    <div
      v-else-if="postType === 'image' && postContent.content.length > 0"
    >
      <FtRetryImage
        :src="getBestQualityImage(postContent.content)"
        class="communityImage"
        alt=""
      />
    </div>
    <div
      v-else-if="postType === 'video'"
    >
      <FtBlockedItem
        v-if="hiddenVideoReason == null"
        :blocked="videoTitleBlocked"
        :reveal-key="data.postContent.content.videoId"
      >
        <FtListVideo
          :data="data.postContent.content"
          appearance="communityPost"
          force-list-type="grid"
        />
      </FtBlockedItem>
      <p
        v-else
        class="hiddenVideo"
      >
        {{ '[' + hiddenVideoReason + ']' }}
      </p>
    </div>
    <div
      v-else-if="postType === 'poll' || postType === 'quiz'"
    >
      <FtCommunityPoll
        :data="postContent"
        :post-id="postId"
        :author-id="authorId ?? ''"
      />
    </div>
    <div
      v-else-if="postType === 'playlist'"
      class="playlistWrapper"
    >
      <FtListPlaylist
        :data="postContent.content"
        :appearance="appearance"
      />
    </div>
    <div
      v-else-if="postType === 'sharedPost'"
    >
      <FtCommunityPost
        v-if="postContent.content"
        :data="postContent.content"
        :appearance="appearance"
        :hide-forbidden-titles="hideForbiddenTitles"
        embedded
      />
      <p
        v-else
        class="unavailablePost"
      >
        {{ '[' + $t('Channel.Posts.Original post unavailable') + ']' }}
      </p>
    </div>
    <div
      class="bottomSection"
    >
      <template v-if="canRate">
        <button
          type="button"
          class="likeCount postRatingButton"
          :aria-pressed="rating === 'LIKE'"
          :aria-label="voteCount == null
            ? $t('YouTube Account.Like')
            : $t('Display Label', { label: $t('YouTube Account.Like'), value: formattedVoteCount })"
          :title="$t('YouTube Account.Like')"
          @click="ratePost(postId, authorId, 'LIKE', voteCount)"
        >
          <FtIcon
            class="thumbs-up-icon"
            :icon="['fas', rating === 'LIKE' ? 'thumbs-up-filled' : 'thumbs-up']"
            aria-hidden="true"
          />
          <span v-if="voteCount != null">{{ formattedVoteCount }}</span>
        </button>
        <button
          type="button"
          class="postRatingButton"
          :aria-pressed="rating === 'DISLIKE'"
          :aria-label="$t('YouTube Account.Dislike')"
          :title="$t('YouTube Account.Dislike')"
          @click="ratePost(postId, authorId, 'DISLIKE', voteCount)"
        >
          <FtIcon
            :icon="['fas', rating === 'DISLIKE' ? 'thumbs-down-filled' : 'thumbs-down']"
            aria-hidden="true"
          />
        </button>
      </template>
      <span
        v-else-if="voteCount != null"
        class="likeCount"
        :title="$t('Global.Counts.Like Count', {count: formattedVoteCount}, voteCount)"
        :aria-label="$t('Global.Counts.Like Count', {count: formattedVoteCount}, voteCount)"
      >
        <FtIcon
          class="thumbs-up-icon"
          :icon="['fas', 'thumbs-up']"
          aria-hidden="true"
        /> {{ formattedVoteCount }}</span>
      <router-link
        v-if="!singlePost && !hideComments"
        :to="{
          path: `/post/${postId}`,
          query: authorId ? { authorId } : undefined
        }"
        :data-tab-title="getPostTabTitle(author)"
        class="commentsLink"
        :aria-label="$t('Channel.Posts.View Full Post')"
      >
        <span
          class="commentCount"
          :title="commentCountLabel"
          :aria-label="commentCountLabel"
        >
          <FtIcon
            class="comment-count-icon"
            :icon="['fas', 'comment']"
            aria-hidden="true"
          /> {{ formattedCommentCount }}</span>
      </router-link>
      <FtShareButton
        v-if="!hideSharingActions && !embedded"
        :id="postId"
        share-target-type="Post"
        class="shareButton"
        theme="base-no-default"
        :size="18"
      />
      <FtIconButton
        v-if="dropdownOptions.length > 0"
        class="optionsButton"
        :icon="['fas', 'ellipsis-vertical']"
        :title="$t('Video.More Options')"
        theme="base-no-default"
        :size="18"
        dropdown-position-x="right"
        :dropdown-options="dropdownOptions"
        @click="handleOptionsClick"
      />
    </div>
  </div>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, inject, onActivated, onMounted, provide, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtBlockedItem from '../FtBlockedItem/FtBlockedItem.vue'
import FtListVideo from '../FtListVideo/FtListVideo.vue'
import FtListPlaylist from '../FtListPlaylist/FtListPlaylist.vue'
import FtCommunityPoll from '../FtCommunityPoll/FtCommunityPoll.vue'
import FtNewContentDot from '../FtNewContentDot/FtNewContentDot.vue'
import FtShareButton from '../FtShareButton/FtShareButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtTranslationButton from '../FtTranslationButton/FtTranslationButton.vue'
import { useHideSubscriptionFeedType } from '../../composables/useHideSubscriptionFeedType'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import { isSubscriptionEntryNew } from '../../helpers/subscription-seen-videos'
import { vSaferHtml } from '../../directives/vSaferHtml.js'

import store from '../../store/index'
import { useListType } from '../../composables/useListType'
import { usesInvidiousApi } from '../../../apiBackends'

import {
  copyToClipboard,
  createWebURL,
  formatNumber,
  getRelativeTimeFromDate,
} from '../../helpers/utils'
import { getPostTabTitle } from '../../helpers/tabTitles'
import { getPostRating, getShownLikeCount, ratePost } from '../../helpers/postInteractions'
import { isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { isRoundedNumber } from '../../helpers/viewCounts'
import { youtubeImageUrlToInvidious } from '../../helpers/api/invidious'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { useTextTranslation } from '../../composables/useTextTranslation'
import { linkifyDescription } from '../../helpers/descriptionLinks'
import { escapeHTML } from '../../helpers/feed-metadata'
import { getPostText } from './postText'
import { loadSwiperModules } from './swiperLoader'
import { isTileMarkShortcut, tileKeyboardShortcutsKey } from '../../helpers/tileNavigation'

const props = defineProps({
  data: {
    type: Object,
    required: true
  },
  appearance: {
    type: String,
    required: true
  },
  hideForbiddenTitles: {
    type: Boolean,
    default: true
  },
  singlePost: {
    type: Boolean,
    default: false
  },
  /** Renders the original post inside a shared post */
  embedded: {
    type: Boolean,
    default: false
  },
})

const { t } = useI18n()
const relativeTimeNow = useRelativeTimeClock()
const { hideSubscriptionFeedType, hideSubscriptionFeedTypeOption } = useHideSubscriptionFeedType(() => props.data.authorId, true)

const listType = useListType()

/** @type {import('vue').ComputedRef<string[]>} */
const forbiddenTitles = computed(() => {
  if (!props.hideForbiddenTitles) { return [] }
  return store.getters.getActiveForbiddenTitles
})

const videoTitleBlocked = computed(() => {
  const title = props.data.postContent.content.title?.toLowerCase()
  return title != null && forbiddenTitles.value.some((text) => title.includes(text))
})

/** @type {import('vue').ComputedRef<string | null>} */
const hiddenVideoReason = computed(() => {
  const video = props.data.postContent.content
  if (isVideoHiddenByPreferences(video, { membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet })) {
    return t('Channel.Posts.Members-only video hidden by OpenTubeX')
  }
  if (!store.getters.getBlurBlockedItemsActive && videoTitleBlocked.value) {
    return t('Channel.Posts.Video hidden by OpenTubeX because of its title')
  }
  return null
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideSharingActions = computed(() => store.getters.getHideSharingActions)

const isPostNewInSubscriptionFeed = computed(() => {
  return isSubscriptionEntryNew(
    props.data,
    store.getters.getSubscriptionSeenPostsById,
    store.getters.getActiveDataScope,
    'postId'
  )
})

const showNewSubscriptionFeedIndicator = computed(() => {
  return store.getters.getShowNewSubscriptionFeedIndicators &&
    isPostNewInSubscriptionFeed.value &&
    props.data.hideNewSubscriptionFeedIndicator !== true
})

const showMarkAsSeen = computed(() => {
  return isPostNewInSubscriptionFeed.value &&
    (props.data.isInNewSubscriptionFeed === true || showNewSubscriptionFeedIndicator.value)
})

const dropdownOptions = computed(() => {
  const options = []
  if (props.embedded) {
    return options
  }
  options.push({
    label: t('Context Menu.Copy YouTube Link'),
    value: 'copyYoutubeLink',
    icon: ['fab', 'youtube']
  })
  if (showMarkAsSeen.value) {
    options.push({
      label: t('Subscriptions.Mark As Seen'),
      value: 'markAsSeen',
      icon: ['fas', 'check']
    })
  }
  if (hideSubscriptionFeedTypeOption.value) {
    options.push(hideSubscriptionFeedTypeOption.value)
  }
  return options
})

const tileKeyboardShortcuts = inject(tileKeyboardShortcutsKey, false)
// The post marks itself, including while its attached video has focus.
provide(tileKeyboardShortcutsKey, false)

function handleTileKeydown(event) {
  if (!props.embedded && tileKeyboardShortcuts && showMarkAsSeen.value && isTileMarkShortcut(event)) {
    event.preventDefault()
    handleOptionsClick('markAsSeen')
  }
}

/**
 * @param {string} option
 */
function handleOptionsClick(option) {
  switch (option) {
    case 'copyYoutubeLink':
      copyToClipboard(`https://www.youtube.com/post/${postId}`, {
        messageOnSuccess: t('Share.YouTube URL copied to clipboard')
      })
      break
    case 'markAsSeen':
      if (showMarkAsSeen.value && props.data.postId) {
        store.dispatch('markSubscriptionPostAsSeen', props.data.postId)
      }
      break
    case 'hideSubscriptionFeedType':
      hideSubscriptionFeedType()
      break
  }
}

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideComments = computed(() => {
  return store.getters.getHideComments
})

let postType = ''
let postText = ''
let postId = ''
let authorThumbnail = ''
let postContent = ''
let author = ''
let authorId = ''
/** @type {number?} */
let voteCount = 0
/** @type {number?} */
let commentCount = null

parseCommunityData()

// Autolinker shortens link labels, so the source comes from the unlinked text.
const postTextSource = getPostText(props.data.postText).source
const {
  available: translationAvailable,
  loading: translationLoading,
  translatedText,
  targetLanguageName: translationLanguageName,
  toggleTranslation
} = useTextTranslation(() => postTextSource, 'getEnablePostTranslations', 'getAutoTranslatePosts')
const shownPostText = computed(() => translatedText.value === null
  ? postText
  : linkifyDescription(escapeHTML(translatedText.value)))

const formattedCommentCount = computed(() => {
  if (commentCount == null) return ''
  if (props.singlePost) return formatNumber(commentCount)
  return formatNumber(commentCount, isRoundedNumber(commentCount) ? { notation: 'compact' } : undefined)
})

const commentCountLabel = computed(() => commentCount == null
  ? t('Channel.Posts.View Full Post')
  : t('Global.Counts.Comment Count', { count: formattedCommentCount.value }, commentCount))

// Rating posts shares the opt-in of rating videos.
const canRate = computed(() => !!postId && !!authorId && isSignedInToYouTube(store.getters) &&
  store.getters.getYouTubeAccountVideoRatings)
const rating = computed(() => canRate.value ? getPostRating(postId) : null)

const formattedVoteCount = computed(() => {
  // The like count lacks a rating made here, unless it loaded since.
  const count = canRate.value ? getShownLikeCount(postId, voteCount) : voteCount
  return formatNumber(count, voteCount != null && isRoundedNumber(voteCount) ? { notation: 'compact' } : undefined)
})

const publishedText = computed(() => {
  if (props.data.publishedTime) {
    return getRelativeTimeFromDate(props.data.publishedTime, false, true, relativeTimeNow.value)
  }

  return ''
})

function parseCommunityData() {
  postText = getPostText(props.data.postText).linked
  postContent = props.data.postContent
  postId = props.data.postId
  voteCount = props.data.voteCount
  commentCount = props.data.commentCount
  postType = props.data.postContent?.type ?? 'text'
  author = props.data.author
  authorId = props.data.authorId

  authorThumbnail = getBestQualityImage(props.data.authorThumbnails)

  if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    authorThumbnail = youtubeImageUrlToInvidious(authorThumbnail)
  } else if (authorThumbnail.startsWith('//')) {
    authorThumbnail = 'https:' + authorThumbnail
  }
}

/**
 * @param {{ width: number, height: number, url: string }[]} imageArray
 * @param {{ preserveYouTubeCrop?: boolean }} [options]
 */
function getBestQualityImage(imageArray, options = {}) {
  const imageArrayCopy = Array.from(imageArray)
  imageArrayCopy.sort((a, b) => {
    return Number.parseInt(b.width) - Number.parseInt(a.width)
  })

  const url = imageArrayCopy[0]?.url ?? ''

  // Multi-image carousels match YouTube's square CDN crops. Single-image
  // posts show the full frame (YouTube omits fcrop64 for those).
  if (options.preserveYouTubeCrop) {
    return url
  }

  return url.replace(/-c-fcrop64=[^-]+/i, '')
}

const swiperContainerRef = useTemplateRef('swiperContainerRef')
const swiperPrevRef = useTemplateRef('swiperPrevRef')
const swiperNextRef = useTemplateRef('swiperNextRef')
const swiperPaginationRef = useTemplateRef('swiperPaginationRef')
let swiperInitializationPromise = null

async function initializeSwiper() {
  const existingSwiper = swiperContainerRef.value?.swiper
  if (swiperInitializationPromise || (existingSwiper && !existingSwiper.destroyed)) {
    return
  }

  swiperInitializationPromise = loadSwiperModules()

  try {
    const { A11y, Navigation, Pagination } = await swiperInitializationPromise
    /** @type {import('swiper/element').SwiperContainer|null} */
    const swiperContainer = swiperContainerRef.value
    if (!swiperContainer?.isConnected || (swiperContainer.swiper && !swiperContainer.swiper.destroyed)) {
      return
    }

    const swiperOptions = {
      modules: [A11y, Navigation, Pagination],

      injectStylesUrls: [
        // This file is created with the copy plugin in the web and renderer Rspack configs.
        // If you add more modules, please remember to add their CSS files to the list in the Rspack config files.
        createWebURL(`/swiper-${process.env.SWIPER_VERSION}.css`)
      ],

      a11y: {
        prevSlideMessage: t('Video.Previous'),
        nextSlideMessage: t('Video.Next'),
      },
      navigation: {
        prevEl: swiperPrevRef.value,
        nextEl: swiperNextRef.value,
        addIcons: false,
      },
      pagination: {
        el: swiperPaginationRef.value,
        clickable: true,
      },
      slidesPerView: 1,
      // prevents slides from bleeding over due to rounding errors
      spaceBetween: 8
    }

    Object.assign(swiperContainer, swiperOptions)
    swiperContainer.initialize()
  } catch (error) {
    console.error('Failed to initialize community post carousel', error)
  } finally {
    swiperInitializationPromise = null
  }
}

if (postType === 'multiImage' && postContent.content.length > 0) {
  onMounted(initializeSwiper)
  onActivated(initializeSwiper)
}

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)
</script>

<style scoped src="./FtCommunityPost.scss" lang="scss" />
