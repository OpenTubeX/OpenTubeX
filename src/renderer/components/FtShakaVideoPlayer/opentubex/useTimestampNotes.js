import { computed, ref, watch } from 'vue'
import store from '../../../store/index'
import { formatDurationAsTimestamp, showToast, openInternalPath } from '../../../helpers/utils'
import {
  createTimestampNote,
  findNearbyTimestampNote,
  getTimestampNoteGroupKey,
  normalizeTimestampNotes,
} from '../../../helpers/timestampNotes'
import { playMedia } from './playMedia'

/**
 * Notes and markers that the viewer adds at a time of the video, and their marks on the seek bar.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   seeking: import('./useSeeking').Seeking,
 *   addMarkers: (markers: HTMLElement[]) => void,
 *   getCurrentTime: () => any,
 * }} options
 */
export function useTimestampNotes({
  props,
  t,
  container,
  video,
  isLive,
  hasLoaded,
  getPlayer,
  playbackState,
  seeking,
  addMarkers,
  getCurrentTime,
}) {
  /** The time and video of the note being written, kept in case the player moves on to another video */
  const timestampNote = ref(/** @type {{ seconds: number, video: ReturnType<typeof timestampNoteVideo> } | null} */ (null))
  const savingTimestampNote = ref(false)
  let resumeAfterTimestampNote = false

  function takeTimestampNote() {
    const video_ = video.value
    // Until a source has loaded, such as during a format switch, the time is not the viewer's position
    if (!video_ || !hasLoaded.value || playbackState.pendingFormatSwitchState !== null || timestampNote.value !== null || isLive.value) return

    const seconds = timestampNoteSeconds()
    resumeAfterTimestampNote = !video_.paused
    if (resumeAfterTimestampNote) {
      playbackState.actionPausePending = true
      video_.pause()
    }
    timestampNote.value = { seconds, video: timestampNoteVideo() }
  }

  /** @param {string} text */
  async function saveTimestampNote(text) {
    const pending = timestampNote.value
    if (pending === null || savingTimestampNote.value) return
    const note = createTimestampNote(pending.video, pending.seconds, text)
    savingTimestampNote.value = true
    /** @type {import('../../../helpers/timestampNotes').TimestampNote | null} */
    let nearby = null
    const saved = await store.dispatch('updateTimestampNotes', (notes) => {
      const current = normalizeTimestampNotes(notes)
      // An empty note is a marker, which a moment that is already marked doesn't need
      nearby = note.text === '' ? findNearbyTimestampNote(current, note) : null
      return nearby ? current : [...current, note]
    })
    savingTimestampNote.value = false
    // Keep the note open to try again
    if (!saved) {
      showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
      return
    }
    if (nearby) {
      showToast({ message: t('Timestamp Notes.Marker Exists', { time: formatDurationAsTimestamp(nearby.seconds) }), icon: ['fas', 'flag'] })
      if (timestampNote.value === pending) closeTimestampNote()
      return
    }
    showToast({
      message: t('Timestamp Notes.Note Saved'),
      icon: ['fas', 'note-sticky'],
      buttons: [{
        label: t('Timestamp Notes.Show Notes'),
        icon: ['fas', 'note-sticky'],
        action: () => openInternalPath({ path: '/notes', doCreateNewTab: true }),
      }],
    })
    // Cancel stays available while saving, so a newer note may be open by now
    if (timestampNote.value === pending) closeTimestampNote()
  }

  /** The viewer's position, also while recovering media holds the element at 0 */
  function timestampNoteSeconds() {
    const position = getCurrentTime()
    return Number.isFinite(position) ? Math.max(0, Math.floor(position)) : 0
  }

  /** The video of this player, as its notes and markers name it */
  function timestampNoteVideo() {
    return {
      videoId: props.videoId,
      externalUrl: props.externalUrl ?? '',
      title: props.title,
      channelName: props.channelName,
      thumbnail: props.thumbnail,
    }
  }

  /** Saves the current moment without pausing, so a note can follow later. */
  async function addTimestampMarker() {
    const video_ = video.value
    if (!video_ || !hasLoaded.value || playbackState.pendingFormatSwitchState !== null || isLive.value) return

    const seconds = timestampNoteSeconds()
    const marker = createTimestampNote(timestampNoteVideo(), seconds, '')
    /** @type {import('../../../helpers/timestampNotes').TimestampNote | null} */
    let nearby = null
    const saved = await store.dispatch('updateTimestampNotes', (notes) => {
      const current = normalizeTimestampNotes(notes)
      nearby = findNearbyTimestampNote(current, marker)
      return nearby ? current : [...current, marker]
    })
    if (!saved) {
      showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
      return
    }
    if (nearby) {
      showToast({ message: t('Timestamp Notes.Marker Exists', { time: formatDurationAsTimestamp(nearby.seconds) }), icon: ['fas', 'flag'] })
      return
    }
    showToast({
      message: t('Timestamp Notes.Marker Added', { time: formatDurationAsTimestamp(seconds) }),
      icon: ['fas', 'flag'],
      buttons: [{
        label: t('Undo'),
        icon: ['fas', 'arrow-rotate-left'],
        primary: true,
        // A note added to the marker meanwhile, such as in another window, stays
        action: async () => {
          if (!await store.dispatch('updateTimestampNotes', notes => normalizeTimestampNotes(notes)
            .filter(note => note.id !== marker.id || note.updatedAt !== marker.updatedAt))) {
            showToast({ message: t('Timestamp Notes.Save Failed'), icon: ['fas', 'circle-exclamation'] })
          }
        },
      }],
    })
  }

  function closeTimestampNote() {
    timestampNote.value = null
    if (resumeAfterTimestampNote && !playbackState.automaticResumeCanceled) playMedia(video.value)
    resumeAfterTimestampNote = false
  }

  /** The notes and markers of this video, which the seek bar shows */
  const videoTimestampNotes = computed(() => {
    if (!store.getters.getEnableTimestampNotes || isLive.value) return []
    const key = getTimestampNoteGroupKey({ videoId: props.videoId, externalUrl: props.externalUrl ?? '' })
    return normalizeTimestampNotes(store.getters.getTimestampNotes).filter(note => getTimestampNoteGroupKey(note) === key)
  })

  function refreshTimestampNoteMarkers() {
    // A marker of this player with the keyboard focus gets it back once the
    // markers are rebuilt. Another player, such as the mini player, keeps its own.
    const active = document.activeElement
    const focused = active instanceof HTMLElement && active.classList.contains('timestampNoteMarker') && container.value?.contains(active)
      ? active.dataset.noteId
      : null
    container.value?.querySelectorAll('.timestampNoteMarker').forEach(marker => marker.remove())
    addTimestampNoteMarkers()
    if (focused === null) return
    // The seek bar takes it when the note is gone
    const target = container.value?.querySelector(`.timestampNoteMarker[data-note-id="${CSS.escape(focused)}"]`) ??
      container.value?.querySelector('.shaka-seek-bar')
    target?.focus({ preventScroll: true })
  }

  function addTimestampNoteMarkers() {
    if (!getPlayer() || !container.value?.querySelector('.shaka-seek-bar-container') || videoTimestampNotes.value.length === 0) return

    const { start, end } = getPlayer().seekRange()
    const duration = end - start
    if (!Number.isFinite(duration) || duration <= 0) return

    addMarkers(videoTimestampNotes.value.map((note) => {
      const time = formatDurationAsTimestamp(note.seconds)
      const marker = document.createElement('button')
      marker.type = 'button'
      // Markers without a note are hollow
      marker.className = `timestampNoteMarker${note.text === '' ? ' timestampNoteMarkerEmpty' : ''}`
      marker.style.left = `${Math.min(100, Math.max(0, ((note.seconds - start) / duration) * 100))}%`
      marker.title = note.text === '' ? t('Timestamp Notes.Marker at {time}', { time }) : `${time} · ${note.text}`
      marker.ariaLabel = t('Timestamp Notes.Play From', { time })
      // The seek bar below would otherwise start a seek to where the pointer is
      marker.addEventListener('pointerdown', event => event.stopPropagation())
      marker.dataset.noteId = note.id
      marker.dataset.seconds = String(note.seconds)
      marker.addEventListener('click', (event) => {
        event.stopPropagation()
        seeking.setCurrentTime(event.detail === 0 ? note.seconds : nearestTimestampNoteSeconds(event.clientX), true)
      })
      return marker
    }))
  }

  /**
   * Close markers overlap, and the one on top would take clicks meant for the
   * others, so a click goes to the marker whose center is nearest.
   * @param {number} clientX
   */
  function nearestTimestampNoteSeconds(clientX) {
    let nearest = null
    for (const marker of container.value.querySelectorAll('.timestampNoteMarker')) {
      const box = marker.getBoundingClientRect()
      const distance = Math.abs(box.left + box.width / 2 - clientX)
      if (nearest === null || distance < nearest.distance) nearest = { distance, seconds: Number(marker.dataset.seconds) }
    }
    return nearest.seconds
  }

  watch(videoTimestampNotes, refreshTimestampNoteMarkers)

  return {
    timestampNote,
    savingTimestampNote,
    setResumeAfterTimestampNote: value => { resumeAfterTimestampNote = value },
    takeTimestampNote,
    saveTimestampNote,
    addTimestampMarker,
    closeTimestampNote,
    refreshTimestampNoteMarkers,
  }
}

/** @typedef {ReturnType<typeof useTimestampNotes>} TimestampNotes */
