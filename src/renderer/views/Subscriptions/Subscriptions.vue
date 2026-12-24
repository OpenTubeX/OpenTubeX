<template>
  <div
    class="subscriptionsPage"
    @contextmenu="handleFeedContextMenu"
    @pointerdown="startFeedTabHold"
    @pointermove="moveFeedTabHold"
    @pointerup="cancelFeedTabHold"
    @pointercancel="cancelFeedTabHold"
  >
    <FtCard class="card">
      <div
        ref="headerRef"
        class="subscriptionsHeader"
        :class="{
          singleRow: headerFitsOneRow,
          compactTabs,
          markAllSeenBesideTitle,
          actionsBesideTitle,
          viewControlsBesideTitle,
          scrollHidden: headerScrollHidden,
          expanded: headerExpanded,
          unpinned: !pinHeader,
          tabbedNewFeed: (currentTab === 'new' && newFeedView === 'tabbed') || (currentTab === 'platforms' && platformFeedView === 'tabbed'),
          groupsBesideNewFeedTabs
        }"
        @focusin="handleHeaderFocusIn"
      >
        <div
          ref="headerRowRef"
          class="headerRow"
        >
          <h2 class="pageTitle">
            <FtIcon
              :icon="['fas', 'subscriptions']"
              class="subscriptionIcon"
            />
            <span class="pageTitleText">{{ $t("Subscriptions.Subscriptions") }}</span>
          </h2>
          <div
            v-show="viewControlsBesideTitle"
            ref="titleControlsRef"
            class="titleControls"
          />
          <div
            v-show="markAllSeenBesideTitle"
            ref="titleMarkAllSeenRef"
            class="titleMarkAllSeen"
          />
          <div
            v-show="actionsBesideTitle"
            ref="titleActionsRef"
            class="titleActions"
          />
          <div
            ref="feedTabsControlsRowRef"
            class="feedTabsControlsRow"
          >
            <div
              ref="tabsRowRef"
              class="tabsRow"
            >
              <FtTabs
                ref="tabsContainerRef"
                class="tabs"
                role="tablist"
                :aria-label="$t('Subscriptions.Subscriptions Tabs')"
              >
                <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
                <div
                  v-for="tab in pageTabs"
                  :key="tab.id"
                  :ref="element => setFeedTabRef(tab.id, element)"
                  class="tab"
                  role="tab"
                  :aria-selected="selectedTab === tab.id"
                  aria-controls="subscriptionsPanel"
                  :data-subscription-feed-tab="tab.feedTab"
                  :data-platforms-tab="tab.id === 'platforms' ? '' : null"
                  :data-rss-feeds-tab="tab.id === 'feeds' ? '' : null"
                  :data-has-new-content="tab.hasNewContent"
                  :tabindex="currentTab === tab.id ? 0 : -1"
                  :class="{ selectedTab: selectedTab === tab.id }"
                  @click="changeTabFromPointer($event, tab.id)"
                  @keydown.space.enter.prevent="changeTab(tab.id)"
                  @keydown.left.right="switchTab($event, tab.id)"
                >
                  <FtIcon
                    v-if="tab.id === 'new'"
                    :icon="tab.icon"
                    class="subscriptionIcon"
                  />
                  <span
                    v-else
                    class="tabIcon"
                    :class="{ loading: tab.refreshing }"
                  >
                    <FtIcon
                      :icon="tab.icon"
                      class="subscriptionIcon"
                    />
                    <FtLoader
                      v-if="tab.refreshing"
                      class="tabLoadingIndicator"
                      inline
                      size="16px"
                    />
                  </span>
                  <span
                    class="tabLabel"
                    :data-label="tab.label"
                  ><span>{{ tab.label }}</span></span>
                </div>
              </FtTabs>
            </div>
            <!-- Wide headers that need a second line keep the actions beside the title -->
            <Teleport
              v-if="currentTabPanel !== null"
              :to="titleActionsRef"
              :disabled="!actionsBesideTitle"
            >
              <div class="headerActions">
                <!-- The refresh status takes the row of the actions on phones -->
                <Teleport
                  v-if="currentTab === 'new' || currentTab === 'feeds' || currentTab === 'platforms'"
                  :to="titleControlsRef"
                  :disabled="!viewControlsBesideTitle"
                >
                  <div class="headerControls">
                    <FtIconButton
                      v-if="currentTab === 'new' || currentTab === 'platforms'"
                      class="headerViewToggle"
                      :title="currentTabView === 'tabbed'
                        ? $t('Subscriptions.Show Combined View')
                        : $t('Subscriptions.Show Tabbed View')"
                      :icon="currentTabView === 'tabbed' ? ['fas', 'layer-group'] : ['fac', 'horizontal-tabs']"
                      :aria-pressed="currentTabView === 'tabbed'"
                      :padding="8"
                      :size="20"
                      theme="base-no-default"
                      @click="currentTab === 'new' ? toggleNewFeedView() : togglePlatformFeedView()"
                    />
                    <FtIconButton
                      v-if="currentTab === 'feeds' || currentNewFeedRssTab"
                      class="headerViewToggle headerManageFeeds"
                      :title="$t('Settings.Subscription Settings.Manage RSS Feeds')"
                      :icon="['fas', 'pen-to-square']"
                      :padding="8"
                      :size="20"
                      theme="base-no-default"
                      @click="openRssFeedManager"
                    />
                    <FtSelect
                      v-if="currentTab === 'new'"
                      class="headerSortSelect"
                      :placeholder="$t('Global.Sort By')"
                      :value="newFeedSortBy"
                      :select-names="newFeedSortByNames"
                      :select-values="NEW_FEED_SORT_BY_VALUES"
                      :icon="newFeedSortByIcon"
                      @change="updateNewFeedSortBy"
                    />
                    <FtSelect
                      v-if="currentTab === 'platforms' && followedPlatforms.length > 1"
                      class="headerSortSelect headerFilterSelect"
                      :placeholder="$t('Subscriptions.Platforms.Platform')"
                      :value="activePlatformFeedFilter"
                      :select-names="platformFilterOptions.map(option => option.label)"
                      :select-values="platformFilterOptions.map(option => option.id)"
                      :option-icons="platformFilterOptions.map(option => option.icon)"
                      :icon="['fas', 'filter']"
                      @change="setPlatformFeedFilter"
                    />
                    <FtSelect
                      v-if="currentTab === 'feeds' && followedRssFeeds.length > 1"
                      class="headerSortSelect headerFilterSelect"
                      searchable
                      :placeholder="$t('Subscriptions.RSS Feeds.Feed')"
                      :value="activeRssFeedFilter"
                      :select-names="rssFeedFilterOptions.map(option => option.label)"
                      :select-values="rssFeedFilterOptions.map(option => option.url)"
                      :option-icons="rssFeedFilterOptions.map(() => ['fas', 'rss'])"
                      :option-images="rssFeedFilterOptions.map(option => option.avatar)"
                      :icon="['fas', 'filter']"
                      @change="setRssFeedFilter"
                    />
                  </div>
                </Teleport>
                <Teleport
                  v-if="currentTabHasNewContent"
                  :to="markAllSeenBesideTabs ? tabsRowRef : titleMarkAllSeenRef"
                  :disabled="!headerFitsOneRow && !markAllSeenBesideTitle"
                >
                  <!-- Leaves with the entries it dismisses instead of waiting disabled until they are saved -->
                  <Transition
                    name="mark-all-seen"
                    @leave="finishTransition"
                  >
                    <FtButton
                      v-if="!markingShownContentAsSeen"
                      class="markAllSeenButton"
                      type="button"
                      theme="primary"
                      variant="outlined"
                      size="extra-small"
                      :title="$t('Subscriptions.Mark All as Seen')"
                      :disabled="markingSeenTab !== null || currentTabRefreshing"
                      @click="markAllAsSeen(currentTab, undefined, true)"
                    >
                      <FtIcon
                        :icon="['fas', 'check-double']"
                        aria-hidden="true"
                      />
                      <span class="markAllSeenLabel">
                        {{ $t('Subscriptions.Mark All as Seen') }}
                      </span>
                    </FtButton>
                  </Transition>
                </Teleport>
                <FtRefreshWidget
                  embedded
                  class="headerRefreshWidget subscriptionsHeaderRefreshWidget"
                  :disable-refresh="refreshDisabled"
                  :last-refresh-timestamp="currentTabPanel.lastRefreshTimestamp"
                  :next-auto-refresh-timestamp="currentTabPanel.nextAutoRefreshTimestamp"
                  :next-auto-refresh-at="currentAutoRefresh.timestamp"
                  :auto-refresh-interval="currentAutoRefresh.interval"
                  :title="currentTabPanel.refreshTitle"
                  :refresh-in-progress="currentTabRefreshInProgress"
                  @click="refreshCurrentTab"
                  @cancel="cancelRefresh"
                />
              </div>
            </Teleport>
          </div>
        </div>
        <FtTabs
          v-if="currentTab === 'new' && newFeedView === 'tabbed'"
          ref="newFeedTabsRef"
          class="newFeedTabs"
          role="tablist"
          :aria-label="$t('Subscriptions.New Content Tabs')"
        >
          <button
            v-for="tab in visibleNewFeedTabs"
            :key="tab.id"
            :ref="element => setNewFeedTabRef(tab.id, element)"
            class="newFeedTab"
            :class="{ selectedTab: currentNewFeedTab === tab.id }"
            type="button"
            role="tab"
            :aria-selected="currentNewFeedTab === tab.id"
            aria-controls="subscriptionsPanel"
            :data-new-feed-tab="tab.id === 'feeds' || tab.id === 'platforms' ? null : tab.id"
            :data-new-feed-rss-tab="tab.id === 'feeds' ? '' : null"
            :data-new-feed-platforms-tab="tab.id === 'platforms' ? '' : null"
            :data-has-new-content="newFeedTabHasNewContent(tab.id)"
            :tabindex="currentNewFeedTab === tab.id ? 0 : -1"
            @click="changeNewFeedTab(tab.id)"
            @keydown.left.right="switchNewFeedTab($event, tab.id)"
            @keydown.home.end.prevent="switchNewFeedTab($event, tab.id)"
          >
            <span
              class="tabIcon"
              :class="{ loading: newFeedTabRefreshing(tab.id) }"
            >
              <FtIcon
                :icon="tab.icon"
                class="subscriptionIcon"
              />
              <FtLoader
                v-if="newFeedTabRefreshing(tab.id)"
                class="tabLoadingIndicator"
                inline
                size="16px"
              />
            </span>
            <span
              class="tabLabel"
              :data-label="tab.label"
            ><span>{{ tab.label }}</span></span>
            <FtNewContentDot
              v-if="showNewSubscriptionFeedIndicators && newFeedTabHasNewContent(tab.id)"
              class="newFeedTabDot"
            />
          </button>
        </FtTabs>
        <FtTabs
          v-if="currentTab === 'platforms' && platformFeedView === 'tabbed'"
          class="newFeedTabs"
          role="tablist"
          :aria-label="$t('Subscriptions.Platforms.Content Tabs')"
        >
          <button
            v-for="tab in platformFeedTabs"
            :key="tab.id"
            :ref="element => setPlatformFeedTabRef(tab.id, element)"
            class="newFeedTab"
            :class="{ selectedTab: currentPlatformFeedTab === tab.id }"
            type="button"
            role="tab"
            :aria-selected="currentPlatformFeedTab === tab.id"
            aria-controls="subscriptionsPanel"
            :data-platform-feed-tab="tab.id"
            :tabindex="currentPlatformFeedTab === tab.id ? 0 : -1"
            @click="changePlatformFeedTab(tab.id)"
            @keydown.left.right="switchPlatformFeedTab($event, tab.id)"
            @keydown.home.end.prevent="switchPlatformFeedTab($event, tab.id)"
          >
            <span class="tabIcon">
              <FtIcon
                :icon="tab.icon"
                class="subscriptionIcon"
              />
            </span>
            <span
              class="tabLabel"
              :data-label="tab.label"
            ><span>{{ tab.label }}</span></span>
            <FtNewContentDot
              v-if="showNewSubscriptionFeedIndicators && platformsPanel?.hasNewContentByCategory?.[tab.id] === true"
              class="newFeedTabDot"
            />
          </button>
        </FtTabs>
        <FtSubscriptionGroupBar
          v-if="showsGroupBar"
          ref="subscriptionGroupsRef"
          class="subscriptionGroups"
          panel-id="subscriptionsPanel"
          :single-line="mobileHeader"
        />
        <FtFixedBackground />
      </div>
      <KeepAlive>
        <SubscriptionsVideos
          v-if="currentTab === 'videos'"
          id="subscriptionsPanel"
          key="subscriptions-videos"
          ref="videosPanel"
          role="tabpanel"
        />
        <SubscriptionsShorts
          v-else-if="currentTab === 'shorts'"
          id="subscriptionsPanel"
          key="subscriptions-shorts"
          ref="shortsPanel"
          role="tabpanel"
        />
        <SubscriptionsLive
          v-else-if="currentTab === 'live'"
          id="subscriptionsPanel"
          key="subscriptions-live"
          ref="livePanel"
          role="tabpanel"
        />
        <SubscriptionsPosts
          v-else-if="currentTab === 'community'"
          id="subscriptionsPanel"
          key="subscriptions-community"
          ref="communityPanel"
          role="tabpanel"
        />
        <SubscriptionsNew
          v-else-if="currentTab === 'new'"
          id="subscriptionsPanel"
          key="subscriptions-new"
          ref="newPanel"
          role="tabpanel"
          :active-category="newFeedView === 'tabbed' ? currentNewFeedTab : null"
        />
        <SubscriptionsFeeds
          v-else-if="currentTab === 'feeds'"
          id="subscriptionsPanel"
          key="subscriptions-feeds"
          ref="feedsPanel"
          role="tabpanel"
        />
        <SubscriptionsPlatforms
          v-else-if="currentTab === 'platforms'"
          id="subscriptionsPanel"
          key="subscriptions-platforms"
          ref="platformsPanel"
          role="tabpanel"
          :active-category="platformFeedView === 'tabbed' ? currentPlatformFeedTab : null"
        />
      </KeepAlive>
      <p v-if="currentTab === null">
        {{ $t("Subscriptions.All Subscription Tabs Hidden", {
          subsection: $t('Settings.Distraction Free Settings.Sections.Subscriptions Page'),
          settingsSection: $t('Settings.Distraction Free Settings.Distraction Free Settings')
        }) }}
      </p>
      <FtPrompt
        v-if="showAllFeedsRefreshWarning"
        theme="readable-width"
        :label="$t('Subscriptions.New Feed Refresh Warning Title')"
        :extra-labels="[
          $t('Subscriptions.New Feed Refresh Warning', { count: allFeedsActiveSubscriptionIds.size }, allFeedsActiveSubscriptionIds.size),
          $t('Confirmations.Settings Hint')
        ]"
        :option-names="[$t('Yes'), $t('No'), $t('Confirmations.Never Ask Again')]"
        :option-values="['refresh', 'cancel', 'neverAskAgain']"
        :option-icons="[['fas', 'arrows-rotate'], ['fas', 'xmark'], ['fas', 'eye-slash']]"
        autosize
        @click="handleAllFeedsRefreshWarning"
      />
    </FtCard>
  </div>
</template>

<script setup>
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, inject, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtFixedBackground from '../../components/FtFixedBackground/FtFixedBackground.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtNewContentDot from '../../components/FtNewContentDot/FtNewContentDot.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import FtRefreshWidget from '../../components/FtRefreshWidget/FtRefreshWidget.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtSubscriptionGroupBar from '../../components/FtSubscriptionGroupBar/FtSubscriptionGroupBar.vue'
import SubscriptionsNew from '../../components/SubscriptionsNew.vue'
import SubscriptionsVideos from '../../components/SubscriptionsVideos.vue'

import { applyAnimationSpeed, finishTransition, getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { createMobileNavigationScroll, lastScrollPosition, readScrollPosition, setLastScrollPosition } from '../../helpers/mobileNavigationScroll'
import { lightHaptic } from '../../helpers/mobileHaptics'
import { ERROR_TOAST_ICON, getIconForSortPreference, showToast } from '../../helpers/utils'
import store from '../../store/index'
import { filterFollowedFeedItems } from '../../helpers/subscriptionFilters'
import { useTabContext, useTabLifecycle } from '../../tabs/TabContext'
import { getTabNavigationService } from '../../tabs/TabNavigationService'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { subscriptionFeedShowsGroup } from '../../composables/usePinnedNavigation'
import { useRefreshAllSubscriptionFeeds } from '../../composables/useRefreshAllSubscriptionFeeds'
import { useVisibleSubscriptionTabs } from '../../composables/useVisibleSubscriptionTabs'
import { SUBSCRIPTION_TAB_DEFINITIONS, SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY } from '../../helpers/subscriptionTabs'
import { isSubscriptionRefreshReserved, takeSubscriptionFeedRefreshRequest } from '../../helpers/subscriptionFeedRefreshRequest'
import { useSubscriptionPremiereUpdates } from '../../composables/useSubscriptionPremiereUpdates'
import { getSubscriptionsForFeed } from '../../helpers/subscription-channels'
import { getEnabledSubscriptionFeedSources, getNewSubscriptionFeedSources, isNewSubscriptionFeedContentType } from '../../helpers/newSubscriptionFeed'
import {
  activeRssFeedFilter,
  getRssFeedsAutoRefreshInterval,
  markRssFeedItemsAsSeen,
  openRssFeedManager,
  refreshRssFeeds,
  rssFeedItems,
  rssFeedsNextAutoRefresh,
  rssFeedsRefreshing,
  setRssFeedFilter
} from '../../helpers/rssFeeds'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import {
  cancelFeedRefreshes,
  feedRefreshesTogether,
  refreshFeedTogether,
  refreshSubscriptionFeedTogether
} from '../../helpers/feedsRefreshedTogether'
import {
  activePlatformFeedFilter,
  followedPlatforms,
  getFollowedChannels,
  getPlatformFeedAutoRefreshInterval,
  markPlatformItemsAsSeen,
  platformFeed,
  platformFeedCategories,
  platformFeedNextAutoRefresh,
  platformFeedRefreshing,
  refreshPlatformFeed,
  setPlatformFeedFilter
} from '../../helpers/platformFeed'
import { getPlatformChannelKey, PLATFORM_ICONS } from '../../../platforms/routes'
import { holdPageGesture } from '../../helpers/pageGestures'
import { isRendered } from '../../helpers/rendered'

/** The code of the feeds that load it when they first show, by tab */
const TAB_COMPONENT_LOADERS = {
  live: () => import('../../components/SubscriptionsLive.vue'),
  shorts: () => import('../../components/SubscriptionsShorts.vue'),
  community: () => import('../../components/SubscriptionPosts/SubscriptionsPosts.vue'),
  feeds: () => import('../../components/SubscriptionsFeeds/SubscriptionsFeeds.vue'),
  platforms: () => import('../../components/SubscriptionsPlatforms/SubscriptionsPlatforms.vue')
}

const SubscriptionsLive = defineAsyncComponent(TAB_COMPONENT_LOADERS.live)
const SubscriptionsShorts = defineAsyncComponent(TAB_COMPONENT_LOADERS.shorts)
const SubscriptionsPosts = defineAsyncComponent(TAB_COMPONENT_LOADERS.community)
const SubscriptionsFeeds = defineAsyncComponent(TAB_COMPONENT_LOADERS.feeds)
const SubscriptionsPlatforms = defineAsyncComponent(TAB_COMPONENT_LOADERS.platforms)

const ASYNC_TAB_COMPONENTS = {
  live: SubscriptionsLive,
  shorts: SubscriptionsShorts,
  community: SubscriptionsPosts,
  feeds: SubscriptionsFeeds,
  platforms: SubscriptionsPlatforms
}

const isElectron = process.env.IS_ELECTRON
const usesLogicalTabs = process.env.IS_NATIVE
const openMobileContextActions = inject('openMobileContextActions')
const FEED_TAB_SELECTOR = '[data-subscription-feed-tab], [data-new-feed-tab], [data-rss-feeds-tab], [data-new-feed-rss-tab], ' +
  '[data-platforms-tab], [data-new-feed-platforms-tab]'
let feedTabHold = null

function cancelFeedTabHold() {
  clearTimeout(feedTabHold?.timer)
  feedTabHold = null
}

function startFeedTabHold(event) {
  resetFeedTabHold()
  if (event.pointerType !== 'touch' || !event.isPrimary) return
  const tab = event.target.closest(FEED_TAB_SELECTOR)
  if (!tab) return

  feedTabHold = {
    x: event.clientX,
    y: event.clientY,
    timer: setTimeout(() => {
      cancelFeedTabHold()
      lightHaptic()
      tab.dispatchEvent(new PointerEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        pointerType: 'touch'
      }))
    }, 500)
  }
}

function moveFeedTabHold(event) {
  if (feedTabHold && Math.hypot(event.clientX - feedTabHold.x, event.clientY - feedTabHold.y) > 10) {
    cancelFeedTabHold()
  }
}

function resetFeedTabHold() {
  cancelFeedTabHold()
  document.removeEventListener('click', suppressFeedTabHoldClick, true)
  document.removeEventListener('pointerdown', resetFeedTabHold, true)
  document.removeEventListener('keydown', resetFeedTabHold, true)
}

function suppressFeedTabHoldClick(event) {
  event.preventDefault()
  event.stopImmediatePropagation()
  resetFeedTabHold()
}

function handleFeedContextMenu(event) {
  // Electron opens the feed tab menu in the main process, and Shift keeps the browser's menu
  if ((isElectron || event.shiftKey) && event.pointerType !== 'touch') return
  const tab = event.target.closest(FEED_TAB_SELECTOR)
  if (!tab) return

  event.preventDefault()
  event.stopPropagation()
  cancelFeedTabHold()
  if (event.pointerType === 'touch') {
    // The sheet can become the release target. Suppress the opening touch's
    // click globally, but let the next pointer or keyboard interaction through.
    document.addEventListener('click', suppressFeedTabHoldClick, true)
    document.addEventListener('pointerdown', resetFeedTabHold, true)
    document.addEventListener('keydown', resetFeedTabHold, true)
  }
  const feedTab = tab.dataset.subscriptionFeedTab ?? tab.dataset.newFeedTab ??
    (tab.matches('[data-platforms-tab], [data-new-feed-platforms-tab]') ? 'platforms' : 'feeds')
  const reloadLabels = {
    videos: t('Context Menu.Reload Videos'),
    shorts: t('Context Menu.Reload Shorts'),
    live: t('Context Menu.Reload Live'),
    posts: t('Context Menu.Reload Posts'),
    all: t('Context Menu.Reload All Feeds'),
    feeds: t('Context Menu.Reload RSS Feeds'),
    platforms: t('Context Menu.Reload Platforms')
  }
  // RSS feeds and other platforms refresh separately, and refreshing all feeds refreshes them too
  const newFeedHasRss = feedTab === 'all' && enableRssFeeds.value && followedRssFeeds.value.length > 0
  const newFeedHasPlatforms = feedTab === 'all' && followedChannels.value.length > 0
  /** @type {import('../../helpers/feedsRefreshedTogether').FeedRefreshedTogether[]} */
  const canceledFeeds = [
    ...((feedTab === 'feeds' || newFeedHasRss) && rssFeedsRefreshing.value ? ['feeds'] : []),
    ...((feedTab === 'platforms' || newFeedHasPlatforms) && platformFeedRefreshing.value ? ['platforms'] : []),
    ...(feedTab !== 'feeds' && feedTab !== 'platforms' && subscriptionFeedRefreshInProgress.value ? ['subscriptions'] : [])
  ]
  // The tab's feed may have finished while the others it refreshed together run
  const tabFeed = feedTab === 'feeds' || feedTab === 'platforms' ? feedTab : feedTab === 'all' ? null : 'subscriptions'
  if (tabFeed && canceledFeeds.length === 0 && feedRefreshesTogether.value.has(tabFeed)) canceledFeeds.push(tabFeed)
  const cancels = canceledFeeds.length > 0
  const actions = [{
    label: cancels ? t('Context Menu.Cancel Refresh') : reloadLabels[feedTab],
    icon: cancels ? ['fas', 'xmark'] : ['fas', 'arrows-rotate'],
    run: cancels
      ? () => cancelFeedRefreshes(canceledFeeds, cancelSubscriptionRefresh)
      : () => handleFeedReloadRequest({ tabId, feedTab })
  }]
  if (tab.dataset.hasNewContent === 'true' && (tab.dataset.newFeedTab || feedTab === 'feeds' || feedTab === 'platforms')) {
    actions.push({
      label: t('Subscriptions.Mark All as Seen'),
      icon: ['fas', 'check'],
      run: () => handleFeedMarkSeenRequest({ tabId, feedTab })
    })
  }
  if (!process.env.IS_CAPACITOR && event.pointerType !== 'touch') {
    window.dispatchEvent(new CustomEvent('opentubex:context-menu', {
      detail: { x: event.clientX, y: event.clientY, items: ref(actions.map(action => ({ enabled: true, ...action }))) }
    }))
    return
  }
  openMobileContextActions({ title: tab.textContent.trim(), actions })
}

const { tabId, isTabPresented } = useTabContext()

const headerRef = useTemplateRef('headerRef')
/** Whether the header stays at the top of the screen while the feed scrolls */
const pinHeader = computed(() => store.getters.getPinSubscriptionsHeader)
const headerScrollHidden = ref(false)
/** How far the header sticks behind the top bar on phones, see `updateHeaderCollapse` */
let headerCollapse = 0
/**
 * Whether the rows above the tabs show mid-feed, after keyboard focus moved
 * into them. They stay until the next scroll, rather than until focus leaves
 * them, so a click elsewhere in the header lands where it was aimed.
 */
const headerExpanded = ref(false)
const headerScroll = createMobileNavigationScroll({ revealThreshold: 64 })
const MOBILE_HEADER_QUERY = '(max-width: 680px), (orientation: landscape) and (max-height: 600px)'
const mobileHeaderLayout = window.matchMedia(MOBILE_HEADER_QUERY)
/** Whether the header hides while scrolling down, and keeps its groups on one line */
const mobileHeader = usePhoneLayout(MOBILE_HEADER_QUERY)

/** @param {number} position */
function anchorHeaderScroll(position) {
  headerScroll.reset(position)
  headerScrollHidden.value = false
}

function resetHeaderScrollVisibility() {
  anchorHeaderScroll(lastScrollPosition())
}

/**
 * Whether an element is in the rows above the feed tabs on phones
 * @param {Element | null} element
 */
function isAboveFeedTabs(element) {
  return [titleControlsRef, titleMarkAllSeenRef, titleActionsRef].some(({ value }) => value?.contains(element) === true)
}

/** @param {FocusEvent} event */
function handleHeaderFocusIn(event) {
  resetHeaderScrollVisibility()
  if (event.target instanceof Element && event.target.matches(':focus-visible') && isAboveFeedTabs(event.target)) {
    headerExpanded.value = true
  }
}

function updateHeaderScrollVisibility() {
  if (headerExpanded.value && !isAboveFeedTabs(document.activeElement)) headerExpanded.value = false
  if (!pinHeader.value || !mobileHeaderLayout.matches || (isTabPresented && !isTabPresented.value)) return
  const header = headerRef.value
  const content = header?.nextElementSibling
  // The translated sticky header keeps its space in the document. Wait until
  // that space scrolls behind the top bar so hiding cannot expose an empty gap.
  // The collapsed header sticks partly behind the top bar.
  const position = readScrollPosition()
  if (!content || content.getBoundingClientRect().top > Number.parseFloat(getComputedStyle(header).top) + headerCollapse ||
      header.querySelector(':focus-visible, [aria-expanded="true"]')) {
    anchorHeaderScroll(position)
    return
  }
  const page = document.scrollingElement
  headerScrollHidden.value = headerScroll.update(position, page.scrollHeight - page.clientHeight)
}

watch([() => isTabPresented?.value, pinHeader], resetHeaderScrollVisibility)
useSubscriptionPremiereUpdates()
const { locale, t } = useI18n()
const route = useRoute()
const router = useRouter()
const {
  activeSubscriptionIds: allFeedsActiveSubscriptionIds,
  handleRefreshWarning: handleAllFeedsRefreshWarning,
  refresh: refreshAllFeeds,
  showRefreshWarning: showAllFeedsRefreshWarning
} = useRefreshAllSubscriptionFeeds()
const currentNewFeedTabStorageKey = 'Subscriptions/currentNewFeedTab'
const NEW_FEED_SORT_BY_VALUES = ['newest', 'oldest']

const showNewSubscriptionFeedIndicators = computed(() => {
  return store.getters.getShowNewSubscriptionFeedIndicators
})

const showNewSubscriptionFeed = computed(() => {
  return store.getters.getShowNewSubscriptionFeed
})

// Items from other platforms open through yt-dlp
const enableRssFeeds = computed(() => supportsYtDlp && store.getters.getEnableRssFeeds)
const followedRssFeeds = computed(() => store.getters.getFollowedRssFeeds)
const followedChannels = computed(() => getFollowedChannels())

const newFeedSortBy = computed(() => {
  const value = store.getters.getNewSubscriptionFeedSortBy
  return NEW_FEED_SORT_BY_VALUES.includes(value) ? value : 'newest'
})
const newFeedSortByNames = computed(() => [
  t('Subscriptions.Newest First'),
  t('Subscriptions.Oldest First')
])
const newFeedSortByIcon = computed(() => getIconForSortPreference(newFeedSortBy.value))
const newFeedView = computed(() => {
  return store.getters.getNewSubscriptionFeedView === 'tabbed' ? 'tabbed' : 'combined'
})

function updateNewFeedSortBy(value) {
  if (NEW_FEED_SORT_BY_VALUES.includes(value)) {
    store.dispatch('updateNewSubscriptionFeedSortBy', value)
  }
}

async function toggleNewFeedView() {
  const value = newFeedView.value === 'tabbed' ? 'combined' : 'tabbed'
  await store.dispatch('updateNewSubscriptionFeedView', value)
  resetNewFeedScroll()
}

const platformFeedView = computed(() => store.getters.getPlatformFeedView === 'tabbed' ? 'tabbed' : 'combined')

async function togglePlatformFeedView() {
  await store.dispatch('updatePlatformFeedView', platformFeedView.value === 'tabbed' ? 'combined' : 'tabbed')
  resetTabScroll('platforms')
}

/** The view of the New feed or the Platforms tab, which have a combined and a tabbed one */
const currentTabView = computed(() => currentTab.value === 'platforms' ? platformFeedView.value : newFeedView.value)

const platformFilterOptions = computed(() => [
  { id: 'all', label: t('Subscriptions.Platforms.All Platforms'), icon: ['fas', 'globe'] },
  ...followedPlatforms.value.map(platform => ({ id: platform.id, label: platform.name, icon: PLATFORM_ICONS[platform.id] }))
])

// The feeds in alphabetical order, which their search narrows down
const rssFeedFilterOptions = computed(() => {
  const collator = new Intl.Collator(locale.value)
  return [
    { url: 'all', label: t('Subscriptions.RSS Feeds.All Feeds'), avatar: undefined },
    ...followedRssFeeds.value
      .map(feed => ({ url: feed.url, label: feed.title || feed.url, avatar: feed.avatar }))
      .sort((a, b) => collator.compare(a.label, b.label))
  ]
})

const PLATFORM_FEED_TAB_STORAGE_KEY = 'subscriptionsPlatformFeedTab'
const platformFeedTabs = computed(() => platformFeedCategories.value.map(id => ({
  id,
  icon: { videos: ['fas', 'video'], live: ['fas', 'tower-broadcast'], clips: ['fas', 'film'] }[id],
  label: { videos: t('Global.Videos'), live: t('Global.Live'), clips: t('Subscriptions.Platforms.Clips') }[id]
})))
/** @type {import('vue').Ref<'videos' | 'live' | 'clips'>} */
const storedPlatformFeedTab = ref(/** @type {'videos' | 'live' | 'clips'} */ (localStorage.getItem(PLATFORM_FEED_TAB_STORAGE_KEY) ?? 'videos'))
/** The stored tab, or the first one while the shown platforms have no such items */
const currentPlatformFeedTab = computed(() => platformFeedCategories.value.includes(storedPlatformFeedTab.value)
  ? storedPlatformFeedTab.value
  : platformFeedCategories.value[0])
/** @type {Map<string, HTMLElement>} */
const platformFeedTabRefs = new Map()

/**
 * @param {'videos' | 'live' | 'clips'} tab
 */
function changePlatformFeedTab(tab) {
  if (tab === currentPlatformFeedTab.value) return
  storedPlatformFeedTab.value = tab
  localStorage.setItem(PLATFORM_FEED_TAB_STORAGE_KEY, tab)
  resetTabScroll('platforms')
}

/**
 * @param {KeyboardEvent} event
 * @param {'videos' | 'live' | 'clips'} focusedTab
 */
function switchPlatformFeedTab(event, focusedTab) {
  if (event.altKey) return
  event.preventDefault()
  const tabs = platformFeedTabs.value
  let index = tabs.findIndex(tab => tab.id === focusedTab)
  if (event.key === 'Home') index = 0
  else if (event.key === 'End') index = tabs.length - 1
  else if (event.key === 'ArrowLeft') index = index <= 0 ? tabs.length - 1 : index - 1
  else index = index >= tabs.length - 1 ? 0 : index + 1
  const tab = tabs[index]?.id
  if (tab == null) return
  changePlatformFeedTab(tab)
  nextTick(() => platformFeedTabRefs.get(tab)?.focus())
  store.commit('setOutlinesHidden', false)
}

/**
 * @param {string} tab
 * @param {Element | import('vue').ComponentPublicInstance | null} element
 */
function setPlatformFeedTabRef(tab, element) {
  if (element instanceof HTMLElement) platformFeedTabRefs.set(tab, element)
  else platformFeedTabRefs.delete(tab)
}

const activeSubscriptions = computed(() => store.getters.getActiveFeedSubscriptions)
const hasSubscriptionGroups = computed(() => store.getters.getSubscriptionGroupList.length > 0)

const activeSubscriptionList = computed(() => {
  const feedType = currentTab.value === 'community'
    ? 'posts'
    : currentTab.value === 'new' ? null : currentTab.value

  return feedType === null
    ? activeSubscriptions.value
    : getSubscriptionsForFeed(activeSubscriptions.value, feedType)
})

/** @type {import('vue').ComputedRef<boolean>} */
const subscriptionFeedRefreshInProgress = computed(() => {
  return store.getters.getSubscriptionFeedRefreshInProgress
})

/** @type {import('vue').ComputedRef<'videos' | 'shorts' | 'live' | 'posts' | null>} */
const refreshingFeedTab = computed(() => {
  return subscriptionFeedRefreshInProgress.value ? store.getters.getSubscriptionFeedRefreshTab : null
})

const currentTabRefreshing = computed(() => {
  if (currentPlatformsView.value) {
    return platformFeedRefreshing.value
  }

  if (currentTab.value === 'feeds' || currentNewFeedRssTab.value) {
    return rssFeedsRefreshing.value
  }

  if (currentTab.value === 'new') {
    return newFeedView.value === 'tabbed'
      ? refreshingFeedTab.value === currentNewFeedTab.value
      : refreshingFeedTab.value !== null
  }

  const currentFeedTab = currentTab.value === 'community' ? 'posts' : currentTab.value
  return refreshingFeedTab.value !== null && refreshingFeedTab.value === currentFeedTab
})

/**
 * The feeds whose refreshes the current tab shows.
 * @type {import('vue').ComputedRef<import('../../helpers/feedsRefreshedTogether').FeedRefreshedTogether[]>}
 */
const currentTabFeeds = computed(() => {
  if (currentTab.value === 'feeds' || currentTab.value === 'platforms') return [currentTab.value]
  return [
    'subscriptions',
    ...(currentNewFeedRssTab.value || newFeedRefreshesRssFeeds.value ? ['feeds'] : []),
    ...(currentPlatformsView.value || newFeedRefreshesPlatforms.value ? ['platforms'] : [])
  ]
})

// Includes the RSS refresh where the current tab shows its items, and the
// refreshes the current tab's feeds started together with them
const currentTabRefreshInProgress = computed(() => {
  if (currentTabFeeds.value.some(feed => feedRefreshesTogether.value.has(feed))) {
    return true
  }
  if (currentTab.value === 'platforms') {
    return platformFeedRefreshing.value
  }
  if (currentTab.value === 'feeds') {
    return rssFeedsRefreshing.value
  }
  // Reloading all feeds from the New feed's RSS or Platforms tab refreshes the subscriptions too
  if (currentNewFeedRssTab.value) {
    return rssFeedsRefreshing.value || subscriptionFeedRefreshInProgress.value
  }
  if (currentPlatformsView.value) {
    return platformFeedRefreshing.value || subscriptionFeedRefreshInProgress.value
  }
  return subscriptionFeedRefreshInProgress.value ||
    (newFeedRefreshesRssFeeds.value && rssFeedsRefreshing.value) ||
    (newFeedRefreshesPlatforms.value && platformFeedRefreshing.value)
})

/** @type {import('vue').Ref<'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms' | null>} */
const currentTab = ref('videos')
const selectedTab = ref('videos')
let tabChangeSequence = 0

const tabScrollPositions = {
  videos: 0,
  shorts: 0,
  live: 0,
  community: 0,
  new: 0,
  feeds: 0,
  platforms: 0
}
/** @type {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms' | null} */
let scrollPositionOwnerTab = currentTab.value
let restoreScrollOnActivate = false

useTabLifecycle({
  deactivate: resetFeedTabHold,
  activate: () => {
    resetHeaderScrollVisibility()
    if (!restoreScrollOnActivate) {
      return
    }

    restoreScrollOnActivate = false
    const value = currentTab.value
    // The page's offset belonged to the feed shown before, so don't restore it as this feed renders.
    getTabNavigationService().cancelPendingScrollRestore()
    const targetScroll = value === null ? 0 : tabScrollPositions[value]
    window.scrollTo(0, targetScroll)
    anchorHeaderScroll(setLastScrollPosition(targetScroll))
    if (targetScroll > 0 && pinHeader.value && mobileHeaderLayout.matches) {
      requestAnimationFrame(() => {
        if (isMounted && currentTab.value === value) anchorHeaderScroll(readScrollPosition())
      })
    }
    scrollPositionOwnerTab = value
  }
})

function nextAnimationFrame() {
  return new Promise(resolve => window.requestAnimationFrame(() => resolve()))
}

let isMounted = false
let removeFeedReloadRequestListener = null
let removeFeedMarkSeenRequestListener = null
/** @type {number | null} */
let tabPreloadId = null

/**
 * Loads the code of the visible feeds while the page is idle. Switching to a
 * feed then shows it right away, instead of an empty panel until its code
 * loads, after which an empty feed's message would enter again.
 */
function preloadVisibleTabs() {
  tabPreloadId = null
  for (const tab of visibleTabs.value) {
    // The async component keeps a failed load and would show nothing with it,
    // so it only takes the code once loaded, which then renders without waiting
    TAB_COMPONENT_LOADERS[tab]?.()
      .then(() => ASYNC_TAB_COMPONENTS[tab].__asyncLoader())
      .catch(console.error)
  }
}

onMounted(() => {
  isMounted = true
  tabPreloadId = typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback(preloadVisibleTabs, { timeout: 2000 })
    : window.setTimeout(preloadVisibleTabs, 1000)
  document.addEventListener('keydown', handlePanelTabNavigation)
  resetHeaderScrollVisibility()
  window.addEventListener('scroll', updateHeaderScrollVisibility, { passive: true })
  window.addEventListener('resize', resetHeaderScrollVisibility)

  if (isElectron) {
    removeFeedReloadRequestListener = window.ftElectron.subscriptionFeeds.onRequestReload(handleFeedReloadRequest)
    removeFeedMarkSeenRequestListener = window.ftElectron.subscriptionFeeds.onRequestMarkSeen(handleFeedMarkSeenRequest)
  }
})

onBeforeUnmount(() => {
  isMounted = false
  if (tabPreloadId !== null) {
    if (typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(tabPreloadId)
    } else {
      window.clearTimeout(tabPreloadId)
    }
  }
  resetFeedTabHold()
  tabChangeSequence++
  document.removeEventListener('keydown', handlePanelTabNavigation)
  window.removeEventListener('scroll', updateHeaderScrollVisibility)
  window.removeEventListener('resize', resetHeaderScrollVisibility)
  removeFeedReloadRequestListener?.()
  removeFeedMarkSeenRequestListener?.()
})

watch(currentTab, async (value) => {
  resetHeaderScrollVisibility()
  if (value !== null) {
    // Use the last selected feed when opening another subscription view
    localStorage.setItem(SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY, value)
  } else {
    localStorage.removeItem(SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY)
  }

  if (!isMounted) {
    scrollPositionOwnerTab = value
    return
  }

  if (usesLogicalTabs && isTabPresented?.value !== true) {
    // The shared window scroll still belongs to the presented logical tab.
    // Restore this feed only after tab activation restores its page-level scroll.
    scrollPositionOwnerTab = null
    restoreScrollOnActivate = true
    return
  }

  const previousScroll = scrollPositionOwnerTab !== null ? window.scrollY : null
  if (scrollPositionOwnerTab !== null) {
    tabScrollPositions[scrollPositionOwnerTab] = previousScroll
  }
  scrollPositionOwnerTab = null

  await nextTick()

  if (
    value !== currentTab.value ||
    !isMounted ||
    (usesLogicalTabs && isTabPresented?.value !== true)
  ) {
    return
  }

  const targetScroll = value === null ? 0 : tabScrollPositions[value]
  if (targetScroll !== 0 || previousScroll !== 0) {
    window.scrollTo(0, targetScroll)
  }
  anchorHeaderScroll(setLastScrollPosition(targetScroll))
  if (targetScroll > 0 && pinHeader.value && mobileHeaderLayout.matches) {
    requestAnimationFrame(() => {
      if (isMounted && currentTab.value === value) anchorHeaderScroll(readScrollPosition())
    })
  }
  scrollPositionOwnerTab = value
})

const visibleTabs = useVisibleSubscriptionTabs()

/** The new-content categories of the tabs */
const TAB_FEEDS = { videos: 'videos', shorts: 'shorts', live: 'live', community: 'posts', new: 'all' }
const subscriptionTabDefinitions = new Map(SUBSCRIPTION_TAB_DEFINITIONS.map(tab => [tab.id, tab]))

const pageTabs = computed(() => visibleTabs.value.map(id => ({
  id,
  icon: subscriptionTabDefinitions.get(id).icon,
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  label: t(subscriptionTabDefinitions.get(id).labelKey),
  feedTab: TAB_FEEDS[id] ?? null,
  refreshing: id !== 'new' && newFeedTabRefreshing(TAB_FEEDS[id] ?? id),
  hasNewContent: id === 'platforms'
    ? platformsHaveNewContent.value
    : id === 'feeds' ? rssFeedsHaveNewContent.value : undefined,
})))

/** @type {Map<string, HTMLElement>} */
const feedTabElements = new Map()

function setFeedTabRef(id, element) {
  if (element) {
    feedTabElements.set(id, element)
  } else {
    feedTabElements.delete(id)
  }
}

const newFeedTabDefinitions = computed(() => [
  { id: 'videos', icon: ['fa', 'video'], label: t('Global.Videos') },
  { id: 'shorts', icon: ['fa', 'clapperboard'], label: t('Global.Shorts') },
  { id: 'live', icon: ['fa', 'tower-broadcast'], label: t('Global.Live') },
  { id: 'posts', icon: ['fa', 'message'], label: t('Global.Posts') },
  { id: 'platforms', icon: ['fas', 'globe'], label: t('Subscriptions.Platforms.Tab') },
  { id: 'feeds', icon: ['fas', 'rss'], label: t('Subscriptions.RSS Feeds.Tab') }
])

// The New feed's tabs follow the order of the page's tabs, without the types it leaves out.
// It has no posts with YouTube's RSS feeds.
const visibleNewFeedTabs = computed(() => visibleTabs.value
  .map(tab => newFeedTabDefinitions.value.find(definition => definition.id === (TAB_FEEDS[tab] ?? tab)))
  .filter(tab => tab != null && isNewSubscriptionFeedContentType(store.getters, tab.id) &&
    (tab.id !== 'posts' || !store.getters.getUseRssFeeds)))

const storedNewFeedTab = localStorage.getItem(currentNewFeedTabStorageKey)
/** @type {import('vue').Ref<'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'>} */
const currentNewFeedTab = ref(storedNewFeedTab ?? 'videos')
// Like the tabs, the dots leave out the items that the feed filters hide
const rssFeedsHaveNewContent = computed(() => {
  const urls = new Set(followedRssFeeds.value.map(feed => feed.url))
  return filterFollowedFeedItems(rssFeedItems.value.filter(item => urls.has(item.feedUrl)), store.getters, item => item.feedUrl)
    .some(item => item.isNew === true)
})
/** The New feed refreshes all feeds, including the RSS feeds */
const newFeedRefreshesRssFeeds = computed(() => {
  return currentTab.value === 'new' && enableRssFeeds.value && followedRssFeeds.value.length > 0
})
/** Whether the followed channels on other platforms have new live streams or uploads */
const platformsHaveNewContent = computed(() => {
  const keys = new Set(followedChannels.value.map(getPlatformChannelKey))
  const channelKey = item => getPlatformChannelKey({ platform: item.platform, id: item.channelId })
  return [platformFeed.value.live, platformFeed.value.videos].some(items => filterFollowedFeedItems(
    items.filter(item => keys.has(channelKey(item))),
    store.getters,
    channelKey
  ).some(item => item.isNew === true))
})
/** The New feed refreshes all feeds, including those of the channels followed on other platforms */
const newFeedRefreshesPlatforms = computed(() => {
  return currentTab.value === 'new' && followedChannels.value.length > 0
})
/** Whether the current view shows only items from other platforms: their tab, or that of the New feed */
const currentPlatformsView = computed(() => currentTab.value === 'platforms' ||
  (currentTab.value === 'new' && newFeedView.value === 'tabbed' && currentNewFeedTab.value === 'platforms'))
/**
 * Whether the New feed shows only the items of the RSS feeds: its RSS tab, or
 * the combined feed while every subscription feed is hidden and no channels
 * are followed on other platforms
 */
const currentNewFeedRssTab = computed(() => {
  if (currentTab.value !== 'new') return false
  // The same check as the New feed, which leaves out posts with YouTube's RSS feeds
  return newFeedView.value === 'tabbed'
    ? currentNewFeedTab.value === 'feeds'
    // The header still refreshes every feed when the user leaves the others out of the New feed
    : enableRssFeeds.value && getEnabledSubscriptionFeedSources(store.getters).length === 0 &&
      followedChannels.value.length === 0
})
/** Whether the combined New feed holds subscription feeds, which groups filter, besides the RSS feeds and other platforms */
const combinedNewFeedHasSubscriptions = computed(() => getNewSubscriptionFeedSources(store.getters).length > 0)
const showsGroupBar = computed(() => hasSubscriptionGroups.value && currentTab.value !== 'feeds' &&
  !currentPlatformsView.value && !currentNewFeedRssTab.value &&
  (currentTab.value !== 'new' || newFeedView.value === 'tabbed' || combinedNewFeedHasSubscriptions.value))
// The navigation marks the selected group's pin while the tab on screen shows it
watchEffect(() => {
  if (!usesLogicalTabs || isTabPresented?.value === true) subscriptionFeedShowsGroup.value = showsGroupBar.value
})
onBeforeUnmount(() => {
  if (!usesLogicalTabs || isTabPresented?.value === true) subscriptionFeedShowsGroup.value = false
})
/** @type {Map<string, HTMLElement>} */
const newFeedTabRefs = new Map()

watch(visibleNewFeedTabs, tabs => {
  if (!tabs.some(tab => tab.id === currentNewFeedTab.value)) {
    currentNewFeedTab.value = tabs[0]?.id ?? 'videos'
  }
}, { immediate: true })

watch(currentNewFeedTab, value => {
  localStorage.setItem(currentNewFeedTabStorageKey, value)
})

watch(visibleTabs, (value) => {
  if (value.length === 0) {
    tabChangeSequence++
    selectedTab.value = null
    currentTab.value = null
  } else if (!value.includes(selectedTab.value)) {
    changeTab(value[0])
  }
})

if (visibleTabs.value.length === 0) {
  selectedTab.value = null
  currentTab.value = null
} else {
  const requestedTabId = typeof route.query.tab === 'string' ? route.query.tab : null
  const lastCurrentTabId = localStorage.getItem(SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY)
  if (requestedTabId !== null && visibleTabs.value.includes(requestedTabId)) {
    changeTab(requestedTabId)
  } else if (lastCurrentTabId !== null) {
    changeTab(lastCurrentTabId)
  } else {
    // Open the first tab in the chosen order
    selectedTab.value = visibleTabs.value[0]
    currentTab.value = visibleTabs.value[0]
  }
}

watch(() => route.query.tab, value => {
  if (typeof value === 'string' && visibleTabs.value.includes(value)) {
    changeTab(value)
  }
})

// The feeds of the channel list open the RSS tab with only their items
watch(() => route.query.rssFeed, (url) => {
  if (typeof url === 'string' && followedRssFeeds.value.some(feed => feed.url === url)) setRssFeedFilter(url)
}, { immediate: true })

// Groups pinned to the navigation open their group
watch(() => route.query.group, (groupId) => {
  if (typeof groupId !== 'string') return
  if (store.getters.getSubscriptionGroupList.some(group => group.id === groupId)) {
    store.dispatch('selectSubscriptionGroup', groupId)
    showGroupedFeed()
  }
  // Without the group in the address, its pin selects it again after another group was picked.
  const { group: _, ...otherQuery } = route.query
  router.replace({ query: otherQuery, state: { preserveScroll: true } })
}, { immediate: true })

/** Leaves the feeds that groups don't filter, the RSS feeds and other platforms */
function showGroupedFeed() {
  const isGrouped = id => id !== 'feeds' && id !== 'platforms'
  const groupedNewFeedTab = visibleNewFeedTabs.value.find(({ id }) => isGrouped(id))
  const showsGroups = tab => tab !== 'new'
    ? isGrouped(tab)
    : (newFeedView.value === 'tabbed' ? groupedNewFeedTab !== undefined : combinedNewFeedHasSubscriptions.value)
  // The selected tab can still be opening
  const tab = showsGroups(selectedTab.value) ? selectedTab.value : visibleTabs.value.find(showsGroups)
  if (tab == null) return
  if (tab !== selectedTab.value) changeTab(tab)
  // The New feed can still show its RSS or platforms tab
  if (tab === 'new' && newFeedView.value === 'tabbed' && !isGrouped(currentNewFeedTab.value)) {
    changeNewFeedTab(groupedNewFeedTab.id)
  }
}

/**
 * @param {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms'} tab
 */
function changeTab(tab) {
  // First visible tab or no tab as fallback
  const target = visibleTabs.value.includes(tab)
    ? tab
    : (visibleTabs.value.length > 0 ? visibleTabs.value[0] : null)

  if (route.query.tab !== undefined && route.query.tab !== target) {
    router.replace({ query: { ...route.query, tab: target }, state: { preserveScroll: true } })
  }

  if (target === selectedTab.value) {
    return
  }

  selectedTab.value = target
  const sequence = ++tabChangeSequence

  if (
    !isMounted ||
    target === null ||
    (usesLogicalTabs && isTabPresented?.value !== true)
  ) {
    currentTab.value = target
    return
  }

  if (target === currentTab.value) {
    return
  }

  // Give the selected label and indicator one paint before mounting the feed.
  // The panel follows on the next painted frame instead of waiting for the
  // indicator's 200ms transition.
  const releasePageGesture = holdPageGesture()
  nextTick(async () => {
    try {
      await nextAnimationFrame()
      await nextAnimationFrame()

      if (sequence !== tabChangeSequence || !isMounted) {
        return
      }

      currentTab.value = target
      await nextTick()
      await nextAnimationFrame()
    } finally {
      releasePageGesture()
    }
  })
}

/**
 * @param {MouseEvent} event
 * @param {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms'} tab
 */
function changeTabFromPointer(event, tab) {
  changeTab(tab)

  if (event.detail > 0 && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}

/**
 * @param {'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'} tab
 */
function changeNewFeedTab(tab) {
  if (
    tab === currentNewFeedTab.value ||
    !visibleNewFeedTabs.value.some(visibleTab => visibleTab.id === tab)
  ) {
    return
  }

  currentNewFeedTab.value = tab
  resetNewFeedScroll()
}

/**
 * @param {KeyboardEvent} event
 * @param {'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'} focusedTab
 */
function switchNewFeedTab(event, focusedTab) {
  if (event.altKey) {
    return
  }

  event.preventDefault()

  const tabs = visibleNewFeedTabs.value
  let index = tabs.findIndex(tab => tab.id === focusedTab)

  if (event.key === 'Home') {
    index = 0
  } else if (event.key === 'End') {
    index = tabs.length - 1
  } else if (event.key === 'ArrowLeft') {
    index = index <= 0 ? tabs.length - 1 : index - 1
  } else {
    index = index >= tabs.length - 1 ? 0 : index + 1
  }

  const tab = tabs[index]?.id
  if (tab == null) {
    return
  }

  changeNewFeedTab(tab)
  nextTick(() => newFeedTabRefs.get(tab)?.focus())
  store.commit('setOutlinesHidden', false)
}

/**
 * @param {'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'} tab
 * @param {Element | import('vue').ComponentPublicInstance | null} element
 */
function setNewFeedTabRef(tab, element) {
  if (element instanceof HTMLElement) {
    newFeedTabRefs.set(tab, element)
  } else {
    newFeedTabRefs.delete(tab)
  }
}

function resetNewFeedScroll() {
  return resetTabScroll('new')
}

/**
 * Starts the tab over at the top, after its content changed
 * @param {'new' | 'platforms'} tab
 */
async function resetTabScroll(tab) {
  tabScrollPositions[tab] = 0

  if (
    currentTab.value !== tab ||
    (usesLogicalTabs && isTabPresented?.value !== true)
  ) {
    return
  }

  if (usesLogicalTabs && tabId) {
    getTabNavigationService().resetScroll(tabId)
  } else {
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
  }

  await nextTick()
  await nextAnimationFrame()

  if (
    isMounted &&
    currentTab.value === tab &&
    (!usesLogicalTabs || isTabPresented?.value === true)
  ) {
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
    scrollPositionOwnerTab = tab
  }
}

const videosPanel = useTemplateRef('videosPanel')
const livePanel = useTemplateRef('livePanel')
const shortsPanel = useTemplateRef('shortsPanel')
const communityPanel = useTemplateRef('communityPanel')
const newPanel = useTemplateRef('newPanel')
const feedsPanel = useTemplateRef('feedsPanel')
const platformsPanel = useTemplateRef('platformsPanel')

/** @param {'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'} tab */
function newFeedTabRefreshing(tab) {
  if (tab === 'platforms') return platformFeedRefreshing.value
  if (tab === 'feeds') return rssFeedsRefreshing.value
  // Closed-app refresh results that are still being applied add entries like a refresh
  return refreshingFeedTab.value === tab || store.getters.getSubscriptionFeedImportTab === tab
}

function newFeedTabHasNewContent(tab) {
  return newPanel.value?.hasNewContentByCategory?.[tab] === true
}

const currentTabPanel = computed(() => {
  switch (currentTab.value) {
    case 'videos':
      return videosPanel.value
    case 'live':
      return livePanel.value
    case 'shorts':
      return shortsPanel.value
    case 'community':
      return communityPanel.value
    case 'new':
      return newPanel.value
    case 'feeds':
      return feedsPanel.value
    case 'platforms':
      return platformsPanel.value
    default:
      return null
  }
})

const currentTabHasNewContent = computed(() => {
  if (currentTab.value === 'new') {
    return showNewSubscriptionFeed.value && currentTabPanel.value?.hasNewContent === true
  }

  return showNewSubscriptionFeedIndicators.value && currentTabPanel.value?.hasNewContent === true
})

/** @type {import('vue').Ref<'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms' | null>} */
const markingSeenTab = ref(null)
/**
 * What marking a tab as seen covers: the New feed marks the shown category in
 * its tabbed view, and every category in its combined one.
 * @param {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms'} tab
 * @param {'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'} newFeedTab
 */
function markAllSeenScope(tab, newFeedTab) {
  if (tab !== 'new') return tab
  return newFeedView.value === 'tabbed' ? `new/tabbed/${newFeedTab}` : 'new/combined'
}
/** @type {import('vue').Ref<string | null>} */
const markingSeenScope = ref(null)
/** Whether the entries being marked as seen include all that Mark all as seen would mark */
const markingShownContentAsSeen = computed(() => markingSeenScope.value !== null &&
  markingSeenScope.value === markAllSeenScope(currentTab.value, currentNewFeedTab.value))

/**
 * @param {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms'} tab
 * @param {'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'} [newFeedTab=currentNewFeedTab.value]
 * @param {boolean} [shownOnly=false] Whether to mark only what the RSS or Platforms tab shows with its filters,
 * like its header's button does, instead of all its new items, like its context menu does
 */
async function markAllAsSeen(tab, newFeedTab = currentNewFeedTab.value, shownOnly = false) {
  if (markingSeenTab.value !== null) {
    return
  }

  markingSeenTab.value = tab
  markingSeenScope.value = markAllSeenScope(tab, newFeedTab)
  try {
    const feedTabs = tab === 'new'
      ? newFeedView.value === 'tabbed'
        ? [newFeedTab]
        : visibleNewFeedTabs.value.map(newFeedTabDefinition => newFeedTabDefinition.id)
      : [tab]
    const marksRssFeeds = feedTabs.includes('feeds')
    const marksPlatforms = feedTabs.includes('platforms')

    const cacheFeedTabs = feedTabs.filter(feedTab => feedTab !== 'feeds' && feedTab !== 'platforms')
      .map(feedTab => feedTab === 'community' ? 'posts' : feedTab)
    const channelIdsByTab = Object.fromEntries(cacheFeedTabs.map(feedTab => [
      feedTab,
      getSubscriptionsForFeed(activeSubscriptions.value, feedTab).map(channel => channel.id)
    ]))
    const cacheGettersByTab = {
      videos: 'getVideoCache',
      shorts: 'getShortsCache',
      live: 'getLiveCache',
      posts: 'getPostsCache'
    }
    // Refreshes may finish during the animation. Only dismiss entries that
    // were eligible when the user requested the seen marks.
    const entriesByTab = Object.fromEntries(cacheFeedTabs.map(feedTab => [
      feedTab,
      channelIdsByTab[feedTab].flatMap(channelId => {
        const cache = store.getters[cacheGettersByTab[feedTab]]
        const entries = cache[channelId]?.[feedTab === 'posts' ? 'posts' : 'videos'] ?? []
        return entries.filter(entry => entry.isNewInSubscriptionFeed === true)
          .map(entry => feedTab === 'posts'
            ? { postId: entry.postId }
            : { videoId: entry.videoId, isMembersOnly: entry.isMembersOnly === true })
      })
    ]))

    // The RSS tab's button marks what it shows, with its filter
    const rssItems = !marksRssFeeds
      ? []
      : shownOnly && tab === 'feeds' && currentTab.value === 'feeds' && feedsPanel.value
        ? feedsPanel.value.shownNewItems
        : rssFeedItems.value.filter(item => item.isNew === true)
    // The Platforms tab's button marks what it shows, with its filter and tab
    // The cache keeps the items of platforms the user stopped using, which stay new until they show again
    const followedKeys = new Set(followedChannels.value.map(getPlatformChannelKey))
    const platformItems = !marksPlatforms
      ? []
      : shownOnly && tab === 'platforms' && currentTab.value === 'platforms' && platformsPanel.value
        ? platformsPanel.value.shownNewItems
        : [...platformFeed.value.live, ...platformFeed.value.videos].filter(item => (
            item.isNew === true && followedKeys.has(getPlatformChannelKey({ platform: item.platform, id: item.channelId }))
          ))
    const markSeen = async () => {
      markRssFeedItemsAsSeen(rssItems)
      markPlatformItemsAsSeen(platformItems)
      if (cacheFeedTabs.length > 0) {
        await store.dispatch('markSubscriptionEntriesAsSeen', {
          tabs: cacheFeedTabs,
          channelIdsByTab,
          entriesByTab
        })
      }
    }
    const markedNewFeedView = newFeedView.value
    const isVisibleNewFeed = () => isMounted && tab === 'new' && currentTab.value === 'new' &&
      (!usesLogicalTabs || isTabPresented?.value === true) &&
      newFeedView.value === markedNewFeedView &&
      (newFeedView.value !== 'tabbed' || currentNewFeedTab.value === newFeedTab)

    if (isVisibleNewFeed()) {
      const startScroll = window.scrollY
      if (startScroll > 0 && !isReducedMotionEnabled()) {
        const startTime = performance.now()
        const duration = 180 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)
        while (isVisibleNewFeed()) {
          await nextAnimationFrame()
          if (!isVisibleNewFeed()) break
          const progress = Math.min(1, (performance.now() - startTime) / duration)
          window.scrollTo({ top: startScroll * (1 - progress) ** 3, behavior: 'instant' })
          if (progress === 1) break
        }
      }
      if (isVisibleNewFeed()) {
        await resetNewFeedScroll()
      }
    }

    if (isVisibleNewFeed()) {
      await newPanel.value.markAllAsSeen(markSeen)
    } else {
      await markSeen()
    }
  } finally {
    markingSeenTab.value = null
    markingSeenScope.value = null
  }
}

/**
 * @param {{tabId: string, feedTab: 'videos' | 'shorts' | 'live' | 'posts' | 'feeds' | 'platforms'}} payload
 */
function handleFeedMarkSeenRequest(payload) {
  if (payload?.tabId === tabId && (payload.feedTab === 'feeds' || payload.feedTab === 'platforms')) {
    // Both RSS tabs, and both Platforms tabs, list the same new items. Mark them
    // through the New feed while it shows them, so that they leave with its animation.
    markAllAsSeen(currentTab.value === 'new' && newFeedView.value === 'tabbed' ? 'new' : payload.feedTab, payload.feedTab)
    return
  }
  if (
    payload?.tabId !== tabId ||
    currentTab.value !== 'new' ||
    newFeedView.value !== 'tabbed' ||
    !visibleNewFeedTabs.value.some(tab => tab.id === payload.feedTab)
  ) {
    return
  }

  markAllAsSeen('new', payload.feedTab)
}

const currentAutoRefresh = computed(() => {
  let timestamp
  let interval

  switch (currentTab.value) {
    case 'videos':
      timestamp = store.getters.getSubscriptionFeedNextAutoRefreshTimestamp
      interval = store.getters.getSubscriptionFeedAutoRefreshInterval
      break
    case 'shorts':
      timestamp = store.getters.getSubscriptionShortsNextAutoRefreshTimestamp
      interval = store.getters.getSubscriptionShortsAutoRefreshInterval
      break
    case 'live':
      timestamp = store.getters.getSubscriptionLiveNextAutoRefreshTimestamp
      interval = store.getters.getSubscriptionLiveAutoRefreshInterval
      break
    case 'community':
      timestamp = store.getters.getSubscriptionPostsNextAutoRefreshTimestamp
      interval = store.getters.getSubscriptionPostsAutoRefreshInterval
      break
    case 'feeds':
      timestamp = rssFeedsNextAutoRefresh.value
      interval = getRssFeedsAutoRefreshInterval()
      break
    case 'platforms':
      timestamp = platformFeedNextAutoRefresh.value
      interval = getPlatformFeedAutoRefreshInterval()
      break
    default:
      return { timestamp: 0, interval: 0 }
  }

  return {
    timestamp: Number(timestamp) || 0,
    interval: Number.parseInt(interval, 10) || 0
  }
})

/**
 * @param {KeyboardEvent} event
 * @param {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'feeds' | 'platforms'} focusedTab
 * @param {boolean} moveFocus
 */
function switchTab(event, focusedTab, moveFocus = true) {
  if (event.altKey) {
    return
  }

  event.preventDefault()

  const visibleTabsCached = visibleTabs.value

  if (visibleTabsCached.length === 1) {
    if (moveFocus) {
      store.commit('setOutlinesHidden', false)
    }
    return
  }

  let index = visibleTabsCached.indexOf(focusedTab)

  if (event.key === 'ArrowLeft') {
    index--
  } else {
    index++
  }

  if (index < 0) {
    index = visibleTabsCached.length - 1
  } else if (index > visibleTabsCached.length - 1) {
    index = 0
  }

  const nextTab = visibleTabsCached[index]

  changeTab(nextTab)

  if (moveFocus) {
    feedTabElements.get(nextTab)?.focus()

    store.commit('setOutlinesHidden', false)
  }
}

/**
 * @param {KeyboardEvent} event
 */
function handlePanelTabNavigation(event) {
  // The TV layout's remote moves the focus left and right, such as to its rail.
  if (store.getters.getTvLayout) return
  // Tiles in the panel take the arrow keys while another tile lies that way.
  if (
    event.defaultPrevented ||
    (isTabPresented && !isTabPresented.value) ||
    (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
  ) {
    return
  }

  const target = event.target
  const isDocumentTarget = target === document.body || target === document.documentElement
  const isPanelTarget = target instanceof Element && target.closest('#subscriptionsPanel') !== null
  const isPointerFocusedAppTab =
    store.getters.getOutlinesHidden &&
    target instanceof Element &&
    target.closest('.tab[data-tab-id]') !== null

  if (!isDocumentTarget && !isPanelTarget && !isPointerFocusedAppTab) {
    return
  }

  if (target instanceof HTMLElement && (
    target.matches('input, textarea, select') || target.isContentEditable
  )) {
    return
  }

  switchTab(event, selectedTab.value, false)
}

function refreshCurrentTab() {
  currentTabPanel.value?.refresh()
}

const refreshDisabled = computed(() => {
  const panel = currentTabPanel.value
  if (panel === null) return true
  if (currentPlatformsView.value) return panel.isLoading || followedChannels.value.length === 0
  if (currentTab.value === 'feeds' || currentNewFeedRssTab.value) return panel.isLoading || followedRssFeeds.value.length === 0
  return subscriptionFeedRefreshInProgress.value || panel.isLoading ||
    (activeSubscriptionList.value.length === 0 && !newFeedRefreshesRssFeeds.value && !newFeedRefreshesPlatforms.value)
})

// Refresh requests from outside the page, such as the launcher shortcut, wait
// until the current tab has loaded and no other refresh is running. A refresh
// of another feed, or an automatic one that turns out to fetch nothing when the
// app resumes, leaves the shown feed as it was.
watchEffect(() => {
  const start = takeSubscriptionFeedRefreshRequest(() => ({
    presented: isTabPresented?.value !== false,
    hasTab: currentTab.value !== null,
    refreshing: currentTabRefreshing.value,
    ready: currentTabPanel.value?.isLoading === false && !currentTabRefreshInProgress.value &&
      !isSubscriptionRefreshReserved(),
  }))
  if (start && !refreshDisabled.value) refreshCurrentTab()
})

function cancelRefresh() {
  cancelFeedRefreshes(currentTabFeeds.value, cancelSubscriptionRefresh)
}

/** The refresh may be owned by another window, so it is canceled everywhere. */
function cancelSubscriptionRefresh() {
  import('../../helpers/subscriptions')
    .then(({ requestSubscriptionRefreshCancellation }) => requestSubscriptionRefreshCancellation())
    .catch(error => {
      // The refresh goes on, and canceling can be tried again.
      console.error('Failed to cancel the subscription refresh', error)
      showToast({ message: t('Subscriptions.Refresh Cancel Failed'), icon: ERROR_TOAST_ICON })
    })
}

/**
 * @param {{tabId: string, feedTab: 'videos' | 'shorts' | 'live' | 'posts' | 'all'}} payload
 */
async function handleFeedReloadRequest(payload) {
  if (payload?.tabId === tabId && payload.feedTab === 'feeds') {
    refreshFeedTogether('feeds', () => refreshRssFeeds(followedRssFeeds.value))
    return
  }
  if (payload?.tabId === tabId && payload.feedTab === 'platforms') {
    refreshFeedTogether('platforms', refreshPlatformFeed)
    return
  }
  if (payload?.tabId !== tabId || subscriptionFeedRefreshInProgress.value) {
    return
  }

  const viewTab = payload.feedTab === 'posts'
    ? 'community'
    : payload.feedTab === 'all' ? 'new' : payload.feedTab
  // The New feed's RSS and Platforms tabs only refresh their own feeds
  if (viewTab === currentTab.value && !currentNewFeedRssTab.value && !currentPlatformsView.value) {
    refreshCurrentTab()
    return
  }

  if (payload.feedTab === 'all') {
    refreshAllFeeds()
    return
  }

  await refreshSubscriptionFeedTogether(payload.feedTab, { t })
}

// ===== Single row header =====
const headerRowRef = useTemplateRef('headerRowRef')
const feedTabsControlsRowRef = useTemplateRef('feedTabsControlsRowRef')
const tabsRowRef = useTemplateRef('tabsRowRef')
const titleControlsRef = useTemplateRef('titleControlsRef')
const titleMarkAllSeenRef = useTemplateRef('titleMarkAllSeenRef')
const titleActionsRef = useTemplateRef('titleActionsRef')
/** @type {import('vue').Ref<boolean>} */
const headerFitsOneRow = ref(false)
/**
 * Whether Mark all as seen sits at the end of the page title's line, rather
 * than with the other actions below it.
 * @type {import('vue').Ref<boolean>}
 */
const markAllSeenBesideTitle = ref(false)
/**
 * Whether Mark all as seen last moved beside the feed tabs rather than the
 * title. It only changes while the button moves to one of them: a Teleport
 * that gets disabled while its target changes keeps the old target, and would
 * return there once enabled again.
 * @type {import('vue').Ref<boolean>}
 */
const markAllSeenBesideTabs = ref(false)
watch([headerFitsOneRow, markAllSeenBesideTitle], ([fitsOneRow, besideTitle]) => {
  if (fitsOneRow || besideTitle) markAllSeenBesideTabs.value = fitsOneRow
}, { flush: 'sync' })
/**
 * Whether the actions share the title's line on wide screens, above the tabs,
 * when the header doesn't fit onto one line. Phones always put them above the
 * tabs, so the feed tabs sit right above the groups and stay the first row that
 * comes back mid-feed: beside the title in landscape, and on a line of their own
 * below it otherwise. That line is there for every feed, at the same height, so
 * switching feeds doesn't move the tabs.
 * @type {import('vue').Ref<boolean>}
 */
const actionsBesideTitle = ref(false)
const narrowHeader = usePhoneLayout('(max-width: 680px)')
/**
 * Whether the view toggle, manage button and filter of the RSS and platform
 * feeds share the title's line, as the refresh status takes the line of the
 * actions on phones. The New feed has no status, so its controls stay there.
 */
const viewControlsBesideTitle = computed(() => narrowHeader.value && (currentTab.value === 'feeds' || currentTab.value === 'platforms'))
/**
 * Whether the tabs take the compact layout of phones below the title, as they
 * would wrap onto a second line at their full size.
 * @type {import('vue').Ref<boolean>}
 */
const compactTabs = ref(false)
// The width of the tabs at their full size, measured while they have it
let fullTabsWidth = 0
// The room for the actions beside the title and tabs
let oneRowActionsRoom = 0
/**
 * The least room that puts the actions beside the tabs, which fits those of
 * every feed at their smallest (`fitHeaderActions`): the icon of Mark all as
 * seen, with a refresh status of 220px or the New feed's controls.
 */
const ONE_ROW_ACTIONS_MIN_WIDTH = 310
/** The RSS and platform feeds have a button and a filter beside their status. */
const ONE_ROW_FILTER_ACTIONS_MIN_WIDTH = 390
const WIDE_HEADER_QUERY = '(width > 680px)'
let headerResizeObserver = null

/**
 * How much inline space the children of a flex container need next to each
 * other, which isn't the same as the container's own width when it stretches or
 * its content wraps.
 * @param {HTMLElement} container
 * @param {(child: Element) => number} [childWidth]
 */
function singleLineWidth(container, childWidth = child => child.getBoundingClientRect().width) {
  const children = Array.from(container.children)
    .filter(child => child.getClientRects().length > 0 && getComputedStyle(child).position !== 'absolute')
  const columnGap = Number.parseFloat(getComputedStyle(container).columnGap) || 0

  return children.reduce((total, child) => total + childWidth(child), 0) +
    columnGap * Math.max(children.length - 1, 0)
}

/**
 * The inline size available to flex children. getBoundingClientRect includes
 * the padding used to extend the tabbed-view separator across the header.
 * @param {HTMLElement} element
 */
function contentBoxWidth(element) {
  const style = getComputedStyle(element)
  return element.getBoundingClientRect().width -
    (Number.parseFloat(style.paddingInlineStart) || 0) -
    (Number.parseFloat(style.paddingInlineEnd) || 0) -
    (Number.parseFloat(style.borderInlineStartWidth) || 0) -
    (Number.parseFloat(style.borderInlineEndWidth) || 0)
}

/**
 * The tabs and actions sit next to the page title while all three fit onto one
 * line. Otherwise the tabs and actions move together below the title. This only
 * depends on the title and tabs, not on the actions of the current feed, so
 * switching feeds doesn't move the tabs. The actions shrink into the room that
 * is left (`fitHeaderActions`). The single row layout doesn't let the title and
 * tabs shrink, so the measurement is stable in both layouts.
 */
function updateHeaderFitsOneRow() {
  const row = headerRowRef.value
  const title = row?.querySelector('.pageTitle')
  const tabs = tabsContainerRef.value?.$el

  if (
    !(row instanceof HTMLElement) ||
    !(title instanceof HTMLElement) ||
    !(tabs instanceof HTMLElement) ||
    row.getClientRects().length === 0
  ) {
    return
  }

  // Phones only show the icon of Mark all as seen, unless its label fits beside the title
  row.dataset.markAllSeenLabel = mobileHeaderLayout.matches ? 'hidden' : 'shown'
  row.dataset.selectMode = 'full'

  if (!compactTabs.value) {
    // At their full size, with icons and labels
    tabs.dataset.labelMode = 'full'
    fullTabsWidth = singleLineWidth(tabs)
  }

  // Fractional widths throughout, as rounding the available space up would let
  // the single row layout overflow
  const rowWidth = contentBoxWidth(row)
  const columnGap = Number.parseFloat(getComputedStyle(row).columnGap) || 0
  oneRowActionsRoom = rowWidth - title.getBoundingClientRect().width - fullTabsWidth - 2 * columnGap

  // Phones keep the tabs below the title, as only some feeds would fit there.
  headerFitsOneRow.value = !mobileHeaderLayout.matches && oneRowActionsRoom >= (
    visibleTabs.value.some(tab => tab === 'feeds' || tab === 'platforms')
      ? ONE_ROW_FILTER_ACTIONS_MIN_WIDTH
      : ONE_ROW_ACTIONS_MIN_WIDTH
  )
  // Below the title, the tabs get a line of their own. The phone layout's tabs
  // are compact already.
  compactTabs.value = window.matchMedia(WIDE_HEADER_QUERY).matches && !headerFitsOneRow.value &&
    fullTabsWidth > rowWidth

  updateActionsBesideTitle(row)
  updateMarkAllSeenBesideTitle(row)
}

/**
 * How wide the actions are at their natural sizes. A select that fills a row
 * of its own counts with its flex basis instead.
 * @param {HTMLElement} actions
 */
function actionsNaturalWidth(actions) {
  const items = Array.from(actions.children)
    .flatMap(child => getComputedStyle(child).display === 'contents' ? Array.from(child.children) : [child])
    .filter(child => child.getClientRects().length > 0 && getComputedStyle(child).position !== 'absolute')
  const columnGap = Number.parseFloat(getComputedStyle(actions).columnGap) || 0

  return items.reduce((total, item) => {
    const style = getComputedStyle(item)
    const basis = Number.parseFloat(style.flexBasis)
    return total + (Number.parseFloat(style.flexGrow) > 0 && Number.isFinite(basis) ? basis : item.getBoundingClientRect().width)
  }, 0) + columnGap * Math.max(items.length - 1, 0)
}

/**
 * The natural width of the actions with Mark all as seen, wherever it is.
 * @param {HTMLElement} row
 * @param {HTMLElement} actions
 */
function actionsWidthWithMarkAllSeen(row, actions) {
  const markAllSeen = row.querySelector('.markAllSeenButton')
  const width = actionsNaturalWidth(actions)
  if (markAllSeen === null || actions.contains(markAllSeen)) return width
  return width + markAllSeen.getBoundingClientRect().width + (Number.parseFloat(getComputedStyle(actions).columnGap) || 0)
}

/**
 * The title and actions keep their natural widths beside each other, so they
 * measure the same in both layouts.
 * @param {HTMLElement} row
 */
function updateActionsBesideTitle(row) {
  const title = row.querySelector('.pageTitle')
  const actions = row.querySelector('.headerActions')

  if (headerFitsOneRow.value || title === null || actions === null) {
    actionsBesideTitle.value = false
    return
  }
  if (mobileHeaderLayout.matches) {
    actionsBesideTitle.value = true
    return
  }

  const columnGap = Number.parseFloat(getComputedStyle(row).columnGap) || 0
  actionsBesideTitle.value = title.getBoundingClientRect().width + columnGap +
    actionsWidthWithMarkAllSeen(row, actions) <= contentBoxWidth(row)
}

/**
 * Mark all as seen moves beside the title when the actions don't fit there
 * together on wide screens, and whenever it fits there on portrait phones, with
 * its label if there is room for it too. The title's content is measured
 * instead of its box, which keeps the measurement the same while it shares the
 * line.
 * @param {HTMLElement} row
 */
function updateMarkAllSeenBesideTitle(row) {
  const title = row.querySelector('.pageTitle')
  const button = row.querySelector('.markAllSeenButton')

  if (headerFitsOneRow.value || (actionsBesideTitle.value && !narrowHeader.value) || title === null || button === null) {
    markAllSeenBesideTitle.value = false
    return
  }

  const titleContent = document.createRange()
  titleContent.selectNodeContents(title)
  // A title that wraps on a line of its own measures its widest line, which
  // would no longer fit once it stops wrapping beside the button
  const titleBoxes = Array.from(titleContent.getClientRects()).filter(box => box.width > 0 && box.height > 0)
  const titleWraps = titleBoxes.some(box => titleBoxes.some(other => other.top >= box.bottom))
  const columnGap = Number.parseFloat(getComputedStyle(row).columnGap) || 0

  let freeWidth = titleWraps ? -1 : contentBoxWidth(row) - titleContent.getBoundingClientRect().width - columnGap
  // The view controls of phones, whose filter can shrink to its icon
  const controls = row.querySelector('.titleControls > .headerControls')
  if (controls !== null) freeWidth -= actionsNaturalWidth(controls) + columnGap

  const fits = () => button.getBoundingClientRect().width <= freeWidth
  markAllSeenBesideTitle.value = fits()
  if (markAllSeenBesideTitle.value && narrowHeader.value) {
    row.dataset.markAllSeenLabel = 'shown'
    if (!fits()) row.dataset.markAllSeenLabel = 'hidden'
  }
}

const newFeedTabsRef = useTemplateRef('newFeedTabsRef')
const subscriptionGroupsRef = useTemplateRef('subscriptionGroupsRef')
/** @type {import('vue').Ref<boolean>} */
const groupsBesideNewFeedTabs = ref(false)

/**
 * The group chips and actions, which the group bar wraps as one row. Its tab
 * list doesn't generate a box of its own.
 * @param {HTMLElement} bar
 */
function groupBarItems(bar) {
  return Array.from(bar.children)
    .flatMap(child => getComputedStyle(child).display === 'contents' ? Array.from(child.children) : [child])
    .filter(child => child.getClientRects().length > 0 && !['absolute', 'fixed'].includes(getComputedStyle(child).position))
}

/**
 * The groups share the row of the New feed's tabs while they fit onto one line
 * beside them, without moving the tabs off the center of the header.
 */
function updateGroupsBesideNewFeedTabs() {
  const header = headerRef.value
  const tabs = newFeedTabsRef.value?.$el
  const bar = subscriptionGroupsRef.value?.$el

  if (
    !(header instanceof HTMLElement) ||
    !(tabs instanceof HTMLElement) ||
    !(bar instanceof HTMLElement)
  ) {
    groupsBesideNewFeedTabs.value = false
    return
  }
  if (header.getClientRects().length === 0) return

  const items = groupBarItems(bar)
  const itemGap = Number.parseFloat(getComputedStyle(bar).columnGap) || 0
  const groupsWidth = items.reduce((total, item) => total + item.getBoundingClientRect().width, 0) +
    itemGap * Math.max(items.length - 1, 0)
  const columnGap = Number.parseFloat(getComputedStyle(header).getPropertyValue('--new-feed-groups-gap')) || 0

  groupsBesideNewFeedTabs.value = groupsWidth + columnGap <= (contentBoxWidth(header) - singleLineWidth(tabs)) / 2
}

/**
 * Tabs keep their icons and labels while both fit, drop the icons before
 * shortening the labels, and show only the icons once the labels don't fit
 * either. Each layout is tried in turn before the page paints. A label also
 * needs room for its bold hover style, which its hidden copy reserves.
 * @param {HTMLElement} tabs
 */
function fitTabLabels(tabs) {
  const labelsTruncated = () => Array.from(tabs.querySelectorAll('.tabLabel'))
    .some(label => label.getClientRects().length > 0 && label.scrollWidth > label.clientWidth)

  for (const mode of ['full', 'labels', 'icons']) {
    tabs.dataset.labelMode = mode
    if (mode === 'icons' || !labelsTruncated()) return
  }
}

// The height of the title's line, which three lines of the refresh status fit
const PHONE_HEADER_LINE_SIZE = 48

/**
 * Shortens the actions where they would move the tabs, which stay in place when
 * switching between feeds. On phones, the refresh status shows only the date of
 * the next refresh once its whole text would make the header taller. Beside the
 * tabs, Mark all as seen loses its label first, then the filter its name or the
 * sort control its label, and then the status shortens.
 */
function fitHeaderActions() {
  const row = headerRowRef.value
  const actions = row?.querySelector('.headerActions')
  if (!(row instanceof HTMLElement) || !(actions instanceof HTMLElement)) return

  actions.dataset.statusMode = 'full'
  if (mobileHeaderLayout.matches) {
    if (actions.getBoundingClientRect().height > PHONE_HEADER_LINE_SIZE) actions.dataset.statusMode = 'date'
    return
  }
  if (!headerFitsOneRow.value) return

  row.dataset.markAllSeenLabel = 'shown'
  row.dataset.selectMode = 'full'
  const tooWide = () => actionsWidthWithMarkAllSeen(row, actions) > oneRowActionsRoom
  if (tooWide()) row.dataset.markAllSeenLabel = 'hidden'
  if (tooWide()) row.dataset.selectMode = 'compact'
  if (tooWide()) actions.dataset.statusMode = 'date'
}

/**
 * The header's items that move as a whole when its layout changes. Items that
 * only lay out their children, such as the refresh widget on phones, are
 * replaced by those children.
 */
const HEADER_LAYOUT_ITEMS = [
  '.pageTitle',
  '.tabsRow > .tabs',
  '.markAllSeenButton',
  '.headerControls > *',
  '.headerActions > :not(.headerControls)',
  ':scope > .newFeedTabs',
  ':scope > .subscriptionGroups'
].join(', ')
const HEADER_LAYOUT_DURATION = 200
// Changing rows moves along both rows in turn, which takes longer
const HEADER_ROW_CHANGE_DURATION = 300

/**
 * The layout positions of the header's items, relative to the header, and of
 * the panel below it, from the last layout of the header.
 * @type {{ width: number, view: string, positions: Map<Element, { x: number, y: number }> } | null}
 */
let headerLayoutSnapshot = null
/** @type {Map<Element, Animation>} */
const headerLayoutAnimations = new Map()

/** @param {HTMLElement} header */
function headerLayoutItems(header) {
  const items = new Set()
  for (const element of header.querySelectorAll(HEADER_LAYOUT_ITEMS)) {
    for (const item of getComputedStyle(element).display === 'contents' ? element.children : [element]) {
      if (item.getClientRects().length > 0) items.add(item)
    }
  }
  // Moving an item moves what it contains along with it
  return Array.from(items).filter(item => !Array.from(items).some(other => other !== item && other.contains(item)))
}

/**
 * The offset that a layout animation currently adds to an element.
 * @param {Element} element
 */
function headerLayoutOffset(element) {
  if (!headerLayoutAnimations.has(element)) return { x: 0, y: 0 }
  const [x = 0, y = 0] = getComputedStyle(element).translate.split(' ').map(value => Number.parseFloat(value) || 0)
  return { x, y }
}

/** @param {Element} element */
function cancelHeaderLayoutAnimation(element) {
  headerLayoutAnimations.get(element)?.cancel()
  headerLayoutAnimations.delete(element)
}

/** @param {number} progress */
function easeOutCubic(progress) {
  return 1 - (1 - Math.min(Math.max(progress, 0), 1)) ** 3
}

/**
 * Keyframes that move an element from an offset back into place. One that
 * changes rows moves across on the lower row, so that it doesn't pass over the
 * title and the other items of the upper row: across and then up, or down and
 * then across.
 * @param {number} x
 * @param {number} y
 * @returns {Keyframe[]}
 */
function headerLayoutMoveKeyframes(x, y) {
  if (Math.abs(x) < 1 || Math.abs(y) < 1) {
    return [
      { translate: `${x}px ${y}px`, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
      { translate: '0 0' }
    ]
  }

  const steps = 16
  return Array.from({ length: steps + 1 }, (_, step) => {
    const progress = step / steps
    const first = easeOutCubic(progress / 0.65)
    const second = easeOutCubic((progress - 0.35) / 0.65)
    const [xProgress, yProgress] = y > 0 ? [first, second] : [second, first]
    return { translate: `${x * (1 - xProgress)}px ${y * (1 - yProgress)}px` }
  })
}

/**
 * @param {Element} element
 * @param {Keyframe[]} keyframes
 * @param {number} [duration]
 */
function startHeaderLayoutAnimation(element, keyframes, duration = HEADER_LAYOUT_DURATION) {
  cancelHeaderLayoutAnimation(element)
  const animation = applyAnimationSpeed(element.animate(keyframes, { duration }))
  headerLayoutAnimations.set(element, animation)
  animation.finished.then(() => {
    if (headerLayoutAnimations.get(element) === animation) headerLayoutAnimations.delete(element)
  }, () => {})
}

/** What the page shows, which changes the header right away when switched */
const headerLayoutView = computed(() => [currentTab.value, currentTabView.value, currentNewFeedTab.value, currentPlatformFeedTab.value].join('/'))
// A switch that keeps the header's size doesn't lay it out again
watch(headerLayoutView, () => {
  for (const element of Array.from(headerLayoutAnimations.keys())) {
    cancelHeaderLayoutAnimation(element)
  }
})

/**
 * Slides the header's items, and the panel below while the page is at its top,
 * from where they were to where a change of the header's content, such as Mark
 * all as seen leaving, moves them, and fades in new ones. Switching tabs, sub-tabs
 * or views changes the header right away along with the panel, as does resizing
 * the window or changing the UI scale.
 */
function animateHeaderLayout() {
  const header = headerRef.value
  if (!(header instanceof HTMLElement) || header.getClientRects().length === 0) {
    headerLayoutSnapshot = null
    return
  }

  const headerRect = header.getBoundingClientRect()
  const width = contentBoxWidth(header)
  const view = headerLayoutView.value
  const previous = headerLayoutSnapshot !== null && headerLayoutSnapshot.view === view &&
    Math.abs(headerLayoutSnapshot.width - width) < 0.5 && !isReducedMotionEnabled()
    ? headerLayoutSnapshot.positions
    : null
  const panel = header.parentElement?.querySelector(':scope > [role="tabpanel"]')
  /** @type {Map<Element, { x: number, y: number }>} */
  const positions = new Map()

  for (const item of headerLayoutItems(header)) {
    const rect = item.getBoundingClientRect()
    const offset = headerLayoutOffset(item)
    positions.set(item, { x: rect.left - offset.x - headerRect.left, y: rect.top - offset.y - headerRect.top })
  }
  // The panel's own position, as the header stays at the top while scrolling
  if (panel instanceof HTMLElement) {
    positions.set(panel, { x: 0, y: panel.offsetTop })
  }

  for (const element of headerLayoutAnimations.keys()) {
    if (previous === null || !positions.has(element)) cancelHeaderLayoutAnimation(element)
  }

  if (previous !== null) {
    for (const [element, position] of positions) {
      const before = previous.get(element)
      if (before === undefined) {
        // The panel's content changes with it, which it animates itself
        if (element !== panel) startHeaderLayoutAnimation(element, [{ opacity: 0, easing: 'ease-out' }, { opacity: 1 }])
        continue
      }
      // Scrolling keeps the panel's content in place while the header changes size
      if (element === panel && window.scrollY > 0) {
        cancelHeaderLayoutAnimation(element)
        continue
      }

      const offset = headerLayoutOffset(element)
      const x = before.x + offset.x - position.x
      const y = before.y + offset.y - position.y
      if (Math.abs(before.x - position.x) >= 0.5 || Math.abs(before.y - position.y) >= 0.5) {
        startHeaderLayoutAnimation(element, headerLayoutMoveKeyframes(x, y),
          Math.abs(y) < 1 || Math.abs(x) < 1 ? HEADER_LAYOUT_DURATION : HEADER_ROW_CHANGE_DURATION)
      }
    }
  }

  headerLayoutSnapshot = { width, view, positions }
}

// The space kept above the tabs while the rows above them are collapsed
const HEADER_COLLAPSED_PADDING = 8

/**
 * Mid-feed, only the tabs and the rows below them come back on phones. The
 * offset is read from the layout, which ignores the header's transforms.
 */
function updateHeaderCollapse() {
  const header = headerRef.value
  const tabsRow = tabsRowRef.value
  if (!(header instanceof HTMLElement) || !(tabsRow instanceof HTMLElement) || !isRendered(header)) return

  let offset = 0
  for (let element = tabsRow; element !== null && element !== header; element = element.offsetParent) {
    offset += element.offsetTop
  }
  headerCollapse = !mobileHeaderLayout.matches
    ? 0
    : Math.max(0, offset - HEADER_COLLAPSED_PADDING)
  header.style.setProperty('--subscriptions-header-collapse', `${headerCollapse}px`)
}

function updateHeaderLayout() {
  updateHeaderFitsOneRow()
  fitHeaderActions()
  updateGroupsBesideNewFeedTabs()
  for (const tabs of headerRef.value?.querySelectorAll('.tabs, .newFeedTabs') ?? []) {
    fitTabLabels(tabs)
  }
  updateHeaderCollapse()
}

// Labels can change without resizing tabs whose labels are shortened
watch(() => [...pageTabs.value, ...visibleNewFeedTabs.value, ...platformFeedTabs.value].map(tab => tab.label).join('\n'), () => {
  nextTick(updateHeaderLayout)
})

// A shortened status keeps the row's size when its text changes, which would
// leave it shortened once the whole text fits again
watch(() => [currentTabPanel.value?.lastRefreshTimestamp, currentTabPanel.value?.nextAutoRefreshTimestamp], () => {
  nextTick(fitHeaderActions)
})

function observeHeaderRow() {
  const row = headerRowRef.value

  if (headerResizeObserver === null || !(row instanceof HTMLElement)) {
    return
  }

  // Everything the measurement reads is observed, not just the row: text inside
  // the children (the refresh timestamps above all) changes their widths without
  // resizing the row, and the tabs row keeps its full width while it has a line
  // of its own, so its children have to be watched instead of it
  headerResizeObserver.disconnect()
  headerResizeObserver.observe(row)

  for (const child of row.children) {
    headerResizeObserver.observe(child)
  }

  for (const child of feedTabsControlsRowRef.value?.children ?? []) {
    headerResizeObserver.observe(child)
  }

  for (const child of tabsRowRef.value?.children ?? []) {
    headerResizeObserver.observe(child)
  }

  for (const child of tabsContainerRef.value?.$el?.children ?? []) {
    headerResizeObserver.observe(child)
  }

  // Its label, like the title, changes with the locale without resizing the row
  const markAllSeenButton = row.querySelector('.markAllSeenButton')
  if (markAllSeenButton instanceof HTMLElement) {
    headerResizeObserver.observe(markAllSeenButton)
  }

  // The header for the space beside the New feed's tabs
  if (headerRef.value instanceof HTMLElement) {
    headerResizeObserver.observe(headerRef.value)
  }

  for (const child of newFeedTabsRef.value?.$el?.children ?? []) {
    headerResizeObserver.observe(child)
  }

  // Every candidate for groupBarItems, as filtering them would lay out the page
  const groupBar = subscriptionGroupsRef.value?.$el
  if (groupBar instanceof HTMLElement) {
    for (const child of groupBar.children) {
      headerResizeObserver.observe(child)
      for (const item of child.children) {
        headerResizeObserver.observe(item)
      }
    }
  }
}

// Which elements exist changes with the panel (the refresh widget is only
// rendered once it is mounted), with the Mark all as seen button, the New feed's
// view and the groups
watch([
  currentTabPanel,
  currentTabHasNewContent,
  headerFitsOneRow,
  markAllSeenBesideTitle,
  actionsBesideTitle,
  viewControlsBesideTitle,
  newFeedView,
  visibleNewFeedTabs,
  currentNewFeedRssTab,
  currentPlatformsView,
  () => store.getters.getSubscriptionGroupList
], () => {
  // The actions move between rows as the same elements
  const focused = headerRowRef.value?.contains(document.activeElement) ? document.activeElement : null
  nextTick(() => {
    // Observing the elements again measures them once the page is laid out.
    observeHeaderRow()
    if (headerResizeObserver === null) updateHeaderLayout()
    // Moving the buttons between rows must preserve keyboard focus.
    if (focused instanceof HTMLElement && focused.isConnected && document.activeElement !== focused) {
      focused.focus({ preventScroll: true })
    }
  })
})

const tabsContainerRef = useTemplateRef('tabsContainerRef')

// Other tabs need measuring at their full size again
watch(visibleTabs, () => {
  compactTabs.value = false
  nextTick(() => {
    if (headerResizeObserver === null) updateHeaderLayout()
    else observeHeaderRow()
  })
})

onMounted(() => {
  // The observer's first report measures the header once the page is laid
  // out. Measuring now would lay out the page while it mounts.
  if (typeof ResizeObserver === 'function') {
    headerResizeObserver = new ResizeObserver(entries => {
      // Hiding the page, such as behind Watch or in a background tab, reports
      // every element at 0×0. Fitting the header to that would only undo its
      // layout until it shows again, which reports its real size.
      if (entries.every(({ contentRect }) => contentRect.width === 0 && contentRect.height === 0) &&
        !(headerRef.value && isRendered(headerRef.value))) return
      updateHeaderLayout()
      // Once the header takes its new layout
      nextTick(animateHeaderLayout)
    })
    observeHeaderRow()
  } else {
    nextTick(updateHeaderLayout)
  }
})

onBeforeUnmount(() => {
  headerResizeObserver?.disconnect()
})
</script>

<style scoped src="../../components/FtSelect/headerSelect.css" />
<style scoped src="./Subscriptions.css" />
