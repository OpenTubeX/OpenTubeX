import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test, { before } from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

/** @type {(request: { url: string, method: string, data?: string }) => { status: number, data: object }} */
let answer
const { Capacitor } = globalThis
const { nativePromise } = Capacitor
Capacitor.PluginHeaders.push({ name: 'AndroidHttp', methods: ['request', 'abort'].map(name => ({ name, rtype: 'promise' })) })
Capacitor.nativePromise = async (plugin, method, options) => {
  if (plugin !== 'AndroidHttp') return nativePromise(plugin, method, options)
  return method === 'request' ? { url: options.url, headers: { 'content-type': 'application/json' }, ...answer(options) } : {}
}

const { default: store } = await import('../../src/renderer/store/index.js')
const { settingsApi, snapshot } = await import('../../src/nativeCore/api/settings.js')
const { settings: settingsDatastore } = await import('../../src/datastores/index.js')
const core = await connectNativeCore(settingsApi)

const root = new URL('../../', import.meta.url)
const tree = JSON.parse(readFileSync(new URL('android/app/src/nativeUi/res/raw/settings_tree.json', root), 'utf8'))
const LAYOUT = { phoneLayout: true, tabletLayout: false }
const CHANNEL = 'UCexamplechannel00000000'
const OTHER_CHANNEL = 'UCexamplechannel00000001'

let slices = 0
async function read(name, input = {}) {
  const id = `slice${slices++}`
  await core.call('slice.open', { id, name, input })
  const event = await until(() => core.events.findLast(({ event, data }) => event === 'slice' && data.id === id && data.value !== null))
  await core.call('slice.close', { id })
  return event.data.value
}

/** A picked file, whose content the core fetches by its address. */
const picked = (name, content) => ({ name, uri: `data:text/plain;base64,${Buffer.from(content).toString('base64')}` })

async function save(offer) {
  const parts = []
  for (let offset = 0; ;) {
    const part = Buffer.from(await core.call('settings.readOffer', { id: offer.id, offset }), 'base64')
    if (part.length === 0) break
    parts.push(part)
    offset += part.length
  }
  await core.call('settings.closeOffer', { id: offer.id, saved: true })
  return Buffer.concat(parts).toString()
}

before(async () => {
  // jsdom does not animate.
  document.getAnimations = () => []
  await store.dispatch('grabUserSettings')
  await store.dispatch('grabAllProfiles', 'All Channels')
})

test('the generated settings match their sources', () => {
  execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '_scripts/android/settingsTree.mjs', '--check'], { cwd: root, stdio: 'pipe' })
})

test('search results lead to rows and pages of the settings', async () => {
  const pages = new Map()
  const collect = (sections, place) => sections.forEach(section => {
    pages.set(place, [...(pages.get(place) ?? []), section.id, ...section.rows.map(({ id }) => id)])
    section.rows.forEach(row => row.subpages?.forEach(page => collect(page.sections, `${place}/${page.id}`)))
  })
  tree.categories.forEach(category => category.tabs.forEach(tab => collect(tab.sections, `${category.id}/${tab.id}`)))
  store.state.settings.useSponsorBlock = true
  for (const query of ['theme', 'speed', 'sponsor', 'category', 'password', 'history', 'sync', 'a']) {
    const { results } = await core.call('settings.search', { query, limit: 500, ...LAYOUT })
    assert.ok(results.length > 0, query)
    for (const { category, tab, subpages, row, section } of results) {
      const target = row ?? section
      if (subpages.length > 0) assert.ok(tab !== null, `${query}: ${subpages} without its tab`)
      if (target !== null) assert.ok(pages.get([category, tab, ...subpages].join('/'))?.includes(target), `${query}: ${target} in ${category}/${tab}`)
      else assert.ok(tree.categories.some(({ id }) => id === category), category)
    }
  }
})

test('a new setting is marked until the user has seen it', async () => {
  const id = 'showExactPublishDates'
  const layout = 'watchPageLayout'
  const search = async () => (await core.call('settings.search', { query: '#new', limit: 500, ...LAYOUT })).results.map(({ row }) => row)
  const saved = async () => (await settingsDatastore.findOneAsync({ _id: 'seenNewSettings' })).value
  const see = async seen => {
    await store.dispatch('updateSeenNewSettings', seen)
    return read('settings.newSettings')
  }
  // Nothing is new on a fresh installation.
  assert.deepEqual([await search(), await read('settings.newSettings')], [[], []])

  assert.deepEqual(await see([]), [id, layout])
  assert.ok((await search()).includes(id))
  await core.call('settings.change', { row: id, setting: id, value: !store.state.settings[id] })
  assert.deepEqual(await read('settings.newSettings'), [layout])
  assert.ok(!(await search()).includes(id))
  // This one has an updater of its own.
  await store.dispatch('updateWatchPageLayout', store.state.settings.watchPageLayout)
  assert.deepEqual(await read('settings.newSettings'), [])

  await see([])
  // Another window can have saved a mark that this one doesn't show yet.
  await settingsDatastore.updateAsync({ _id: 'seenNewSettings' }, { _id: 'seenNewSettings', value: [layout] }, { upsert: true })
  await core.call('settings.markNewSettingsSeen', { settings: [id] })
  assert.deepEqual(await saved(), [layout, id])

  await see([])
  await core.call('settings.markNewSettingsSeen', { settings: null })
  assert.deepEqual([await read('settings.newSettings'), await saved()], [[], [id, layout]])
})

test('secrets stay in the core, and imported files cannot set them', async () => {
  assert.equal(await core.call('settings.setPassword', { password: 'an example' }), true)
  const { settingsPassword } = snapshot()
  assert.equal(settingsPassword, true)
  assert.equal(await core.call('settings.checkPassword', { password: 'an example' }), true)
  assert.equal(await core.call('settings.checkPassword', { password: 'another' }), false)
  await core.call('settings.setPassword', { password: '' })

  await core.call('settings.importData', {
    kind: 'settings',
    files: [picked('settings.db', ['uiScale:125', 'settingsPassword:"x"', 'syncServerToken:"x"', 'proxyPassword:"x"'].map(line => {
      const [id, value] = line.split(':')
      return JSON.stringify({ _id: id, value: JSON.parse(value) })
    }).join('\n'))],
  })
  assert.equal(store.state.settings.uiScale, 125)
  for (const id of ['settingsPassword', 'syncServerToken', 'proxyPassword']) assert.equal(store.state.settings[id], '', id)
  const exported = await save(await core.call('settings.exportData', { kind: 'settings' }))
  assert.match(exported, /"uiScale","value":125/)
  assert.doesNotMatch(exported, /settingsPassword|syncServerToken|proxyPassword/)
})

test('the interface gets saved values the way the getters read them', async () => {
  const { settings } = store.state
  const saved = { ...settings }
  // As the own settings of a profile and older versions can bring them.
  Object.assign(settings, {
    landingPage: 'popular',
    navigationItems: ['home', 'history'],
    controlBarButtons: ['captions', 'gone', 'fullscreen'],
    hiddenPlayerMenuControls: ['captions', 'autoplay'],
    defaultCaptionSettings: '{"textColor":"#FFFF00","fontPercent":"1.5","edgeStyle":"dropshadow","anchor":"top-left"}',
    quickPlaybackSpeedBarOptions: '[{"speed":"0.75","name":null},{"speed":"fast"}]',
  })
  const shown = snapshot()
  const caption = JSON.parse(shown.defaultCaptionSettings)
  Object.assign(settings, saved)
  assert.equal(shown.landingPage, 'home')
  assert.equal(shown.controlBarButtons.includes('gone'), false)
  assert.deepEqual(shown.hiddenPlayerMenuControls, ['autoplay'])
  assert.partialDeepStrictEqual(caption, { fontColor: '#ff0', fontScaleFactor: 1.5, characterEdgeStyle: 'DROP_SHADOW', positionArea: 'TOP_LEFT' })
  assert.deepEqual(JSON.parse(shown.quickPlaybackSpeedBarOptions), [{ id: '', speed: 0.75, name: '' }])
})

test('imports merge with what is saved, and exports have it all', async () => {
  const profile = store.getters.getSubscriptionRootProfile
  await store.dispatch('updateProfile', { ...profile, subscriptions: [{ id: CHANNEL, name: 'First', thumbnail: null }] })
  await core.call('settings.importData', {
    kind: 'subscriptions',
    files: [picked('subscriptions.csv', `Channel ID,Channel URL,Channel title\n${CHANNEL},,Renamed\n${OTHER_CHANNEL},,"A, second"\n`)],
  })
  assert.deepEqual(store.getters.getSubscriptionRootProfile.subscriptions.map(({ id, name }) => [id, name]), [[CHANNEL, 'First'], [OTHER_CHANNEL, 'A, second']])
  const csv = await save(await core.call('settings.exportData', { kind: 'subscriptions', format: 'youtubenew' }))
  assert.match(csv, new RegExp(`${OTHER_CHANNEL},https://www.youtube.com/channel/${OTHER_CHANNEL},"A, second"`))
})

test('settings that follow from another one change with it', async () => {
  await core.call('settings.change', { row: 'confirmBefore', value: ['confirmCloseApp'] })
  assert.deepEqual([store.state.settings.confirmCloseApp, store.state.settings.confirmLoadMultipleTabs], [true, false])
  assert.equal(await core.call('settings.change', { row: 'sponsorBlockUrl', setting: 'sponsorBlockUrl', value: 'https://segments.example/api/' }), 'https://segments.example')
  await assert.rejects(core.call('settings.change', { row: 'peerTubeSearchServer', setting: 'peerTubeSearchServer', value: 'not a server' }))

  await core.call('settings.applyPreset', { row: 'dataSaver', preset: 'metered' })
  assert.equal((await read('settings.presets')).dataSaver, 'metered')
  await core.call('settings.change', { row: 'bufferAhead', setting: 'bufferAhead', value: 77 })
  assert.equal((await read('settings.presets')).dataSaver, 'metered')
  await core.call('settings.change', { row: 'bufferAhead', setting: 'bufferAhead', value: 10 })
  assert.equal((await read('settings.presets')).dataSaver, 'custom')
  await core.call('settings.resetAll', { settings: ['bufferAhead'] })
  assert.equal((await read('settings.presets')).dataSaver, 'metered')
})

test('data saver tells which settings save data and where they are, and turning it off keeps the others', async () => {
  await store.dispatch('updateDefaultQuality', '2160')
  await store.dispatch('updateThumbnailPreviewMode', 'off')
  const settings = await read('settings.dataSaver')
  assert.deepEqual(settings.map(({ place, savesData }) => [place.category, place.row, savesData]), [
    ['playback', 'defaultQuality', false],
    ['playback', 'meteredNetworkQualityLimit', true],
    ['appearance', 'thumbnailDataSaverMode', true],
    ['appearance', 'thumbnailPreviewMode', true],
    ['playback', 'bufferAhead', false],
  ])
  assert.deepEqual([settings[0].value, settings[4].value], ['4k', `${store.state.settings.bufferAhead}s`])

  await core.call('settings.applyPreset', { row: 'dataSaver', preset: 'off' })
  assert.equal((await read('settings.presets')).dataSaver, 'off')
  assert.equal(store.state.settings.defaultQuality, '2160')
  assert.notEqual(store.state.settings.thumbnailPreviewMode, 'off')
  await store.dispatch('resetSettingToDefault', 'defaultQuality')
})

test('a focus level stays while only settings differ that the focus page does not show', async () => {
  await core.call('settings.applyPreset', { row: 'focusLevel', preset: 'light' })
  await store.dispatch('updatePlayNextVideo', true)
  await store.dispatch('updateHideEndScreenRecommendations', false)
  assert.equal((await read('settings.presets')).focusLevel, 'light')
  await store.dispatch('updateHideRecommendedVideos', false)
  assert.equal((await read('settings.presets')).focusLevel, 'custom')
  await core.call('settings.applyPreset', { row: 'focusLevel', preset: 'off' })
  assert.equal((await read('settings.presets')).focusLevel, 'off')
})

test('deleting a download template leaves its rules with one that exists', async () => {
  await core.call('settings.saveDownloadTemplate', { name: 'Mine', previousName: '', options: { mode: 'audio' } })
  await core.call('settings.setAutomaticDownload', { channel: CHANNEL, enabled: true })
  await core.call('settings.changeAutomaticDownload', { channel: CHANNEL, changes: { template: 'template:Mine', maxAgeDays: 3 } })
  await core.call('settings.deleteDownloadTemplate', { name: 'Mine' })
  const { channels } = await read('settings.automaticDownloads')
  assert.partialDeepStrictEqual(channels.find(({ id }) => id === CHANNEL).rule, { template: 'video:best', maxAgeDays: 3 })
  // An edit that comes after the rule was turned off must not bring it back.
  await core.call('settings.setAutomaticDownload', { channel: CHANNEL, enabled: false })
  await core.call('settings.changeAutomaticDownload', { channel: CHANNEL, changes: { maxAgeDays: 5 } })
  assert.equal((await read('settings.automaticDownloads')).enabledCount, 0)
})

test('a failed save of the download templates keeps what uses them, and can be tried again', async t => {
  const { replaceManyAsync } = settingsDatastore
  let fails = true
  t.mock.method(settingsDatastore, 'replaceManyAsync', function (...args) {
    return fails ? Promise.reject(new Error('The disk is full')) : replaceManyAsync.apply(this, args)
  })
  const options = { mode: 'audio' }
  await core.call('settings.saveDownloadTemplate', { name: 'Mine', previousName: '', options })
  await core.call('settings.setAutomaticDownload', { channel: CHANNEL, enabled: true })
  await core.call('settings.changeAutomaticDownload', { channel: CHANNEL, changes: { template: 'template:Mine' } })
  await store.dispatch('updateYtDlpSelectedTemplate', 'template:Mine')
  const saved = async () => {
    const stored = Object.fromEntries((await settingsDatastore.findAsync({})).map(({ _id, value }) => [_id, value]))
    const shown = store.state.settings
    for (const id of ['ytDlpDownloadTemplates', 'ytDlpSelectedTemplate', 'ytDlpAutomaticDownloadRules']) assert.equal(stored[id], shown[id], id)
    return [
      (await read('settings.downloadTemplates')).custom,
      shown.ytDlpSelectedTemplate,
      (await read('settings.automaticDownloads')).channels.find(({ id }) => id === CHANNEL).rule.template,
    ]
  }

  await assert.rejects(core.call('settings.deleteDownloadTemplate', { name: 'Mine' }))
  assert.deepEqual(await saved(), [['Mine'], 'template:Mine', 'template:Mine'])
  const rename = { name: 'Yours', previousName: 'Mine', options }
  await assert.rejects(core.call('settings.saveDownloadTemplate', rename))
  assert.deepEqual(await saved(), [['Mine'], 'template:Mine', 'template:Mine'])

  fails = false
  assert.equal(await core.call('settings.saveDownloadTemplate', rename), true)
  assert.deepEqual(await saved(), [['Yours'], 'template:Yours', 'template:Yours'])
  await core.call('settings.deleteDownloadTemplate', { name: 'Yours' })
  assert.deepEqual(await saved(), [[], 'video:best', 'video:best'])
})

test('a change of several settings stays with its profile when another one becomes active meanwhile', async t => {
  const { quickSettingApi } = await import('../../src/nativeCore/shell/quickSettings.js')
  const root = store.getters.getProfileList[0]
  const ids = ['firstProfile', 'secondProfile']
  for (const [index, _id] of ids.entries()) {
    await store.dispatch('updateProfile', { ...root, _id, name: _id, subscriptions: [] })
    assert.equal(await store.dispatch('setProfileOwnSettingsEnabled', { profileId: _id, enabled: true }), true)
    await store.dispatch('updateActiveProfile', _id)
    await store.dispatch('updateControlBarButtons', ['captions', 'fullscreen'])
    await store.dispatch('updatePlayNextVideo', true)
    await core.call('settings.changeCaption', { setting: 'fontColor', value: ['#f00', '#00f'][index] })
  }
  const [first, second] = ids
  const ownSettings = id => store.getters.getProfileOwnSettings(id)
  const before = ownSettings(second)

  await store.dispatch('updateActiveProfile', first)
  const { updateAsync } = settingsDatastore
  const switched = Promise.withResolvers()
  const writes = t.mock.method(settingsDatastore, 'updateAsync', async function (...args) {
    await switched.promise
    return updateAsync.apply(this, args)
  })
  const placing = core.call('settings.placeControl', { id: 'captions', placement: 'hidden' })
  const following = core.call('settings.change', { row: 'thumbnailPreference', setting: 'thumbnailPreference', value: 'blur' })
  const captions = core.call('settings.changeCaption', { setting: 'fontScaleFactor', value: 2 })
  const hiding = quickSettingApi['shell.setQuickSetting']({ id: 'hideRecommendedVideos', value: true })
  await until(() => writes.mock.callCount() > 0)
  store.commit('setActiveProfile', second)
  const otherCaptions = core.call('settings.changeCaption', { setting: 'fontScaleFactor', value: 1.5 })
  switched.resolve()
  await Promise.all([placing, following, captions, hiding, otherCaptions])

  const changed = ownSettings(first)
  assert.deepEqual([changed.controlBarButtons.includes('captions'), changed.hiddenPlayerMenuControls.includes('captions')], [false, true])
  assert.deepEqual([changed.thumbnailPreference, changed.blurThumbnails], ['blur', true])
  assert.deepEqual([store.getters.getPlayNextVideo, changed.hideRecommendedVideos], [true, true])
  assert.notEqual(changed.playNextVideo, true)
  assert.partialDeepStrictEqual(JSON.parse(changed.defaultCaptionSettings), { fontColor: '#f00', fontScaleFactor: 2 })
  const { defaultCaptionSettings, ...others } = ownSettings(second)
  assert.partialDeepStrictEqual(JSON.parse(defaultCaptionSettings), { fontColor: '#00f', fontScaleFactor: 1.5 })
  assert.deepEqual({ ...others, defaultCaptionSettings: before.defaultCaptionSettings }, before)
  await store.dispatch('updateActiveProfile', root._id)
  for (const id of ids) await store.dispatch('removeProfile', id)
})

test('a retention that could not remove older entries keeps its setting and tells about the failure', async t => {
  const { history, searchHistory } = await import('../../src/datastores/index.js')
  const { DBHistoryHandlers, DBSearchHistoryHandlers } = await import('../../src/datastores/handlers/index.js')
  await DBHistoryHandlers.upsert({ videoId: 'example0001', title: 'Example', timeWatched: 1 })
  await DBSearchHistoryHandlers.upsert({ _id: 'example', lastUpdatedAt: 1 })
  await store.dispatch('grabHistory')
  await store.dispatch('ensureHistoryLoaded')
  await store.dispatch('grabSearchHistoryEntries')
  for (const [datastore, id] of [[history, 'historyRetentionDays'], [searchHistory, 'searchHistoryRetentionDays']]) {
    const failing = t.mock.method(datastore, 'removeAsync', async () => { throw new Error('The disk is full') })
    assert.equal(await core.call('settings.saveRetention', { id, days: '30' }), false, id)
    assert.equal(store.state.settings[id], '30')
    failing.mock.restore()
    assert.equal(await core.call('settings.saveRetention', { id, days: '30' }), true, id)
    assert.equal(await datastore.countAsync({}), 0)
    await store.dispatch(id === 'historyRetentionDays' ? 'updateHistoryRetentionDays' : 'updateSearchHistoryRetentionDays', '')
  }
})

test('a shortcut is only taken from another action once the user agreed', async () => {
  const path = 'VIDEO_PLAYER.PLAYBACK.PLAY'
  const conflict = await core.call('settings.assignShortcut', { path, steps: ['f'] })
  assert.deepEqual([conflict.canReassign, conflict.paths], [true, ['VIDEO_PLAYER.GENERAL.FULLSCREEN']])
  assert.equal(store.state.settings.keyboardShortcuts, '{}')
  assert.equal(await core.call('settings.assignShortcut', { path, steps: ['f'], reassigned: conflict.paths }), null)
  assert.deepEqual(JSON.parse(store.state.settings.keyboardShortcuts), { VIDEO_PLAYER: { PLAYBACK: { PLAY: 'f' }, GENERAL: { FULLSCREEN: '' } } })
  await core.call('settings.resetShortcut', { path })
  await core.call('settings.resetShortcut', { path: 'VIDEO_PLAYER.GENERAL.FULLSCREEN' })
  assert.equal(store.state.settings.keyboardShortcuts, '{}')
})

test('an invite for another sync server reaches that server only once the user agreed, also while the configured one is down', async () => {
  const { createPairingInvite, createPairingInvitePayload } = await import('../../src/renderer/helpers/sync-server-pairing.js')
  const invite = createPairingInvitePayload(createPairingInvite('https://sync.example', crypto.randomUUID()))
  const requests = []
  answer = ({ url, method, data }) => {
    const { origin, pathname } = new URL(url)
    requests.push(`${method} ${origin}${pathname}`)
    if (origin !== 'https://sync.example') return { status: 503, data: {} }
    if (pathname === '/health') return { status: 200, data: { capabilities: { encrypted_sync: 1, live_sync: 1, key_pairing: 1 } } }
    if (method !== 'POST') return { status: 200, data: {} }
    const { recipient_token_hash: _hash, ...session } = JSON.parse(data)
    return { status: 201, data: { ...session, account_id: null, approved: false, approving_device_id: null, expires_at: Date.now() + 120_000 } }
  }
  await store.dispatch('updateSyncServerUrl', 'https://configured.example')
  await core.call('settings.receivePairing', { serverUrl: 'https://configured.example', deviceName: 'Example phone', invite })
  assert.deepEqual(await read('settings.pairing'), { role: 'receive', stage: 'switchServer', serverUrl: 'https://sync.example' })
  assert.deepEqual(requests, [])

  await core.call('settings.switchPairingServer')
  const { stage, comparisonCode } = await read('settings.pairing')
  assert.equal(stage, 'waiting')
  assert.ok(comparisonCode)
  assert.deepEqual(requests, ['GET https://sync.example/health', 'POST https://sync.example/v1/pairing'])
  assert.equal(store.state.settings.syncServerUrl, 'https://configured.example')
  await core.call('settings.closePairing')
})

test('the sync token, the device ID and its name stay with their account', async t => {
  const { randomSyncServerDeviceId } = await import('../../src/renderer/helpers/sync-server-sessions.js')
  const session = { id: 'session', device_id: randomSyncServerDeviceId(), current: true, created_at: 1, last_active_at: 1, expires_at: 1 }
  const tokens = []
  let beforeSessions = async () => {}
  let beforeRename = async () => {}
  const { nativePromise: request } = Capacitor
  t.after(() => { Capacitor.nativePromise = request })
  Capacitor.nativePromise = async (plugin, method, options) => {
    if (plugin !== 'AndroidHttp' || method !== 'request') return request(plugin, method, options)
    const { origin, pathname } = new URL(options.url)
    tokens.push([origin, new Headers(options.headers).get('authorization')])
    if (pathname.endsWith('/sessions')) await beforeSessions()
    if (pathname.endsWith(`/sessions/${session.id}`)) await beforeRename()
    return request(plugin, method, options)
  }
  answer = ({ url }) => ({
    status: 200,
    data: url.endsWith('/health') ? { capabilities: { encrypted_sync: 1, live_sync: 1, account_sessions: 1 } } : { sessions: [session], password_login: true },
  })
  const secondDevice = randomSyncServerDeviceId()
  const signIn = async (name, token, deviceId) => {
    await store.dispatch('updateSyncServerUrl', `https://${name}.example`)
    await store.dispatch('updateSyncServerUsername', name)
    await store.dispatch('updateSyncServerDeviceId', deviceId)
    store.commit('setSyncServerToken', token)
  }
  await signIn('first', 'first token', randomSyncServerDeviceId())
  t.after(() => store.commit('setSyncServerToken', ''))
  await core.call('settings.checkSyncServer', { url: 'https://other.example' })
  assert.ok(tokens.length > 0 && tokens.every(([origin, token]) => origin === 'https://other.example' && token === null))

  await core.call('settings.loadSyncDevices')
  assert.equal(store.state.settings.syncServerDeviceId, session.device_id)
  assert.deepEqual((await read('settings.syncDevices')).devices.map(({ id }) => id), ['session'])
  store.commit('setSyncServerPrivacyKey', Buffer.alloc(32, 1).toString('base64'))
  t.after(() => store.commit('setSyncServerPrivacyKey', ''))
  await store.dispatch('updateSyncServerDeviceName', 'Example phone')
  const rename = name => core.call('settings.renameSyncDevice', { id: session.id, name })
  await rename('First phone')
  assert.equal(store.state.settings.syncServerDeviceName, 'First phone')
  beforeRename = async () => {
    beforeRename = async () => {}
    await signIn('third', 'third token', secondDevice)
    await store.dispatch('updateSyncServerDeviceName', 'Third phone')
  }
  await rename('Another phone')
  assert.equal(store.state.settings.syncServerDeviceName, 'Third phone')
  await signIn('first', 'first token', session.device_id)
  beforeSessions = () => signIn('second', 'second token', secondDevice)
  await core.call('settings.loadSyncDevices')
  assert.equal(store.state.settings.syncServerDeviceId, secondDevice)
  assert.deepEqual(await read('settings.syncDevices'), { hasPassword: false, devices: [] })
})
