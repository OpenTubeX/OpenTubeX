<template>
  <div>
    <FtLoader v-if="isLoading" />
    <FtStatusMessage
      v-else-if="unsupported"
      card
      tone="neutral"
      :icon="['fas', 'server']"
      :message="$t('Yattee Server.Unsupported page', { fallbackSetting: $t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure') })"
    />
    <FtStatusMessage
      v-else-if="notFound"
      card
      tone="neutral"
      :icon="['fas', 'comment-exclamation']"
      :message="$t('Channel.Posts.Post unavailable')"
    />
    <FtStatusMessage
      v-else-if="loadFailed"
      card
      :message="$t('Channel.Posts.Post Load Error')"
    >
      <FtButton
        :label="$t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
        @click="loadPost"
      />
    </FtStatusMessage>
    <template
      v-else-if="post"
    >
      <FtCard class="postCard">
        <FtCommunityPost
          :data="post"
          :single-post="true"
          appearance="result"
        />
      </FtCard>
      <CommentSection
        v-if="!hideComments"
        :id="post.postId"
        :channel-name="post.author"
        :post-author-id="authorId"
        :force-state="null"
        :is-post-comments="true"
        :channel-thumbnail="post.authorThumbnails[0].url"
        :show-sort-by="backendPreference == 'local'"
        :initial-comment-count="post.commentCount"
        :highlighted-comment-id="highlightedCommentId"
        :video-title="getPostTabTitle(post.author)"
      />
    </template>
  </div>
</template>

<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useOwnRoute } from '../composables/useOwnRoute'
import { useI18n } from 'vue-i18n'

import FtButton from '../components/FtButton/FtButton.vue'
import FtCard from '../components/ft-card/ft-card.vue'
import FtStatusMessage from '../components/FtStatusMessage/FtStatusMessage.vue'
import FtCommunityPost from '../components/FtCommunityPost/FtCommunityPost.vue'
import FtLoader from '../components/FtLoader/FtLoader.vue'
import CommentSection from '../components/CommentSection/CommentSection.vue'

import store from '../store/index'
import { usesInvidiousApi } from '../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../helpers/api/fallback'

import { getInvidiousCommunityPost } from '../helpers/api/invidious'
import { YatteeUnsupportedError } from '../helpers/api/yattee'
import { getLocalCommunityPost } from '../helpers/api/local'
import { getInvidiousApiErrorMessage, showInvidiousFallbackToast, showApiErrorToast, showToast } from '../helpers/utils'
import { markWatchedThreadOpened } from '../helpers/commentReplyNotifications'
import { markPostNotificationsRead } from '../helpers/notificationHistory'
import { loadAccountPostRatings } from '../helpers/postInteractions'
import { getYouTubeSyncKey } from '../helpers/youtube-account-state'
import { getPostTabTitle } from '../helpers/tabTitles'
import { findSavedTitle } from '../helpers/unloadedTabTitles'
import { useIncognitoTab, useTabContext, useTabTitle } from '../tabs/TabContext'

const { t } = useI18n()

const router = useRouter()
const route = useRoute()
const isOwnRoute = useOwnRoute(route)
const setTabTitle = useTabTitle()

const id = ref('')
const authorId = ref('')
const post = shallowRef(null)
const isLoading = ref(true)
const unsupported = ref(false)
const notFound = ref(false)
const loadFailed = ref(false)

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => {
  return store.getters.getBackendPreference
})

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => {
  return store.getters.getBackendFallback
})

/** @type {import('vue').ComputedRef<boolean>} */
const hideComments = computed(() => {
  return store.getters.getHideComments
})

/** @type {import('vue').ComputedRef<string | null>} */
const highlightedCommentId = computed(() => typeof route.query.commentId === 'string' ? route.query.commentId : null)

const subscriptionCacheReady = computed(() => {
  return store.getters.getSubscriptionCacheReady
})

let postLoadGeneration = 0

async function loadPost() {
  const generation = ++postLoadGeneration
  id.value = route.params.id
  authorId.value = route.query.authorId
  post.value = null
  isLoading.value = true
  unsupported.value = false
  notFound.value = false
  loadFailed.value = false

  if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    await loadDataInvidiousAsync(generation)
  } else {
    await loadDataLocalAsync(generation)
  }
}

function showLoadedPost(loadedPost) {
  if (loadedPost === null) {
    notFound.value = true
    setUnloadedPostTitle()
    isLoading.value = false
    return
  }

  post.value = loadedPost
  authorId.value = loadedPost.authorId
  setTabTitle(getPostTabTitle(loadedPost.author))
  isLoading.value = false

  // If the authorId is missing from the URL we should add it,
  // that way if the user comes back to this page by pressing the back button
  // we don't have to resolve the authorId again
  if (authorId.value !== route.query.authorId) {
    router.replace({
      path: `/post/${id.value}`,
      query: {
        ...route.query,
        authorId: authorId.value
      },
      state: { preserveScroll: true }
    })
  }
}

/** Names a post that is not shown with its saved author, rather than leaving its route as the title */
function setUnloadedPostTitle() {
  setTabTitle(findSavedTitle(route.path, route.query) ?? getPostTabTitle())
}

/**
 * @param {boolean} isUnsupported whether the backend cannot show posts
 */
function showLoadError(isUnsupported) {
  unsupported.value = isUnsupported
  loadFailed.value = !isUnsupported
  setUnloadedPostTitle()
  isLoading.value = false
}

async function loadDataLocalAsync(generation) {
  try {
    const loadedPost = await requestLocalWithFallback({ backend: backendPreference.value, fallback: backendFallback.value }, undefined, signal => getLocalCommunityPost(id.value, authorId.value, signal))
    if (generation !== postLoadGeneration) return
    showLoadedPost(loadedPost)
  } catch (error) {
    if (generation !== postLoadGeneration) return
    console.error(error)
    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, error)
    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      await loadDataInvidiousAsync(generation)
    } else {
      showLoadError(false)
    }
  }
}

async function loadDataInvidiousAsync(generation) {
  try {
    const loadedPost = await getInvidiousCommunityPost(id.value, authorId.value, invidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value }))
    if (generation !== postLoadGeneration) return
    showLoadedPost(loadedPost)
  } catch (error) {
    if (generation !== postLoadGeneration) return
    console.error(error)
    const isUnsupported = error instanceof YatteeUnsupportedError
    if (!isUnsupported) {
      showApiErrorToast(getInvidiousApiErrorMessage(backendPreference.value), error)
    }

    if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      await loadDataLocalAsync(generation)
    } else {
      showLoadError(isUnsupported)
    }
  }
}

// Single trigger for the initial load and any subsequent route id change.
// loadPost resets the route-derived state (id, authorId, post, isLoading)
// before loading either backend.
watch(() => route.params.id, () => {
  if (isOwnRoute()) {
    loadPost()
  } else {
    // A late response must not add its author to the route and return to this post
    postLoadGeneration++
  }
}, { immediate: true })
const isIncognitoTab = useIncognitoTab()
// Opening a link to a comment, as from a notification or the list of
// watched comments, keeps the comments watched in its thread watched longer,
// except in incognito tabs, which leave no trace.
// YouTube tells the account's ratings only on the channel's page, for its newest posts.
watch([authorId, () => store.getters.getYouTubeAccountLoadRatings, () => getYouTubeSyncKey(store.getters.getYouTubeAccount)], ([channelId]) => {
  if (channelId) loadAccountPostRatings(channelId)
}, { immediate: true })

watch([() => route.params.id, highlightedCommentId], ([postId, commentId]) => {
  if (!isOwnRoute() || typeof postId !== 'string' || commentId === null || isIncognitoTab.value) return
  markWatchedThreadOpened(postId, commentId)
    .catch(error => console.error('Failed to count opening a watched comment', error))
}, { immediate: true })
const { isTabPresented } = useTabContext()
// Opening the post in a visible tab shows its notification's news, except in
// incognito tabs, which leave no trace.
watch(() => [route.params.id, isTabPresented?.value ?? true], ([postId, presented]) => {
  if (presented && typeof postId === 'string' && !isIncognitoTab.value) markPostNotificationsRead(postId)
}, { immediate: true })
watch([() => route.params.id, subscriptionCacheReady], ([postId, cacheReady]) => {
  if (cacheReady && !isIncognitoTab.value) {
    store.dispatch('markSubscriptionPostAsSeen', postId)
  }
}, { immediate: true })
// Once its channel is known, opening the post also marks it as seen before the
// Posts feed lists it, so the next refresh does not show it as new.
watch([post, subscriptionCacheReady], ([loadedPost, cacheReady]) => {
  if (loadedPost?.authorId && cacheReady && !isIncognitoTab.value) {
    store.dispatch('markSubscriptionPostAsSeen', { postId: id.value, channelIds: [loadedPost.authorId] })
  }
})
</script>

<style scoped>
/* The card's 3px top padding suits headings with their own margin; posts
   start at the card's edge, so pad them like the bottom. */
.ft-card.postCard {
  padding-block-start: calc(16px * var(--ui-density));
}
</style>
