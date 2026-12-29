// @ts-check
// The two feeds of Home: the app's own recommendations, and those of the
// signed-in YouTube account.
import { computed, ref, watch } from 'vue'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import store from '../../renderer/store/index'
import { useHomeRecommendations } from '../../renderer/composables/useHomeRecommendations'
import { useHomeYouTubeRecommendations } from '../../renderer/composables/useHomeYouTubeRecommendations'
import { revealedBlockedItems } from '../../renderer/helpers/blockedItems'
import { showToast } from '../actions/toasts.js'
import { formatEntry } from '../format/items.js'
import { t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

/**
 * A page that adds no cards leaves the end of the feed in view, so automatic
 * loading tries the next few, which ask other sources, and then waits for the
 * button instead of requesting the sources in a loop.
 */
const MAX_EMPTY_PAGES = 3

/** @param {string} videoId */
function feedbackOf(videoId) {
  return store.state.recommendations.recommendationRecords[videoId]?.feedback
}

const EXPLORATION = /** @type {const} */ ([0, 0.2, 0.5])

/** @param {string} pageId @param {import('vue').ComputedRef<boolean>} visible @param {() => boolean} isIncognito */
export function createRecommendations(pageId, visible, isIncognito) {
  const feed = useHomeRecommendations(visible)
  const paused = ref(false)
  watch(feed.feedVersion, () => { paused.value = false })

  async function loadMore() {
    const version = feed.feedVersion.value
    for (let page = 0; page < MAX_EMPTY_PAGES; page++) {
      const count = feed.recommendations.value.length
      const published = await feed.loadMore()
      if (version !== feed.feedVersion.value) return
      // A canceled page adds nothing but isn't the end.
      if (!published) {
        paused.value = feed.hasError.value
        return
      }
      if (feed.recommendations.value.length > count) {
        paused.value = false
        return
      }
    }
    paused.value = true
  }

  const list = createList(`${pageId}/recommendations`, {
    items: () => feed.recommendations.value,
    filter: false,
    key: video => video.videoId,
    context: () => ({ page: 'home', incognito: isIncognito(), canHideVideo: true }),
    hasMore: () => feed.hasSeeds.value && feed.recommendations.value.length > 0,
    more: loadMore,
    format(video, context, extra) {
      const item = formatEntry(video, context, extra)
      if (!item) return null
      const details = !store.getters.getHideRecommendationDetails
      return { ...item, reason: details ? item.reason ?? t('Subscriptions.Subscriptions') : undefined, feedback: details ? feedbackOf(video.videoId) ?? 'none' : undefined }
    },
  })

  /** @param {string} key */
  const videoOf = key => list.entries.value.find(entry => entry.key === key)?.data

  return {
    list,
    enabled: feed.enabled,
    hasHistory: feed.hasHistory,
    state() {
      const loading = feed.isLoading.value
      const count = feed.recommendations.value.length
      return {
        enabled: feed.enabled.value,
        needsHistory: !feed.hasHistory.value,
        loading,
        // A new feed starts at its top.
        version: feed.feedVersion.value,
        paused: paused.value,
        info: `${t('Home Page.Recommendations description')} ${t('Home Page.Related discovery privacy')}`,
        message: !feed.hasHistory.value
          ? { text: t('Home Page.Recommendations need history'), icon: 'clock-rotate-left', canRetry: false }
          : loading || count > 0
            ? null
            : feed.hasError.value
              ? { text: t('Home Page.Recommendations unavailable'), icon: 'circle-exclamation', canRetry: true }
              : { text: t('Home Page.No recommendations'), icon: 'circle-play', canRetry: false },
        list: listInfo(list),
        options: {
          exploration: EXPLORATION.findLast(value => value <= (Number(store.getters.getRecommendationExploration) || 0)) ?? 0,
          hideSaved: store.getters.getHideSavedRecommendations,
          hideMusic: store.getters.getHideMusicInRecommendations,
          hideSubscribed: store.getters.getHideSubscribedInRecommendations,
        },
      }
    },
    refresh: feed.refresh,
    reset: feed.reset,
    /** @param {'exploration' | 'hideSaved' | 'hideMusic' | 'hideSubscribed' | 'enabled'} option @param {any} value */
    set(option, value) {
      switch (option) {
        case 'exploration': return store.dispatch('updateRecommendationExploration', Number(value))
        case 'hideSaved': return store.dispatch('updateHideSavedRecommendations', value)
        case 'hideMusic': return store.dispatch('updateHideMusicInRecommendations', value)
        case 'hideSubscribed': return store.dispatch('updateHideSubscribedInRecommendations', value)
        case 'enabled': return feed.setEnabled(value)
      }
    },
    /** Cards that were seen for a while teach the next feed. @param {string[]} keys */
    seen(keys) {
      if (isIncognito()) return
      for (const key of keys) {
        const video = videoOf(key)
        if (video) feed.recordImpression(video, true)
      }
    },
    /** @param {string} key */
    clicked(key) {
      const video = videoOf(key)
      if (video && !isIncognito()) return feed.feedback(video, 'click')
    },
    /**
     * Giving the same feedback again takes it back. Hiding a channel removes
     * its cards, so it offers to undo that instead.
     * @param {string} key @param {'positive' | 'dismiss' | 'blockChannel'} type
     */
    async giveFeedback(key, type) {
      const video = videoOf(key)
      if (!video) return
      const previous = feedbackOf(video.videoId)
      const scope = getDataScope()
      if (previous === type) {
        await feed.feedback(video, 'clearFeedback')
        return
      }
      if (!await feed.feedback(video, type) || type !== 'blockChannel') return
      showToast({
        message: t('Home Page.Channel hidden', { channel: video.author }),
        time: 5000,
        icon: ['fas', 'eye-slash'],
        buttons: [{
          label: t('Undo'),
          icon: ['fas', 'arrow-rotate-left'],
          primary: true,
          action() {
            // Another profile has its own feedback, and a reset or a cleared history can have removed the record.
            if (getDataScope() === scope && feedbackOf(video.videoId) === 'blockChannel') feed.feedback(video, previous ?? 'clearFeedback')
          },
        }],
      })
    },
  }
}

/** @param {string} pageId @param {import('vue').ComputedRef<boolean>} visible @param {() => boolean} isIncognito */
export function createYouTubeRecommendations(pageId, visible, isIncognito) {
  const feed = useHomeYouTubeRecommendations(visible)
  const list = createList(`${pageId}/youtubeRecommendations`, {
    items: () => feed.videos.value,
    filter: false,
    key: video => video.videoId,
    context: () => ({ page: 'home', incognito: isIncognito(), canHideVideo: true }),
    hasMore: () => feed.continuation.value !== null,
    async more() {
      feed.loadMore()
      // The shared feed tells only through its state when the page has loaded.
      if (feed.loading.value) {
        await new Promise(resolve => {
          const stop = watch(feed.loading, () => {
            stop()
            resolve(undefined)
          })
        })
      }
      if (feed.failed.value) throw new Error(t('YouTube Account.Recommendations Failed'))
    },
    format(video, context, extra) {
      const item = formatEntry(video, context, extra)
      // Its tiles have no channel ID, so names decide about blocked channels too.
      return item && feed.isBlurred(video) && !revealedBlockedItems.has(video.videoId) ? { ...item, blocked: true } : item
    },
  })
  // A refresh loads the feed without the list, which would keep the error of its next page.
  watch(feed.failed, failed => { if (!failed) list.state.error = null })

  const isEmpty = computed(() => feed.videos.value.length === 0)
  return {
    list,
    state() {
      const { getters } = store
      return {
        loading: feed.loading.value,
        failed: feed.failed.value,
        message: feed.loading.value || !isEmpty.value
          ? null
          : { text: feed.failed.value ? t('YouTube Account.Recommendations Failed') : t('Home Page.No recommendations'), icon: feed.failed.value ? 'circle-exclamation' : 'circle-play', canRetry: feed.failed.value },
        list: listInfo(list),
        options: { hideMusic: getters.getHideMusicInYouTubeRecommendations, hideSubscribed: getters.getHideSubscribedInYouTubeRecommendations },
      }
    },
    refresh: feed.load,
    /** @param {'hideMusic' | 'hideSubscribed'} option @param {boolean} value */
    set: (option, value) => store.dispatch(option === 'hideMusic' ? 'updateHideMusicInYouTubeRecommendations' : 'updateHideSubscribedInYouTubeRecommendations', value),
  }
}
