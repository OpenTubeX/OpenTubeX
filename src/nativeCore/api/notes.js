// @ts-check
// Notes and markers of moments in videos.
import { computed, ref } from 'vue'
import store from '../../renderer/store/index'
import {
  createTimestampNote,
  findNearbyTimestampNote,
  formatTimestampNoteGroups,
  getObsidianNoteName,
  getTimestampNoteGroupKey,
  getTimestampNoteRoute,
  groupTimestampNotes,
  normalizeTimestampNotes,
} from '../../renderer/helpers/timestampNotes'
import { getMediumVideoThumbnailUrl, getTodayDateStrLocalTimezone, openInternalPath, writeFileWithPicker } from '../../renderer/helpers/utils'
import { copyToClipboard, ERROR_TOAST_ICON, showToast } from '../actions/toasts.js'
import { routeText } from '../format/routes.js'
import { formatDurationAsTimestamp, locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { definePage } from '../pages/registry.js'

/** @typedef {import('../../renderer/helpers/timestampNotes').TimestampNote} Note */

const notes = computed(() => normalizeTimestampNotes(store.getters.getTimestampNotes))

/** @param {any} group */
function groupThumbnail(group) {
  if (store.getters.getThumbnailPreference === 'hidden') return null
  return group.externalUrl === '' ? getMediumVideoThumbnailUrl(group.videoId, store.getters) : group.thumbnail || null
}

/** @param {Note} note */
function formatNote(note) {
  return {
    id: note.id,
    seconds: note.seconds,
    time: formatDurationAsTimestamp(note.seconds),
    text: note.text,
    isMarker: note.text === '',
    route: routeText(/** @type {any} */ (getTimestampNoteRoute(note))),
  }
}

const notesPage = definePage({
  name: 'notes',
  identity: () => '',
  create(/** @type {{ query?: string, type?: 'all' | 'notes' | 'markers', sort?: 'newest' | 'oldest' | 'title' }} */ input, page) {
    const query = ref(input.query ?? '')
    const type = ref(input.type ?? 'all')
    const sort = ref(input.sort ?? 'newest')
    const groups = computed(() => groupTimestampNotes(notes.value, { query: query.value, type: type.value, sort: sort.value, locale: locale() }))
    const list = createList(`${page.id}/notes`, {
      items: () => groups.value,
      filter: false,
      details: false,
      key: group => group.key,
      format: (group, _context, { key }) => ({
        key,
        type: 'notes',
        title: group.title || group.videoId || group.externalUrl,
        channel: group.channelName ? { name: group.channelName } : undefined,
        thumbnail: groupThumbnail(group) ?? undefined,
        route: group.externalUrl === '' ? `/watch/${group.videoId}` : routeText({ path: '/external-media', query: { url: group.externalUrl } }),
        count: t('Timestamp Notes.Note Count', { count: group.notes.length }, group.notes.length),
        notes: group.notes.map(formatNote),
      }),
    })
    return {
      state: () => ({
        enabled: store.getters.getEnableTimestampNotes === true,
        total: notes.value.length,
        // What Select All selects, as only shown notes can be selected.
        shownIds: groups.value.flatMap(group => group.notes.map(note => note.id)),
        query: query.value,
        type: type.value,
        sort: sort.value,
        empty: notes.value.length === 0 ? t('Timestamp Notes.Empty') : t('Timestamp Notes.Empty Search'),
        list: listInfo(list),
      }),
      /** @param {{ query?: string, type?: 'all' | 'notes' | 'markers', sort?: 'newest' | 'oldest' | 'title' }} change */
      set(change) {
        if (change.query !== undefined) query.value = change.query
        if (change.type !== undefined) type.value = change.type
        if (change.sort !== undefined) sort.value = change.sort
      },
      sort: () => sort.value,
    }
  },
})

/** Edits the saved notes, which another device may have changed. @param {(notes: Note[]) => Note[]} change @returns {Promise<boolean>} */
async function updateNotes(change) {
  const saved = await store.dispatch('updateTimestampNotes', (/** @type {unknown} */ value) => change(normalizeTimestampNotes(value)))
  if (!saved) showToast({ message: t('Timestamp Notes.Save Failed'), icon: ERROR_TOAST_ICON })
  return Boolean(saved)
}

/** @param {string[]} ids @param {'newest' | 'oldest' | 'title'} [sort] */
function selectedGroups(ids, sort = 'newest') {
  const wanted = new Set(ids)
  return groupTimestampNotes(notes.value.filter(note => wanted.has(note.id)), { sort, locale: locale() })
}

/** @param {string[]} ids */
async function deleteNotes(ids) {
  const deleted = new Set(ids)
  // Undo restores the notes as they were saved, also with edits that another device made meanwhile.
  /** @type {Note[]} */
  let removed = []
  const saved = await updateNotes(current => {
    removed = current.filter(note => deleted.has(note.id))
    return current.filter(note => !deleted.has(note.id))
  })
  if (!saved || removed.length === 0) return
  showToast({
    message: t('Timestamp Notes.Deleted', { count: removed.length }, removed.length),
    icon: ['fas', 'trash'],
    buttons: [{
      label: t('Undo'),
      icon: ['fas', 'arrow-rotate-left'],
      primary: true,
      // Notes restored meanwhile, such as by sync, stay as they are.
      action: () => updateNotes(current => {
        const present = new Set(current.map(note => note.id))
        return [...current, ...removed.filter(note => !present.has(note.id))]
      }),
    }],
  })
}

export const notesSlices = {
  'notes.page': notesPage.slice,
  /** The notes of one video, for the seek bar. @param {{ videoId: string, externalUrl?: string }} video */
  'notes.ofVideo': ({ videoId, externalUrl = '' }) => {
    if (!store.getters.getEnableTimestampNotes) return []
    const key = getTimestampNoteGroupKey({ videoId, externalUrl })
    return notes.value.filter(note => getTimestampNoteGroupKey(note) === key).sort((a, b) => a.seconds - b.seconds).map(formatNote)
  },
}

export const notesApi = {
  /** @param {{ page: string, query?: string, type?: 'all' | 'notes' | 'markers', sort?: 'newest' | 'oldest' | 'title' }} input */
  'notes.set': input => notesPage.get(input).set(input),
  /**
   * Adds a note, or a marker without a text, which is left out right beside another one.
   * @param {{ video: { videoId: string, externalUrl?: string, title?: string, channelName?: string, thumbnail?: string }, seconds: number, text?: string }} input
   * @returns {Promise<{ saved: boolean, id: string | null, nearby: number | null }>}
   */
  'notes.add': async ({ video, seconds, text = '' }) => {
    const note = createTimestampNote(video, seconds, text)
    /** @type {Note | null} */
    let nearby = null
    const saved = await updateNotes(current => {
      nearby = note.text === '' ? findNearbyTimestampNote(current, note) : null
      return nearby ? current : [...current, note]
    })
    const existing = /** @type {Note | null} */ (nearby)
    if (existing) {
      showToast({ message: t('Timestamp Notes.Marker Exists', { time: formatDurationAsTimestamp(existing.seconds) }), icon: ['fas', 'flag'] })
    } else if (saved && note.text === '') {
      showToast({
        message: t('Timestamp Notes.Marker Added', { time: formatDurationAsTimestamp(note.seconds) }),
        icon: ['fas', 'flag'],
        buttons: [{
          label: t('Undo'),
          icon: ['fas', 'arrow-rotate-left'],
          primary: true,
          // A text added to the marker meanwhile, such as on another device, stays.
          action: () => updateNotes(current => current.filter(other => other.id !== note.id || other.updatedAt !== note.updatedAt)),
        }],
      })
    } else if (saved) {
      showToast({
        message: t('Timestamp Notes.Note Saved'),
        icon: ['fas', 'note-sticky'],
        buttons: [{
          label: t('Timestamp Notes.Show Notes'),
          icon: ['fas', 'note-sticky'],
          action: () => { openInternalPath({ path: '/notes', doCreateNewTab: true }) },
        }],
      })
    }
    return { saved: saved && existing === null, id: existing === null ? note.id : null, nearby: existing?.seconds ?? null }
  },
  /** @param {{ id: string, text: string }} input @returns {Promise<boolean>} */
  'notes.edit': async ({ id, text }) => {
    const updatedAt = Date.now()
    let found = false
    const saved = await updateNotes(current => {
      found = false
      return current.map(note => {
        if (note.id !== id) return note
        found = true
        return { ...note, text, updatedAt }
      })
    })
    // The editor keeps the text, which can still be copied.
    if (saved && !found) showToast({ message: t('Timestamp Notes.Note Deleted Elsewhere'), icon: ERROR_TOAST_ICON })
    return saved && found
  },
  /** @param {{ ids: string[] }} input */
  'notes.delete': ({ ids }) => deleteNotes(ids),
  /** Copies the notes as Markdown. @param {{ ids: string[], sort?: 'newest' | 'oldest' | 'title' }} input */
  'notes.copy': ({ ids, sort }) => copyToClipboard(formatTimestampNoteGroups(selectedGroups(ids, sort), formatDurationAsTimestamp), {
    messageOnSuccess: t('Timestamp Notes.Copied'),
    sensitive: true,
  }),
  /** Saves the notes as a Markdown file. @param {{ ids: string[], sort?: 'newest' | 'oldest' | 'title' }} input */
  'notes.save': async ({ ids, sort }) => {
    const groups = selectedGroups(ids, sort)
    if (groups.length === 0) return
    const name = groups.length === 1 ? getObsidianNoteName(groups[0], notes.value) : `opentubex-notes-${getTodayDateStrLocalTimezone()}`
    try {
      const saved = await writeFileWithPicker(`${name}.md`, formatTimestampNoteGroups(groups, formatDurationAsTimestamp), t('Timestamp Notes.Markdown File'), 'text/markdown', '.md', 'timestamp-notes-export', 'documents')
      if (saved) showToast({ message: t('Timestamp Notes.Saved'), icon: ['fas', 'check'] })
    } catch (error) {
      console.error(error)
      showToast({ message: t('Timestamp Notes.Export Failed'), icon: ERROR_TOAST_ICON })
    }
  },
}
