<template>
  <nav
    class="tvNavRail"
    data-navigation-rail
    :aria-label="t('Settings.General Settings.Navigation.Navigation')"
  >
    <!-- Scrolls at large UI Scale values, while Settings and the profile stay in place. -->
    <div
      v-overlay-scrollbars
      class="tvNavRailItems tvNavRailDestinations"
    >
      <button
        v-if="!store.getters.getHideSearchBar"
        type="button"
        class="tvNavItem tvSearchItem"
        :class="{ tvNavCurrent: currentSection === 'search' }"
        :aria-label="t('Search Bar.Search')"
        @click="openSearch"
      >
        <FtIcon
          class="tvNavIcon"
          :icon="['fas', 'magnifying-glass']"
        />
        <span class="tvNavLabel">{{ t('Search Bar.Search') }}</span>
      </button>
      <RouterLink
        v-for="item in navigationItems"
        :key="item.id"
        class="tvNavItem"
        :class="{ tvNavCurrent: currentSection === item.id }"
        :to="`/${item.id}`"
        :aria-label="item.label"
      >
        <FtIcon
          class="tvNavIcon"
          :icon="item.icon"
        />
        <span class="tvNavLabel">{{ item.label }}</span>
      </RouterLink>
      <template v-if="pinnedPlaylists.length > 0 || pinnedSubscriptionGroups.length > 0 || shownPinnedChannels.length > 0">
        <hr class="tvNavDivider">
        <RouterLink
          v-for="playlist in pinnedPlaylists"
          :key="playlist._id"
          class="tvNavItem"
          :to="{ path: `/playlist/${playlist._id}`, query: { playlistType: 'user' } }"
          :aria-label="playlist.playlistName"
          :data-tab-title="playlist.playlistName"
        >
          <FtRetryImage
            v-if="pinnedPlaylistThumbnail(playlist) != null"
            class="tvNavThumbnail"
            :class="{ blur: store.getters.getBlurThumbnails }"
            :src="pinnedPlaylistThumbnail(playlist)"
            :fallback-icon="['fas', 'list']"
            width="24"
            height="24"
            loading="lazy"
            alt=""
          />
          <FtIcon
            v-else
            class="tvNavIcon"
            :icon="['fas', 'list']"
          />
          <span
            class="tvNavLabel"
            dir="auto"
          >{{ playlist.playlistName }}</span>
        </RouterLink>
        <RouterLink
          v-for="group in pinnedSubscriptionGroups"
          :key="group.id"
          class="tvNavItem"
          :to="group.route"
          :aria-current="shownSubscriptionGroupId === group.id ? 'page' : null"
          :aria-label="group.name"
          :data-tab-title="group.name"
        >
          <FtIcon
            class="tvNavIcon"
            :icon="group.icon"
          />
          <span
            class="tvNavLabel"
            dir="auto"
          >{{ group.name }}</span>
        </RouterLink>
        <RouterLink
          v-for="channel in shownPinnedChannels"
          :key="channel.id"
          class="tvNavItem"
          :to="channel.route"
          :aria-label="channel.name"
          :data-tab-title="channel.name"
        >
          <FtRetryImage
            v-if="channel.thumbnail != null"
            class="tvNavThumbnail tvNavChannelThumbnail"
            :src="channel.thumbnail"
            :fallback-icon="['fas', 'circle-user']"
            width="24"
            height="24"
            loading="lazy"
            alt=""
          />
          <FtIcon
            v-else
            class="tvNavIcon"
            :icon="['fas', 'circle-user']"
          />
          <span
            class="tvNavLabel"
            dir="auto"
          >{{ channel.name }}</span>
        </RouterLink>
      </template>
    </div>
    <div class="tvNavRailItems">
      <!-- Desktop windows keep their tabs, which the TV layout's tab bar can't show. -->
      <button
        v-if="IS_ELECTRON && store.getters.getTabs.length > 1"
        type="button"
        class="tvNavItem"
        :aria-label="t('Tab Organizer.Title')"
        @click="openTabOrganizer"
      >
        <FtIcon
          class="tvNavIcon"
          :icon="['fas', 'layer-group']"
        />
        <span class="tvNavLabel">{{ t('Tab Organizer.Title') }}</span>
      </button>
      <button
        ref="settingsButton"
        type="button"
        class="tvNavItem"
        :class="{ active: settingsWindowOpen }"
        data-settings-window-icon="settings"
        :aria-label="t('Settings.Settings')"
        @click="openSettings"
      >
        <FtIcon
          class="tvNavIcon"
          :icon="['fas', 'gear']"
        />
        <span class="tvNavLabel">{{ t('Settings.Settings') }}</span>
      </button>
      <div
        v-if="supportsNotificationHistory && showsInAppNotifications(store.getters.getNotificationMode)"
        class="tvNavItem tvProfileItem tvNotificationItem"
      >
        <FtNotificationCenter />
        <span
          class="tvNavLabel"
          aria-hidden="true"
        >{{ t('Notification Center.Notifications') }}</span>
      </div>
      <div class="tvNavItem tvProfileItem">
        <!-- The TV layout has no header, so the shortcuts moved there stay in the menu. -->
        <FtQuickSettingsMenu
          compact-header
          header-actions-overflow
        />
        <span
          class="tvNavLabel"
          dir="auto"
          aria-hidden="true"
        >{{ activeProfileName }}</span>
      </div>
    </div>
  </nav>
</template>

<script setup>
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { FtIcon } from '@opentubex/icons'

import FtNotificationCenter from '../FtNotificationCenter/FtNotificationCenter.vue'
import FtQuickSettingsMenu from '../FtQuickSettingsMenu/FtQuickSettingsMenu.vue'
import FtRetryImage from '../FtRetryImage.vue'

import store from '../../store/index'
import { useNavigationItems } from '../../composables/useNavigationItems'
import { usePinnedNavigation } from '../../composables/usePinnedNavigation'
import { supportsNotificationHistory } from '../../helpers/notificationHistory'
import { showsInAppNotifications } from '../../../notificationModes'
import { translateProfileName } from '../../helpers/profileSwitching'

const { t } = useI18n()
const navigationItems = useNavigationItems()
const { pinnedChannels, pinnedPlaylists, pinnedPlaylistThumbnail, pinnedSubscriptionGroups, shownSubscriptionGroupId } = usePinnedNavigation()
// Without channel links, pinned channels lead nowhere.
const shownPinnedChannels = computed(() => store.getters.getDisableChannelLinks ? [] : pinnedChannels.value)
const route = useRoute()

// Pages that the rail has no item for show under the section they belong to.
const currentSection = computed(() => {
  const [, section] = route.path.split('/')
  if (section === 'search') return 'search'
  if (section === 'playlist') return route.query.playlistType === 'user' ? 'userplaylists' : null
  if (section === 'channel') return 'subscribedchannels'
  return section === '' ? store.getters.getLandingPage : section
})
const settingsWindowOpen = computed(() => store.getters.getSettingsWindowOpen &&
  !['about', 'downloads'].includes(store.getters.getSettingsWindowView))
const activeProfileName = computed(() => translateProfileName(store.getters.getActiveProfile, t))

const IS_ELECTRON = process.env.IS_ELECTRON

function openTabOrganizer() {
  window.dispatchEvent(new Event('opentubex:open-tab-organizer'))
}

// The header's search, with its suggestions and history, opens over the page.
function openSearch() {
  window.dispatchEvent(new Event('opentubex:focus-search'))
}

const settingsButton = useTemplateRef('settingsButton')
let settingsOpenedHere = false

function openSettings() {
  settingsOpenedHere = true
  store.dispatch('openSettingsWindowFromIcon')
}

// A remote has no pointer to pick up where it was, so closing Settings returns to its button.
watch(() => store.getters.getSettingsWindowOpen, open => {
  if (open || !settingsOpenedHere) return
  settingsOpenedHere = false
  // The window leaves with a transition, which takes its focus along at the end.
  const returnFocus = (frames) => {
    if (document.querySelector('.settingsWindow') !== null) {
      if (frames > 0) requestAnimationFrame(() => returnFocus(frames - 1))
    } else if (document.activeElement === null || document.activeElement === document.body) {
      settingsButton.value?.focus({ focusVisible: true })
    }
  }
  returnFocus(120)
})
</script>

<style scoped src="./TvNavRail.css" />
