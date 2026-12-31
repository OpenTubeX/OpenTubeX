// @ts-check
// The open Watch pages. Kept apart from what runs them, which loads with the
// first video, so that the slices of a page can be read from the start.
import { shallowReactive } from 'vue'

/** @type {Map<string, import('./WatchSession.js').WatchSession>} */
const sessions = shallowReactive(new Map())

/** @param {{ sessionId: string }} input */
export const findSession = ({ sessionId }) => sessions.get(sessionId) ?? null

/** @param {{ sessionId: string }} input */
export function getSession({ sessionId }) {
  const session = sessions.get(sessionId)
  // The page closed, or the core restarted and the app opens its pages again
  if (!session) throw Object.assign(new Error(`No Watch page ${sessionId} is open`), { name: 'WatchPageClosed' })
  return session
}

/** @param {string} tabId */
export const findTabSession = tabId => [...sessions.values()].find(session => session.tabId === tabId) ?? null

export const openSessions = () => [...sessions.values()]

/** @param {import('./WatchSession.js').WatchSession} session */
export const addSession = session => { sessions.set(session.id, session) }

/** @param {import('./WatchSession.js').WatchSession} session */
export const removeSession = session => { sessions.delete(session.id) }
