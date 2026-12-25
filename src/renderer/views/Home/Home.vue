<template>
  <div
    ref="homePage"
    class="homePage"
    :aria-busy="!activityReady"
  >
    <FtCard class="homeIntro">
      <div class="homeHeading">
        <h1 class="pageTitle">
          <FtIcon
            :icon="['fas', 'house']"
            class="headingIcon"
          />
          {{ t('Home Page.Home') }}
        </h1>
        <div
          ref="headingActionRow"
          class="headingActionRow"
        >
          <FtButtonGroup
            ref="headingActions"
            class="headingActions"
            role="none"
          >
            <FtButton
              :title="customizeLabel"
              :icon="customizing ? ['fas', 'check'] : ['fas', 'sliders']"
              :background-color="customizing ? 'var(--primary-color)' : 'var(--secondary-card-bg-color)'"
              :text-color="customizing ? 'var(--text-with-main-color)' : 'var(--primary-text-color)'"
              @click="customizing = !customizing"
            >
              <template #label>
                <span class="buttonLabel">{{ customizeLabel }}</span>
              </template>
            </FtButton>
          </FtButtonGroup>
        </div>
      </div>

      <section
        v-if="customizing"
        class="sectionCustomizer"
        :aria-label="t('Home Page.Customize')"
      >
        <p>{{ t('Home Page.Customize description') }}</p>
        <ol class="customizerList">
          <li
            v-for="(section, index) in configurableSections"
            :key="section.id"
            class="customizerItem"
            :data-home-section-id="section.id"
            :class="{ dragging: draggedSectionId === section.id }"
            :style="sectionRowStyle(section.id)"
          >
            <span
              class="dragHandle"
              aria-hidden="true"
              @dragstart.prevent
              @pointerdown="startSectionDrag($event, section.id)"
              @pointermove="moveSectionDrag"
              @pointerup="endSectionDrag"
              @pointercancel="cancelSectionDrag"
              @lostpointercapture="cancelSectionDrag"
            >
              <FtIcon :icon="['fas', 'grip']" />
            </span>
            <FtToggleSwitch
              :label="sectionLabel(section.id)"
              :default-value="section.visible"
              compact
              @change="setSectionVisibility(section.id, $event)"
            />
            <div class="reorderButtons">
              <FtIconButton
                :title="t('Home Page.Move section up', { section: sectionLabel(section.id) })"
                :icon="['fas', 'arrow-up']"
                :disabled="index === 0"
                theme="base-no-default"
                @click="moveSection(section.id, -1)"
              />
              <FtIconButton
                :title="t('Home Page.Move section down', { section: sectionLabel(section.id) })"
                :icon="['fas', 'arrow-down']"
                :disabled="index === configurableSections.length - 1"
                theme="base-no-default"
                @click="moveSection(section.id, 1)"
              />
            </div>
          </li>
        </ol>
        <p
          class="reorderStatus"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {{ reorderStatus }}
        </p>
      </section>

      <FtTabs
        v-if="homeTabs.length > 1"
        class="homeTabs"
        stack-labels
        :aria-label="t('Home Page.Home')"
      >
        <button
          v-for="tab in homeTabs"
          :id="`${homeTabsId}-${tab.id}`"
          :key="tab.id"
          type="button"
          class="homeTab"
          role="tab"
          :data-home-tab="tab.id"
          :aria-selected="activeTab === tab.id"
          :aria-controls="`${homeTabsId}-panel`"
          :tabindex="activeTab === tab.id ? 0 : -1"
          @click="selectTab(tab.id)"
          @keydown.left.right.home.end="focusAdjacentTab($event, tab.id)"
        >
          <FtIcon
            :icon="tab.icon"
            aria-hidden="true"
          />
          <span class="materialTabLabel">{{ tab.label }}</span>
        </button>
      </FtTabs>
    </FtCard>

    <FtStatusMessage
      v-if="activeTab === 'overview' && (allSectionsHidden || (activityReady && !hasVisibleActivity))"
      card
      class="emptyState"
      tone="neutral"
      :icon="['fas', 'clapperboard']"
      :message="allSectionsHidden ? t('Home Page.All sections hidden') : t('Home Page.Nothing here yet')"
      :description="allSectionsHidden ? t('Home Page.All sections hidden description') : t('Home Page.Empty description')"
    >
      <!-- A remote can't reach the header's search, nor easily the settings. -->
      <template v-if="tvLayout && !allSectionsHidden">
        <FtButton
          v-if="!store.getters.getHideSearchBar"
          :label="t('Search Bar.Search')"
          :icon="['fas', 'magnifying-glass']"
          @click="openSearch"
        />
        <FtButton
          :label="t('Settings.Data Settings.Import Subscriptions')"
          :icon="['fas', 'import']"
          background-color="var(--secondary-card-bg-color)"
          text-color="var(--primary-text-color)"
          @click="openSubscriptionImport"
        />
      </template>
    </FtStatusMessage>

    <div
      class="homePanel"
      v-bind="homeTabs.length > 1 ? { id: `${homeTabsId}-panel`, role: 'tabpanel', 'aria-labelledby': `${homeTabsId}-${activeTab}` } : {}"
    >
      <template
        v-for="section in panelSections"
        :key="section.id"
      >
        <FtCard
          v-if="section.id === 'continueWatching'"
          class="homeSection"
          data-home-section="continueWatching"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['fas', 'clock-rotate-left']"
            to="/history"
          />
          <HomeShelf
            :items="continueWatching"
            :label="sectionLabel(section.id)"
          >
            <template #default="{ items }">
              <ul class="mediaGrid">
                <li
                  v-for="video in items"
                  :key="video.videoId"
                >
                  <RouterLink
                    :to="continueWatchingRoute(video)"
                    :data-tab-title="video.title"
                    @click.capture="activateExistingContinueWatchingTab($event, video)"
                  >
                    <span
                      class="mediaThumbnail"
                      @pointerenter="hoverPlayback.start($event, video)"
                      @pointerleave="hoverPlayback.stop"
                    >
                      <FtRetryImage
                        :src="videoThumbnail(video)"
                        sizes="144px"
                        :class="{ blur: blurThumbnails }"
                        width="160"
                        height="90"
                        loading="lazy"
                      />
                      <HomeMediaDuration :video="video" />
                      <span
                        class="watchProgress"
                        :style="{ inlineSize: watchProgressPercent(video) }"
                        aria-hidden="true"
                      />
                    </span>
                    <span class="mediaDetails">
                      <strong
                        dir="auto"
                        :title="video.title"
                      >{{ video.title }}</strong>
                      <span dir="auto">{{ video.author }}</span>
                    </span>
                  </RouterLink>
                </li>
              </ul>
            </template>
          </HomeShelf>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'recommendations'"
          class="homeSection"
          data-home-section="recommendations"
          :aria-busy="recommendationsLoading"
        >
          <div class="sectionHeading">
            <div class="recommendationHeading">
              <HomeSectionHeading
                :title="sectionLabel(section.id)"
                :icon="['fas', 'thumbs-up']"
              />
              <FtTooltip
                v-if="recommendationsEnabled"
                class="recommendationInfo"
                :tooltip="recommendationDescription"
              />
            </div>
            <div
              v-if="recommendationsEnabled"
              class="recommendationHeaderActions"
            >
              <RouterLink
                v-if="!section.full && homeTabs.some(tab => tab.id === 'recommendations')"
                class="viewAllLink"
                :to="tabRoute('recommendations')"
                replace
              >
                <FtIcon :icon="['fas', 'arrow-right']" />
                {{ t('Home Page.View all') }}
              </RouterLink>
              <FtIconButton
                v-if="recommendationsHaveHistory"
                :title="t('KeyboardShortcutPrompt.Refresh')"
                :icon="['fas', 'arrows-rotate']"
                :disabled="recommendationsLoading"
                theme="base-no-default"
                @click="refreshRecommendations"
              />
              <HomeRecommendationOptions
                :exploration="recommendationExploration"
                :hide-saved="recommendationHideSaved"
                :hide-music="recommendationHideMusic"
                :hide-subscribed="recommendationHideSubscribed"
                :full="sectionShownInFull('recommendations')"
                :full-locked="onlySection"
                @update:full="setSectionShownInFull('recommendations', $event)"
                @update:exploration="setRecommendationExploration"
                @update:hide-saved="setRecommendationHideSaved"
                @update:hide-music="setRecommendationHideMusic"
                @update:hide-subscribed="setRecommendationHideSubscribed"
                @reset="resetRecommendations"
                @disable="setRecommendationsEnabled(false)"
              />
            </div>
          </div>
          <div
            v-if="!recommendationsEnabled"
            class="recommendationIntroduction"
          >
            <p>{{ t('Home Page.Recommendations description') }}</p>
            <p class="recommendationIntroductionPrivacy">
              {{ t('Home Page.Related discovery privacy') }}
            </p>
            <div class="recommendationIntroductionActions">
              <FtButton
                :label="t('Home Page.Enable recommendations')"
                :icon="['fas', 'power-off']"
                @click="setRecommendationsEnabled(true)"
              />
              <FtButton
                :label="t('Home Page.Keep disabled and hide this section')"
                :icon="['fas', 'eye-slash']"
                variant="text"
                @click="setSectionVisibility('recommendations', false)"
              />
            </div>
          </div>
          <template v-if="recommendationsEnabled">
            <FtStatusMessage
              v-if="!recommendationsHaveHistory"
              role="status"
              tone="neutral"
              :icon="['fas', 'clock-rotate-left']"
              :message="t('Home Page.Recommendations need history')"
            />
            <FtLoader v-else-if="recommendationsLoading && recommendations.length === 0" />
            <FtStatusMessage
              v-else-if="recommendations.length === 0 && recommendationsError"
              role="status"
              :message="t('Home Page.Recommendations unavailable')"
            >
              <FtButton
                :label="t('User Playlists.SinglePlaylistView.Retry')"
                :icon="['fas', 'arrows-rotate']"
                variant="filled"
                theme="primary"
                :disabled="recommendationsLoading"
                @click="refreshRecommendations"
              />
            </FtStatusMessage>
            <FtStatusMessage
              v-else-if="recommendations.length === 0"
              role="status"
              tone="neutral"
              :icon="['fas', 'circle-play']"
              :message="t('Home Page.No recommendations')"
            />
            <FtAutoGrid
              v-else-if="section.full"
              :key="recommendationFeedVersion"
              class="recommendationFeed"
              :grid="recommendationListType !== 'list'"
              :item-count="recommendations.length"
            >
              <HomeRecommendationEntry
                v-for="video in mountedRecommendations"
                :key="video.videoId"
                :data="video"
                :layout="recommendationListType"
                impressions
                class="recommendationEntry"
                @impression="recordRecommendationImpression(video, true, $event)"
              >
                <HomeRecommendationCard
                  :data="video"
                  :feedback="recommendationFeedback"
                />
              </HomeRecommendationEntry>
            </FtAutoGrid>
            <HomeShelf
              v-else
              :key="recommendationFeedVersion"
              :items="recommendations"
              :label="sectionLabel(section.id)"
            >
              <template #default="{ items }">
                <ul class="mediaGrid recommendationFeed">
                  <li
                    v-for="video in items"
                    :key="video.videoId"
                  >
                    <HomeRecommendationEntry
                      :data="video"
                      layout="grid"
                      impressions
                      class="recommendationEntry"
                      @impression="recordRecommendationImpression(video, true, $event)"
                    >
                      <RouterLink
                        :to="`/watch/${video.videoId}`"
                        :data-tab-title="video.title"
                        @click="recordRecommendationClick(video, $event)"
                        @auxclick="recordRecommendationClick(video, $event)"
                      >
                        <span
                          class="mediaThumbnail"
                          @pointerenter="hoverPlayback.start($event, video)"
                          @pointerleave="hoverPlayback.stop"
                        >
                          <FtRetryImage
                            :src="videoThumbnail(video)"
                            sizes="144px"
                            :class="{ blur: blurThumbnails }"
                            width="160"
                            height="90"
                            loading="lazy"
                          />
                          <HomeMediaDuration :video="video" />
                        </span>
                        <span class="mediaDetails">
                          <strong
                            dir="auto"
                            :title="video.title"
                          >{{ video.title }}</strong>
                          <span dir="auto">{{ video.author }}</span>
                        </span>
                      </RouterLink>
                    </HomeRecommendationEntry>
                  </li>
                </ul>
              </template>
            </HomeShelf>
            <div
              v-if="!section.full && recommendations.length > 0 && homeTabs.some(tab => tab.id === 'recommendations')"
              class="viewAllFooter"
            >
              <RouterLink
                class="viewAllLink"
                :to="tabRoute('recommendations')"
                replace
              >
                <FtIcon :icon="['fas', 'arrow-right']" />
                {{ t('Home Page.View all') }}
              </RouterLink>
            </div>
            <!-- After a failed or empty load, the button tries again -->
            <FtAutoLoadNextPageWrapper
              v-if="section.full && recommendations.length > 0"
              :key="recommendationAutoLoadRevision"
              :loading="recommendationsLoading"
              :paused="!recommendationsHaveSeeds || recommendationsPaused || autoLoadSectionId !== section.id"
              @load-next-page="loadMoreRecommendations"
            >
              <FtButton
                class="recommendationLoadMore"
                :label="t('Subscriptions.Load More Videos')"
                :icon="['fas', 'angle-down']"
                :disabled="!recommendationsHaveSeeds"
                @click="loadMoreRecommendations"
              />
            </FtAutoLoadNextPageWrapper>
            <FtLoader
              v-else-if="recommendationsLoading && recommendations.length > 0"
              :label="t('Global.Loading More')"
              compact
              :tab-loading-indicator="false"
            />
          </template>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'youtubeRecommendations'"
          class="homeSection"
          data-home-section="youtubeRecommendations"
        >
          <div class="sectionHeading">
            <HomeSectionHeading
              :title="sectionLabel(section.id)"
              :icon="['fab', 'youtube']"
            />
            <div class="recommendationHeaderActions">
              <RouterLink
                v-if="!section.full"
                class="viewAllLink"
                :to="tabRoute('youtubeRecommendations')"
                replace
              >
                <FtIcon :icon="['fas', 'arrow-right']" />
                {{ t('Home Page.View all') }}
              </RouterLink>
              <HomeYouTubeRecommendationOptions
                :full="sectionShownInFull('youtubeRecommendations')"
                :full-locked="onlySection"
                @update:full="setSectionShownInFull('youtubeRecommendations', $event)"
              />
            </div>
          </div>
          <HomeYouTubeRecommendations
            :feed="youtubeRecommendationFeed"
            :preview="!section.full"
            :auto-load="autoLoadSectionId === section.id"
          >
            <template #preview="{ videos }">
              <HomeShelf
                :items="videos"
                :label="sectionLabel(section.id)"
              >
                <template #default="{ items }">
                  <ul class="mediaGrid">
                    <li
                      v-for="video in items"
                      :key="video.videoId"
                      class="youtubeRecommendationEntry"
                    >
                      <FtBlockedItem
                        :blocked="youtubeRecommendationFeed.isBlurred(video)"
                        :reveal-key="video.videoId"
                      >
                        <RouterLink
                          :to="`/watch/${video.videoId}`"
                          :data-tab-title="video.title"
                        >
                          <span
                            class="mediaThumbnail"
                            @pointerenter="hoverPlayback.start($event, video)"
                            @pointerleave="hoverPlayback.stop"
                          >
                            <FtRetryImage
                              :src="videoThumbnail(video)"
                              sizes="144px"
                              :class="{ blur: blurThumbnails }"
                              width="160"
                              height="90"
                              loading="lazy"
                            />
                            <HomeMediaDuration :video="video" />
                          </span>
                          <span class="mediaDetails">
                            <strong
                              dir="auto"
                              :title="video.title"
                            >{{ video.title }}</strong>
                            <span dir="auto">{{ video.author }}</span>
                          </span>
                        </RouterLink>
                      </FtBlockedItem>
                    </li>
                  </ul>
                </template>
              </HomeShelf>
            </template>
          </HomeYouTubeRecommendations>
          <div
            v-if="!section.full && youtubeRecommendationFeed.videos.length > 0"
            class="viewAllFooter"
          >
            <RouterLink
              class="viewAllLink"
              :to="tabRoute('youtubeRecommendations')"
              replace
            >
              <FtIcon :icon="['fas', 'arrow-right']" />
              {{ t('Home Page.View all') }}
            </RouterLink>
          </div>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'newSinceLastVisit'"
          class="homeSection"
          data-home-section="newSinceLastVisit"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['fas', 'fire']"
            :to="newSubscriptionFeedRoute"
          />
          <HomeShelf
            :items="newSubscriptionEntries"
            :label="sectionLabel(section.id)"
          >
            <template #default="{ items }">
              <ul class="mediaGrid newSubscriptionGrid">
                <li
                  v-for="item in items"
                  :key="item.entry.videoId ?? item.entry.postId"
                >
                  <FtBlockedItem
                    :blocked="isBlurredByBlockLists(item.entry, { useChannelsHidden: false, useVideosHidden: true })"
                    :reveal-key="item.entry.videoId ?? item.entry.postId"
                  >
                    <RouterLink
                      :to="newSubscriptionEntryRoute(item)"
                      :data-tab-title="newSubscriptionEntryTabTitle(item.entry)"
                    >
                      <span
                        class="mediaThumbnail"
                        @pointerenter="hoverPlayback.start($event, item.entry, { isShort: item.category === 'shorts' })"
                        @pointerleave="hoverPlayback.stop"
                      >
                        <FtRetryImage
                          v-if="item.entry.videoId"
                          :src="videoThumbnail(item.entry)"
                          sizes="144px"
                          :class="{ blur: blurThumbnails }"
                          width="160"
                          height="90"
                          loading="lazy"
                        />
                        <span
                          v-else
                          class="newPostVisual"
                          aria-hidden="true"
                        >
                          <FtIcon :icon="['fas', 'message']" />
                        </span>
                        <HomeMediaDuration
                          v-if="item.entry.videoId"
                          :video="item.entry"
                        />
                        <span class="newContentType">
                          <FtIcon
                            :icon="newSubscriptionCategoryIcon(item.category)"
                            aria-hidden="true"
                          />
                          {{ newSubscriptionCategoryLabel(item.category) }}
                        </span>
                      </span>
                      <span class="mediaDetails">
                        <strong
                          dir="auto"
                          :title="newSubscriptionEntryTitle(item.entry)"
                        >{{ newSubscriptionEntryTitle(item.entry) }}</strong>
                        <span dir="auto">{{ item.entry.author }}</span>
                      </span>
                    </RouterLink>
                  </FtBlockedItem>
                </li>
              </ul>
            </template>
          </HomeShelf>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'watchQueue'"
          class="homeSection"
          data-home-section="watchQueue"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['fas', 'bars-progress']"
          />
          <HomeShelf
            :items="watchQueue"
            :label="sectionLabel(section.id)"
          >
            <template #default="{ items }">
              <ul class="mediaGrid">
                <li
                  v-for="video in items"
                  :key="video.queueItemId"
                >
                  <RouterLink
                    :to="video.route ?? `/watch/${video.videoId}`"
                    :data-tab-title="video.title"
                    @click="playQueuedVideo(video, $event)"
                  >
                    <span
                      class="mediaThumbnail"
                      @pointerenter="hoverPlayback.start($event, video)"
                      @pointerleave="hoverPlayback.stop"
                    >
                      <FtRetryImage
                        :src="videoThumbnail(video)"
                        sizes="144px"
                        :class="{ blur: blurThumbnails }"
                        width="160"
                        height="90"
                        loading="lazy"
                      />
                      <HomeMediaDuration :video="queueItemListData(video)" />
                    </span>
                    <span class="mediaDetails">
                      <strong
                        dir="auto"
                        :title="video.title"
                      >{{ video.title }}</strong>
                      <span dir="auto">{{ video.author }}</span>
                    </span>
                  </RouterLink>
                </li>
              </ul>
            </template>
          </HomeShelf>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'playlists'"
          class="homeSection"
          data-home-section="playlists"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['far', 'bookmark']"
            to="/userplaylists"
          />
          <HomeShelf
            :items="recentPlaylists"
            :label="sectionLabel(section.id)"
          >
            <template #default="{ items }">
              <ul class="mediaGrid">
                <li
                  v-for="playlist in items"
                  :key="playlist._id"
                >
                  <RouterLink
                    :to="{ path: `/playlist/${playlist._id}`, query: { playlistType: 'user' } }"
                    :data-tab-title="playlist.playlistName"
                  >
                    <span class="mediaThumbnail playlistThumbnail">
                      <FtRetryImage
                        :src="playlistThumbnail(playlist)"
                        sizes="144px"
                        :class="{ blur: blurThumbnails }"
                        width="160"
                        height="90"
                        loading="lazy"
                      />
                      <span class="playlistCount">
                        {{ playlist.videos.length }}
                        <FtIcon :icon="['fas', 'list']" />
                      </span>
                    </span>
                    <span class="mediaDetails">
                      <strong
                        dir="auto"
                        :title="playlist.playlistName"
                      >{{ playlist.playlistName }}</strong>
                      <span>{{ t('Global.Counts.Video Count', { count: playlist.videos.length }, playlist.videos.length) }}</span>
                    </span>
                  </RouterLink>
                </li>
              </ul>
            </template>
          </HomeShelf>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'recentDownloads'"
          class="homeSection"
          data-home-section="recentDownloads"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['fas', 'download']"
            view-all-button
            @view-all="openDownloads"
          />
          <HomeShelf
            :items="recentDownloadEntries"
            :label="sectionLabel(section.id)"
            :item-min-width="320"
            :item-gap="10"
          >
            <template #default="{ items }">
              <ul class="activityList">
                <li
                  v-for="{ download, route } in items"
                  :key="download.id"
                  class="recentDownloadItem"
                >
                  <component
                    :is="route ? RouterLink : 'button'"
                    class="activityLink"
                    v-bind="route ? { to: route, 'data-tab-title': download.title } : { type: 'button', onClick: openDownloads }"
                  >
                    <span class="activityIcon">
                      <FtIcon :icon="['fas', 'download']" />
                    </span>
                    <span class="activityDetails">
                      <strong dir="auto">{{ download.title }}</strong>
                      <span>{{ downloadStatus(download) }}</span>
                    </span>
                  </component>
                </li>
              </ul>
            </template>
          </HomeShelf>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'reminders'"
          class="homeSection"
          data-home-section="reminders"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['fas', 'clock']"
          />
          <HomeShelf
            :items="reminders"
            :label="sectionLabel(section.id)"
            :item-min-width="320"
            :item-gap="10"
          >
            <template #default="{ items }">
              <ul class="activityList">
                <li
                  v-for="reminder in items"
                  :key="reminder.videoId"
                >
                  <span class="activityIcon">
                    <FtIcon :icon="['fas', 'clock']" />
                  </span>
                  <RouterLink
                    class="activityDetails reminderLink"
                    :to="`/watch/${reminder.videoId}`"
                  >
                    <strong dir="auto">{{ reminder.notificationBody }}</strong>
                    <span>{{ formatReminderTime(reminder.startTimestamp) }}</span>
                  </RouterLink>
                </li>
              </ul>
            </template>
          </HomeShelf>
        </FtCard>

        <FtCard
          v-else-if="section.id === 'watchStats'"
          class="homeSection"
          data-home-section="watchStats"
        >
          <HomeSectionHeading
            :title="sectionLabel(section.id)"
            :icon="['fas', 'chart-line']"
            to="/stats"
          />
          <div
            class="statsSummary"
            :aria-label="t('Stats.Watch time summary')"
          >
            <div>
              <span>{{ t('Stats.Today') }}</span>
              <strong>{{ formatDuration(todayWatchSeconds) }}</strong>
            </div>
            <div>
              <span>{{ t('Stats.This week') }}</span>
              <strong>{{ formatDuration(weekWatchSeconds) }}</strong>
            </div>
          </div>
        </FtCard>
      </template>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import FtAutoGrid from '../../components/FtAutoGrid/FtAutoGrid.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtBlockedItem from '../../components/FtBlockedItem/FtBlockedItem.vue'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { downloadActivityText } from '../../helpers/downloadActivity'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtButtonGroup from '../../components/FtButtonGroup/FtButtonGroup.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtRetryImage from '../../components/FtRetryImage.vue'
import FtTabs from '../../components/FtTabs/FtTabs.vue'
import FtTooltip from '../../components/FtTooltip/FtTooltip.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import { useFittedButtonLabels } from '../../composables/useFittedButtonLabels'
import { useThumbnailPlayback } from '../../composables/useThumbnailPlayback'
import { useToday } from '../../composables/useToday'
import HomeShelf from './HomeShelf.vue'
import HomeMediaDuration from './HomeMediaDuration.vue'
import HomeSectionHeading from './HomeSectionHeading.vue'
import HomeYouTubeRecommendations from './HomeYouTubeRecommendations.vue'
import HomeYouTubeRecommendationOptions from './HomeYouTubeRecommendationOptions.vue'
import HomeRecommendationOptions from './HomeRecommendationOptions.vue'
import HomeRecommendationEntry from './HomeRecommendationEntry.vue'
import HomeRecommendationCard from './HomeRecommendationCard.vue'

import store from '../../store/index'
import { useListType } from '../../composables/useListType'
import {
  getRecentDownloads,
  HOME_FEED_SECTION_IDS,
  normalizeHomeSectionLayout,
} from '../../helpers/homeSections'
import { isBlurredByBlockLists } from '../../helpers/blockedItems'
import { liveReminder, supportsLiveReminders } from '../../helpers/liveReminders'
import { getNewSubscriptionFeedOptions, useHomeNewSubscriptionEntries } from '../../helpers/sharedNewSubscriptionFeed'
import { getNewSubscriptionFeedSourcesKey } from '../../helpers/newSubscriptionFeed'
import { afterPageGestures } from '../../helpers/pageGestures'
import { useSubscriptionChannelUpdates } from '../../composables/useSubscriptionChannelUpdates'
import { useTabContext } from '../../tabs/TabContext'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { getExternalMediaHistoryId, isExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { getVideoThumbnailUrl } from '../../helpers/utils'
import { queueItemListData } from '../../helpers/videoBadge'
import { isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { getPostTabTitle } from '../../helpers/tabTitles'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'
import { formatDateTime } from '../../helpers/dateFormat'
import { formatWatchDuration } from '../../helpers/digitalWellbeing'
import { currentWeekWatchSeconds, toDateKey } from '../../helpers/watchStatsPeriods'
import { useHomeRecommendations } from '../../composables/useHomeRecommendations'
import { useHomeYouTubeRecommendations } from '../../composables/useHomeYouTubeRecommendations'
import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { saveMoveStep, useOrderedItemReorder } from '../../composables/useOrderedItemReorder'
import { moveItemByVisibleOffset } from '../../../orderedItems'
import { isVideoId } from '../../../sharedUtils.js'

const { locale, t } = useI18n()
const IS_ELECTRON = process.env.IS_ELECTRON
const customizing = ref(false)
const customizeLabel = computed(() => customizing.value ? t('Home Page.Done') : t('Home Page.Customize'))
// Shows only its icon where its label doesn't fit beside the title
useFittedButtonLabels(useTemplateRef('headingActions'), useTemplateRef('headingActionRow'))
const activityReady = ref(false)
const revealedSectionCount = ref(0)
let activityFrame = null
const homePage = useTemplateRef('homePage')
const hoverPlayback = useThumbnailPlayback()
const recommendationListType = useListType()
const recommendationDescription = computed(() => `${t('Home Page.Recommendations description')} ${t('Home Page.Related discovery privacy')}`)
let homeResizeObserver = null
const reorderStatus = ref('')
const reminders = ref([])
const dateFormat = computed(() => store.getters.getDateFormat)
const timeFormat = computed(() => store.getters.getTimeFormat)
let removeReminderListener = null
let reminderLoadGeneration = 0

const sectionLayout = computed(() => normalizeHomeSectionLayout(store.getters.getHomeSectionLayout))
const sectionLayoutIds = computed(() => sectionLayout.value.map(section => section.id))
const supportedSectionIds = computed(() => new Set(sectionLayout.value
  .map(section => section.id)
  .filter(id => supportsYtDlp || id !== 'recentDownloads')
  .filter(id => (supportsLiveReminders && store.getters.getNotificationMode !== 'off') || id !== 'reminders')
  .filter(id => id !== 'youtubeRecommendations' || isSignedInToYouTube(store.getters))))
const configurableSections = computed(() => (
  sectionLayout.value.filter(section => supportedSectionIds.value.has(section.id))
))
const visibleSections = computed(() => {
  const sections = configurableSections.value.filter(section => section.visible)
  // A feed that is the only section fills the overview, so it needs no tab.
  return sections.length === 1 && HOME_FEED_SECTION_IDS.includes(sections[0].id)
    ? [{ ...sections[0], full: true }]
    : sections
})
const onlySection = computed(() => visibleSections.value.length === 1)
const allSectionsHidden = computed(() => visibleSections.value.length === 0)
const {
  enabled: recommendationsEnabled,
  hasHistory: recommendationsHaveHistory,
  hasSeeds: recommendationsHaveSeeds,
  isLoading: recommendationsLoading,
  hasError: recommendationsError,
  recommendations,
  refresh: refreshRecommendations,
  setEnabled: setRecommendationsEnabled,
  exploration: recommendationExploration,
  setExploration: setRecommendationExploration,
  hideSaved: recommendationHideSaved,
  setHideSaved: setRecommendationHideSaved,
  hideMusic: recommendationHideMusic,
  setHideMusic: setRecommendationHideMusic,
  hideSubscribed: recommendationHideSubscribed,
  setHideSubscribed: setRecommendationHideSubscribed,
  reset: resetRecommendations,
  feedback: recommendationFeedback,
  recordImpression: recordRecommendationImpression,
  loadMore: loadMoreRecommendationPage,
  feedVersion: recommendationFeedVersion,
} = useHomeRecommendations(computed(() => visibleSections.value.some(section => section.id === 'recommendations')))

// A page that adds no cards leaves the end of the feed in view, so automatic
// loading tries the next few, which ask other sources, and then waits for the
// button instead of requesting the sources in a loop. A page that some sources
// failed to add to still continues.
const MAX_EMPTY_RECOMMENDATION_PAGES = 3
const recommendationsPaused = ref(false)
watch(recommendationFeedVersion, () => { recommendationsPaused.value = false })
async function loadMoreRecommendations() {
  const feed = recommendationFeedVersion.value
  for (let page = 0; page < MAX_EMPTY_RECOMMENDATION_PAGES; page++) {
    const count = recommendations.value.length
    const published = await loadMoreRecommendationPage()
    if (feed !== recommendationFeedVersion.value) return
    // A page cancelled by leaving the app tab adds nothing but isn't the end.
    if (!published) {
      recommendationsPaused.value = recommendationsError.value
      return
    }
    if (recommendations.value.length > count) {
      recommendationsPaused.value = false
      return
    }
  }
  recommendationsPaused.value = true
}
const recommendationAutoLoadRevision = useAutoLoadRevision(() => recommendations.value.length)

const youtubeRecommendationFeed = reactive(useHomeYouTubeRecommendations(
  computed(() => visibleSections.value.some(section => section.id === 'youtubeRecommendations'))
))

// The feeds have tabs of their own, where they load more as they scroll.
// The overview shows a row of each, or the whole feed when chosen in its options.
const homeRoute = useRoute()
const router = useRouter()
const homeTabsId = useId()
const homeTabs = computed(() => {
  const visibleIds = new Set(visibleSections.value.filter(section => !section.full).map(section => section.id))
  const tabs = [{ id: 'overview', label: t('Home Page.Overview'), icon: ['fas', 'house'] }]
  if (visibleIds.has('recommendations') && recommendationsEnabled.value && recommendationsHaveHistory.value) {
    tabs.push({ id: 'recommendations', label: t('Home Page.Recommended for you'), icon: ['fas', 'thumbs-up'] })
  }
  if (visibleIds.has('youtubeRecommendations')) {
    tabs.push({ id: 'youtubeRecommendations', label: t('YouTube Account.Recommendations'), icon: ['fab', 'youtube'] })
  }
  return tabs
})
const activeTab = computed(() => {
  const requested = homeRoute.query.tab
  return homeTabs.value.some(tab => tab.id === requested) ? requested : 'overview'
})

/** @param {string} id */
function tabRoute(id) {
  const { tab: _tab, ...query } = homeRoute.query
  return { path: homeRoute.path, query: id === 'overview' ? query : { ...query, tab: id } }
}

/** @param {string} id */
function selectTab(id) {
  // The route can still name a feed whose tab is gone, such as after turning it off.
  if ((homeRoute.query.tab ?? 'overview') !== id) router.replace({ ...tabRoute(id), state: { preserveScroll: true } })
}

/**
 * @param {KeyboardEvent} event
 * @param {string} id the focused tab
 */
function focusAdjacentTab(event, id) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  event.preventDefault()
  const ids = homeTabs.value.map(tab => tab.id)
  const index = ids.indexOf(id)
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
  let target
  if (event.key === 'Home') target = 0
  else if (event.key === 'End') target = ids.length - 1
  else target = (index + ((event.key === 'ArrowRight') !== rtl ? 1 : -1) + ids.length) % ids.length
  selectTab(ids[target])
  nextTick(() => document.getElementById(`${homeTabsId}-${ids[target]}`)?.focus())
}

// Each tab keeps its scroll position, so the overview returns to the row
// that opened a feed.
const tabScrollTops = new Map()
watch(activeTab, (tab, previous) => {
  tabScrollTops.set(previous, document.documentElement.scrollTop)
  if (tab === 'overview') revealSections()
  else nextTick(() => restoreOverlayScrollTop(document.body, 0, homePage.value))
})

// The sections are arranged on the overview.
watch(customizing, value => { if (value) selectTab('overview') })

const continueWatching = computed(() => store.getters.getContinueWatchingHistory())
const watchQueue = computed(() => store.getters.getWatchQueue)
const recentPlaylists = computed(() => store.getters.getAllPlaylists
  .filter(playlist => playlist.videos.length > 0 || !['favorites', 'watchLater'].includes(playlist._id))
  .toSorted((a, b) => {
    const aTimestamp = a.lastPlayedAt ?? a.lastUpdatedAt ?? a.createdAt ?? 0
    const bTimestamp = b.lastPlayedAt ?? b.lastUpdatedAt ?? b.createdAt ?? 0
    return bTimestamp - aTimestamp
  }))
// Downloads without a playable file open the Downloads window instead.
// Progress updates of running downloads leave the finished ones as they are.
const recentDownloadEntries = computed(previous => {
  const downloads = getRecentDownloads(store.getters.getYtDlpDownloads)
  return previous?.length === downloads.length && downloads.every((download, index) => download === previous[index].download)
    ? previous
    : downloads.map(download => ({ download, route: downloadRoute(download) }))
})
const { isTabPresented } = useTabContext()
const liveNewSubscriptionEntries = useHomeNewSubscriptionEntries()
const cachedNewSubscriptionEntries = shallowRef(null)
const newSubscriptionEntries = computed(() => cachedNewSubscriptionEntries.value ?? liveNewSubscriptionEntries.value)
const isSubscriptionRefreshOrImportActive = computed(() => (
  store.getters.getSubscriptionFeedRefreshInProgress ||
  store.getters.getSubscriptionFeedImportTab !== null
))
let releaseNewSubscriptionEntriesPending = false
let localNewSubscriptionEntriesDirty = false

function releaseNewSubscriptionEntriesWhenIdle() {
  if (isSubscriptionRefreshOrImportActive.value) return
  if (isTabPresented?.value === false) {
    releaseNewSubscriptionEntriesPending = true
    return
  }
  releaseNewSubscriptionEntriesPending = false
  localNewSubscriptionEntriesDirty = false
  afterPageGestures(() => {
    if (isSubscriptionRefreshOrImportActive.value) return
    // A tab switch can hide Home before the gesture ends
    if (isTabPresented?.value === false) {
      releaseNewSubscriptionEntriesPending = true
      return
    }
    cachedNewSubscriptionEntries.value = null
  })
}

watch(isSubscriptionRefreshOrImportActive, (active) => {
  if (active) {
    releaseNewSubscriptionEntriesPending = false
    localNewSubscriptionEntriesDirty = false
    // A snapshot that a gesture kept from the last refresh may be outdated.
    cachedNewSubscriptionEntries.value = liveNewSubscriptionEntries.value
    return
  }
  releaseNewSubscriptionEntriesWhenIdle()
}, { immediate: true, flush: 'sync' })

if (isTabPresented !== null) {
  watch(isTabPresented, (presented) => {
    if (!presented) return
    if (releaseNewSubscriptionEntriesPending && !isSubscriptionRefreshOrImportActive.value) {
      releaseNewSubscriptionEntriesWhenIdle()
      return
    }
    if (localNewSubscriptionEntriesDirty && cachedNewSubscriptionEntries.value !== null) {
      localNewSubscriptionEntriesDirty = false
      afterPageGestures(() => {
        if (cachedNewSubscriptionEntries.value === null) return
        if (isTabPresented.value === false) {
          localNewSubscriptionEntriesDirty = true
          return
        }
        cachedNewSubscriptionEntries.value = liveNewSubscriptionEntries.value
      })
    }
  })
}

for (const feedType of ['videos', 'shorts', 'live', 'posts']) {
  useSubscriptionChannelUpdates(feedType, () => {
    if (cachedNewSubscriptionEntries.value === null) return
    localNewSubscriptionEntriesDirty = false
    cachedNewSubscriptionEntries.value = liveNewSubscriptionEntries.value
  }, () => true)
}

// Settings, seen marks and watched videos must reach the refresh snapshot.
watch([
  () => getNewSubscriptionFeedOptions(store.getters.getActiveProfile.subscriptions),
  () => getNewSubscriptionFeedSourcesKey(store.getters),
  () => store.getters.getSubscriptionSeenVideos,
  () => store.getters.getSubscriptionSeenPosts,
  () => store.state.history.historyEntriesRevision,
  () => store.getters.getShowNewSubscriptionFeed,
], () => {
  if (cachedNewSubscriptionEntries.value === null) return
  if (isTabPresented?.value === false) {
    localNewSubscriptionEntriesDirty = true
    return
  }
  localNewSubscriptionEntriesDirty = false
  cachedNewSubscriptionEntries.value = liveNewSubscriptionEntries.value
})
const newSubscriptionFeedRoute = Object.freeze({
  path: '/subscriptions',
  query: { tab: 'new' },
})
const watchSecondsByDate = computed(() => store.getters.getWatchSecondsByDate)
const today = useToday()
const todayWatchSeconds = computed(() => watchSecondsByDate.value[toDateKey(today.value)] ?? 0)
const statsWeekStartsOn = computed(() => Number(store.getters.getStatsWeekStartsOn))
const weekWatchSeconds = computed(() => currentWeekWatchSeconds(watchSecondsByDate.value, statsWeekStartsOn.value, today.value))
const hasWatchStats = computed(() => Object.values(watchSecondsByDate.value)
  .some(seconds => seconds > 0))
const watchStatsAvailable = computed(() => (
  store.getters.getRememberHistory && store.getters.getEnableWatchStats
))
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)
const thumbnailOrigin = computed(() => store.getters.getBackendPreference === 'invidious'
  ? store.getters.getCurrentInvidiousInstanceUrl
  : 'https://i.ytimg.com')

const sectionDefinitions = computed(() => ({
  recommendations: {
    label: t('Home Page.Recommended for you'),
    hasContent: true,
  },
  youtubeRecommendations: {
    label: t('YouTube Account.Recommendations'),
    hasContent: true,
  },
  continueWatching: {
    label: t('Home Page.Continue watching'),
    get hasContent() { return continueWatching.value.length > 0 },
  },
  newSinceLastVisit: {
    label: t('Home Page.New since last visit'),
    get hasContent() { return store.getters.getShowNewSubscriptionFeed && newSubscriptionEntries.value.length > 0 },
  },
  watchQueue: {
    label: t('Home Page.Watch queue'),
    get hasContent() { return watchQueue.value.length > 0 },
  },
  playlists: {
    label: t('Home Page.Recent playlists'),
    get hasContent() { return recentPlaylists.value.length > 0 },
  },
  recentDownloads: {
    label: t('Home Page.Recent downloads'),
    get hasContent() { return recentDownloadEntries.value.length > 0 },
  },
  reminders: {
    label: t('Home Page.Upcoming reminders'),
    get hasContent() { return reminders.value.length > 0 },
  },
  watchStats: {
    label: t('Home Page.Watch statistics'),
    get hasContent() { return watchStatsAvailable.value && hasWatchStats.value },
  },
}))

const renderedSections = computed(() => {
  const sections = activityReady.value
    ? visibleSections.value
    : visibleSections.value.slice(0, revealedSectionCount.value)
  return sections.filter(section => sectionDefinitions.value[section.id].hasContent)
})
const hasVisibleActivity = computed(() => renderedSections.value.some(section => (
  section.id !== 'recommendations' || recommendations.value.length > 0
)))
// A feed's tab shows only that feed, in full.
const panelSections = computed(() => activeTab.value === 'overview'
  ? renderedSections.value
  : [{ id: activeTab.value, full: true }])
// A feed in full on the overview loads more as it scrolls only when nothing
// follows it, so the sections below stay reachable. Otherwise it keeps the
// Load more button.
const autoLoadSectionId = computed(() => activeTab.value === 'overview'
  ? visibleSections.value.findLast(section => sectionDefinitions.value[section.id].hasContent)?.id
  : activeTab.value)
// A card mounts about 60 elements, so mounting a whole feed in the frame that
// reveals it blocks phones for over 100 ms. Mount the first screenful, then
// a batch per frame.
const RECOMMENDATION_MOUNT_BATCH = 6
const recommendationMountLimit = ref(RECOMMENDATION_MOUNT_BATCH)
let recommendationMountFrame = null
const mountedRecommendations = computed(() => recommendations.value.slice(0, recommendationMountLimit.value))
const recommendationsRendered = computed(() => panelSections.value.some(section => section.id === 'recommendations' && section.full))

function cancelRecommendationMount() {
  cancelAnimationFrame(recommendationMountFrame)
  recommendationMountFrame = null
}

// A new feed replaces the grid, and the grid mounts again when its tab opens.
watch([recommendationFeedVersion, recommendationsRendered], () => {
  cancelRecommendationMount()
  recommendationMountLimit.value = RECOMMENDATION_MOUNT_BATCH
})

watch([
  recommendationFeedVersion,
  recommendationsRendered,
  () => recommendations.value.length,
  recommendationMountLimit,
], () => {
  if (
    recommendationMountFrame !== null ||
    !recommendationsRendered.value ||
    recommendationMountLimit.value >= recommendations.value.length
  ) return
  recommendationMountFrame = requestAnimationFrame(() => {
    recommendationMountFrame = null
    recommendationMountLimit.value += RECOMMENDATION_MOUNT_BATCH
  })
}, { flush: 'post' })

const sectionLabel = sectionId => sectionDefinitions.value[sectionId]?.label ?? sectionId

const THUMBNAIL_FRAMES = new Set(['start', 'middle', 'end'])

function videoThumbnail(video) {
  if (thumbnailPreference.value === 'hidden') { return thumbnailPlaceholder }
  // A chosen frame replaces the supplied thumbnail, as on video cards.
  if (THUMBNAIL_FRAMES.has(thumbnailPreference.value) && isVideoId(video.videoId)) {
    return getVideoThumbnailUrl(video.videoId, store.getters.getBackendPreference,
      store.getters.getCurrentInvidiousInstanceUrl, thumbnailPreference.value)
  }

  const storedVideo = store.getters.getHistoryCacheById[video.videoId]
  return video.thumbnailUrl || video.thumbnail ||
    storedVideo?.thumbnailUrl || storedVideo?.thumbnail ||
    (isExternalMediaHistoryId(video.videoId) ? thumbnailPlaceholder : `${thumbnailOrigin.value}/vi/${video.videoId}/maxresdefault.jpg`)
}

function playlistThumbnail(playlist) {
  if (thumbnailPreference.value === 'hidden') return thumbnailPlaceholder
  if (playlist.customThumbnail) return playlist.customThumbnail
  return playlist.videos.length > 0
    ? videoThumbnail(playlist.videos[0])
    : thumbnailPlaceholder
}

function newSubscriptionEntryTitle(entry) {
  return entry.title ?? entry.postText ?? t('Global.Posts')
}

/** Matches the title the opened page shows. */
function newSubscriptionEntryTabTitle(entry) {
  return entry.postId ? getPostTabTitle(entry.author) : entry.title
}

function newSubscriptionCategoryLabel(category) {
  switch (category) {
    case 'videos': return t('Global.Videos')
    case 'shorts': return t('Global.Shorts')
    case 'live': return t('Global.Live')
    case 'posts': return t('Global.Posts')
    default: return category
  }
}

function newSubscriptionCategoryIcon(category) {
  switch (category) {
    case 'videos': return ['fas', 'video']
    case 'shorts': return ['fas', 'clapperboard']
    case 'live': return ['fas', 'tower-broadcast']
    default: return ['fas', 'message']
  }
}

function newSubscriptionEntryRoute({ category, entry }) {
  if (entry.postId) {
    return {
      path: `/post/${entry.postId}`,
      query: entry.authorId ? { authorId: entry.authorId } : undefined,
    }
  }

  const query = {}
  if (category === 'shorts') {
    query.short = 'true'
    query.shortSource = 'subscriptions'
  }

  return { path: `/watch/${entry.videoId}`, query }
}

function watchProgressPercent(video) {
  // The shelf holds raw records, so read the progress through the reactive
  // cache to follow progress saves without selecting the shelf again.
  const progress = Number(store.state.history.historyCacheById[video.videoId]?.watchProgress ?? video.watchProgress)
  const duration = Number(video.lengthSeconds)
  if (!Number.isFinite(progress) || !Number.isFinite(duration) || duration <= 0) {
    return '0%'
  }

  return `${Math.min(100, Math.max(0, progress / duration * 100))}%`
}

const tvLayout = computed(() => store.getters.getTvLayout)

function openSearch() {
  window.dispatchEvent(new Event('opentubex:focus-search'))
}

function openSubscriptionImport() {
  store.commit('setSettingsWindowSection', { section: 'data', tab: 'data' })
  store.dispatch('showSettingsWindow')
}

function playQueuedVideo(video, event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return
  }

  store.commit('removeVideoFromWatchQueue', video.queueItemId)
  store.commit('setPlayedQueueVideoId', video.videoId)
}

function continueWatchingRoute(video) {
  return isExternalMediaHistoryId(video.videoId)
    ? { path: '/external-media', query: { url: video.videoId } }
    : `/watch/${video.videoId}`
}

function activateExistingContinueWatchingTab(event, video) {
  if (
    !((IS_ELECTRON || process.env.IS_CAPACITOR) && store.getters.getTabsEnabled) ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return
  }

  const external = isExternalMediaHistoryId(video.videoId)
  const videoTab = store.getters.getTabs.find(tab => tab.isActivatable && (external
    ? tab.route.path === '/external-media' && getExternalMediaHistoryId(tab.route.query?.url) === video.videoId
    : tab.route.path === `/watch/${video.videoId}`))
  if (videoTab == null) { return }

  event.preventDefault()
  store.dispatch('activateTab', videoTab.id)
}

function setSectionVisibility(sectionId, visible) {
  const updated = sectionLayout.value.map(section => (
    section.id === sectionId ? { ...section, visible } : section
  ))
  store.dispatch('updateHomeSectionLayout', updated)
}

/** @param {string} sectionId */
function sectionShownInFull(sectionId) {
  return visibleSections.value.some(section => section.id === sectionId && section.full)
}

/**
 * @param {string} sectionId
 * @param {boolean} full
 */
function setSectionShownInFull(sectionId, full) {
  const updated = sectionLayout.value.map(section => {
    if (section.id !== sectionId) return section
    const { full: _full, ...rest } = section
    return full ? { ...rest, full: true } : rest
  })
  store.dispatch('updateHomeSectionLayout', updated)
}

function updateSectionOrder(ids) {
  const sectionsById = new Map(sectionLayout.value.map(section => [section.id, section]))
  return store.dispatch('updateHomeSectionLayout', ids.map(id => sectionsById.get(id)))
}

function announceSectionMoved(sectionId, position, total) {
  reorderStatus.value = t('Home Page.Section moved', {
    section: sectionLabel(sectionId),
    position: position + 1,
    total,
  })
}

async function moveSection(sectionId, offset) {
  const visibleIds = configurableSections.value.map(section => section.id)
  const reordered = moveItemByVisibleOffset(sectionLayoutIds.value, visibleIds, sectionId, offset)
  if (reordered === sectionLayoutIds.value) return

  if (await saveMoveStep(() => updateSectionOrder(reordered))) {
    announceSectionMoved(sectionId, visibleIds.indexOf(sectionId) + offset, visibleIds.length)
  }
}

const {
  draggedItemId: draggedSectionId,
  rowStyle: sectionRowStyle,
  startPointerDrag: startSectionDrag,
  movePointerDrag: moveSectionDrag,
  endPointerDrag: endSectionDrag,
  cancelPointerDrag: cancelSectionDrag,
} = useOrderedItemReorder({
  items: sectionLayoutIds,
  rowSelector: '.customizerItem',
  itemIdAttribute: 'data-home-section-id',
  updateItems: updateSectionOrder,
  announceMoved: announceSectionMoved,
})

function formatDuration(seconds) {
  return formatWatchDuration(t, seconds)
}

function downloadStatus(download) {
  // Transfers keep the short status, as the shelf shows no progress
  const activity = download.status === 'downloading' ? '' : downloadActivityText(download, t)
  if (activity !== '') return activity
  switch (download.status) {
    case 'queued': return t('Downloads.Queued')
    case 'paused': return t('Downloads.Paused')
    case 'pausing': return t('Downloads.Pausing')
    case 'preparing': return t('Downloads.Preparing')
    case 'downloading': return t('Downloads.Downloading')
    case 'processing': return t('Downloads.Processing')
    default: return t('Downloads.Download Complete')
  }
}

function downloadRoute(download) {
  const firstFile = download.files?.find(file => file.available !== false)
  if (!['video', 'audio'].includes(download.mode) || firstFile?.videoId == null) {
    return null
  }

  const query = { downloadId: String(download.id) }
  if (download.playlistId) {
    query.playlistId = download.playlistId
  } else if (download.playlistKey) {
    query.playlistId = download.playlistKey
    query.playlistType = 'user'
  }

  return { path: `/watch/${firstFile.videoId}`, query }
}

function openDownloads() {
  store.dispatch('showSettingsWindow', 'downloads')
}

function formatReminderTime(timestamp) {
  return formatDateTime(
    timestamp,
    locale.value,
    dateFormat.value,
    { dateStyle: 'medium' },
    { timeStyle: 'short' },
    timeFormat.value
  )
}

async function loadReminders() {
  const generation = ++reminderLoadGeneration
  try {
    const records = await liveReminder.list()
    if (generation === reminderLoadGeneration) {
      reminders.value = records
    }
  } catch (error) {
    console.warn('Could not load live reminders', error)
  }
}

watch(
  () => visibleSections.value.some(section => section.id === 'reminders'),
  (visible) => {
    removeReminderListener?.()
    removeReminderListener = null
    reminderLoadGeneration++

    if (!supportsLiveReminders || !visible) {
      reminders.value = []
      return
    }

    loadReminders()
    removeReminderListener = liveReminder.onUpdated(() => loadReminders())
  },
  { immediate: true }
)

// Paint the heading first, then mount one shelf per frame. Gathering data
// and laying out every shelf together stalls slower renderers even when the
// recommendation work yields. Completed pages update normally afterward.
// Returning from a feed's tab mounts the overview the same way, then restores
// its scroll position.
function revealSections() {
  cancelAnimationFrame(activityFrame)
  activityReady.value = false
  revealedSectionCount.value = 0
  const revealSection = () => {
    revealedSectionCount.value++
    if (revealedSectionCount.value < visibleSections.value.length) {
      activityFrame = requestAnimationFrame(revealSection)
      return
    }
    activityReady.value = true
    const scrollTop = tabScrollTops.get('overview')
    tabScrollTops.delete('overview')
    if (scrollTop) nextTick(() => restoreOverlayScrollTop(document.body, scrollTop, homePage.value))
  }
  activityFrame = requestAnimationFrame(() => {
    activityFrame = requestAnimationFrame(revealSection)
  })
}

// Clicks teach the recommendations like those on the feed's cards.
function recordRecommendationClick(video, event) {
  if (event.button <= 1) recommendationFeedback(video, 'click')
}

onMounted(() => {
  revealSections()
  // Grid/list switches, feedback and refresh can all shorten the page.
  homeResizeObserver = new ResizeObserver(() => {
    if (!homePage.value?.getClientRects().length) return
    const content = homePage.value.closest('.app > .routerView')
    if (content) clampOverlayScrollTop(document.body, content)
  })
  homeResizeObserver.observe(homePage.value)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(activityFrame)
  cancelRecommendationMount()
  homeResizeObserver?.disconnect()
  reminderLoadGeneration++
  removeReminderListener?.()
})
</script>

<style scoped src="./Home.css" />
