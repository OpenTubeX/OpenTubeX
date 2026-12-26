import { toRaw } from 'vue'
import { isDownloadPlaybackSupported, localEpisodeDownloadIds, localPlaybackDownloadIds } from '../../helpers/downloadPlayback.js'

/** The fields of a download that decide which download plays a video or RSS episode locally. */
function playbackSignature(download) {
  if (!download || !isDownloadPlaybackSupported(download)) return ''
  // Episodes play only completed downloads, also on Android, where failed ones play videos.
  return JSON.stringify([download.mode, download.status, (download.files ?? []).map(file => [
    file.videoId, file.extension, file.path, file.available
  ])])
}

// replace with a Map after the Pinia migration
const state = {
  ytDlpDownloads: {},
  // Progress updates arrive several times per second, so the playback index
  // only rebuilds when a download's playable files change.
  localPlaybackRevision: 0,
  ytDlpDownloadsLoaded: false,
  /** Whether reading the download records failed, so they stay unknown in this window */
  ytDlpDownloadsLoadFailed: false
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

  /** The download that plays each RSS episode, by the episode's history ID */
  getLocalEpisodeDownloadIds(state) {
    state.localPlaybackRevision // eslint-disable-line no-unused-expressions
    return localEpisodeDownloadIds(toRaw(state.ytDlpDownloads))
  }
}

const actions = {}

const mutations = {
  /**
   * @param {object} state
   * @param {import('../../../main/ytDlpDownloads').YtDlpDownloadStatus} download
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
  },

  setYtDlpDownloadsLoadFailed(state) {
    state.ytDlpDownloadsLoadFailed = true
  }
}

export default {
  state,
  getters,
  actions,
  mutations
}
