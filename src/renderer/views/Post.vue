<template>
  <div>
    <FtLoader v-if="isLoading" />
    <FtCard
      v-else-if="unsupported"
      class="messageCard"
    >
      <p class="message">
        {{ $t('Yattee Server.Unsupported page', { fallbackSetting: $t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure') }) }}
      </p>
    </FtCard>
    <FtCard
      v-else-if="notFound"
      class="messageCard"
    >
      <p class="message">
        {{ $t('Channel.Posts.Post unavailable') }}
      </p>
    </FtCard>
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
import { useI18n } from 'vue-i18n'

import FtCard from '../components/ft-card/ft-card.vue'
import FtCommunityPost from '../components/FtCommunityPost/FtCommunityPost.vue'
import FtLoader from '../components/FtLoader/FtLoader.vue'
import CommentSection from '../components/CommentSection/CommentSection.vue'

import store from '../store/index'
import { usesInvidiousApi } from '../../apiBackends'

import { getInvidiousCommunityPost } from '../helpers/api/invidious'
import { YatteeUnsupportedError } from '../helpers/api/yattee'
import { getLocalCommunityPost } from '../helpers/api/local'
import { getInvidiousApiErrorMessage, showInvidiousFallbackToast, showApiErrorToast, showToast } from '../helpers/utils'
import { markWatchedThreadOpened } from '../helpers/commentReplyNotifications'
import { markPostNotificationsRead } from '../helpers/notificationHistory'
import { getPostTabTitle } from '../helpers/tabTitles'
import { useIncognitoTab, useTabContext, useTabTitle } from '../tabs/TabContext'

const { t } = useI18n()

const router = useRouter()
const route = useRoute()
const setTabTitle = useTabTitle()

const id = ref('')
const authorId = ref('')
const post = shallowRef(null)
const isLoading = ref(true)
const unsupported = ref(false)
const notFound = ref(false)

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

  if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(backendPreference.value)) {
    await loadDataInvidiousAsync(generation)
  } else {
    await loadDataLocalAsync(generation)
  }
}

function showLoadedPost(loadedPost) {
  if (loadedPost === null) {
    notFound.value = true
    setTabTitle(getPostTabTitle())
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

async function loadDataLocalAsync(generation) {
  try {
    const loadedPost = await getLocalCommunityPost(id.value, authorId.value)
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
      isLoading.value = false
    }
  }
}

async function loadDataInvidiousAsync(generation) {
  try {
    const loadedPost = await getInvidiousCommunityPost(id.value, authorId.value)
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
      unsupported.value = isUnsupported
      isLoading.value = false
    }
  }
}

// Single trigger for the initial load and any subsequent route id change.
// loadPost resets the route-derived state (id, authorId, post, isLoading)
// before loading either backend.
watch(() => route.params.id, loadPost, { immediate: true })
const isIncognitoTab = useIncognitoTab()
// Opening a link to a comment, as from a notification or the list of
// watched comments, keeps the comments watched in its thread watched longer,
// except in incognito tabs, which leave no trace.
watch([() => route.params.id, highlightedCommentId], ([postId, commentId]) => {
  if (typeof postId !== 'string' || commentId === null || isIncognitoTab.value) return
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
</script>

<style scoped>
/* The card's 3px top padding suits headings with their own margin; posts
   and messages start at the card's edge, so pad them like the bottom. */
.ft-card.postCard,
.ft-card.messageCard {
  padding-block-start: calc(16px * var(--ui-density));
}

.message {
  margin: 0;
  text-align: center;
}
</style>
