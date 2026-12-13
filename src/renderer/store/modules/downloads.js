import { toRaw } from 'vue'
import { isDownloadPlaybackSupported, isPlayableDownloadFile, localPlaybackDownloadIds } from '../../helpers/downloadPlayback.js'

/** The fields of a download that decide which download plays a video locally. */
function playbackSignature(download) {
  if (!download || !isDownloadPlaybackSupported(download)) return ''
  return JSON.stringify([download.mode, (download.files ?? []).map(file => [
    file.videoId, file.extension, file.path, file.available
  ])])
}

// replace with a Map after the Pinia migration
const state = {
  ytDlpDownloads: {},
  // Progress updates arrive several times per second, so the playback index
  // only rebuilds when a download's playable files change.
  localPlaybackRevision: 0,
  ytDlpDownloadsLoaded: false
}

const getters = {
  getYtDlpDownloads(state) {
    return state.ytDlpDownloads
  },

  getLocalPlaybackDownloadIds(state) {
    // Track only the revision: progress updates replace downloads without
    // changing which files play locally.
    state.localPlaybackRevision // eslint-disable-line no-unused-expressions
    return localPlaybackDownloadIds(toRaw(state.ytDlpDownloads))
  },

  /**
   * The IDs of the videos each download plays, by download ID, so cards look
   * up their own video instead of scanning the download's files on every
   * progress update. Only downloads the watch page plays are listed, as only
   * their file changes update `localPlaybackRevision`.
   * @returns {Map<string, Set<string>>}
   */
  getPlayableDownloadVideoIds(state) {
    state.localPlaybackRevision // eslint-disable-line no-unused-expressions
    const videoIdsByDownload = new Map()
    for (const download of Object.values(toRaw(state.ytDlpDownloads))) {
      if (!isDownloadPlaybackSupported(download)) continue
      const videoIds = new Set()
      for (const file of download.files ?? []) {
        if (file.videoId && isPlayableDownloadFile(file)) videoIds.add(file.videoId)
      }
      videoIdsByDownload.set(String(download.id), videoIds)
    }
    return videoIdsByDownload
  }
}

const actions = {}

const mutations = {
  /**
   * @param {object} state
   * @param {import('../../../main/ytDlp').YtDlpDownloadStatus} download
   */
  upsertYtDlpDownload(state, download) {
    const previous = toRaw(state.ytDlpDownloads)[download.id]
    if (playbackSignature(previous) !== playbackSignature(download)) state.localPlaybackRevision++
    state.ytDlpDownloads[download.id] = download
  },

  removeYtDlpDownload(state, id) {
    if (playbackSignature(toRaw(state.ytDlpDownloads)[id]) !== '') state.localPlaybackRevision++
    delete state.ytDlpDownloads[id]
  },

  setYtDlpDownloadsLoaded(state) {
    state.ytDlpDownloadsLoaded = true
  }
}

export default {
  state,
  getters,
  actions,
  mutations
}
