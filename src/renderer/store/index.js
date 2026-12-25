import { createStore } from 'vuex'
// import createPersistedState from 'vuex-persistedstate'

import aiSlopList from './modules/ai-slop-list'
import downloads from './modules/downloads'
import history from './modules/history'
import recommendations from './modules/recommendations'
import invidious from './modules/invidious'
import playlists from './modules/playlists'
import profiles from './modules/profiles'
import settings, { isSettingSyncEnabled, isSettingSyncable, profileSettingsPlugin, settingSyncReason, sharedSettingValue } from './modules/settings'
import searchHistory from './modules/search-history'
import subscriptionCache from './modules/subscription-cache'
import subscriptionGroups from './modules/subscription-groups'
import playlistGroups from './modules/playlist-groups'
import utils from './modules/utils'
import player from './modules/player'
import tabs from './modules/tabs'
import watchStats from './modules/watch-stats'
import wellbeing, { shareWellbeingAcrossWindows } from './modules/wellbeing'
import watchQueue, { persistWatchQueue } from './modules/watch-queue'
import syncServer from './modules/sync-server-shell'
import { getProfileSyncSignature } from '../helpers/profile-sync'
import {
  SYNC_ACTION_REASONS,
  SYNC_MUTATION_REASONS,
  isRemoteSyncDispatch,
} from '../helpers/sync-server-scheduling'
import { historyChanges } from '../helpers/sync-history-changes.js'
import { playlistChanges } from '../helpers/sync-playlist-changes.js'
import { trackLocalSyncDeletions } from '../helpers/sync-deletions.js'
import { MAIN_PROFILE_ID } from '../../constants'
import { scopedActions } from '../helpers/dataScopeActions'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { dataScopeLoading } from '../helpers/sync-data-scope.js'

function syncOnLocalChanges(store) {
  const revisions = new Map()
  const actionRevisions = new WeakMap()
  const remoteActions = new WeakSet()
  // Tracked lazily: serializing all settings and subscriptions at startup is
  // wasted work when sync is off or before the first local edit runs.
  let trackingInitialized = false
  let profileValue = null
  const settingValues = new Map()
  const ensureTracking = state => {
    if (trackingInitialized) return
    trackingInitialized = true
    profileValue = getProfileSyncSignature(state.profiles?.profileList ?? [])
    for (const key of Object.keys(state.settings)) {
      if (isSettingSyncable(key)) {
        settingValues.set(key, JSON.stringify(sharedSettingValue(state.settings, key)))
      }
    }
  }
  const canSync = state => state.settings?.syncServerEnabled === true

  // Saves during playback change the history, but sync on their own schedule.
  const revisionReason = reason => reason === 'playbackHistory' ? 'history' : reason
  const incrementRevision = reason => {
    revisions.set(reason, (revisions.get(reason) ?? 0) + 1)
  }

  store.subscribe((mutation, state) => {
    if (!trackingInitialized) {
      if (!canSync(state)) return
      ensureTracking(state)
    }
    const reason = SYNC_MUTATION_REASONS.get(mutation.type)
    if (reason === 'profiles' || reason === 'profilesOrSubscriptions' || mutation.type === 'setProfileList') {
      const value = getProfileSyncSignature(state.profiles?.profileList ?? [])
      if (reason && value !== profileValue) incrementRevision(reason)
      profileValue = value
    } else if (reason) incrementRevision(reason)

    if (mutation.type.startsWith('set')) {
      const setting = mutation.type.charAt(3).toLowerCase() + mutation.type.slice(4)
      if (isSettingSyncable(setting)) {
        // Sync uploads the shared values, also while a profile shows its own.
        const value = JSON.stringify(sharedSettingValue(state.settings, setting))
        if (settingValues.get(setting) !== value) incrementRevision(settingSyncReason(setting))
        settingValues.set(setting, value)
      }
    }
  })

  store.subscribeAction({
    before: action => {
      if (isRemoteSyncDispatch()) remoteActions.add(action)
      const setting = action.type.startsWith('update')
        ? action.type.charAt(6).toLowerCase() + action.type.slice(7)
        : ''
      const reason = isSettingSyncable(setting)
        ? settingSyncReason(setting)
        : SYNC_ACTION_REASONS.get(action.type)
      if (reason) {
        // Tracking the values starts with sync. Recording the revision without
        // it still schedules an edit that commits after sync is turned on.
        if (!trackingInitialized && canSync(store.state)) ensureTracking(store.state)
        actionRevisions.set(action, revisions.get(revisionReason(reason)) ?? 0)
      }
    },
    after: action => {
      if (remoteActions.has(action) || !actionRevisions.has(action)) return
      const setting = action.type.startsWith('update')
        ? action.type.charAt(6).toLowerCase() + action.type.slice(7)
        : ''
      const syncableSetting = isSettingSyncable(setting)
      const reason = syncableSetting ? settingSyncReason(setting) : SYNC_ACTION_REASONS.get(action.type)
      if (reason && (revisions.get(revisionReason(reason)) ?? 0) !== actionRevisions.get(action)) {
        const syncEnabled = isSettingSyncEnabled(store.state.settings, setting)
        if (!syncableSetting || syncEnabled) {
          store.dispatch('scheduleSyncServer', reason)
        }
      }
    },
  })
}

function trackLibraryChanges(store) {
  store.subscribe(mutation => {
    if (Object.hasOwn(history.mutations, mutation.type)) historyChanges.record(mutation)
    else if (Object.hasOwn(playlists.mutations, mutation.type)) playlistChanges.record(mutation.type)
  })
}

function reloadRecommendationEvidenceAfterHistoryRemoval(store) {
  store.subscribe(mutation => {
    if (!store.getters.getRecommendationEpoch) return
    // Persistence can remove evidence and change its epoch even when no cached
    // history IDs disappear, such as clearing empty history with saved feedback.
    const mayRemoveHistory = mutation.type === 'setHistoryCacheSorted' ||
      mutation.type === 'removeFromHistoryCacheById' ||
      (mutation.type === 'removeMultipleFromHistoryCache' && mutation.payload.length > 0) ||
      (mutation.type === 'applyHistorySyncChanges' && mutation.payload.deletions.length > 0)
    if (mayRemoveHistory) {
      store.dispatch('loadRecommendations').catch(error => console.error('Could not reload recommendation evidence', error))
    }
  })
}

const confirmLocalSyncDeletions = trackLocalSyncDeletions({
  isRemoteDispatch: isRemoteSyncDispatch,
  mainProfileId: MAIN_PROFILE_ID,
  dataScope: () => dataScopeLoading() ? undefined : getDataScope(),
})

// These show the data of the active data scope, see `scopedActions`.
function withScopedActions(module) {
  return { ...module, actions: scopedActions(module.actions) }
}

export default createStore({
  modules: {
    aiSlopList,
    downloads,
    history: withScopedActions(history),
    recommendations: withScopedActions(recommendations),
    invidious,
    playlists: withScopedActions(playlists),
    profiles,
    settings,
    searchHistory: withScopedActions(searchHistory),
    subscriptionCache,
    subscriptionGroups,
    playlistGroups,
    utils,
    player,
    tabs,
    watchStats: withScopedActions(watchStats),
    wellbeing,
    watchQueue,
    syncServer,
  },

  // Detects unsafe changes to the store state e.g. outside of mutations
  // but we have to turn it off despite its usefulness as we have so much data in the store
  // that it causes a noticable slow-down :(
  strict: false,
  plugins: [profileSettingsPlugin, syncOnLocalChanges, trackLibraryChanges, confirmLocalSyncDeletions, reloadRecommendationEvidenceAfterHistoryRemoval, persistWatchQueue, shareWellbeingAcrossWindows]

  // TODO: Enable when deploy
  // plugins: [createPersistedState()]
})
