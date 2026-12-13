<template>
  <FtSettingsSection
    :title="t('Settings.Subscription Settings.RSS Feeds')"
    :title-id="titleId"
    :icon="['fas', 'rss']"
  >
    <FtFlexBox>
      <FtToggleSwitch
        :label="t('Settings.Subscription Settings.Enable RSS Feeds')"
        :default-value="enableRssFeeds"
        setting-key="enableRssFeeds"
        :tooltip="t('Tooltips.Subscription Settings.Enable RSS Feeds')"
        :compact="true"
        @change="value => store.dispatch('updateEnableRssFeeds', value)"
      />
    </FtFlexBox>
    <FtFlexBox
      v-if="enableRssFeeds"
      class="feedButtons"
    >
      <FtButton
        :label="t('Settings.Subscription Settings.Manage RSS Feeds')"
        :icon="['fas', 'rss']"
        data-settings-subpage="rss-feeds"
        @click="showManager = true"
      />
      <FtButton
        :label="t('Subscriptions.RSS Feeds.Import OPML')"
        :icon="['fas', 'import']"
        @click="importOpml"
      />
      <FtButton
        :label="t('Subscriptions.RSS Feeds.Export OPML')"
        :icon="['fas', 'export']"
        :disabled="feeds.length === 0"
        @click="exportOpml"
      />
    </FtFlexBox>
    <FtFlexBox v-if="enableRssFeeds">
      <div class="autoRefreshInterval">
        <FtSelect
          :placeholder="t('Settings.Subscription Settings.Auto Refresh Interval')"
          :describe-by-id="titleId"
          :value="autoRefreshInterval"
          setting-key="rssFeedsAutoRefreshInterval"
          :select-names="autoRefreshIntervalNames"
          :select-values="AUTO_REFRESH_INTERVAL_VALUES"
          :tooltip="t('Tooltips.Subscription Settings.RSS Feeds Auto Refresh Interval')"
          :icon="['fas', 'clock']"
          @change="value => store.dispatch('updateRssFeedsAutoRefreshInterval', value)"
        />
      </div>
    </FtFlexBox>
    <FtSettingsSubpage
      :open="showManager"
      :title="t('Settings.Subscription Settings.RSS Feeds')"
      :icon="['fas', 'rss']"
      @close="showManager = false"
    >
      <div class="rssFeedsHeader">
        <div class="rssHubRow">
          <Translation
            keypath="Subscriptions.RSS Feeds.Description"
            tag="p"
          >
            <template #rssHub>
              <a :href="RSSHUB_URL">{{ RSSHUB_NAME }}</a>
            </template>
          </Translation>
          <div class="feedSourceButtons">
            <FtButton
              :label="t('Subscriptions.RSS Feeds.Podcasts.Open')"
              :icon="['fas', 'podcast']"
              :disabled="isAdding"
              @click="showPodcastPrompt = true"
            />
            <FtButton
              :label="t('Subscriptions.RSS Feeds.RSSHub.Browse')"
              :icon="['fas', 'magnifying-glass']"
              :disabled="isAdding"
              @click="showRssHubPrompt = true"
            />
          </div>
        </div>
        <div class="feedInput">
          <FtInput
            ref="feedInput"
            :label="t('Subscriptions.RSS Feeds.Add Feed')"
            :placeholder="t('Subscriptions.RSS Feeds.Feed URL')"
            :icon="['fas', 'rss']"
            :show-label="true"
            :show-action-button="true"
            :action-button-label="t('Subscriptions.RSS Feeds.Add Feed')"
            :force-action-button-icon-name="['fas', 'plus']"
            :disabled="isAdding"
            @click="addFeedFromInput"
          />
          <div
            v-if="isAdding"
            class="addFeedProgress"
            role="progressbar"
            :aria-label="t('Subscriptions.RSS Feeds.Add Feed')"
          />
        </div>
      </div>
      <div
        ref="feedScroller"
        v-overlay-scrollbars
        class="rssFeedsScroller"
      >
        <div ref="feedContent">
          <FtStatusMessage
            v-if="feeds.length === 0"
            class="emptyState"
            compact
            tone="neutral"
            :icon="['fas', 'rss']"
            :message="t('Subscriptions.RSS Feeds.No Feeds')"
          />
          <ul
            v-else
            class="feedList"
            :aria-label="t('Subscriptions.RSS Feeds.Followed Feeds')"
          >
            <li
              v-for="feed in feeds"
              :key="feed.url"
              class="feedRow"
              :class="{ hasError: errorFeedUrls.has(feed.url) }"
            >
              <FtLoader
                v-if="retryingFeedUrls.has(feed.url)"
                class="feedIcon"
                inline
                :label="t('Subscriptions.RSS Feeds.Reloading Feed', { feed: feed.title || feed.url })"
                :tab-loading-indicator="false"
              />
              <FtIcon
                v-else-if="errorFeedUrls.has(feed.url)"
                class="feedIcon"
                :icon="['fas', 'circle-exclamation']"
                aria-hidden="true"
              />
              <FtRetryImage
                v-else-if="feed.avatar"
                class="feedIcon feedAvatar"
                :src="feed.avatar"
                :fallback-icon="['fas', 'rss']"
                alt=""
              />
              <FtIcon
                v-else
                class="feedIcon"
                :icon="['fas', 'rss']"
                aria-hidden="true"
              />
              <div class="feedText">
                <bdi class="feedTitle">{{ feed.title || feed.url }}</bdi>
                <span class="feedUrl">{{ feed.url }}</span>
                <span
                  v-if="lastItems.has(feed.url)"
                  class="feedLastItem"
                >
                  {{ t('Subscriptions.RSS Feeds.Latest Item', { time: getRelativeTimeFromDate(lastItems.get(feed.url), true) }) }}
                </span>
              </div>
              <FtIconButton
                v-if="errorFeedUrls.has(feed.url)"
                :title="t('Subscriptions.RSS Feeds.Retry Feed', { feed: feed.title || feed.url })"
                :icon="['fas', 'arrows-rotate']"
                theme="base-no-default"
                :size="16"
                :padding="8"
                :disabled="retryingFeedUrls.has(feed.url)"
                @click="retryFeed(feed)"
              />
              <FtIconButton
                :title="t('Subscriptions.RSS Feeds.Remove Feed', { feed: feed.title || feed.url })"
                :icon="['fas', 'trash']"
                theme="base-no-default"
                :size="16"
                :padding="8"
                @click="removeFeed(feed)"
              />
            </li>
          </ul>
        </div>
      </div>
    </FtSettingsSubpage>
    <RssHubFeedPrompt
      v-if="showManager && showRssHubPrompt"
      @add="addFeedFromPrompt"
      @close="showRssHubPrompt = false"
    />
    <PodcastSearchPrompt
      v-if="showManager && showPodcastPrompt"
      @add="addFeedFromPrompt"
      @close="showPodcastPrompt = false"
    />
  </FtSettingsSection>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { Translation, useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import FtRetryImage from '../../FtRetryImage.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtStatusMessage from '../../FtStatusMessage/FtStatusMessage.vue'
import PodcastSearchPrompt from './PodcastSearchPrompt.vue'
import RssHubFeedPrompt from './RssHubFeedPrompt.vue'

import store from '../../../store/index'
import { AUTO_REFRESH_INTERVAL_VALUES, getAutoRefreshIntervalNames } from '../../../helpers/autoRefreshIntervals'
import { clampOverlayScrollTop } from '../../../helpers/overlayScrollbars'
import {
  addLoadedRssFeed,
  fetchRssFeed,
  getCachedRssFeedUrls,
  normalizeHttpUrl,
  refreshRssFeeds,
  retryRssFeed,
  RssFeedBrowserCheckError,
  rssFeedCacheLoaded,
  rssFeedErrors,
  updateMissingRssFeedAvatars
} from '../../../helpers/rssFeeds'
import { getRelativeTimeFromDate, getTodayDateStrLocalTimezone, readFileWithPicker, showToast, writeFileWithPicker } from '../../../helpers/utils'
import { getRssFeedLastItems } from '../../../helpers/lastUploads'
import { buildOpml, getOpmlYouTubeChannelId, parseOpmlFeeds } from '../../../helpers/opml'
import { holdAndroidBackgroundWork } from '../../../helpers/androidBackgroundSync.js'

const RSSHUB_NAME = 'RSSHub'
const RSSHUB_URL = 'https://github.com/DIYgod/RSSHub'

const { t } = useI18n()

// The refresh select repeats another section's label, so it names its section.
const titleId = useId()

const enableRssFeeds = computed(() => store.getters.getEnableRssFeeds)

const autoRefreshIntervalNames = computed(() => getAutoRefreshIntervalNames(t))
const autoRefreshInterval = computed(() => store.getters.getRssFeedsAutoRefreshInterval)
/** @type {import('vue').ComputedRef<import('../../../helpers/rssFeeds').RssFeed[]>} */
const feeds = computed(() => store.getters.getFollowedRssFeeds)
const errorFeedUrls = computed(() => new Set(rssFeedErrors.value))
/** When each feed last published an item, to find the ones that stopped */
const lastItems = computed(() => getRssFeedLastItems())

const showManager = ref(false)
const showRssHubPrompt = ref(false)
const showPodcastPrompt = ref(false)
const isAdding = ref(false)
const feedInput = useTemplateRef('feedInput')
const feedScroller = useTemplateRef('feedScroller')
const feedContent = useTemplateRef('feedContent')

watch(enableRssFeeds, enabled => {
  if (!enabled) showManager.value = false
})

// Removing feeds shortens the list, which can leave the viewport past its end
let contentResizeObserver = null
let observationGeneration = 0

watch(showManager, async (open) => {
  const generation = ++observationGeneration
  stopObservingContent()
  if (!open) return

  await nextTick()
  if (generation !== observationGeneration || !showManager.value) return
  const scroller = feedScroller.value
  const content = feedContent.value
  if (!scroller || !content) return

  const clampScroll = () => clampOverlayScrollTop(scroller, content)
  contentResizeObserver = new ResizeObserver(clampScroll)
  contentResizeObserver.observe(scroller)
  contentResizeObserver.observe(content)
  clampScroll()
})

onBeforeUnmount(() => {
  observationGeneration += 1
  stopObservingContent()
})

function stopObservingContent() {
  contentResizeObserver?.disconnect()
  contentResizeObserver = null
}

/**
 * @param {string} text
 */
async function addFeedFromInput(text) {
  if (await addFeed(text)) feedInput.value?.clear()
}

/**
 * Closes the dialog right away and adds the feed through the URL box, which shows the progress
 * and keeps the address for another try if it fails
 * @param {string} url
 */
async function addFeedFromPrompt(url) {
  showRssHubPrompt.value = false
  showPodcastPrompt.value = false
  feedInput.value?.setText(url)
  await addFeedFromInput(url)
  // The dialog couldn't return focus to the button that opened it, which is disabled while the feed loads
  await nextTick()
  if (document.activeElement === document.body) feedInput.value?.focus()
}

/**
 * @param {string} text
 * @returns {Promise<boolean>} whether the feed is followed now
 */
async function addFeed(text) {
  if (isAdding.value) return false

  const url = normalizeHttpUrl(text)
  if (url === null) {
    showToast({ message: t('Subscriptions.RSS Feeds.Invalid Feed URL'), icon: ['fas', 'circle-exclamation'] })
    return false
  }
  if (feeds.value.some(feed => feed.url === url)) {
    showToast({ message: t('Subscriptions.RSS Feeds.Feed Already Followed'), icon: ['fas', 'circle-exclamation'] })
    return false
  }

  isAdding.value = true
  // Lets the feed load and save in a hidden Android app
  const releaseBackgroundHold = holdAndroidBackgroundWork()
  try {
    // Loading the feed first rejects addresses that aren't feeds and finds its title
    const result = await fetchRssFeed(url)
    const feed = { url, title: result.title }
    // Cached before saving, so that the RSS tab doesn't reload every feed for the new one
    await addLoadedRssFeed(feed, result)
    const added = followed => followed.some(({ url }) => url === feed.url) ? followed : [...followed, feed]
    if (await store.dispatch('updateFollowedRssFeeds', added) === false) {
      throw new Error('The feed could not be saved')
    }
    updateMissingRssFeedAvatars([[feed, result]])
    return true
  } catch (error) {
    showFeedError(error)
    return false
  } finally {
    releaseBackgroundHold()
    isAdding.value = false
  }
}

/**
 * @param {unknown} error
 */
function showFeedError(error) {
  const message = error instanceof RssFeedBrowserCheckError
    ? t('Subscriptions.RSS Feeds.Feed Requires Browser Check')
    : t('Subscriptions.RSS Feeds.Feed Could Not Be Loaded')
  showToast({ message, icon: ['fas', 'circle-exclamation'] })
}

const retryingFeedUrls = shallowRef(new Set())

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 */
async function retryFeed(feed) {
  retryingFeedUrls.value = new Set([...retryingFeedUrls.value, feed.url])
  try {
    await retryRssFeed(feed)
  } catch (error) {
    showFeedError(error)
  } finally {
    retryingFeedUrls.value = new Set([...retryingFeedUrls.value].filter(url => url !== feed.url))
  }
}

const OPML_DIRECTORY_ID = 'rss-feeds-opml'

/**
 * Follows the feeds of an OPML file, such as the podcasts exported from a
 * podcast app. YouTube channels belong in the subscriptions instead.
 */
async function importOpml() {
  let response
  try {
    response = await readFileWithPicker(
      t('Subscriptions.RSS Feeds.OPML File'),
      { 'application/xml': ['.xml', '.opml'] },
      OPML_DIRECTORY_ID,
      'downloads'
    )
  } catch (error) {
    showToast({ message: `${t('Settings.Data Settings.Unable to read file')}: ${error}`, icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (response === null) return

  const outlines = parseOpmlFeeds(response.content)
  const youTubeChannelCount = outlines.filter(({ xmlUrl }) => getOpmlYouTubeChannelId(xmlUrl) !== null).length
  /** @type {import('../../../helpers/rssFeeds').RssFeed[]} */
  const imported = outlines.flatMap(({ xmlUrl, title }) => {
    const url = getOpmlYouTubeChannelId(xmlUrl) === null ? normalizeHttpUrl(xmlUrl) : null
    return url === null ? [] : [{ url, title: title?.trim() ?? '' }]
  })
  if (imported.length === 0 && youTubeChannelCount === 0) {
    showToast({ message: t('Subscriptions.RSS Feeds.Invalid OPML File'), icon: ['fas', 'circle-exclamation'] })
    return
  }

  let addedCount = 0
  const saved = await store.dispatch('updateFollowedRssFeeds', followed => {
    const urls = new Set(followed.map(feed => feed.url))
    const added = imported.filter(feed => !urls.has(feed.url) && urls.add(feed.url))
    addedCount = added.length
    return [...followed, ...added]
  })
  if (saved === false) {
    showToast({ message: t('Subscriptions.RSS Feeds.Feeds Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  const messages = [
    ...(addedCount > 0 ? [t('Subscriptions.RSS Feeds.Feeds Imported', { count: addedCount }, addedCount)] : []),
    ...(addedCount === 0 && imported.length > 0 ? [t('Subscriptions.RSS Feeds.All Feeds Already Followed')] : []),
    ...(youTubeChannelCount > 0 ? [t('Subscriptions.RSS Feeds.YouTube Channels Skipped')] : [])
  ]
  showToast({
    message: messages.join(' '),
    icon: ['fas', addedCount > 0 ? 'check' : 'circle-exclamation'],
    // Users who only see important notifications still learn what was skipped
    important: youTubeChannelCount > 0,
  })
  // Loads the new feeds, which also finds their covers
  if (addedCount > 0) {
    await rssFeedCacheLoaded
    refreshRssFeeds(store.getters.getFollowedRssFeeds, { cachedUrls: getCachedRssFeedUrls() })
  }
}

/** Writes the followed feeds as OPML, for example to move podcasts to a podcast app */
async function exportOpml() {
  try {
    const written = await writeFileWithPicker(
      `rss-feeds-${getTodayDateStrLocalTimezone()}.opml`,
      buildOpml('RSS Feeds', feeds.value.map(feed => ({ xmlUrl: feed.url, title: feed.title || feed.url }))),
      t('Subscriptions.RSS Feeds.OPML File'),
      'application/xml',
      '.opml',
      OPML_DIRECTORY_ID,
      'downloads'
    )
    if (written) showToast({ message: t('Subscriptions.RSS Feeds.Feeds Exported'), icon: ['fas', 'check'] })
  } catch (error) {
    showToast({ message: `${t('Settings.Data Settings.Unable to write file')}: ${error}`, icon: ['fas', 'circle-exclamation'] })
  }
}

/**
 * @param {import('../../../helpers/rssFeeds').RssFeed} feed
 */
function removeFeed(feed) {
  store.dispatch('updateFollowedRssFeeds', followed => followed.filter(({ url }) => url !== feed.url))
}
</script>

<style scoped src="./RssFeedSettings.css" />
