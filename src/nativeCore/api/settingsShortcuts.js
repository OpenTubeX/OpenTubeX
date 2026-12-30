// @ts-check
// The keyboard shortcuts for devices with a keyboard, like
// FtKeyboardShortcutPrompt.vue. The app reports the pressed keys, and this
// decides what they mean and which other actions already have them.
import { DefaultKeyboardShortcuts, getConfiguredKeyboardShortcuts, isKeyboardShortcutEditable } from '../../constants.js'
import { getKeyboardShortcutLabelMappings } from '../../renderer/helpers/keyboardShortcutLabels'
import { joinKeyboardShortcutSteps, keyboardShortcutFromEvent, keyboardShortcutsEqual, keyboardShortcutsOverlap } from '../../renderer/helpers/keyboardShortcuts'
import { createLocalSearch, defineSearchFields, matchesLocalSearch } from '../../renderer/helpers/localSearch'
import { getLocalizedShortcut } from '../../renderer/helpers/utils'
import store from '../../renderer/store/index'
import { saveSetting } from './settingsSave.js'
import { locale, t } from './settingsText.js'

const VIM_PREFIX = 'APP.VIM.'
/** Only one of these is possible at a time, so they can share a key. */
const SEGMENT_CODES = new Set(['START_SPONSORBLOCK_SEGMENT', 'END_SPONSORBLOCK_SEGMENT'])
const TAB_CODES = ['NEW_TAB', 'NEW_INCOGNITO_TAB', 'CLOSE_TAB', 'RELOAD_TAB', 'RELOAD_TAB_ALT', 'RESTORE_CLOSED_TAB', 'NEXT_TAB', 'PREV_TAB', 'SWITCH_TO_TAB']
const GENERAL_CODES = [
  'OPEN_COMMAND_PALETTE', 'SHOW_SHORTCUTS', 'HISTORY_BACKWARD', 'HISTORY_FORWARD',
  'NAVIGATE_TO_SETTINGS', 'OPEN_FILE', 'NAVIGATE_TO_DOWNLOADS', 'NAVIGATE_TO_HISTORY', 'REFRESH_SUBSCRIPTIONS',
]
const PAGE_CODES = [
  'FOCUS_SEARCH', 'FOCUS_SEARCH_ALT', 'FOCUS_SEARCH_ALT_SLASH', 'SEARCH_IN_NEW_WINDOW', 'FIND_IN_PAGE', 'FIND_NEXT', 'FIND_NEXT_ALT',
  'FIND_NEXT_ALT_ENTER', 'FIND_PREVIOUS', 'FIND_PREVIOUS_ALT', 'FIND_PREVIOUS_ALT_ENTER', 'COPY_CURRENT_URL', 'FOCUS_FIRST_VIDEO',
]
// Labels match with typos, while key names only match as typed
const SEARCH_FIELDS = defineSearchFields(['sectionTitle', 'label'], { exact: ['keys'] })

const configured = () => getConfiguredKeyboardShortcuts(store.getters.getKeyboardShortcuts)
const labels = () => /** @type {[string, string[]][]} */ (getKeyboardShortcutLabelMappings(t, true))

/** @param {any} dictionary @param {string} path */
const valueAt = (dictionary, path) => path.split('.').reduce((value, key) => value?.[key], dictionary)

/** Only while the setting is on, and only the actions that this app has. */
function vimCodes() {
  if (!store.getters.getVimNavigation || store.getters.getTelevision) return []
  return Object.keys(DefaultKeyboardShortcuts.APP.VIM).filter(code => (
    code !== 'OPEN_LINK_IN_NEW_TAB' && (store.getters.getTabsEnabled || !TAB_CODES.includes(code))
  ))
}

/**
 * The actions of a part of the dictionary by their names, of which some have several shortcuts.
 * @param {string} place such as `APP.GENERAL`
 * @param {string[]} [included]
 */
function actions(place, included) {
  const dictionary = valueAt(configured(), place)
  const has = (/** @type {string} */ code) => Object.hasOwn(dictionary, code) && (included === undefined || included.includes(code))
  return labels().filter(([, codes]) => codes.some(has)).map(([label, codes]) => ({
    label,
    bindings: codes.filter(has).map(code => {
      const path = `${place}.${code}`
      const standard = valueAt(DefaultKeyboardShortcuts, path)
      return {
        code,
        path,
        shortcut: dictionary[code],
        text: dictionary[code] ? getLocalizedShortcut(dictionary[code]) : t('KeyboardShortcutPrompt.Unassigned'),
        editable: isKeyboardShortcutEditable(path.split('.'), standard),
        modified: dictionary[code] !== standard,
      }
    }),
  }))
}

/**
 * What the arrow keys do depends on what has the focus, so they are no
 * configurable shortcuts. The TV layout moves the focus with them instead.
 */
function arrowKeys() {
  if (store.getters.getTvLayout) return []
  /** @param {string} label @param {string} shortcut the keys, whose names the search finds @param {string} text */
  const fixed = (label, shortcut, text) => ({ label, bindings: [{ code: shortcut, path: shortcut, shortcut, text, editable: false, modified: false }] })
  return [
    fixed(t('KeyboardShortcutPrompt.Move Between Videos'), 'arrowleft arrowright arrowup arrowdown', '← → ↑ ↓'),
    fixed(t('KeyboardShortcutPrompt.Switch Page Tabs'), 'arrowleft arrowright', '← →'),
  ]
}

/** With the column that each of them is in, where there is room for two. */
function sections() {
  const vim = vimCodes()
  return [
    { column: 0, title: t('KeyboardShortcutPrompt.Sections.Video.Playback'), shortcuts: actions('VIDEO_PLAYER.PLAYBACK') },
    { column: 1, title: t('KeyboardShortcutPrompt.Sections.Video.General'), shortcuts: actions('VIDEO_PLAYER.GENERAL') },
    { column: 0, title: t('KeyboardShortcutPrompt.Sections.App.General'), shortcuts: actions('APP.GENERAL', GENERAL_CODES) },
    { column: 1, title: t('KeyboardShortcutPrompt.Sections.App.Tabs'), shortcuts: store.getters.getTabsEnabled ? actions('APP.GENERAL', TAB_CODES) : [] },
    { column: 0, title: t('KeyboardShortcutPrompt.Sections.App.Search and Page'), shortcuts: [...actions('APP.GENERAL', PAGE_CODES), ...actions('APP.SITUATIONAL'), ...arrowKeys()] },
    { column: 0, title: t('Settings.SponsorBlock Settings.SponsorBlock Settings'), shortcuts: actions('VIDEO_PLAYER.SPONSORBLOCK') },
    {
      column: 1,
      title: t('KeyboardShortcutPrompt.Sections.App.Vim Navigation'),
      hint: t('KeyboardShortcutPrompt.Sequence Hint'),
      // In the order of the defaults, scrolling first.
      shortcuts: actions('APP.VIM', vim).sort((a, b) => vim.indexOf(a.bindings[0].code) - vim.indexOf(b.bindings[0].code)),
    },
  ]
}

/** @returns {{ code: string, path: string, shortcut: string, editable: boolean }[]} */
function allBindings(/** @type {any} */ dictionary = configured(), /** @type {string[]} */ parents = []) {
  return Object.entries(dictionary).flatMap(([code, value]) => {
    if (code === 'FULLWINDOW') return []
    const path = [...parents, code]
    if (path.length === 3 && path[1] === 'VIM' && !vimCodes().includes(code)) return []
    return typeof value === 'string'
      ? [{ code, path: path.join('.'), shortcut: value, editable: isKeyboardShortcutEditable(path, valueAt(DefaultKeyboardShortcuts, path.join('.'))) }]
      : allBindings(value, path)
  })
}

/** The Vim-style keys yield to a focused player, so both can use the same ones. @param {string} first @param {string} second */
function canConflict(first, second) {
  const isVim = first.startsWith(VIM_PREFIX)
  if (isVim === second.startsWith(VIM_PREFIX)) return true
  return !(isVim ? second : first).startsWith('VIDEO_PLAYER.')
}

/** @param {string} path @param {string} shortcut @param {boolean} [ignoresDefaults] */
function findConflicts(path, shortcut, ignoresDefaults = false) {
  if (!shortcut) return []
  const code = /** @type {string} */ (path.split('.').at(-1))
  return allBindings().filter(other => (
    other.path !== path && canConflict(path, other.path) &&
    !(SEGMENT_CODES.has(code) && SEGMENT_CODES.has(other.code)) &&
    keyboardShortcutsOverlap(other.shortcut, shortcut) &&
    !(ignoresDefaults && keyboardShortcutsOverlap(valueAt(DefaultKeyboardShortcuts, other.path), shortcut))
  ))
}

/** @returns {Record<string, any>} */
function savedOverrides() {
  try {
    const overrides = JSON.parse(store.getters.getKeyboardShortcuts)
    return overrides && typeof overrides === 'object' ? overrides : {}
  } catch {
    return {}
  }
}

/** Saves only what differs from the defaults. @param {Record<string, string>} changes shortcuts by their path */
function save(changes) {
  const overrides = savedOverrides()
  for (const [path, shortcut] of Object.entries(changes)) {
    const steps = path.split('.')
    const code = /** @type {string} */ (steps.pop())
    if (shortcut !== valueAt(DefaultKeyboardShortcuts, path)) {
      steps.reduce((parent, key) => (parent[key] ??= {}), overrides)[code] = shortcut
      continue
    }
    const parents = steps.reduce((/** @type {any[]} */ found, key) => [...found, found.at(-1)?.[key]], [overrides])
    delete parents.at(-1)?.[code]
    for (let index = parents.length - 1; index > 0; index--) {
      if (parents[index] && Object.keys(parents[index]).length === 0) delete parents[index - 1][steps[index - 1]]
    }
  }
  return saveSetting('keyboardShortcuts', JSON.stringify(overrides))
}

/**
 * Saves a shortcut, or tells which actions have it already.
 * @param {string} path
 * @param {string} shortcut
 * @param {{ reassigned?: string[], ignoresDefaults?: boolean }} options the bindings that the user agreed to take it from
 */
async function assign(path, shortcut, { reassigned = [], ignoresDefaults = false }) {
  const standard = valueAt(DefaultKeyboardShortcuts, path)
  const next = keyboardShortcutsEqual(shortcut, standard) ? standard : shortcut
  if (next === valueAt(configured(), path)) return null
  const conflicts = findConflicts(path, next, ignoresDefaults)
  // Syncing can change other shortcuts while the question shows, which then asks again.
  if (conflicts.some(conflict => !reassigned.includes(conflict.path) || !conflict.editable)) {
    const canReassign = conflicts.every(({ editable }) => editable)
    const names = conflicts.map(({ code }) => labels().find(([, codes]) => codes.includes(code))?.[0] ?? code)
    const values = { shortcut: getLocalizedShortcut(next), actions: [...new Set(names)].join(', ') }
    return {
      shortcut: next,
      canReassign,
      paths: conflicts.map(conflict => conflict.path),
      message: canReassign ? t('KeyboardShortcutPrompt.Shortcut Conflict', values) : t('KeyboardShortcutPrompt.Reserved Shortcut Conflict', values),
    }
  }
  await save({ ...Object.fromEntries(conflicts.map(conflict => [conflict.path, ''])), [path]: next })
  return null
}

export const settingShortcutSlices = {
  /** @param {{ query?: string }} input */
  'settings.shortcuts': ({ query = '' }) => {
    const all = sections()
    const search = createLocalSearch(query, { locale: locale() })
    return {
      isDefault: all.every(section => section.shortcuts.every(({ bindings }) => bindings.every(({ modified }) => !modified))),
      sections: all.map(section => ({
        ...section,
        shortcuts: search === null
          ? section.shortcuts
          : section.shortcuts.filter(({ label, bindings }) => matchesLocalSearch(search, {
              sectionTitle: section.title, label, keys: bindings.flatMap(({ shortcut, text }) => shortcut ? [shortcut, text] : [text]),
            }, SEARCH_FIELDS)),
      })).filter(({ shortcuts }) => shortcuts.length > 0),
    }
  },
}

export const settingShortcutsApi = {
  /**
   * The name of a pressed key with its modifiers, or null for a modifier alone.
   * @param {{ key: string, ctrlKey?: boolean, altKey?: boolean, shiftKey?: boolean, metaKey?: boolean }} event like a browser's
   */
  'settings.shortcutOfKey': event => {
    const shortcut = keyboardShortcutFromEvent(/** @type {any} */ (event))
    return shortcut === null ? null : { shortcut, text: getLocalizedShortcut(shortcut) }
  },
  /**
   * Resolves to null once saved, or to what else has the shortcut.
   * @param {{ path: string, steps: string[], reassigned?: string[] }} input more than one step is a sequence, and none unassigns it
   */
  'settings.assignShortcut': ({ path, steps, reassigned }) => assign(path, steps.length === 0 ? '' : joinKeyboardShortcutSteps(steps), { reassigned }),
  /** @param {{ path: string, reassigned?: string[] }} input */
  'settings.resetShortcut': ({ path, reassigned }) => assign(path, valueAt(DefaultKeyboardShortcuts, path), { reassigned, ignoresDefaults: true }),
  'settings.resetShortcuts': () => saveSetting('keyboardShortcuts', '{}'),
}
