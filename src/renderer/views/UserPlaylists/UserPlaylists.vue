<template>
  <div>
    <FtCard
      class="card"
    >
      <div class="heading">
        <div class="headingRow">
          <h2
            ref="playlistHeading"
            class="pageTitle headingText"
            tabindex="-1"
          >
            <FtIcon
              :icon="['far', 'bookmark']"
              class="headingIcon"
            />
            {{ $t("User Playlists.Your Playlists") }}
          </h2>
          <div class="headingActions">
            <!-- Phones keep every action beside the heading as an icon button -->
            <template v-if="repairPlaylists.length > 0 || playlistRepairState.running">
              <FtIconButton
                v-if="phoneControls"
                ref="repairAction"
                :title="t('User Playlists.Repair Playlists')"
                :icon="['fas', 'wrench']"
                :disabled="metadataRepairBusy"
                theme="secondary"
                class="headingIconButton"
                @click="showRepairPrompt = true"
              />
              <FtButton
                v-else
                ref="repairAction"
                :label="t('User Playlists.Repair Playlists')"
                :icon="['fas', 'wrench']"
                :disabled="metadataRepairBusy"
                @click="showRepairPrompt = true"
              />
            </template>
            <!-- While a refresh runs, the same button cancels it -->
            <FtIconButton
              v-if="hasPlaylistBookmarks"
              :title="playlistBookmarkRefreshState.running ? t('Feed.Cancel Refresh') : refreshPlaylistBookmarksTitle"
              :icon="playlistBookmarkRefreshState.running ? ['fas', 'xmark'] : ['fas', 'arrows-rotate']"
              theme="secondary"
              class="headingIconButton"
              @click="toggleBookmarkRefresh"
            />
            <!-- The group bar offers this once a group exists -->
            <FtIconButton
              v-if="allPlaylists.length > 0 && playlistGroups.length === 0"
              ref="newGroupButton"
              :title="t('Subscription Groups.New Group')"
              :icon="['fas', 'layer-group']"
              theme="secondary"
              class="headingIconButton"
              @click="openGroupEditor(null)"
            />
            <FtIconButton
              :title="$t('User Playlists.Create New Playlist')"
              :icon="['fas', 'plus']"
              theme="secondary"
              class="headingIconButton"
              @click="createNewPlaylist"
            />
          </div>
        </div>
        <div
          v-if="allPlaylists.length > 1"
          class="controlsRow"
        >
          <FtInput
            ref="searchBar"
            class="playlistSearch"
            input-type="search"
            :variant="phoneControls ? 'rounded' : 'outlined'"
            :label="$t('User Playlists.Search bar placeholder')"
            :icon="['fas', 'magnifying-glass']"
            :placeholder="phoneControls ? $t('User Playlists.Search bar placeholder') : $t('Form Inputs.Search Text Hint')"
            :value="query"
            :show-action-button="false"
            :maxlength="255"
            @input="handleQueryChange"
          />
          <!-- On phones, sorting is a menu beside the search, so the playlists start right below it -->
          <FtIconButton
            v-if="phoneControls"
            class="sortButton"
            :title="$t('Global.Sort By')"
            :icon="sortByIcon"
            theme="secondary"
            :dropdown-options="sortByOptions"
            :mobile-actions="sortByMobileActions"
            @click="updateUserPlaylistsSortBy"
          />
          <!-- The switch only changes search results, so phones show it while searching -->
          <div
            v-if="!phoneControls || query !== ''"
            class="optionsRow"
          >
            <FtToggleSwitch
              class="matchingVideosToggle"
              :label="$t('User Playlists.Playlists with Matching Videos')"
              :compact="true"
              :default-value="doSearchPlaylistsWithMatchingVideos"
              @change="doSearchPlaylistsWithMatchingVideos = !doSearchPlaylistsWithMatchingVideos"
            />
            <FtSelect
              v-if="!phoneControls"
              class="sortSelect"
              :value="sortBy"
              :select-names="sortByNames"
              :select-values="SORT_BY_VALUES"
              :placeholder="$t('Global.Sort By')"
              :icon="sortByIcon"
              @change="updateUserPlaylistsSortBy"
            />
          </div>
        </div>
        <FtGroupBar
          v-if="playlistGroups.length > 0"
          ref="groupBar"
          class="playlistGroupBar"
          :tabs="groupTabs"
          :active-id="activeGroupId"
          :editable-group="activeGroup"
          panel-id="userPlaylistsList"
          @select="selectGroup"
          @edit="group => openGroupEditor(group)"
        />
      </div>
      <FtPlaylistGroupEditor
        v-if="groupEditor !== null"
        :group="groupEditor.group"
        :initial-playlist-ids="groupEditor.playlistIds"
        @close="closeGroupEditor"
        @created="selectCreatedGroup"
      />
      <section
        v-if="playlistRepairState.started"
        class="repairStatus"
        :aria-label="t('User Playlists.Repair Playlists')"
      >
        <div class="repairStatusHeader">
          <h3
            class="repairStatusTitle"
            aria-live="polite"
          >
            <FtIcon
              :icon="['fas', 'wrench']"
              aria-hidden="true"
            />
            {{ repairPhaseLabel }}
          </h3>
          <FtButton
            v-if="playlistRepairState.running"
            ref="repairCancel"
            class="playlistActionButton"
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            @click="cancelPlaylistRepair"
          />
          <FtButton
            v-else
            ref="repairClose"
            class="playlistActionButton"
            :label="t('Close')"
            :icon="['fas', 'xmark']"
            @click="closePlaylistRepairStatus"
          />
        </div>
        <p
          class="repairCounts"
          role="status"
        >
          {{ t('History.Repair Progress', playlistRepairState) }}
        </p>
        <progress
          class="repairProgress"
          :max="playlistRepairState.total || 1"
          :value="repairProgressValue"
          :aria-label="t('History.Repair Progress', playlistRepairState)"
        />
        <p
          v-if="playlistRepairState.error"
          class="repairError"
          role="alert"
        >
          {{ playlistRepairState.error }}
        </p>
      </section>
      <FtStatusMessage
        v-if="allPlaylists.length === 0"
        tone="neutral"
        :icon="['fas', 'list']"
        :message="$t(&quot;User Playlists['You have no playlists. Click on the create new playlist button to create a new one.']&quot;)"
      />
      <FtStatusMessage
        v-else-if="groupPlaylists.length === 0"
        id="userPlaylistsList"
        tone="neutral"
        :icon="['fas', 'folder-open']"
        :message="activeGroupId === UNGROUPED_PLAYLIST_GROUP_ID ? t('User Playlists.Playlist Groups.No Ungrouped Playlists') : t('User Playlists.Playlist Groups.Empty Group')"
      />
      <FtStatusMessage
        v-else-if="activeData.length === 0"
        id="userPlaylistsList"
        tone="neutral"
        :icon="['fas', 'magnifying-glass']"
        :message="$t(&quot;User Playlists['Empty Search Message']&quot;)"
      />
      <FtElementList
        v-else
        id="userPlaylistsList"
        class="playlistList"
        :data="activeData"
        data-type="playlist"
        stable-item-keys
        :search-query-text="doSearchPlaylistsWithMatchingVideos ? lowerCaseQuery : ''"
        :use-channels-hidden-preference="false"
        :hide-forbidden-titles="false"
        :video-dragging-possible="canReorder"
        :can-move-video-up="canReorder"
        :can-move-video-down="canReorder"
        :playlist-items-length="activeData.length"
        :is-video-dragging="draggedPlaylistId != null"
        :disable-move-transition="draggedPlaylistId != null"
        :thumbnail-rows="getPlaylistGridRows"
        @pointerdown.capture="startPlaylistDrag"
        @move-video-up="id => movePlaylist(id, index => index - 1)"
        @move-video-down="id => movePlaylist(id, index => index + 1)"
        @move-video-to-the-top="id => movePlaylist(id, () => 0)"
        @move-video-to-the-bottom="id => movePlaylist(id, (index, lastIndex) => lastIndex)"
      />
      <FtAutoLoadNextPageWrapper
        v-if="showLoadMoreButton"
        @load-next-page="increaseLimit"
      >
        <FtFlexBox>
          <FtButton
            :label="$t('User Playlists.Load More Playlists')"
            :icon="['fas', 'arrow-down']"
            background-color="var(--primary-color)"
            text-color="var(--text-with-main-color)"
            @click="increaseLimit"
          />
        </FtFlexBox>
      </FtAutoLoadNextPageWrapper>
      <FtPrompt
        v-if="showRepairPrompt"
        card-class="playlistRepairPrompt"
        autosize
        fixed-layout
        @click="showRepairPrompt = false"
      >
        <template #label="{ labelId }">
          <h2
            :id="labelId"
            class="repairPromptTitle"
          >
            <FtIcon
              :icon="['fas', 'wrench']"
              class="headingIcon"
              aria-hidden="true"
            />
            {{ t('User Playlists.Repair Playlists') }}
          </h2>
        </template>
        <div class="repairPromptContent">
          <p class="repairDescription">
            {{ t('User Playlists.Repair Description') }}
          </p>
          <FtCheckboxList
            v-model="selectAllOptions"
            :labels="[t('Select all')]"
            :values="['all']"
            :indeterminate-values="selectedPlaylistIds.length > 0 && !allRepairPlaylistsSelected ? ['all'] : []"
          />
          <FtCheckboxList
            v-model="selectedPlaylistIds"
            :labels="repairPlaylists.map(playlist => playlist.playlistName)"
            :values="repairPlaylists.map(playlist => playlist._id)"
          />
          <p class="repairDetails">
            {{ t('History.Repair Details') }}
          </p>
          <FtCheckboxList
            v-if="repairCookiesConfigured"
            v-model="repairOptions"
            :labels="[t('History.Repair Use Cookies')]"
            :values="['cookies']"
          />
          <p
            v-if="showRepairCookieHint"
            class="repairNotice"
          >
            {{ t('History.Repair Cookies Hint') }}
          </p>
        </div>
        <template #footer>
          <div class="repairPromptActions">
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              text-color="var(--primary-text-color)"
              background-color="var(--secondary-card-bg-color)"
              @click="showRepairPrompt = false"
            />
            <FtButton
              :label="t('History.Start Repair')"
              :icon="['fas', 'wrench']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              :disabled="selectedPlaylistIds.length === 0 || metadataRepairBusy"
              @click="beginPlaylistRepair"
            />
          </div>
        </template>
      </FtPrompt>
    </FtCard>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, onMounted, nextTick, provide, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from 'vue-router'

import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtCheckboxList from '../../components/FtCheckboxList/FtCheckboxList.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtGroupBar from '../../components/FtGroupBar/FtGroupBar.vue'
import FtPlaylistGroupEditor from '../../components/FtPlaylistGroupEditor/FtPlaylistGroupEditor.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'

import store from '../../store/index'
import { playlistRepairRecords } from '../../../playlistRepair'
import { metadataRepairBusy, repairCookiesConfigured } from '../../helpers/historyRepair'
import { playlistRepairState, startPlaylistRepair, cancelPlaylistRepair } from '../../helpers/playlistRepair'
import { cancelPlaylistBookmarkRefresh, playlistBookmarkRefreshState, refreshPlaylistBookmarks } from '../../helpers/playlistBookmarkRefresh'
import { getConfiguredKeyboardShortcuts } from '../../../constants'

import { addKeyboardShortcutToActionTitle, ctrlFHandler, debounce, getIconForSortPreference, showToast } from '../../helpers/utils'
import { isValidPlaylistBookmark, playlistBookmarkToListData } from '../../helpers/playlist-bookmarks'
import { playlistKey, sortUserPlaylists, USER_PLAYLISTS_SORT_BY_OPTIONS as SORT_BY_OPTIONS } from '../../helpers/playlists'
import { filterPlaylistsByGroup, playlistGroupKey, UNGROUPED_PLAYLIST_GROUP_ID } from '../../helpers/playlist-groups'
import { useTabContext, useTabLifecycle } from '../../tabs/TabContext'
import { droppedIndex, useGridReorder } from '../../composables/useGridReorder'
import { moveItemByVisibleOffset } from '../../../orderedItems'
import { useFeedRefreshShortcut } from '../../composables/useFeedRefreshShortcut'
import { usePhoneLayout } from '../../composables/usePhoneLayout'

const { locale, t } = useI18n()
const { tabId, isTabPresented } = useTabContext()
const dataLimitStorageKey = tabId ? `UserPlaylists/${tabId}/dataLimit` : 'UserPlaylists/dataLimit'

const sessionDataLimit = sessionStorage.getItem(dataLimitStorageKey)

const dataLimit = ref(sessionDataLimit !== null ? parseInt(sessionDataLimit) : 100)
const searchDataLimit = ref(100)
const showLoadMoreButton = ref(false)
const query = ref('')
const doSearchPlaylistsWithMatchingVideos = ref(false)
const activeData = ref([])

/**
 * Playlist cards have no row shell minimum (UserPlaylists.css), so the list
 * sizes the rows it mounts up front by their thumbnails. The grid fills the
 * page's card, which is at most 92dvw wide, inside FtCard's inline padding.
 * The cards pad their thumbnails with _ft-list-item.scss's inline padding,
 * and add at least their bottom padding from UserPlaylists.css, the
 * thumbnail's own padding and one line of the title.
 * @param {{ contentWidth: number, viewportWidth: number, densityScale: number }} layout
 */
function getPlaylistGridRows({ contentWidth, viewportWidth, densityScale }) {
  return {
    minGridWidth: Math.min(contentWidth, viewportWidth * 0.92) - 2 * 16 * densityScale,
    thumbnailInset: 2 * 6 * densityScale,
    textHeight: 6 + 12 * densityScale + 18 * store.getters.getFontSize / 100
  }
}

const SORT_BY_VALUES = Object.values(SORT_BY_OPTIONS)

const sortByNames = computed(() => {
  return SORT_BY_VALUES.map((k) => {
    switch (k) {
      case SORT_BY_OPTIONS.NameAscending:
        return t('User Playlists.Sort By.NameAscending')
      case SORT_BY_OPTIONS.NameDescending:
        return t('User Playlists.Sort By.NameDescending')
      case SORT_BY_OPTIONS.LatestCreatedFirst:
        return t('User Playlists.Sort By.LatestCreatedFirst')
      case SORT_BY_OPTIONS.EarliestCreatedFirst:
        return t('User Playlists.Sort By.EarliestCreatedFirst')
      case SORT_BY_OPTIONS.LatestUpdatedFirst:
        return t('User Playlists.Sort By.LatestUpdatedFirst')
      case SORT_BY_OPTIONS.EarliestUpdatedFirst:
        return t('User Playlists.Sort By.EarliestUpdatedFirst')
      case SORT_BY_OPTIONS.LatestPlayedFirst:
        return t('User Playlists.Sort By.LatestPlayedFirst')
      case SORT_BY_OPTIONS.EarliestPlayedFirst:
        return t('User Playlists.Sort By.EarliestPlayedFirst')
      case SORT_BY_OPTIONS.Custom:
        return t('Playlist.Sort By.Custom')
      default:
        console.error(`Unknown sortBy: ${k}`)
        return k
    }
  })
})

/** @type {import('vue').ComputedRef<'name_ascending' | 'name_descending' | 'latest_created_first' | 'earliest_created_first' | 'latest_updated_first' | 'earliest_updated_first' | 'latest_played_first' | 'earliest_played_first' | 'custom'>} */
const sortBy = computed(() => store.getters.getUserPlaylistsSortBy)

const sortByIcon = computed(() => getIconForSortPreference(sortBy.value))

// Matches the phone breakpoint of _ft-list-item.scss and UserPlaylists.css.
const phoneControls = usePhoneLayout('(max-width: 680px)')

const sortByOptions = computed(() => SORT_BY_VALUES.map((value, index) => ({
  label: sortByNames.value[index],
  value,
  active: value === sortBy.value
})))

const sortByMobileActions = computed(() => sortByOptions.value.map(({ label, value, active }) => ({
  label,
  icon: active ? ['fas', 'check'] : undefined,
  type: 'radio',
  checked: active,
  enabled: true,
  run: () => updateUserPlaylistsSortBy(value)
})))

const cachedCollator = computed(() => new Intl.Collator([locale.value, 'en'], { sensitivity: 'base' }))

/** @type {import('vue').ComputedRef<any[]>} */
const allPlaylists = computed(() => {
  /** @type {any[]} */
  const playlists = [
    ...store.getters.getAllPlaylists,
    ...store.getters.getPlaylistBookmarks
      .filter(isValidPlaylistBookmark)
      .map(playlistBookmarkToListData),
  ]

  return sortUserPlaylists(
    playlists,
    sortBy.value,
    tempCustomOrder.value ?? store.getters.getUserPlaylistsCustomOrder,
    cachedCollator.value,
    store.getters.getUserPlaylistsPinnedIds
  )
})

/** @type {import('vue').ComputedRef<import('../../helpers/playlist-groups').PlaylistGroup[]>} */
const playlistGroups = computed(() => store.getters.getPlaylistGroupList)
/** @type {import('vue').ComputedRef<string | null>} */
const activeGroupId = computed(() => store.getters.getActivePlaylistGroupId)
const activeGroup = computed(() => playlistGroups.value.find(group => group.id === activeGroupId.value) ?? null)

const groupTabs = computed(() => [
  { id: null, name: t('Subscription Groups.All') },
  ...playlistGroups.value,
  { id: UNGROUPED_PLAYLIST_GROUP_ID, name: t('User Playlists.Playlist Groups.Ungrouped') },
])

/** The playlists of the selected group */
const groupPlaylists = computed(() => {
  return filterPlaylistsByGroup(allPlaylists.value, playlistGroupKey, activeGroupId.value, playlistGroups.value)
})

/** @param {string | null} groupId */
function selectGroup(groupId) {
  store.dispatch('selectPlaylistGroup', groupId)
}

/** @type {import('vue').ShallowRef<{ group: import('../../helpers/playlist-groups').PlaylistGroup | null, playlistIds: string[] } | null>} */
const groupEditor = shallowRef(null)

/**
 * @param {import('../../helpers/playlist-groups').PlaylistGroup | null} group the group to edit, or `null` to create one
 * @param {string[]} [playlistIds] the playlists a new group starts with
 */
function openGroupEditor(group, playlistIds = []) {
  groupEditor.value = { group, playlistIds }
}

const groupBar = useTemplateRef('groupBar')

let createdGroupId = null

/** @param {string} groupId */
function selectCreatedGroup(groupId) {
  selectGroup(groupId)
  createdGroupId = groupId
}

const newGroupButton = useTemplateRef('newGroupButton')

/**
 * The button that opened the editor can be gone: the heading button once the
 * first group exists, and the edit button once its group is deleted. Focus
 * then moves to the new group's tab, or to All or the heading button. The page
 * is inert until the editor closes.
 */
async function closeGroupEditor() {
  const editedId = groupEditor.value?.group?.id ?? null
  groupEditor.value = null
  const groupId = createdGroupId
  createdGroupId = null
  const deleted = editedId !== null && !playlistGroups.value.some(group => group.id === editedId)
  if (groupId === null && !deleted) return
  await nextTick()
  if (groupBar.value) {
    groupBar.value.focusTab(groupId)
  } else {
    newGroupButton.value?.$el.querySelector('button')?.focus()
  }
}

// Lets the playlist cards add their playlist to a new group.
provide('openPlaylistGroupEditor', playlistIds => openGroupEditor(null, playlistIds))

const hasPlaylistBookmarks = computed(() => store.getters.getPlaylistBookmarks.some(isValidPlaylistBookmark))

const refreshPlaylistBookmarksTitle = computed(() => addKeyboardShortcutToActionTitle(
  t('User Playlists.Refresh Saved Playlists'),
  getConfiguredKeyboardShortcuts(store.getters.getKeyboardShortcuts).APP.SITUATIONAL.REFRESH
))

async function refreshBookmarks() {
  const result = await refreshPlaylistBookmarks()
  if (result?.failed > 0) {
    showToast({
      message: t('User Playlists.Saved Playlists Refresh Failed'),
      icon: ['fas', 'circle-exclamation'],
    })
  }
}

function toggleBookmarkRefresh() {
  if (playlistBookmarkRefreshState.running) {
    cancelPlaylistBookmarkRefresh()
  } else {
    refreshBookmarks()
  }
}

const canRefreshBookmarks = () => hasPlaylistBookmarks.value && !playlistBookmarkRefreshState.running
useFeedRefreshShortcut(canRefreshBookmarks, refreshBookmarks)
useTabLifecycle({
  // Without saved playlists, pulling reloads the tab as on other pages
  async pullToRefresh(request) {
    if ((isTabPresented && !isTabPresented.value) || !hasPlaylistBookmarks.value) return
    request.handled = true
    // Keep the pull indicator until the refresh finishes
    if (!playlistBookmarkRefreshState.running) await refreshBookmarks()
  }
})

// Lets the playlist cards on this page offer pinning to the top.
provide('canPinPlaylistsToTop', true)

/** @type {import('vue').Ref<string[] | null>} Order shown until a move is saved */
const tempCustomOrder = ref(null)
const canReorder = computed(() => sortBy.value === SORT_BY_OPTIONS.Custom && query.value === '')

/**
 * @param {string} id
 * @param {(index: number, lastIndex: number) => number} getTargetIndex
 */
async function movePlaylist(id, getTargetIndex) {
  const shownIds = groupPlaylists.value.map(playlistKey)
  const index = shownIds.indexOf(id)
  if (index === -1) return
  // Pinned playlists stay above the others, so moves stay within them.
  const pinnedIds = new Set(store.getters.getUserPlaylistsPinnedIds)
  const pinnedCount = shownIds.filter(key => pinnedIds.has(key)).length
  const [first, last] = pinnedIds.has(id) ? [0, pinnedCount - 1] : [pinnedCount, shownIds.length - 1]
  const targetIndex = Math.min(Math.max(getTargetIndex(index, shownIds.length - 1), first), last)
  if (targetIndex === index) return

  // The playlists of other groups keep their order
  const ids = moveItemByVisibleOffset(allPlaylists.value.map(playlistKey), shownIds, id, targetIndex - index)
  // Show the move before the setting is saved, so repeated keys build on it.
  tempCustomOrder.value = ids
  await store.dispatch('updateUserPlaylistsCustomOrder', ids)
  // The ref holds a reactive copy, so compare the original array.
  if (toRaw(tempCustomOrder.value) === ids) tempCustomOrder.value = null
}

const { draggedId: draggedPlaylistId, onPointerDown: startPlaylistDrag } = useGridReorder({
  itemSelector: '[data-playlist-drag-item]',
  handleSelector: '.grabBar',
  getId: item => item.dataset.videoId,
  commit: (id, order) => {
    const index = droppedIndex(groupPlaylists.value.map(playlistKey), id, order)
    // Another window can take the playlists beside the drop out of the group.
    if (index !== -1) return movePlaylist(id, () => index)
  }
})

const showRepairPrompt = ref(false)
const repairOptions = ref([])
const selectedPlaylistIds = ref([])
const repairPlaylists = computed(() => store.getters.getAllPlaylists.toSorted((a, b) => cachedCollator.value.compare(a.playlistName, b.playlistName)))
const allRepairPlaylistsSelected = computed(() => repairPlaylists.value.length > 0 && repairPlaylists.value.every(playlist => selectedPlaylistIds.value.includes(playlist._id)))
const selectAllOptions = computed({
  get: () => allRepairPlaylistsSelected.value ? ['all'] : [],
  set: options => { selectedPlaylistIds.value = options.includes('all') ? repairPlaylists.value.map(playlist => playlist._id) : [] }
})
const selectedRepairPlaylists = computed(() => repairPlaylists.value.filter(playlist => selectedPlaylistIds.value.includes(playlist._id)))

const repairUseCookies = computed(() => repairCookiesConfigured.value && repairOptions.value.includes('cookies'))
const showRepairCookieHint = computed(() => (process.env.IS_ELECTRON || process.env.IS_CAPACITOR) && !repairUseCookies.value && playlistRepairRecords(selectedRepairPlaylists.value).length > 500)
watch(showRepairPrompt, open => {
  if (open) {
    selectedPlaylistIds.value = []
    repairOptions.value = []
  }
})
watch(repairPlaylists, playlists => {
  selectedPlaylistIds.value = selectedPlaylistIds.value.filter(id => playlists.some(playlist => playlist._id === id))
})
const repairAction = useTemplateRef('repairAction')
const repairCancel = useTemplateRef('repairCancel')
const repairClose = useTemplateRef('repairClose')
const playlistHeading = useTemplateRef('playlistHeading')
const repairPhaseLabel = computed(() => ({
  checking: t('History.Repair Checking'),
  waiting: t('History.Repair Waiting'),
  retrying: t('History.Repair Retrying'),
  finished: t('History.Repair Finished'),
  stopped: t('History.Repair Stopped')
})[playlistRepairState.phase])
const repairProgressValue = computed(() => playlistRepairState.running && playlistRepairState.phase !== 'checking'
  ? undefined
  : playlistRepairState.checked)

function beginPlaylistRepair() {
  if (selectedPlaylistIds.value.length === 0 || metadataRepairBusy.value) return
  showRepairPrompt.value = false
  startPlaylistRepair({ playlistIds: [...selectedPlaylistIds.value], useCookies: repairUseCookies.value })
  nextTick(() => repairCancel.value?.$el.focus({ preventScroll: true }))
}

function closePlaylistRepairStatus() {
  if (playlistRepairState.running) return
  playlistRepairState.started = false
  nextTick(() => {
    // The icon button on phones wraps its button element.
    const action = repairAction.value?.$el
    const target = (action?.matches('button') ? action : action?.querySelector('button')) ?? playlistHeading.value
    target?.focus({ preventScroll: true })
  })
}

watch(() => playlistRepairState.running, running => {
  if (!running && document.activeElement === repairCancel.value?.$el) {
    nextTick(() => repairClose.value?.$el.focus({ preventScroll: true }))
  }
})

const fullData = computed(() => {
  return groupPlaylists.value.length < dataLimit.value
    ? groupPlaylists.value
    : groupPlaylists.value.slice(0, dataLimit.value)
})

const lowerCaseQuery = computed(() => query.value.toLowerCase())
const appliedQuery = ref('')

// Track only fields used by the applied search. An idle overview must not
// deep-watch thousands of saved videos, including in background tabs.
const filteredPlaylists = computed(() => {
  const needle = appliedQuery.value
  if (needle === '') return groupPlaylists.value
  const findMatchingVideos = doSearchPlaylistsWithMatchingVideos.value
  return groupPlaylists.value.filter(playlist => {
    if (typeof playlist.playlistName !== 'string') return false
    return playlist.playlistName.toLowerCase().includes(needle) ||
      (findMatchingVideos && playlist.videos.some(video => (
        video.author?.toLowerCase().includes(needle) || video.title.toLowerCase().includes(needle)
      )))
  })
})

watch(lowerCaseQuery, () => {
  searchDataLimit.value = 100
  filterPlaylistAsync()
})

watch(doSearchPlaylistsWithMatchingVideos, () => {
  searchDataLimit.value = 100
  filterPlaylistAsync()
  saveStateInRouter()
})

watch([fullData, filteredPlaylists], updatePlaylistResults)

/**
 * @param {'name_ascending' | 'name_descending' | 'latest_created_first' | 'earliest_created_first' | 'latest_updated_first' | 'earliest_updated_first' | 'latest_played_first' | 'earliest_played_first'} value
 */
function updateUserPlaylistsSortBy(value) {
  store.dispatch('updateUserPlaylistsSortBy', value)
}

/**
 * @param {string} query_
 * @param {string} [limit]
 * @param {boolean} [doSearchPlaylistsWithMatchingVideos_]
 * @param {boolean} [filterNow=false]
 */
function handleQueryChange(query_, limit = undefined, doSearchPlaylistsWithMatchingVideos_ = undefined, filterNow = false) {
  query.value = query_

  let newLimit = 100

  if (limit !== undefined) {
    const parsedLimit = parseInt(limit)

    if (!isNaN(parsedLimit)) {
      newLimit = parsedLimit
    }
  }

  searchDataLimit.value = newLimit

  if (doSearchPlaylistsWithMatchingVideos_ !== undefined) {
    doSearchPlaylistsWithMatchingVideos.value = doSearchPlaylistsWithMatchingVideos_
  }

  saveStateInRouter()

  if (filterNow) {
    filterPlaylist()
  } else {
    filterPlaylistAsync()
  }
}

function increaseLimit() {
  if (query.value !== '') {
    searchDataLimit.value += 100
    saveStateInRouter()
    filterPlaylist()
  } else {
    dataLimit.value += 100
    sessionStorage.setItem(dataLimitStorageKey, dataLimit.value.toFixed(0))
  }
}

function filterPlaylist() {
  filterPlaylistAsync.cancel()
  appliedQuery.value = lowerCaseQuery.value
  updatePlaylistResults()
}

function updatePlaylistResults() {
  if (appliedQuery.value === '') {
    activeData.value = fullData.value
    showLoadMoreButton.value = groupPlaylists.value.length > activeData.value.length
  } else {
    const matches = filteredPlaylists.value
    const searchDataLimit_ = searchDataLimit.value

    showLoadMoreButton.value = matches.length > searchDataLimit_
    activeData.value = matches.length < searchDataLimit_ ? matches : matches.slice(0, searchDataLimit_)
  }
}

const filterPlaylistAsync = debounce(filterPlaylist, 500)

function createNewPlaylist() {
  store.dispatch('showCreatePlaylistPrompt', { title: '' })
}

const router = useRouter()

async function saveStateInRouter() {
  const query_ = query.value

  let location

  if (query_ === '') {
    location = { path: '/userplaylists' }
  } else {
    location = {
      path: '/userplaylists',
      query: {
        query: query_,
        searchDataLimit: searchDataLimit.value.toFixed(0)
      }
    }

    if (doSearchPlaylistsWithMatchingVideos.value) {
      location.query.doSearchPlaylistsWithMatchingVideos = 'true'
    }
  }

  try {
    await router.replace({ ...location, state: { preserveScroll: true } })
  } catch (failure) {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      return
    }

    throw failure
  }
}

const route = useRoute()

const oldQuery = route.query.query
if (oldQuery != null && oldQuery !== '') {
  handleQueryChange(
    oldQuery,
    route.query.searchDataLimit,
    route.query.doSearchPlaylistsWithMatchingVideos === 'true',
    true
  )
} else {
  // Only display unfiltered data when no query used last time
  filterPlaylist()
}

const searchBar = useTemplateRef('searchBar')

/**
 * @param {KeyboardEvent} event
 */
function keyboardShortcutHandler(event) {
  ctrlFHandler(event, searchBar.value)
}

onMounted(() => {
  document.addEventListener('keydown', keyboardShortcutHandler)
})

onBeforeUnmount(() => {
  filterPlaylistAsync.cancel()
  document.removeEventListener('keydown', keyboardShortcutHandler)
})
</script>

<style scoped src="./UserPlaylists.css" />

<style scoped src="../../components/metadataRepair.css" />
