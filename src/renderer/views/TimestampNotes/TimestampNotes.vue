<template>
  <div>
    <FtCard class="notesPage">
      <h2
        class="pageTitle"
        tabindex="-1"
      >
        <FtIcon
          :icon="['fas', 'note-sticky']"
          class="headingIcon"
        />
        {{ t('Timestamp Notes.Notes') }}
      </h2>
      <p class="notesDescription">
        {{ t('Timestamp Notes.Description') }}
      </p>
      <div
        v-if="!notesEnabled"
        class="notesOff"
      >
        <span>{{ t('Timestamp Notes.Turned Off') }}</span>
        <FtButton
          :label="t('Timestamp Notes.Open Settings')"
          :icon="['fas', 'gear']"
          @click="openSettings"
        />
      </div>
      <template v-if="notes.length > 0">
        <div class="notesFilters">
          <FtInput
            class="notesSearch"
            input-type="search"
            :label="t('Timestamp Notes.Search')"
            :icon="['fas', 'magnifying-glass']"
            :placeholder="t('Form Inputs.Search Text Hint')"
            :show-action-button="false"
            :value="query"
            @input="query = $event"
          />
          <FtSelect
            size-to-content
            :placeholder="t('Timestamp Notes.Type')"
            :value="typeFilter"
            :select-names="[t('Timestamp Notes.All Types'), t('Timestamp Notes.Only Notes'), t('Timestamp Notes.Only Markers')]"
            :select-values="TYPE_VALUES"
            :icon="['fas', 'filter']"
            @change="typeFilter = $event"
          />
          <FtSelect
            size-to-content
            :placeholder="t('Global.Sort By')"
            :value="sortOrder"
            :select-names="[t('Timestamp Notes.Newest First'), t('Timestamp Notes.Oldest First'), t('Timestamp Notes.Title Order')]"
            :select-values="SORT_VALUES"
            :icon="['fas', 'arrow-down-wide-short']"
            @change="sortOrder = $event"
          />
        </div>
        <div
          v-if="groups.length > 0"
          class="notesToolbar"
        >
          <FtCheckboxList
            class="selectAll"
            :model-value="allSelected ? ['all'] : []"
            :labels="[t('Select all')]"
            :values="['all']"
            :indeterminate-values="selectedNotes.length > 0 && !allSelected ? ['all'] : []"
            @update:model-value="selectAll($event.length > 0)"
          />
          <span
            v-if="selectedNotes.length > 0"
            class="selectedCount"
            aria-live="polite"
          >{{ t('Timestamp Notes.Selected Count', { count: selectedNotes.length }, selectedNotes.length) }}</span>
          <div class="selectionActions">
            <FtButton
              v-for="action in selectionActions"
              :key="action.id"
              :class="{ destructive: action.id === 'delete' }"
              :title="action.label"
              :aria-label="action.label"
              :icon="action.icon"
              :disabled="selectedNotes.length === 0 || busy"
              variant="text"
              @click="action.run"
            >
              <template #label>
                <span class="actionLabel">{{ action.label }}</span>
              </template>
            </FtButton>
          </div>
        </div>
      </template>
      <ul
        v-if="groups.length > 0"
        class="noteGroups"
      >
        <li
          v-for="group in groups"
          :key="group.key"
          class="noteGroup"
        >
          <div class="noteGroupHeader">
            <FtCheckboxList
              class="noteCheckbox"
              :model-value="groupSelection(group) === 'all' ? ['all'] : []"
              :labels="[t('Timestamp Notes.Select Video Notes', { title: groupTitle(group) })]"
              :values="['all']"
              :indeterminate-values="groupSelection(group) === 'some' ? ['all'] : []"
              @update:model-value="selectGroup(group, $event.length > 0)"
            />
            <RouterLink
              class="noteThumbnail"
              :to="videoRoute(group)"
              :data-tab-title="group.title || null"
              tabindex="-1"
              aria-hidden="true"
              @pointerenter="!group.externalUrl && hoverPlayback.start($event, group)"
              @pointerleave="hoverPlayback.stop"
            >
              <FtRetryImage
                v-if="thumbnailSource(group)"
                :src="thumbnailSource(group)"
                sizes="128px"
                :class="{ blur: blurThumbnails }"
                :fallback-icon="['fas', 'note-sticky']"
                loading="lazy"
                alt=""
              />
              <FtIcon
                v-else
                class="thumbnailFallback"
                :icon="['fas', 'note-sticky']"
              />
            </RouterLink>
            <div class="noteGroupDetails">
              <RouterLink
                class="noteGroupTitle"
                :to="videoRoute(group)"
                :data-tab-title="group.title || null"
                dir="auto"
              >
                {{ groupTitle(group) }}
              </RouterLink>
              <span
                v-if="group.channelName"
                class="noteGroupChannel"
                dir="auto"
              >{{ group.channelName }}</span>
            </div>
            <FtButton
              class="noteGroupToggle"
              :label="t('Timestamp Notes.Note Count', { count: group.notes.length }, group.notes.length)"
              :icon="['fas', 'angle-down']"
              :aria-expanded="isExpanded(group) ? 'true' : 'false'"
              :aria-controls="`notes-${group.key}`"
              :class="{ expanded: isExpanded(group) }"
              variant="text"
              @click="toggleGroup(group)"
            />
          </div>
          <ol
            v-if="isExpanded(group)"
            :id="`notes-${group.key}`"
            class="noteList"
          >
            <li
              v-for="note in group.notes"
              :key="note.id"
              class="note"
            >
              <FtCheckboxList
                class="noteCheckbox"
                :model-value="selectedIds.has(note.id) ? ['note'] : []"
                :labels="[t('Timestamp Notes.Select Note', { time: formatDurationAsTimestamp(note.seconds) })]"
                :values="['note']"
                @update:model-value="selectNote(note, $event.length > 0)"
              />
              <RouterLink
                class="noteTime"
                :to="noteRoute(note)"
                :data-tab-title="group.title || null"
                :title="t('Timestamp Notes.Play From', { time: formatDurationAsTimestamp(note.seconds) })"
              >
                <FtIcon
                  :icon="['fas', 'play']"
                  aria-hidden="true"
                />
                {{ formatDurationAsTimestamp(note.seconds) }}
              </RouterLink>
              <p
                v-if="note.text !== ''"
                class="noteText"
                dir="auto"
              >
                {{ note.text }}
              </p>
              <p
                v-else
                class="noteText noteMarker"
              >
                <FtIcon
                  :icon="['fas', 'flag']"
                  aria-hidden="true"
                />
                {{ t('Timestamp Notes.Marker') }}
              </p>
              <div class="noteActions">
                <FtButton
                  :title="note.text === '' ? t('Timestamp Notes.Add Note') : t('Timestamp Notes.Edit Note')"
                  :aria-label="note.text === '' ? t('Timestamp Notes.Add Note') : t('Timestamp Notes.Edit Note')"
                  :icon="['fas', 'pen']"
                  variant="text"
                  @click="editedNote = note"
                />
                <FtButton
                  :title="t('Delete')"
                  :aria-label="t('Delete')"
                  :icon="['fas', 'trash']"
                  variant="text"
                  @click="deleteNotes([note])"
                />
              </div>
            </li>
          </ol>
        </li>
      </ul>
      <FtStatusMessage
        v-else
        tone="neutral"
        :icon="notes.length > 0 ? ['fas', 'magnifying-glass'] : ['fas', 'note-sticky']"
        :message="notes.length > 0 ? t('Timestamp Notes.Empty Search') : t('Timestamp Notes.Empty')"
      />
    </FtCard>
    <FtTimestampNotePrompt
      v-if="editedNote"
      :seconds="editedNote.seconds"
      :text="editedNote.text"
      :busy="busy"
      @save="saveEditedNote"
      @close="editedNote = null"
    />
    <FtPrompt
      v-if="deletePromptNotes"
      autosize
      is-first-option-destructive
      :label="t('Timestamp Notes.Delete Confirmation', { count: deletePromptNotes.length }, deletePromptNotes.length)"
      :option-names="[t('Delete'), t('Cancel')]"
      :option-values="['delete', 'cancel']"
      :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
      @click="handleDeletePrompt"
    />
    <FtPrompt
      v-if="obsidianPromptOpen"
      autosize
      fixed-layout
      :busy="busy"
      :label="t('Timestamp Notes.Add to Obsidian')"
      @click="obsidianPromptOpen = false"
    >
      <p class="obsidianDescription">
        {{ t('Timestamp Notes.Obsidian Description') }}
      </p>
      <FtFlexBox>
        <FtInput
          ref="vaultInput"
          class="vaultInput"
          :label="t('Timestamp Notes.Obsidian Vault')"
          :placeholder="t('Form Inputs.Vault Name Hint')"
          :icon="['fas', 'file-export']"
          :value="vault"
          :maxlength="255"
          :show-action-button="false"
          @input="vault = $event"
          @keydown.enter.prevent="addToObsidian"
        />
      </FtFlexBox>
      <template #footer>
        <FtFlexBox>
          <FtButton
            theme="primary"
            :label="t('Timestamp Notes.Add to Obsidian')"
            :icon="['fas', 'file-export']"
            :disabled="busy || vault.trim() === ''"
            @click="addToObsidian"
          />
          <FtButton
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            :text-color="null"
            :background-color="null"
            @click="obsidianPromptOpen = false"
          />
        </FtFlexBox>
      </template>
    </FtPrompt>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtCheckboxList from '../../components/FtCheckboxList/FtCheckboxList.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtInput from '../../components/FtInput/FtInput.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import FtRetryImage from '../../components/FtRetryImage.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtTimestampNotePrompt from '../../components/FtTimestampNotePrompt/FtTimestampNotePrompt.vue'

import { useThumbnailPlayback } from '../../composables/useThumbnailPlayback'
import store from '../../store/index'
import {
  formatTimestampNoteGroups,
  formatTimestampNoteList,
  getObsidianNoteName,
  getTimestampNoteRoute,
  groupTimestampNotes,
  normalizeTimestampNotes,
} from '../../helpers/timestampNotes'
import {
  copyToClipboard,
  formatDurationAsTimestamp,
  getVideoThumbnailUrl,
  showToast,
  writeFileWithPicker,
} from '../../helpers/utils'

const hoverPlayback = useThumbnailPlayback()
const { locale, t } = useI18n()

const notes = computed(() => normalizeTimestampNotes(store.getters.getTimestampNotes))
const notesEnabled = computed(() => store.getters.getEnableTimestampNotes)
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

const query = ref('')
const TYPE_VALUES = ['all', 'notes', 'markers']
const SORT_VALUES = ['newest', 'oldest', 'title']
const typeFilter = ref('all')
const sortOrder = ref('newest')
const groups = computed(() => groupTimestampNotes(notes.value, {
  query: query.value,
  type: typeFilter.value,
  sort: sortOrder.value,
  locale: locale.value,
}))

// #region expanding

// Videos start collapsed, and expanded while searching to show the matching notes
const expandedKeys = ref(new Set())
const collapsedSearchKeys = ref(new Set())
const searching = computed(() => query.value.trim() !== '')
watch(query, () => { collapsedSearchKeys.value = new Set() })

/** @param {import('../../helpers/timestampNotes').TimestampNoteGroup} group */
function isExpanded(group) {
  return searching.value ? !collapsedSearchKeys.value.has(group.key) : expandedKeys.value.has(group.key)
}

/** @param {import('../../helpers/timestampNotes').TimestampNoteGroup} group */
function toggleGroup(group) {
  const keys = searching.value ? collapsedSearchKeys : expandedKeys
  const next = new Set(keys.value)
  if (next.has(group.key)) next.delete(group.key)
  else next.add(group.key)
  keys.value = next
}

// #endregion expanding

// #region selection

const selectedIds = ref(new Set())
// Only shown notes can be selected, so a search narrows what the actions apply to
const shownNotes = computed(() => groups.value.flatMap(group => group.notes))
const selectedNotes = computed(() => shownNotes.value.filter(note => selectedIds.value.has(note.id)))
const allSelected = computed(() => shownNotes.value.length > 0 && selectedNotes.value.length === shownNotes.value.length)

/**
 * @param {{ id: string }[]} changed
 * @param {boolean} selected
 */
function setSelected(changed, selected) {
  const ids = new Set(selectedIds.value)
  for (const note of changed) {
    if (selected) ids.add(note.id)
    else ids.delete(note.id)
  }
  selectedIds.value = ids
}

function selectAll(selected) {
  setSelected(shownNotes.value, selected)
}

function selectGroup(group, selected) {
  setSelected(group.notes, selected)
}

function selectNote(note, selected) {
  setSelected([note], selected)
}

/** @returns {'all' | 'some' | 'none'} */
function groupSelection(group) {
  const count = group.notes.filter(note => selectedIds.value.has(note.id)).length
  return count === 0 ? 'none' : count === group.notes.length ? 'all' : 'some'
}

// Deleted notes leave the selection, also when another device or window deleted them
watch(notes, (current) => {
  const ids = new Set(current.map(note => note.id))
  if ([...selectedIds.value].some(id => !ids.has(id))) {
    selectedIds.value = new Set([...selectedIds.value].filter(id => ids.has(id)))
  }
})

/** The selected notes grouped by video */
function selectedGroups() {
  return groupTimestampNotes(selectedNotes.value, { sort: sortOrder.value, locale: locale.value })
}

const selectionActions = computed(() => [
  { id: 'copy', label: t('Timestamp Notes.Copy as Markdown'), icon: ['fas', 'copy'], run: copySelected },
  { id: 'save', label: t('Timestamp Notes.Save as Markdown'), icon: ['fas', 'file-arrow-down'], run: saveSelected },
  ...(process.env.IS_ELECTRON
    ? [{ id: 'obsidian', label: t('Timestamp Notes.Add to Obsidian'), icon: ['fas', 'file-export'], run: openObsidianPrompt }]
    : []),
  { id: 'delete', label: t('Delete'), icon: ['fas', 'trash'], run: () => confirmDelete(selectedNotes.value) },
])

// #endregion selection

// #region videos

/** @param {import('../../helpers/timestampNotes').TimestampNoteGroup} group */
function groupTitle(group) {
  return group.title || group.videoId
}

/** @param {import('../../helpers/timestampNotes').TimestampNoteGroup} group */
function videoRoute(group) {
  return group.externalUrl === ''
    ? `/watch/${group.videoId}`
    : { path: '/external-media', query: { url: group.externalUrl } }
}

/** @param {import('../../helpers/timestampNotes').TimestampNote} note */
function noteRoute(note) {
  return getTimestampNoteRoute(note)
}

/** @param {import('../../helpers/timestampNotes').TimestampNoteGroup} group */
function thumbnailSource(group) {
  if (store.getters.getThumbnailPreference === 'hidden') return null
  if (group.externalUrl !== '') return group.thumbnail || null
  return getVideoThumbnailUrl(group.videoId, store.getters.getBackendPreference,
    store.getters.getCurrentInvidiousInstanceUrl, store.getters.getThumbnailPreference)
    ?.replace(/\/maxresdefault\.jpg$/, '/mqdefault.jpg')
}

// #endregion videos

// #region editing and deleting

const busy = ref(false)
/** @type {import('vue').ShallowRef<import('../../helpers/timestampNotes').TimestampNote | null>} */
const editedNote = shallowRef(null)
/** @type {import('vue').ShallowRef<import('../../helpers/timestampNotes').TimestampNote[] | null>} */
const deletePromptNotes = shallowRef(null)

/**
 * @param {(notes: import('../../helpers/timestampNotes').TimestampNote[]) => import('../../helpers/timestampNotes').TimestampNote[]} update
 * @returns {Promise<boolean>}
 */
async function updateNotes(update) {
  busy.value = true
  try {
    const saved = await store.dispatch('updateTimestampNotes', saved => update(normalizeTimestampNotes(saved)))
    if (!saved) showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
    return saved
  } finally {
    busy.value = false
  }
}

/** @param {string} text */
async function saveEditedNote(text) {
  const { id } = editedNote.value
  const updatedAt = Date.now()
  let found = false
  // The edit applies to this window's notes first and then to the saved ones,
  // which decide whether the note still exists
  const saved = await updateNotes((saved) => {
    found = false
    return saved.map((note) => {
      if (note.id !== id) return note
      found = true
      return { ...note, text, updatedAt }
    })
  })
  if (!saved) return
  // Another window or device deleted it meanwhile. The editor keeps the text,
  // which can still be copied.
  if (!found) {
    showToast({ message: t('Timestamp Notes.Note Deleted Elsewhere'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  // Cancel stays available while saving, so another note may be open by now
  if (editedNote.value?.id === id) editedNote.value = null
}

/** @param {import('../../helpers/timestampNotes').TimestampNote[]} deleted */
function confirmDelete(deleted) {
  if (deleted.length === 1) {
    deleteNotes(deleted)
  } else if (deleted.length > 1) {
    deletePromptNotes.value = deleted
  }
}

function handleDeletePrompt(option) {
  const deleted = deletePromptNotes.value
  deletePromptNotes.value = null
  if (option === 'delete') deleteNotes(deleted)
}

/** @param {import('../../helpers/timestampNotes').TimestampNote[]} deleted */
async function deleteNotes(deleted) {
  const ids = new Set(deleted.map(note => note.id))
  // Undo restores the notes as they were saved, also with edits another window made meanwhile
  /** @type {import('../../helpers/timestampNotes').TimestampNote[]} */
  let removed = []
  const saved = await updateNotes((saved) => {
    removed = saved.filter(note => ids.has(note.id))
    return saved.filter(note => !ids.has(note.id))
  })
  if (!saved || removed.length === 0) return

  showToast({
    message: t('Timestamp Notes.Deleted', { count: removed.length }, removed.length),
    icon: ['fas', 'trash'],
    buttons: [{
      label: t('Undo'),
      icon: ['fas', 'arrow-rotate-left'],
      primary: true,
      // Notes restored meanwhile, such as by sync, stay as they are
      action: () => updateNotes(saved => {
        const savedIds = new Set(saved.map(note => note.id))
        return [...saved, ...removed.filter(note => !savedIds.has(note.id))]
      }),
    }],
  })
}

// #endregion editing and deleting

// #region exporting

async function copySelected() {
  await copyToClipboard(formatTimestampNoteGroups(selectedGroups(), formatDurationAsTimestamp), {
    messageOnSuccess: t('Timestamp Notes.Copied'),
    sensitive: true,
  })
}

async function saveSelected() {
  const exported = selectedGroups()
  const fileName = exported.length === 1
    ? `${getObsidianNoteName(exported[0], notes.value)}.md`
    : `opentubex-notes-${new Date().toISOString().slice(0, 10)}.md`
  try {
    const saved = await writeFileWithPicker(
      fileName,
      formatTimestampNoteGroups(exported, formatDurationAsTimestamp),
      t('Timestamp Notes.Markdown File'),
      'text/markdown',
      '.md',
      'timestamp-notes-export',
      'documents'
    )
    if (saved) showToast({ message: t('Timestamp Notes.Saved'), icon: ['fas', 'check'] })
  } catch (error) {
    console.error(error)
    showToast({ message: t('Timestamp Notes.Export Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}

const obsidianPromptOpen = ref(false)
const vault = ref('')
const vaultInput = useTemplateRef('vaultInput')

function openObsidianPrompt() {
  vault.value = store.getters.getObsidianVault
  obsidianPromptOpen.value = true
  nextTick(() => vaultInput.value?.focus())
}

async function addToObsidian() {
  const vaultName = vault.value.trim()
  if (busy.value || vaultName === '') return
  // Notes another window deleted meanwhile leave the selection
  const exported = selectedGroups()
  if (exported.length === 0) {
    obsidianPromptOpen.value = false
    return
  }
  busy.value = true
  let opened = true
  /** @type {import('../../helpers/timestampNotes').TimestampNote[]} */
  const sent = []
  try {
    if (vaultName !== store.getters.getObsidianVault) await store.dispatch('updateObsidianVault', vaultName)
    // Each video's notes go to its own Obsidian note, one after another so
    // Obsidian receives every link
    for (const group of exported) {
      opened = await window.ftElectron.openObsidianNote({
        vault: vaultName,
        name: getObsidianNoteName(group, notes.value),
        content: formatTimestampNoteList(group.notes, formatDurationAsTimestamp),
      })
      if (!opened) break
      sent.push(...group.notes)
    }
  } catch (error) {
    console.error(error)
    opened = false
  } finally {
    busy.value = false
  }

  if (opened) {
    obsidianPromptOpen.value = false
    showToast({ message: t('Timestamp Notes.Added to Obsidian'), icon: ['fas', 'check'] })
  } else {
    // Obsidian appends to its notes, so trying again leaves out the videos it already received
    setSelected(sent, false)
    showToast({ message: t('Timestamp Notes.Obsidian Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}

// #endregion exporting

function openSettings() {
  store.commit('setSettingsWindowSection', 'player')
  store.dispatch('showSettingsWindow')
}
</script>

<style scoped src="./TimestampNotes.css" />
