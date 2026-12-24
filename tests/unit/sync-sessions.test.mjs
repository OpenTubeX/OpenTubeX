import * as releasedClient from '../helpers/released-sync-sessions.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getOtherDeviceSessions,
  getPreviousSyncSessions,
  getSyncTabRoute,
  mergeSyncSessions,
  normalizeSyncSessionsDocument,
  removeSyncSession,
} from '../../src/renderer/helpers/sync-sessions.js'

const session = (id, updatedAt, url = `https://opentubex.local/${id}`) => ({
  sessionId: id,
  updatedAt,
  activeTabId: `${id}-tab`,
  tabs: [{ id: `${id}-tab`, url }],
})

test('extracts synced routes from desktop, mobile, and relative URLs', () => {
  const route = '/watch/video?timestamp=42&list=PL123#details'
  for (const prefix of [
    'app://bundle/index.html#',
    'app://bundle/#',
    'http://localhost:9080/#',
    'https://localhost',
    'capacitor://localhost',
    '',
  ]) {
    assert.equal(getSyncTabRoute(`${prefix}${route}`), route)
  }
  assert.equal(getSyncTabRoute('app://bundle/index.html#/subscriptions'), '/subscriptions')
  assert.equal(getSyncTabRoute('https://localhost/watch/video#/details'), '/watch/video#/details')
  assert.equal(getSyncTabRoute('/search/a%20b?searchQuery=a%2Fb'), '/search/a%20b?searchQuery=a%2Fb')
  for (const value of [null, undefined, '', {}, 'https://[invalid']) {
    assert.equal(getSyncTabRoute(value), '/')
  }
})

test('moves this device tab sets from its old local ID to its account-session ID', () => {
  const local = session('local', 2)
  const remote = session('remote', 1)
  const result = mergeSyncSessions({
    localSessions: [local],
    remoteValue: {
      version: 1,
      mode: 'separate',
      devices: {
        'old-local-id': { platform: 'desktop', sessions: [local] },
        'remote-account-id': { platform: 'mobile', sessions: [remote] },
      },
      shared: [],
    },
    deviceId: 'current-account-id',
    legacyDeviceIds: ['old-local-id'],
    platform: 'desktop',
    preferredMode: 'separate',
  })

  assert.deepEqual(result.document.devices['current-account-id'].sessions, [local])
  assert.equal(result.document.devices['old-local-id'], undefined)
  assert.deepEqual(result.otherDeviceSessions, [{
    ...remote,
    syncDeviceId: 'remote-account-id',
    syncPlatform: 'mobile',
  }])
})

test('merges legacy tab sets into an existing account-session device', () => {
  const current = session('current', 3)
  const duplicate = session('duplicate', 2)
  const legacyOnly = session('legacy-only', 1)
  const result = mergeSyncSessions({
    localSessions: [current, duplicate],
    remoteValue: {
      version: 1,
      mode: 'separate',
      devices: {
        'current-account-id': {
          platform: 'desktop',
          sessions: [current, duplicate],
        },
        'old-local-id': {
          platform: 'desktop',
          sessions: [session('duplicate', 1), legacyOnly],
        },
      },
      shared: [],
    },
    deviceId: 'current-account-id',
    legacyDeviceIds: ['old-local-id'],
    platform: 'desktop',
    preferredMode: 'separate',
  })

  assert.deepEqual(result.document.devices['current-account-id'].sessions, [
    current,
    duplicate,
    legacyOnly,
  ])
  assert.equal(result.document.devices['old-local-id'], undefined)
})

test('treats legacy session arrays as a separate desktop device', () => {
  const document = normalizeSyncSessionsDocument([session('desktop', 1)])
  assert.equal(document.mode, 'separate')
  assert.deepEqual(document.devices['legacy-desktop'].sessions, [session('desktop', 1)])
})

test('keeps mobile and desktop sessions separate by default', () => {
  // Released desktop versions synced window titles
  const desktop = session('desktop', 1)
  desktop.tabs[0].title = 'Test video - OpenTubeX'
  const result = mergeSyncSessions({
    localSessions: [session('mobile', 2)],
    remoteValue: [desktop],
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'separate',
  })

  assert.deepEqual(result.sessionsToApply, [session('mobile', 2)])
  assert.equal(result.otherDeviceSessions[0].sessionId, 'desktop')
  assert.equal(result.otherDeviceSessions[0].syncPlatform, 'desktop')
  assert.equal(result.otherDeviceSessions[0].tabs[0].title, 'Test video')
  assert.deepEqual(result.document.devices['legacy-desktop'].sessions, [desktop], 'the synced document is left as is')
})

test('removes one synced tab set and drops an empty device', () => {
  const value = {
    version: 1,
    mode: 'separate',
    devices: {
      desktop: {
        platform: 'desktop',
        sessions: [session('keep', 1), session('remove', 2)],
      },
      phone: {
        platform: 'mobile',
        sessions: [session('phone', 3)],
      },
    },
    shared: [],
  }

  const withOneRemoved = removeSyncSession(value, 'desktop', 'remove')
  assert.deepEqual(withOneRemoved.devices.desktop.sessions, [session('keep', 1)])
  assert.deepEqual(withOneRemoved.deletedSessions.desktop, ['remove'])
  assert.deepEqual(value.devices.desktop.sessions, [session('keep', 1), session('remove', 2)])

  const withoutPhone = removeSyncSession(withOneRemoved, 'phone', 'phone')
  assert.equal(withoutPhone.devices.phone, undefined)
  assert.deepEqual(withoutPhone.deletedSessions.phone, ['phone'])
})

test('records a deletion after a concurrent sync already removed the device', () => {
  const value = {
    version: 1,
    mode: 'separate',
    devices: {},
    shared: [],
  }

  const removed = removeSyncSession(value, 'missing-phone', 'stale-session')
  assert.deepEqual(removed.deletedSessions['missing-phone'], ['stale-session'])
})

test('keeps a deleted tab set from returning while its owning device still has it open', () => {
  const retained = session('retained-on-phone', 1)
  const previous = {
    version: 1,
    mode: 'separate',
    devices: {
      phone: { platform: 'mobile', sessions: [retained] },
    },
    shared: [],
  }
  const deleted = removeSyncSession(previous, 'phone', retained.sessionId)

  const firstSync = mergeSyncSessions({
    localSessions: [retained],
    remoteValue: deleted,
    previousValue: previous,
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'separate',
  })
  assert.deepEqual(firstSync.sessionsToApply, [])
  assert.deepEqual(firstSync.document.devices.phone.sessions, [])
  assert.deepEqual(firstSync.document.deletedSessions.phone, [retained.sessionId])

  const secondSync = mergeSyncSessions({
    localSessions: [session(retained.sessionId, 2)],
    remoteValue: firstSync.document,
    previousValue: firstSync.document,
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'separate',
  })
  assert.deepEqual(secondSync.sessionsToApply, [])
  assert.deepEqual(secondSync.document.devices.phone.sessions, [])
  assert.deepEqual(secondSync.document.deletedSessions.phone, [retained.sessionId])

  const afterLocalClose = mergeSyncSessions({
    localSessions: [],
    remoteValue: secondSync.document,
    previousValue: secondSync.document,
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'separate',
  })
  assert.equal(afterLocalClose.document.deletedSessions.phone, undefined)
})

test('claims an upgraded desktop legacy session instead of showing it as another device', () => {
  const desktop = session('desktop', 3)
  const result = mergeSyncSessions({
    localSessions: [session('local', 2)],
    remoteValue: [desktop],
    deviceId: 'upgraded-desktop',
    platform: 'desktop',
    preferredMode: 'separate',
  })

  assert.deepEqual(result.sessionsToApply, [desktop])
  assert.deepEqual(result.document.devices['upgraded-desktop'].sessions, [desktop])
  assert.equal(result.document.devices['legacy-desktop'], undefined)
  assert.deepEqual(result.otherDeviceSessions, [])
})

test('claims legacy desktop tabs after a mobile-first versioned migration', () => {
  const legacy = session('desktop-before-upgrade', 3)
  const mobileMigration = mergeSyncSessions({
    localSessions: [],
    remoteValue: [legacy],
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'separate',
  })

  assert.deepEqual(mobileMigration.document.devices['legacy-desktop'].sessions, [legacy])

  const desktopMigration = mergeSyncSessions({
    localSessions: [session('temporary-desktop-tab', 4)],
    remoteValue: mobileMigration.document,
    deviceId: 'upgraded-desktop',
    platform: 'desktop',
    preferredMode: 'separate',
  })

  assert.deepEqual(desktopMigration.sessionsToApply, [legacy])
  assert.deepEqual(desktopMigration.document.devices['upgraded-desktop'].sessions, [legacy])
  assert.equal(desktopMigration.document.devices['legacy-desktop'], undefined)
  assert.deepEqual(desktopMigration.otherDeviceSessions, [])
})

test('does not claim legacy tabs over an existing desktop session or named device', () => {
  const legacy = session('legacy', 1)
  const current = session('current', 2)
  const named = session('named', 3)
  const remoteValue = {
    version: 1,
    mode: 'separate',
    devices: {
      'legacy-desktop': { platform: 'desktop', sessions: [legacy] },
      'current-desktop': { platform: 'desktop', sessions: [current] },
      'named-desktop': { platform: 'desktop', sessions: [named] },
    },
    shared: [],
  }

  const result = mergeSyncSessions({
    localSessions: [current],
    remoteValue,
    deviceId: 'current-desktop',
    platform: 'desktop',
    preferredMode: 'separate',
  })

  assert.deepEqual(result.document.devices['legacy-desktop'].sessions, [legacy])
  assert.deepEqual(result.document.devices['current-desktop'].sessions, [current])
  assert.deepEqual(result.document.devices['named-desktop'].sessions, [named])
})

test('an explicit shared mode mirrors the newest shared session set', () => {
  const previous = {
    version: 1,
    mode: 'shared',
    devices: { phone: { platform: 'mobile', sessions: [session('mobile', 2)] } },
    shared: [session('desktop', 3)],
  }
  const remote = structuredClone(previous)
  remote.shared = [session('desktop-new', 5)]

  const result = mergeSyncSessions({
    localSessions: [session('mobile', 2)],
    remoteValue: remote,
    previousValue: previous,
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'shared',
  })

  assert.deepEqual(result.sessionsToApply, [session('desktop-new', 5)])
})

// A desktop with two windows, and the phone that shows the tabs of the first
function createSharedDevices() {
  const url = route => `app://bundle/index.html#${route}`
  const tab = (id, route, extra) => ({
    id, url: url(route), title: id, isPinned: false, color: null, groupId: null, automaticallyUnloaded: false, isUnloaded: true, ...extra
  })
  const desktop = [
    {
      sessionId: 'win-1',
      updatedAt: 10,
      activeTabId: 'a',
      groups: [{ id: 'g', name: 'Research', color: 'blue' }],
      tabs: [tab('a', '/watch/a', { color: 'red', isUnloaded: false }), tab('b', '/search/x%20y?type=video', { groupId: 'g' })],
    },
    { sessionId: 'win-2', updatedAt: 9, activeTabId: 'c', groups: [], tabs: [tab('c', '/history')] },
  ]
  const phoneTab = (id, route, extra) => ({ id, url: `https://localhost${route}`, title: id, isPinned: false, ...extra })
  const phone = [{ sessionId: 'win-1', updatedAt: 20, activeTabId: 'a', tabs: [phoneTab('a', '/watch/a'), phoneTab('b', '/search/x%20y?type=video')] }]
  const shared = { version: 1, mode: 'shared', devices: {}, shared: desktop, deletedSessions: {} }
  const sync = (platform, localSessions, remoteValue, previousValue = shared) => mergeSyncSessions({
    localSessions, remoteValue, previousValue, deviceId: platform, platform, preferredMode: 'shared',
  })
  return { desktop, phone, phoneTab, shared, sync, tab }
}

test('an unchanged phone keeps the shared windows, groups and colors, and applies nothing', () => {
  const { phone, shared, sync } = createSharedDevices()
  const result = sync('mobile', phone, shared)
  assert.deepEqual(result.document.shared, shared.shared)
  assert.deepEqual(result.sessionsToApply, phone)

  // A phone that updates the app still names its tabs like before
  const updated = sync('mobile', [{ ...phone[0], sessionId: 'mobile' }], shared)
  assert.deepEqual(updated.document.shared, shared.shared)
})

test('tabs a phone opens, closes and changes keep the groups, colors and other windows of the shared set', () => {
  const { desktop, phone, phoneTab, shared, sync, tab } = createSharedDevices()
  phone[0].tabs = [phoneTab('b', '/channel/b', { isPinned: true }), phoneTab('new', '/home')]
  phone[0].activeTabId = 'new'
  const { document, sessionsToApply } = sync('mobile', phone, shared)
  assert.deepEqual(document.shared[1], desktop[1])
  assert.deepEqual(document.shared[0].groups, desktop[0].groups)
  assert.equal(document.shared[0].activeTabId, 'new')
  assert.deepEqual(document.shared[0].tabs.map(({ id, groupId, isPinned }) => ({ id, groupId, isPinned })), [
    // Pinned tabs leave their group, like on desktop
    { id: 'b', groupId: null, isPinned: true },
    { id: 'new', groupId: undefined, isPinned: false },
  ])
  assert.equal(getSyncTabRoute(document.shared[0].tabs[0].url), '/channel/b')
  assert.deepEqual(sessionsToApply, phone)

  // While the desktop used its second window
  const other = { ...desktop[1], updatedAt: 15, activeTabId: 'd', tabs: [tab('d', '/stats')] }
  const concurrent = sync('mobile', phone, { ...shared, shared: [desktop[0], other] })
  assert.deepEqual(concurrent.document.shared, [document.shared[0], other])

  // A phone with an earlier version uploads only its own tabs
  const onDesktop = sync('desktop', desktop, { ...document, shared: [{ ...phone[0], sessionId: 'mobile' }] })
  assert.deepEqual(onDesktop.sessionsToApply.map(session => session.sessionId), ['win-1', 'win-2'])
  assert.deepEqual(onDesktop.sessionsToApply[0].groups, desktop[0].groups)
})

test('a tab that a desktop moved stays in one window when a phone changes the window it left', () => {
  const { desktop, phone, phoneTab, shared, sync, tab } = createSharedDevices()
  const [first, second] = desktop
  phone[0].tabs[0] = phoneTab('a', '/watch/other')
  const merge = remote => sync('mobile', phone, { ...shared, shared: remote }).document.shared
    .map(({ sessionId, tabs }) => [sessionId, tabs.map(({ id, url }) => `${id} ${getSyncTabRoute(url)}`)])
  const shown = ['win-1', ['a /watch/other', 'b /search/x%20y?type=video']]

  // The desktop moved a tab to its other window, which it also uses otherwise
  const other = { ...second, updatedAt: 15, tabs: [tab('b', '/search/x%20y?type=video'), tab('d', '/stats')] }
  assert.deepEqual(merge([{ ...first, tabs: [first.tabs[0]] }, other]), [shown, ['win-2', ['d /stats']]])
  // Then it closed the window
  assert.deepEqual(merge([other]), [['win-2', ['d /stats']], shown])
})

test('saved windows that are not open belong to the shared set, but not to the tabs of their device', () => {
  const { desktop: [opened, unopened], shared } = createSharedDevices()
  const merge = remoteValue => mergeSyncSessions({
    localSessions: [opened],
    unopenedSessions: [unopened],
    remoteValue,
    previousValue: shared,
    deviceId: 'desktop',
    platform: 'desktop',
    preferredMode: 'shared',
  })
  const { document, sessionsToApply } = merge(shared)
  assert.deepEqual(document.shared, shared.shared)
  assert.deepEqual(sessionsToApply, shared.shared)
  assert.deepEqual(document.devices.desktop.sessions, [opened])

  // Another device turned shared tabs off meanwhile
  const separate = merge({ ...shared, mode: 'separate' })
  assert.equal(separate.mode, 'separate')
  assert.deepEqual(separate.document.devices.desktop.sessions, [opened])
  assert.deepEqual(separate.sessionsToApply, [opened])
})

test('a tab that is in two windows after a failed save stays in the newer one', () => {
  const { desktop: [first, second], shared, sync } = createSharedDevices()
  const moved = { ...second, updatedAt: 15, tabs: [...second.tabs, ...first.tabs] }
  const remote = { ...shared, shared: [moved] }
  const result = sync('desktop', [first, moved], remote)
  assert.deepEqual(result.document.shared, [moved])
  assert.deepEqual(result.sessionsToApply, [moved])
})

test('a phone keeps the other windows of a set from a desktop without tab groups', () => {
  const { desktop, phone, phoneTab, shared, sync } = createSharedDevices()
  const ungrouped = { ...shared, shared: desktop.map(({ groups, ...item }) => item) }
  phone[0].tabs.push(phoneTab('new', '/home'))
  const { document } = sync('mobile', phone, ungrouped, ungrouped)
  assert.deepEqual(document.shared.map(item => item.tabs.map(({ id }) => id)), [['a', 'b', 'new'], ['c']])
})

test('shared tabs settle while each device loads other tabs and orders its windows differently', () => {
  const { desktop, shared, sync } = createSharedDevices()
  const other = structuredClone(desktop).reverse()
  other[1].tabs[0].isUnloaded = true
  other[1].tabs[1].isUnloaded = false
  other[0].tabs[0].title = 'Verlauf'
  const devices = [structuredClone(desktop), other]
  const previous = [shared, shared]
  let remote = shared
  for (let round = 0; round < 6; round++) {
    const device = round % 2
    const result = sync('desktop', devices[device], remote, previous[device])
    assert.equal(result.sessionsToApply.length, 2)
    assert.deepEqual(result.sessionsToApply, devices[device], 'nothing to apply')
    assert.deepEqual(result.document.shared, shared.shared, 'nothing to upload')
    previous[device] = remote = result.document
  }
})

test('a device takes over the tabs of the device that turned shared tabs on, even with newer tabs of its own', () => {
  const { desktop, shared, sync } = createSharedDevices()
  const local = [{ ...session('desktop', 50), groups: [] }]
  const separate = { ...shared, mode: 'separate', shared: [] }
  const result = mergeSyncSessions({
    localSessions: local,
    remoteValue: shared,
    previousValue: separate,
    deviceId: 'desktop',
    platform: 'desktop',
    preferredMode: 'separate',
  })
  assert.equal(result.mode, 'shared')
  assert.deepEqual(result.sessionsToApply, desktop)
  assert.deepEqual(sync('desktop', result.sessionsToApply, result.document, result.document).document.shared, desktop)
})

test('switching to shared mode publishes the local tabs intentionally', () => {
  const previous = {
    version: 1,
    mode: 'separate',
    devices: { phone: { platform: 'mobile', sessions: [session('mobile-old', 1)] } },
    shared: [session('desktop', 5)],
  }

  const result = mergeSyncSessions({
    localSessions: [session('mobile-new', 6)],
    remoteValue: previous,
    previousValue: previous,
    deviceId: 'phone',
    platform: 'mobile',
    preferredMode: 'shared',
  })

  assert.equal(result.mode, 'shared')
  assert.deepEqual(result.sessionsToApply, [session('mobile-new', 6)])
})

test('restores migrated desktop tabs from the saved sync snapshot', () => {
  const desktop = session('desktop', 1)
  const savedSnapshot = normalizeSyncSessionsDocument([desktop])

  assert.deepEqual(getOtherDeviceSessions(savedSnapshot, 'phone'), [{
    ...desktop,
    syncDeviceId: 'legacy-desktop',
    syncPlatform: 'desktop',
  }])
})

test('uses legacy sessions as the baseline when the versioned snapshot is null', () => {
  const previousSessions = [session('previous', 1)]
  const localSessions = [session('local', 3)]
  const remoteValue = {
    version: 1,
    mode: 'separate',
    devices: {
      desktop: { platform: 'desktop', sessions: [session('remote', 2)] },
    },
    shared: [],
  }
  const previousValue = getPreviousSyncSessions({
    sessions: previousSessions,
    sessionsV2: null,
  })

  const result = mergeSyncSessions({
    localSessions,
    remoteValue,
    previousValue,
    deviceId: 'desktop',
    platform: 'desktop',
    preferredMode: 'separate',
  })

  assert.deepEqual(result.sessionsToApply, localSessions)
})

for (const retainedSnapshot of [false, true]) {
  test(`a new login reclaims a tombstoned mobile session with ${retainedSnapshot ? 'a retained' : 'no'} snapshot`, () => {
    const local = session('mobile', 2)
    const previous = normalizeSyncSessionsDocument({
      devices: {
        phone: { platform: 'mobile', sessions: [local] },
        laptop: { platform: 'desktop', sessions: [session('laptop', 1)] },
      }
    })
    let remote = removeSyncSession(previous, 'phone', 'mobile', { revokedAccountSessionId: 'old-login' })
    remote = removeSyncSession(remote, 'other-phone', 'mobile')
    const merged = mergeSyncSessions({
      localSessions: [local],
      remoteValue: remote,
      previousValue: retainedSnapshot ? previous : null,
      deviceId: 'phone',
      platform: 'mobile',
      preferredMode: 'separate',
      reclaimDeviceSessions: true,
    })
    assert.deepEqual(merged.document.devices.phone.sessions, [local])
    assert.equal(merged.document.deletedSessions.phone, undefined)
    assert.deepEqual(merged.document.deletedSessions['other-phone'], ['mobile'])
    assert.deepEqual(merged.document.devices.laptop, previous.devices.laptop)
    const again = mergeSyncSessions({
      localSessions: [local],
      remoteValue: merged.document,
      previousValue: merged.document,
      deviceId: 'phone',
      platform: 'mobile',
      preferredMode: 'separate',
    })
    assert.deepEqual(again.document.devices.phone.sessions, [local])
  })
}

test('a new desktop login preserves intentional deletions while reclaiming revoked sets', () => {
  const platform = 'desktop'
  const local = [session('deleted', 2), session('revoked', 2)]
  const previous = normalizeSyncSessionsDocument({ devices: { device: { platform, sessions: local } } })
  let remote = removeSyncSession(previous, 'device', 'deleted')
  remote = removeSyncSession(remote, 'device', 'revoked', { revokedAccountSessionId: 'old-login' })
  const merged = mergeSyncSessions({
    localSessions: local,
    remoteValue: remote,
    previousValue: previous,
    deviceId: 'device',
    platform,
    reclaimDeviceSessions: true
  })
  assert.deepEqual(merged.document.devices.device.sessions, [local[1]])
  assert.deepEqual(merged.document.deletedSessions.device, ['deleted'])
  assert.equal(merged.document.deletedSessions['revoked:device'], undefined)
})

test('an intentional deletion overrides a revocation marker before reauthentication', () => {
  const local = [session('mobile', 2)]
  let remote = removeSyncSession({}, 'phone', 'mobile', { revokedAccountSessionId: 'old-login' })
  remote = removeSyncSession(remote, 'phone', 'mobile')
  const merged = mergeSyncSessions({
    localSessions: local,
    remoteValue: remote,
    deviceId: 'phone',
    platform: 'mobile',
    reclaimDeviceSessions: true
  })
  assert.deepEqual(merged.document.devices.phone.sessions, [])
  assert.deepEqual(merged.document.deletedSessions.phone, ['mobile'])
})

test('reclamation preserves an existing remote window alongside the revoked local window', () => {
  const local = session('revoked-window', 2)
  const newer = session('new-window', 3)
  const remote = removeSyncSession({ devices: { desktop: { platform: 'desktop', sessions: [newer] } } },
    'desktop', local.sessionId, { revokedAccountSessionId: 'old-login' })
  const result = mergeSyncSessions({
    localSessions: [local],
    remoteValue: remote,
    previousValue: { devices: { desktop: { platform: 'desktop', sessions: [local] } } },
    deviceId: 'desktop',
    platform: 'desktop',
    reclaimDeviceSessions: true
  })
  assert.deepEqual(result.sessionsToApply, [newer, local])
  assert.deepEqual(result.document.devices.desktop.sessions, [newer, local])
  assert.equal(result.document.deletedSessions['revoked:desktop'], undefined)
})

test('revocation cleanup cannot reclassify an intentional deletion', () => {
  const remote = removeSyncSession(removeSyncSession({}, 'phone', 'mobile'), 'phone', 'mobile', { revokedAccountSessionId: 'old-login' })
  assert.equal(remote.deletedSessions['revoked:phone'], undefined)
})

test('a revoked mobile set can be reclaimed after a released client syncs', () => {
  const platform = 'mobile'
  const local = [session('revoked', 2), session('deleted', 2)]
  const initial = normalizeSyncSessionsDocument({
    devices: {
      owner: { platform, sessions: local },
      older: { platform: 'desktop', sessions: [session('older', 1)] },
    }
  })
  let revoked = removeSyncSession(initial, 'owner', 'revoked', { revokedAccountSessionId: 'old-login' })
  revoked = releasedClient.removeSyncSession(revoked, 'owner', 'deleted')
  const roundTrip = releasedClient.mergeSyncSessions({
    remoteValue: revoked,
    previousValue: initial,
    localSessions: [session('older', 3)],
    deviceId: 'older',
    platform: 'desktop',
    preferredMode: 'separate'
  }).document
  const result = mergeSyncSessions({
    remoteValue: roundTrip,
    previousValue: initial,
    localSessions: local,
    deviceId: 'owner',
    platform,
    reclaimDeviceSessions: true
  })
  assert.deepEqual(result.document.devices.owner.sessions, [local[0]])
  assert.deepEqual(result.document.deletedSessions.owner, ['deleted'])
  assert.deepEqual(result.document.devices.older.sessions, [session('older', 3)])
})

test('an updated explicit Delete overrides revocation after an older client round trip', () => {
  const local = [session('mobile', 2)]
  const initial = normalizeSyncSessionsDocument({
    devices: {
      phone: { platform: 'mobile', sessions: local },
      older: { platform: 'desktop', sessions: [session('older', 1)] },
    }
  })
  const revoked = removeSyncSession(initial, 'phone', 'mobile', { revokedAccountSessionId: 'old-login' })
  const roundTrip = releasedClient.mergeSyncSessions({
    remoteValue: revoked,
    localSessions: [session('older', 2)],
    deviceId: 'older',
    platform: 'desktop'
  }).document
  const deleted = removeSyncSession(roundTrip, 'phone', 'mobile')
  const result = mergeSyncSessions({
    remoteValue: deleted,
    localSessions: local,
    deviceId: 'phone',
    platform: 'mobile',
    reclaimDeviceSessions: true
  })
  assert.deepEqual(result.document.devices.phone.sessions, [])
  assert.deepEqual(result.document.deletedSessions.phone, ['mobile'])
  assert.equal(result.document.deletedSessions['revoked:phone'], undefined)
})

test('revocation classification is discarded when the primary tombstone is gone', () => {
  const document = normalizeSyncSessionsDocument({
    deletedSessions: {
      phone: ['mobile'], 'revoked:phone': ['mobile', 'closed'], 'revoked-login:phone': ['old-login'], 'revoked:desktop': ['closed-window'],
    }
  })
  assert.deepEqual(document.deletedSessions, { phone: ['mobile'], 'revoked:phone': ['mobile'], 'revoked-login:phone': ['old-login'] })
})

test('claiming legacy metadata preserves pending logins alongside intentional deletion', () => {
  const document = mergeSyncSessions({
    localSessions: [],
    remoteValue: {
      devices: { legacy: { platform: 'desktop', sessions: [] } },
      deletedSessions: {
        legacy: ['deleted'],
        'revoked-login:legacy': ['target-login'],
        'revoked-login:desktop': ['other-login'],
      },
    },
    deviceId: 'desktop',
    legacyDeviceIds: ['legacy'],
    platform: 'desktop'
  }).document
  assert.deepEqual(document.deletedSessions['revoked-login:desktop'], ['other-login', 'target-login'])
  assert.equal(document.deletedSessions['revoked-login:legacy'], undefined)
  assert.deepEqual(document.deletedSessions.desktop, undefined)
})
