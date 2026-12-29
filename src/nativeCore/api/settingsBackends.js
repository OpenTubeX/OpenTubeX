// @ts-check
// The Invidious instance and its credentials, and the tests of a Yattee server
// and of the proxy, like AlternativeProvidersSettings.vue and ProxySettings.vue.
import {
  getInvidiousInstanceCredentials, normalizeYatteeServerUrl, splitInvidiousInstanceCredentials,
} from '../../apiBackends.js'
import { capacitorHttpFetch } from '../../renderer/helpers/api/capacitor-http.js'
import { checkYatteeServer, createYatteeAuthorization } from '../../renderer/helpers/api/yattee.js'
import { getProxyTestUrl } from '../../renderer/helpers/proxy-test.js'
import { RYD_INSTANCES } from '../../renderer/helpers/returnyoutubedislike.js'
import { randomArrayItem } from '../../renderer/helpers/utils'
import store from '../../renderer/store/index'
import { saveSetting } from './settingsSave.js'
import { locale, t, toastDone, toastError } from './settingsText.js'

/** Passwords that the user typed and can show again in their fields. */
const SHOWN_PASSWORDS = ['proxyPassword', 'yatteePassword']

const instanceCredentials = () => getInvidiousInstanceCredentials(
  store.getters.getInvidiousInstanceCredentials, store.getters.getCurrentInvidiousInstanceUrl)

/** @param {{ error: string, status?: number }} result */
function yatteeError({ error, status }) {
  switch (error) {
    case 'invalid-url': return t('Settings.General Settings.Yattee Server.Errors.Invalid URL')
    case 'unreachable': return t('Settings.General Settings.Yattee Server.Errors.Unreachable')
    case 'cors': return t('Settings.General Settings.Yattee Server.Errors.Media not allowed', { origins: 'https://localhost,capacitor://localhost' })
    case 'https-required': return t('Yattee Server.Errors.HTTPS required')
    case 'not-yattee': return t('Settings.General Settings.Yattee Server.Errors.Not a Yattee server')
    case 'credentials-required': return t('Settings.General Settings.Yattee Server.Errors.Credentials required')
    case 'invalid-credentials': return t('Settings.General Settings.Yattee Server.Errors.Invalid credentials')
    case 'rate-limited': return t('Settings.General Settings.Yattee Server.Errors.Rate limited')
    default: return t('Settings.General Settings.Yattee Server.Errors.Server error', { status })
  }
}

export const settingBackendSlices = {
  'settings.invidious': () => ({
    instance: store.getters.getCurrentInvidiousInstance,
    defaultInstance: store.getters.getDefaultInvidiousInstance,
    instances: store.getters.getInvidiousInstancesList ?? [],
    username: instanceCredentials()?.username ?? '',
    hasPassword: Boolean(instanceCredentials()?.password),
  }),
}

export const settingBackendsApi = {
  /**
   * Uses an instance until the app closes. An address such as
   * https://user:password@instance.example also sets the credentials.
   * @param {{ address: string }} input nothing picks one at random
   */
  'settings.useInvidiousInstance': async ({ address }) => {
    const { instance, credentials } = /** @type {any} */ (splitInvidiousInstanceCredentials(address.trim().replace(/(?<!\/)\/$/, '')))
    if (credentials) await saveSetting('invidiousInstanceCredentials', credentials)
    store.commit('setCurrentInvidiousInstance', instance || randomArrayItem(store.getters.getInvidiousInstancesList))
  },
  /** @param {{ username?: string, password?: string }} input what is left out stays */
  'settings.saveInvidiousCredentials': async ({ username, password }) => {
    const current = instanceCredentials()
    const next = { username: username ?? current?.username ?? '', password: password ?? current?.password ?? '' }
    await saveSetting('invidiousInstanceCredentials',
      next.username === '' && next.password === '' ? null : { instance: store.getters.getCurrentInvidiousInstanceUrl, ...next })
  },
  'settings.setDefaultInvidiousInstance': async () => {
    const instance = store.getters.getCurrentInvidiousInstance
    await saveSetting('defaultInvidiousInstance', instance)
    toastDone(t('Default Invidious instance has been set to {instance}', { instance }))
  },
  'settings.clearDefaultInvidiousInstance': async () => {
    await saveSetting('defaultInvidiousInstance', '')
    toastDone(t('Default Invidious instance has been cleared'), 'trash')
  },
  /** A password that the user typed before, to show it in its field. @param {{ id: string }} input */
  'settings.readPassword': ({ id }) => {
    if (id === 'invidious') return instanceCredentials()?.password ?? ''
    if (!SHOWN_PASSWORDS.includes(id)) throw new Error(`${id} cannot be shown`)
    return store.state.settings[id]
  },
  'settings.testYattee': async () => {
    const { getYatteeServerUrl: url, getYatteeUsername: username, getYatteePassword: password } = store.getters
    // The app plays media itself, so the server does not need to allow a web page to. Watch.js only plays from HTTPS.
    const fetchServer = (/** @type {any} */ address, /** @type {any} */ init) => capacitorHttpFetch(address, { ...init, allowHttp: true })
    const result = /** @type {any} */ (await checkYatteeServer(normalizeYatteeServerUrl(url), createYatteeAuthorization(username, password),
      { fetch: fetchServer, requireHttps: true }))
    return result.ok
      ? { ok: true, text: t('Settings.General Settings.Yattee Server.Connected', { version: result.version ?? '' }).trim() }
      : { ok: false, text: yatteeError(result) }
  },
  'settings.proxyTestAddress': () => getProxyTestUrl(locale()),
  /** Where the internet sees this device through the proxy, or null after telling the user that the test failed. */
  'settings.testProxy': async () => {
    try {
      await store.dispatch('waitForAndroidProxySettings')
      if (!store.getters.getUseProxy) return null
      const response = await capacitorHttpFetch(getProxyTestUrl(locale()))
      if (!response.ok) throw new Error('Proxy test request failed')
      const { ip, country, region, city } = await response.json()
      return { ip, country, region, city }
    } catch (error) {
      console.error('errored while testing proxy:', error)
      toastError(t('Settings.Proxy Settings["Error getting network information. Is your proxy configured properly?"]'))
      return null
    }
  },
  'settings.dislikeInstances': () => RYD_INSTANCES,
}
