<template>
  <div
    class="keyboardShortcutPrompt"
    :inert="pendingShortcutConflict !== null || undefined"
  >
    <div class="shortcutToolbar">
      <p class="editHint">
        {{ $t('KeyboardShortcutPrompt.Edit Hint') }}
        <FtSyncedSettingIndicator :setting-keys="['keyboardShortcuts']" />
      </p>
      <FtButton
        :label="$t('KeyboardShortcutPrompt.Reset to Defaults')"
        :icon="['fas', 'arrow-rotate-left']"
        :text-color="null"
        :background-color="null"
        :disabled="!hasModifiedKeyboardShortcuts"
        @click="resetKeyboardShortcuts"
      />
      <FtInput
        class="shortcutSearch"
        variant="rounded"
        input-type="search"
        :value="searchQuery"
        :label="$t('Search Bar.Search')"
        :icon="['fas', 'magnifying-glass']"
        :placeholder="$t('Form Inputs.Search Text Hint')"
        :show-action-button="false"
        @input="searchQuery = $event"
      />
    </div>

    <div
      ref="shortcutScroller"
      v-overlay-scrollbars
      class="shortcutColumns"
    >
      <div
        ref="shortcutContent"
        class="shortcutColumnsContent"
      >
        <p
          v-if="filteredShortcutColumns.length === 0"
          class="shortcutNoResults"
          role="status"
        >
          {{ $t('CommandPalette.No Results') }}
        </p>
        <div
          v-for="(shortcutColumn, index) of filteredShortcutColumns"
          :key="index"
          class="shortcutColumn"
        >
          <div
            v-for="shortcutSection in shortcutColumn"
            :key="shortcutSection.title"
            class="shortcutSection"
            :style="{ order: shortcutSection.order }"
          >
            <h3 class="center">
              {{ shortcutSection.title }}
            </h3>
            <p
              v-if="shortcutSection.hint"
              class="sectionHint"
            >
              {{ shortcutSection.hint }}
            </p>
            <div class="labelsAndShortcuts">
              <div
                v-for="shortcut in shortcutSection.shortcutDictionary"
                :key="shortcut.label"
                class="labelAndShortcut"
              >
                <p
                  class="label"
                >
                  {{ shortcut.label }}
                </p>
                <div class="shortcut">
                  <template
                    v-for="binding in shortcut.bindings"
                    :key="binding.path"
                  >
                    <span class="shortcutBinding">
                      <button
                        v-if="binding.editable"
                        type="button"
                        class="shortcutButton"
                        :class="{
                          modified: binding.modified,
                          recording: recordingShortcutPath === binding.path
                        }"
                        :data-shortcut-path="binding.path"
                        :data-captures-keys="recordingShortcutPath === binding.path || undefined"
                        :data-settings-escape-scope="recordingShortcutPath === binding.path || undefined"
                        :aria-label="$t('KeyboardShortcutPrompt.Change Shortcut', { action: shortcut.label })"
                        @click.stop="beginShortcutRecording(binding)"
                        @keydown="handleShortcutKeydown($event, binding)"
                        @blur="stopShortcutRecording(binding)"
                      >
                        {{ getShortcutButtonLabel(binding) }}
                      </button>
                      <span
                        v-else
                        class="shortcutValue"
                      >
                        {{ getShortcutButtonLabel(binding) }}
                      </span>
                      <FtIconButton
                        v-if="binding.modified"
                        class="resetShortcutButton"
                        :title="$t('KeyboardShortcutPrompt.Reset Shortcut', { action: shortcut.label })"
                        :icon="['fas', 'arrow-rotate-left']"
                        :padding="6"
                        :size="14"
                        theme="base-no-default"
                        @click="resetKeyboardShortcut(binding)"
                      />
                    </span>
                  </template>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <FtPrompt
    v-if="pendingShortcutConflict"
    autosize
    :label="$t('KeyboardShortcutPrompt.Shortcut Already Assigned')"
    :extra-labels="[shortcutConflictMessage]"
    :option-names="shortcutConflictOptionNames"
    :option-values="shortcutConflictOptionValues"
    :option-icons="shortcutConflictOptionIcons"
    :is-first-option-destructive="shortcutConflictCanBeReassigned"
    @click="resolveShortcutConflict"
  />
</template>

<script setup>

import { computed, nextTick, onDeactivated, ref, useTemplateRef } from 'vue'
import {
  DefaultKeyboardShortcuts,
  getConfiguredKeyboardShortcuts,
  isKeyboardShortcutEditable,
  parseKeyboardShortcutOverrides,
} from '../../../constants'
import { getKeyboardShortcutLabelMappings } from '../../helpers/keyboardShortcutLabels'
import { getLocalizedShortcut } from '../../helpers/utils'
import {
  joinKeyboardShortcutSteps,
  keyboardShortcutFromEvent,
  keyboardShortcutsEqual,
  keyboardShortcutsOverlap,
} from '../../helpers/keyboardShortcuts'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtSyncedSettingIndicator from '../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import store from '../../store/index'
import { useI18n } from 'vue-i18n'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { createLocalSearch, defineSearchFields, matchesLocalSearch } from '../../helpers/localSearch'
import FtInput from '../FtInput/FtInput.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'

const { t, locale } = useI18n()
const isMac = process.platform === 'darwin'
// Only one boundary action is available at a time, so they can share a binding.
const sponsorBlockBoundaryShortcuts = new Set(['START_SPONSORBLOCK_SEGMENT', 'END_SPONSORBLOCK_SEGMENT'])
const recordingShortcutPath = ref('')
// The steps pressed so far of a Vim-style key sequence that is being recorded
const recordedSequence = ref([])
let recordedSequenceTimeout = 0
// Vim-style shortcuts are sequences of up to two keys, such as `g g`
const MAX_SEQUENCE_STEPS = 2
// Like the Vim-style navigation's timeout for the next key of a sequence
const SEQUENCE_TIMEOUT = 1000
const VIM_PATH_PREFIX = 'APP.VIM.'
const pendingShortcutConflict = ref(null)
const searchQuery = ref('')
const shortcutScroller = useTemplateRef('shortcutScroller')
const shortcutContent = useTemplateRef('shortcutContent')
// A hidden prompt has no height to clamp against.
useScrollClamp(shortcutScroller, shortcutContent, { enabled: () => shortcutScroller.value?.clientHeight > 0 })

onDeactivated(() => {
  if (store.getters.getSettingsWindowMinimized) return
  recordingShortcutPath.value = ''
  pendingShortcutConflict.value = null
  clearRecordedSequence()
})

const configuredKeyboardShortcuts = computed(() => getConfiguredKeyboardShortcuts(
  store.getters.getKeyboardShortcuts
))

const shortcutConflictMessage = computed(() => {
  if (!pendingShortcutConflict.value) {
    return ''
  }

  const actionLabels = [...new Set(
    pendingShortcutConflict.value.conflicts.map(conflict => conflict.label)
  )].join(', ')

  const messageParams = {
    shortcut: getLocalizedShortcut(pendingShortcutConflict.value.shortcut),
    actions: actionLabels,
  }

  return shortcutConflictCanBeReassigned.value
    ? t('KeyboardShortcutPrompt.Shortcut Conflict', messageParams)
    : t('KeyboardShortcutPrompt.Reserved Shortcut Conflict', messageParams)
})

const shortcutConflictCanBeReassigned = computed(() =>
  pendingShortcutConflict.value?.conflicts.every(conflict => conflict.editable) ?? false
)

const shortcutConflictOptionNames = computed(() => shortcutConflictCanBeReassigned.value
  ? [t('KeyboardShortcutPrompt.Reassign'), t('Undo')]
  : [t('Undo')]
)

const shortcutConflictOptionIcons = computed(() => shortcutConflictCanBeReassigned.value
  ? [['fas', 'keyboard'], ['fas', 'arrow-rotate-left']]
  : [['fas', 'arrow-rotate-left']]
)

const shortcutConflictOptionValues = computed(() => shortcutConflictCanBeReassigned.value
  ? [true, false]
  : [false]
)

const generalPlayerShortcuts = computed(() =>
  getLocalizedShortcutNamesAndValues(
    configuredKeyboardShortcuts.value.VIDEO_PLAYER.GENERAL,
    ['VIDEO_PLAYER', 'GENERAL']
  )
)

const playbackPlayerShortcuts = computed(() =>
  getLocalizedShortcutNamesAndValues(
    configuredKeyboardShortcuts.value.VIDEO_PLAYER.PLAYBACK,
    ['VIDEO_PLAYER', 'PLAYBACK']
  )
)

const sponsorBlockShortcuts = computed(() => getLocalizedShortcutNamesAndValues(
  configuredKeyboardShortcuts.value.VIDEO_PLAYER.SPONSORBLOCK,
  ['VIDEO_PLAYER', 'SPONSORBLOCK']
))

const generalAppShortcuts = computed(() => getLocalizedShortcutNamesAndValues(
  configuredKeyboardShortcuts.value.APP.GENERAL,
  ['APP', 'GENERAL'],
  [
    'OPEN_COMMAND_PALETTE',
    'SHOW_SHORTCUTS',
    'HISTORY_BACKWARD',
    'HISTORY_FORWARD',
    ...isMac ? ['HISTORY_BACKWARD_ALT_MAC', 'HISTORY_FORWARD_ALT_MAC'] : [],
    'NAVIGATE_TO_SETTINGS',
    'OPEN_FILE',
    'NAVIGATE_TO_DOWNLOADS',
    isMac ? 'NAVIGATE_TO_HISTORY_MAC' : 'NAVIGATE_TO_HISTORY',
    'REFRESH_SUBSCRIPTIONS',
  ]
))

// The apps handle tab shortcuts only with tabs, though desktop windows still
// close and reload with them. The mobile apps have no desktop tab organizer,
// tab bar orientations, or windows.
const tabAppShortcuts = computed(() => getLocalizedShortcutNamesAndValues(
  configuredKeyboardShortcuts.value.APP.GENERAL,
  ['APP', 'GENERAL'],
  !store.getters.getTabsEnabled
    ? process.env.IS_ELECTRON ? ['CLOSE_TAB', 'RELOAD_TAB', 'RELOAD_TAB_ALT'] : []
    : [
        'NEW_TAB',
        'NEW_INCOGNITO_TAB',
        'CLOSE_TAB',
        'RELOAD_TAB',
        'RELOAD_TAB_ALT',
        'RESTORE_CLOSED_TAB',
        'NEXT_TAB',
        'PREV_TAB',
        'SWITCH_TO_TAB',
        ...process.env.IS_CAPACITOR ? [] : ['OPEN_TAB_ORGANIZER', 'TOGGLE_TAB_ORIENTATION'],
      ]
))

const searchAndPageAppShortcuts = computed(() => [
  ...getLocalizedShortcutNamesAndValues(
    configuredKeyboardShortcuts.value.APP.GENERAL,
    ['APP', 'GENERAL'],
    [
      'FOCUS_SEARCH',
      'FOCUS_SEARCH_ALT',
      'FOCUS_SEARCH_ALT_SLASH',
      'FOCUS_FIRST_VIDEO',
      'SEARCH_IN_NEW_WINDOW',
      'FIND_IN_PAGE',
      'FIND_NEXT',
      'FIND_NEXT_ALT',
      'FIND_NEXT_ALT_ENTER',
      'FIND_PREVIOUS',
      'FIND_PREVIOUS_ALT',
      'FIND_PREVIOUS_ALT_ENTER',
      'COPY_CURRENT_URL',
    ]
  ),
  ...getLocalizedShortcutNamesAndValues(
    configuredKeyboardShortcuts.value.APP.SITUATIONAL,
    ['APP', 'SITUATIONAL']
  ),
  ...arrowKeyShortcuts.value
])

// The arrow keys work by what has the focus, so they are no configurable
// shortcuts, which would conflict with the player's. The TV layout moves the
// focus with them instead.
const arrowKeyShortcuts = computed(() => store.getters.getTvLayout
  ? []
  : [
      getFixedShortcut(t('KeyboardShortcutPrompt.Move Between Videos'), 'arrowleft arrowright arrowup arrowdown', '← → ↑ ↓'),
      getFixedShortcut(t('KeyboardShortcutPrompt.Switch Page Tabs'), 'arrowleft arrowright', '← →'),
    ])

/**
 * @param {string} label
 * @param {string} shortcut the keys, whose names the search finds
 * @param {string} text shown instead of the names, which take several lines
 */
function getFixedShortcut(label, shortcut, text) {
  return { label, bindings: [{ path: shortcut, shortcut, text, editable: false, modified: false }] }
}

const windowAndViewAppShortcuts = computed(() => getLocalizedShortcutNamesAndValues(
  configuredKeyboardShortcuts.value.APP.GENERAL,
  ['APP', 'GENERAL'],
  process.env.IS_CAPACITOR
    ? []
    : [
        'NEW_WINDOW',
        'RESTORE_CLOSED_WINDOW',
        'MINIMIZE_WINDOW',
        'CLOSE_WINDOW',
        'TOGGLE_DEVTOOLS',
        'RESET_ZOOM',
        'ZOOM_IN',
        'ZOOM_OUT',
        'FULLSCREEN',
      ]
))

// Only while the setting is on, and only the actions this app has
const vimShortcutCodes = computed(() => {
  if (!store.getters.getVimNavigation || store.getters.getTelevision) return []
  const tabs = (process.env.IS_ELECTRON || process.env.IS_CAPACITOR) && store.getters.getTabsEnabled
  return Object.keys(DefaultKeyboardShortcuts.APP.VIM).filter(code =>
    (code !== 'OPEN_LINK_IN_NEW_TAB' || (process.env.IS_ELECTRON && tabs)) &&
    (tabs || !['NEW_TAB', 'CLOSE_TAB', 'RESTORE_CLOSED_TAB', 'PREV_TAB', 'NEXT_TAB'].includes(code))
  )
})

// In the order of the defaults, scrolling first, rather than with the app's shortcuts of the same names
const vimShortcuts = computed(() => getLocalizedShortcutNamesAndValues(
  configuredKeyboardShortcuts.value.APP.VIM,
  ['APP', 'VIM'],
  vimShortcutCodes.value
).sort((first, second) =>
  vimShortcutCodes.value.indexOf(first.bindings[0].code) - vimShortcutCodes.value.indexOf(second.bindings[0].code)
))

const shortcutColumns = computed(() => [
  [
    {
      title: t('KeyboardShortcutPrompt.Sections.Video.Playback'),
      shortcutDictionary: playbackPlayerShortcuts.value,
      order: 1
    },
    {
      title: t('KeyboardShortcutPrompt.Sections.App.General'),
      shortcutDictionary: generalAppShortcuts.value,
      order: 3
    },
    {
      title: t('KeyboardShortcutPrompt.Sections.App.Search and Page'),
      shortcutDictionary: searchAndPageAppShortcuts.value,
      order: 5
    },
    {
      title: t('Settings.SponsorBlock Settings.SponsorBlock Settings'),
      shortcutDictionary: sponsorBlockShortcuts.value,
      order: 7
    }
  ],
  [
    {
      title: t('KeyboardShortcutPrompt.Sections.Video.General'),
      shortcutDictionary: generalPlayerShortcuts.value,
      order: 2
    },
    {
      title: t('KeyboardShortcutPrompt.Sections.App.Tabs'),
      shortcutDictionary: tabAppShortcuts.value,
      order: 4
    },
    {
      title: t('KeyboardShortcutPrompt.Sections.App.Window and View'),
      shortcutDictionary: windowAndViewAppShortcuts.value,
      order: 6
    },
    {
      title: t('KeyboardShortcutPrompt.Sections.App.Vim Navigation'),
      hint: t('KeyboardShortcutPrompt.Sequence Hint'),
      shortcutDictionary: vimShortcuts.value,
      order: 8
    }
  ]
])
// Labels match with typos, while key names only match as typed
const SHORTCUT_SEARCH_FIELDS = defineSearchFields(['sectionTitle', 'label'], { exact: ['keys'] })

const filteredShortcutColumns = computed(() => {
  const search = createLocalSearch(searchQuery.value, { locale: locale.value })
  if (search === null) {
    return shortcutColumns.value
      .map(column => column.filter(section => section.shortcutDictionary.length > 0))
      .filter(column => column.length > 0)
  }

  return shortcutColumns.value.map(column => column.map(section => ({
    ...section,
    shortcutDictionary: section.shortcutDictionary.filter(shortcut => matchesLocalSearch(search, {
      sectionTitle: section.title,
      label: shortcut.label,
      keys: shortcut.bindings.flatMap(binding => binding.shortcut
        ? [binding.shortcut, getLocalizedShortcut(binding.shortcut)]
        : [t('KeyboardShortcutPrompt.Unassigned')])
    }, SHORTCUT_SEARCH_FIELDS))
  })).filter(section => section.shortcutDictionary.length > 0))
    .filter(column => column.length > 0)
})

const hasModifiedKeyboardShortcuts = computed(() => shortcutColumns.value.some(column =>
  column.some(section => section.shortcutDictionary.some(shortcut =>
    shortcut.bindings.some(binding => binding.modified)
  ))
))

const localizedShortcutNameToShortcutsMappings = computed(() =>
  getKeyboardShortcutLabelMappings(t, process.env.IS_CAPACITOR)
)

function getLocalizedShortcutNamesAndValues(dictionary, dictionaryPath, includedShortcutCodes = Object.keys(dictionary)) {
  const shortcutNameToShortcutsMappings = localizedShortcutNameToShortcutsMappings.value
  const includedShortcutCodeSet = new Set(includedShortcutCodes)

  return shortcutNameToShortcutsMappings
    .filter(([_localizedShortcutName, shortcutCodes]) =>
      shortcutCodes.some(shortcutCode =>
        includedShortcutCodeSet.has(shortcutCode) && Object.hasOwn(dictionary, shortcutCode)
      )
    )
    .map(([localizedShortcutName, shortcutCodes]) => ({
      label: localizedShortcutName,
      bindings: shortcutCodes
        .filter(code => includedShortcutCodeSet.has(code) && Object.hasOwn(dictionary, code))
        .map((code) => {
          const defaultShortcut = getNestedValue(
            DefaultKeyboardShortcuts,
            [...dictionaryPath, code]
          )

          return {
            code,
            path: [...dictionaryPath, code].join('.'),
            shortcut: dictionary[code],
            dictionaryPath,
            defaultShortcut,
            editable: isKeyboardShortcutEditable([...dictionaryPath, code], defaultShortcut),
            modified: dictionary[code] !== defaultShortcut,
          }
        })
    }))
}

function getShortcutButtonLabel(binding) {
  if (recordingShortcutPath.value === binding.path) {
    return recordedSequence.value.length > 0
      ? `${getLocalizedShortcut(joinKeyboardShortcutSteps(recordedSequence.value))} …`
      : t('KeyboardShortcutPrompt.Press Shortcut')
  }

  if (binding.text) return binding.text

  return binding.shortcut
    ? getLocalizedShortcut(binding.shortcut)
    : t('KeyboardShortcutPrompt.Unassigned')
}

function beginShortcutRecording(binding) {
  clearRecordedSequence()
  recordingShortcutPath.value = binding.path
}

function stopShortcutRecording(binding) {
  if (recordingShortcutPath.value !== binding.path) return
  // Leaving after the first key of a sequence keeps that key alone.
  if (recordedSequence.value.length > 0) {
    saveRecordedSequence(binding)
    return
  }
  recordingShortcutPath.value = ''
}

function clearRecordedSequence() {
  recordedSequence.value = []
  clearTimeout(recordedSequenceTimeout)
}

function saveRecordedSequence(binding) {
  const shortcut = joinKeyboardShortcutSteps(recordedSequence.value)
  clearRecordedSequence()
  saveKeyboardShortcut(binding, shortcut)
}

/**
 * Vim-style shortcuts may take another key, which follows within a second.
 * @returns {boolean} whether the recording goes on
 */
function recordSequenceStep(binding, shortcut, button) {
  recordedSequence.value = [...recordedSequence.value, shortcut]
  clearTimeout(recordedSequenceTimeout)
  if (recordedSequence.value.length >= MAX_SEQUENCE_STEPS) {
    saveRecordedSequence(binding)
    return false
  }
  recordedSequenceTimeout = window.setTimeout(() => {
    if (recordingShortcutPath.value !== binding.path) return
    saveRecordedSequence(binding)
    button.blur()
  }, SEQUENCE_TIMEOUT)
  return true
}

function handleShortcutKeydown(event, binding) {
  if (recordingShortcutPath.value !== binding.path) {
    return
  }

  event.preventDefault()
  event.stopPropagation()

  if (event.key === 'Escape') {
    clearRecordedSequence()
    recordingShortcutPath.value = ''
    event.currentTarget.blur()
    return
  }

  if (event.key === 'Backspace' || event.key === 'Delete') {
    clearRecordedSequence()
    saveKeyboardShortcut(binding, '')
    event.currentTarget.blur()
    return
  }

  // Enter ends a sequence after its first key.
  if (event.key === 'Enter' && recordedSequence.value.length > 0) {
    saveRecordedSequence(binding)
    event.currentTarget.blur()
    return
  }

  const shortcut = keyboardShortcutFromEvent(event)
  if (shortcut === null || event.repeat) return
  if (binding.path.startsWith(VIM_PATH_PREFIX)) {
    if (recordSequenceStep(binding, shortcut, event.currentTarget)) return
  } else {
    saveKeyboardShortcut(binding, shortcut)
  }
  event.currentTarget.blur()
}

function saveKeyboardShortcut(binding, shortcut) {
  const normalizedShortcut = keyboardShortcutsEqual(shortcut, binding.defaultShortcut)
    ? binding.defaultShortcut
    : shortcut

  if (normalizedShortcut === binding.shortcut) {
    recordingShortcutPath.value = ''
    return
  }

  const conflicts = findShortcutConflicts(binding, normalizedShortcut)
  if (conflicts.length > 0) {
    recordingShortcutPath.value = ''
    pendingShortcutConflict.value = { binding, shortcut: normalizedShortcut, conflicts }
    return
  }

  applyKeyboardShortcut(binding, normalizedShortcut)
}

function resolveShortcutConflict(reassign) {
  const pendingConflict = pendingShortcutConflict.value
  pendingShortcutConflict.value = null

  if (reassign && pendingConflict) {
    // Settings Sync can change the bindings while the prompt is open, so only
    // the bindings that still conflict lose the key, and changed ones ask again.
    const conflicts = findShortcutConflicts(
      pendingConflict.binding,
      pendingConflict.shortcut,
      pendingConflict.ignoreDefaultBindings
    )
    const conflictKey = conflict => `${conflict.path} ${conflict.shortcut}`
    const askedBindings = new Set(pendingConflict.conflicts.map(conflictKey))
    if (conflicts.some(conflict => !askedBindings.has(conflictKey(conflict)))) {
      pendingShortcutConflict.value = { ...pendingConflict, conflicts }
      return
    }
    applyKeyboardShortcut(pendingConflict.binding, pendingConflict.shortcut, conflicts)
  }

  if (pendingConflict) {
    nextTick(() => {
      const shortcutButton = Array.from(document.querySelectorAll('.shortcutButton'))
        .find(button => button.dataset.shortcutPath === pendingConflict.binding.path)
      shortcutButton?.focus()
    })
  }
}

function applyKeyboardShortcut(binding, shortcut, conflicts = []) {
  const overrides = parseKeyboardShortcutOverrides(store.getters.getKeyboardShortcuts)

  for (const conflict of conflicts) {
    setNestedValue(overrides, conflict.path.split('.'), '')
  }

  if (shortcut === binding.defaultShortcut) {
    deleteNestedValue(overrides, [...binding.dictionaryPath, binding.code])
  } else {
    setNestedValue(overrides, [...binding.dictionaryPath, binding.code], shortcut)
  }

  recordingShortcutPath.value = ''
  store.dispatch('updateKeyboardShortcuts', JSON.stringify(overrides))
}

function findShortcutConflicts(binding, shortcut, ignoreDefaultBindings = false) {
  if (!shortcut) {
    return []
  }

  return getAllKeyboardShortcutBindings(configuredKeyboardShortcuts.value)
    .filter(candidate =>
      candidate.path !== binding.path &&
      shortcutsCanConflict(binding.path, candidate.path) &&
      !(sponsorBlockBoundaryShortcuts.has(binding.code) && sponsorBlockBoundaryShortcuts.has(candidate.code)) &&
      keyboardShortcutsOverlap(candidate.shortcut, shortcut) &&
      (!ignoreDefaultBindings || !keyboardShortcutsOverlap(
        getNestedValue(DefaultKeyboardShortcuts, candidate.path.split('.')),
        shortcut
      ))
    )
    .map(candidate => ({
      ...candidate,
      label: getShortcutActionLabel(candidate.code),
    }))
}

/**
 * The Vim-style keys yield to a focused player, so they can share keys with
 * the player's shortcuts. Vim-style keys that are off take no keys at all.
 * @param {string} firstPath
 * @param {string} secondPath
 */
function shortcutsCanConflict(firstPath, secondPath) {
  const firstIsVim = firstPath.startsWith(VIM_PATH_PREFIX)
  const secondIsVim = secondPath.startsWith(VIM_PATH_PREFIX)
  if (firstIsVim === secondIsVim) return true
  const otherPath = firstIsVim ? secondPath : firstPath
  return !otherPath.startsWith('VIDEO_PLAYER.')
}

function getAllKeyboardShortcutBindings(dictionary, dictionaryPath = []) {
  return Object.entries(dictionary).flatMap(([code, value]) => {
    if (process.env.IS_CAPACITOR && code === 'FULLWINDOW') return []
    const path = [...dictionaryPath, code]
    if (path.length === 3 && path[1] === 'VIM' && !vimShortcutCodes.value.includes(code)) return []
    if (typeof value === 'string') {
      return [{
        code,
        path: path.join('.'),
        shortcut: value,
        editable: isKeyboardShortcutEditable(
          path,
          getNestedValue(DefaultKeyboardShortcuts, path)
        ),
      }]
    }
    return getAllKeyboardShortcutBindings(value, path)
  })
}

function getShortcutActionLabel(code) {
  return localizedShortcutNameToShortcutsMappings.value
    .find(([_label, shortcutCodes]) => shortcutCodes.includes(code))?.[0] ?? code
}

function resetKeyboardShortcuts() {
  clearRecordedSequence()
  recordingShortcutPath.value = ''
  pendingShortcutConflict.value = null
  store.dispatch('updateKeyboardShortcuts', '{}')
}

function resetKeyboardShortcut(binding) {
  const { defaultShortcut } = binding
  const conflicts = findShortcutConflicts(binding, defaultShortcut, true)

  recordingShortcutPath.value = ''
  if (conflicts.length > 0) {
    pendingShortcutConflict.value = { binding, shortcut: defaultShortcut, conflicts, ignoreDefaultBindings: true }
    return
  }

  applyKeyboardShortcut(binding, defaultShortcut)
}

function getNestedValue(dictionary, path) {
  return path.reduce((value, key) => value[key], dictionary)
}

function setNestedValue(dictionary, path, value) {
  const lastKey = path.at(-1)
  const parent = path.slice(0, -1).reduce((current, key) => {
    current[key] ??= {}
    return current[key]
  }, dictionary)
  parent[lastKey] = value
}

function deleteNestedValue(dictionary, path) {
  const parents = [dictionary]
  let current = dictionary

  for (const key of path.slice(0, -1)) {
    if (!current[key]) {
      return
    }
    current = current[key]
    parents.push(current)
  }

  delete current[path.at(-1)]

  for (let index = parents.length - 1; index > 0; index--) {
    if (Object.keys(parents[index]).length === 0) {
      delete parents[index - 1][path[index - 1]]
    }
  }
}

</script>

<style scoped src="./FtKeyboardShortcutPrompt.css" />
