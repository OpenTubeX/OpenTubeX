import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { Capacitor } from '@capacitor/core'
import { applySource, isSourceUsable, snapshotSource } from '../../helpers/player/playbackSource'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import {
  downloadedFileMimeType,
  downloadWatchRoute,
  isExternalMediaDownload,
  isPlayableDownloadFile,
  isSectionDownload,
} from '../../helpers/downloadPlayback'
import { usesInvidiousApi } from '../../../apiBackends'
import { parseDownloadTimestamp } from '../../../ytDlpArguments'
import { routeWithoutQuery } from '../../tabs/routes'
import { MANIFEST_TYPE_SABR } from '../../helpers/player/SabrManifestParser'

// Network recovery retries unreachable YouTube metadata indefinitely while the
// internet check succeeds, so a completed download stops waiting for it.
const DOWNLOADED_PLAYBACK_METADATA_TIMEOUT_MS = 3000

/** Plays the downloaded copy of a video, and switches between it and the online streams. */
export const downloadedPlaybackComputed = {
  // Includes playable files of failed Android downloads, which the format prompt leaves out.
  isDownloaded: function () {
    return this.$store.getters.getLocalPlaybackDownloadIds.has(this.videoId)
  },
  /**
   * The download this video plays from: the route's, when it has the video,
   * or else this device's own download of it. Synced tabs, links and other
   * devices' videos open without a download, or with another device's ID.
   * @returns {{ id: number, filePath: string | null } | null}
   */
  preferredDownload: function () {
    const routeId = Number(this.tabRoute.query.downloadId)
    const filePath = this.tabRoute.query.downloadFilePath
    if (Number.isInteger(routeId) &&
      this.$store.getters.getYtDlpDownloads[routeId]?.files?.some(file => file.videoId === this.videoId &&
        (typeof filePath === 'string' || file.available !== false))) {
      return { id: routeId, filePath: typeof filePath === 'string' ? filePath : null }
    }
    // iOS plays downloads natively from the card click instead of on the watch page.
    if (this.onlinePlaybackChosen || process.env.IS_IOS || !this.$store.getters.getEnableDownloads) return null
    const id = this.$store.getters.getLocalPlaybackDownloadIds.get(this.videoId)
    return id === undefined ? null : { id, filePath: null }
  },
  localPlaybackDownloads: function (_vm, previous) {
    const activeDownloadId = this.localFilePlayback ? this.localPlaybackDownloadId : null
    const downloads = Object.values(this.$store.getters.getYtDlpDownloads)
      .filter(download => download.status === 'completed' && ['video', 'audio'].includes(download.mode))
      // Files of other sites have their extractor's IDs, which aren't YouTube's.
      // A section only stands for the video while it plays.
      .filter(download => !isExternalMediaDownload(download) &&
        (download.id === activeDownloadId || !isSectionDownload(download)))
      .filter(download => download.files?.some(file => file.videoId === this.videoId && file.available !== false))
      .toSorted((a, b) => b.id - a.id)

    const result = ['video', 'audio'].flatMap(mode => {
      const download = downloads.find(download => (
        download.id === activeDownloadId && download.mode === mode
      )) ?? downloads.find(download => download.mode === mode)
      return download === undefined
        ? []
        : [{ id: download.id, mode, active: download.id === activeDownloadId }]
    })
    // Progress updates of any download re-run this several times per
    // second. Keep the previous array while its content stays the same, so
    // that they neither render the page nor pass a new prop to the video info.
    const unchanged = previous?.length === result.length && previous.every((download, index) => (
      download.id === result[index].id && download.mode === result[index].mode &&
      download.active === result[index].active
    ))
    return unchanged ? previous : result
  },
  offlineDownloadSuggestions: function () {
    const seen = new Set([this.videoId])
    return Object.values(this.$store.getters.getYtDlpDownloads)
      // Media of other sites plays on its own page, not among YouTube videos,
      // and a section isn't the video it is part of.
      .filter(download => download.status === 'completed' && ['video', 'audio'].includes(download.mode) &&
        !isExternalMediaDownload(download) && !isSectionDownload(download))
      .toSorted((a, b) => b.id - a.id)
      .flatMap(download => (download.files ?? []).filter(isPlayableDownloadFile).map(file => ({
        videoId: file.videoId,
        title: file.title || (download.videoId === file.videoId ? download.title : '') || file.videoId,
        author: file.author || download.author || '',
        authorId: file.authorId || download.authorId || '',
        thumbnail: download.videoId === file.videoId || (download.retryPayload?.externalUrl && download.files.length === 1)
          ? download.thumbnail
          : '',
        route: downloadWatchRoute(download, file.videoId, file.path)
      })))
      .filter(video => {
        if (!video.videoId || seen.has(video.videoId)) return false
        seen.add(video.videoId)
        return !isVideoHiddenByPreferences(video, {
          hiddenChannelNames: this.$store.getters.getChannelsHiddenNamesToRemove,
          hiddenVideoIds: this.$store.getters.getVideosHiddenIdsToRemove,
          forbiddenTitles: this.$store.getters.getForbiddenTitlesToRemove,
          hideChannelsBasedOnText: false
        })
      })
  },
  /** Whether a download of only a section of the video plays, whose timeline isn't the video's */
  playsSectionDownload: function () {
    return this.localFilePlayback && this.localPlaybackIsSection
  },
  downloadAvailable() {
    // yt-dlp can't download what YouTube refuses to play
    return !this.isOffline && !this.isUpcoming && !this.isPaidTrailer && this.nonRetryablePlaybackError === null &&
      supportsYtDlp && this.$store.getters.getEnableDownloads
  },
}

export const downloadedPlaybackMethods = {
  handleDownloadConnectionChange({ detail }) {
    this.isOffline = detail === 'offline'
    if (this.isOffline && !this.watchingPlaylist) {
      // The recommended video that the countdown would open needs the internet.
      if (this.playNextTimeout) this.stopAfterVideoEnded()
      this.abortAutoplayCountdown(true)
    }
    if (detail !== 'offline' && this.downloadedPlaybackWithoutMetadata && !this.downloadedMetadataLoading) {
      this.downloadedMetadataLoading = true
      const loadGeneration = ++this.videoLoadGeneration
      const load = !process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(this.backendPreference)
        ? this.getVideoInformationInvidious(loadGeneration, true)
        : this.getVideoInformationLocal(loadGeneration, true)
      Promise.resolve(load).finally(() => {
        if (loadGeneration === this.videoLoadGeneration) this.downloadedMetadataLoading = false
      })
    }
    if (detail !== 'offline' || !this.isLoading || this.localFilePlayback) return
    if (this.finishDownloadedPlaybackWithoutMetadata()) {
      // Ignore metadata responses that arrive after switching to the local file.
      this.videoLoadGeneration++
    }
  },

  /**
   * Keeps the normal online metadata while replacing its streaming formats
   * with a completed file selected from the Downloads page.
   */
  applyDownloadedPlaybackSource: function (downloadId = this.preferredDownload?.id, filePath = this.preferredDownload?.filePath ?? null) {
    if (!Number.isInteger(downloadId) || (filePath !== null && typeof filePath !== 'string')) return false
    // The cleanup of watched downloads may be removing the file, so the video
    // streams, or the loader opens it once the hold is ready
    const hold = this.holdCurrentMedia()
    if (hold?.pending || hold?.blocked) return false

    const download = this.$store.getters.getYtDlpDownloads[downloadId]
    const file = (download?.status === 'completed' || (process.env.IS_CAPACITOR && download?.status === 'failed')) && ['video', 'audio'].includes(download.mode)
      ? download.files?.find(file => file.videoId === this.videoId && file.available !== false &&
          (filePath === null || file.path === filePath))
      : null
    if (!file) return false

    const mimeType = downloadedFileMimeType(download, file)
    if (mimeType === undefined) return false

    this.cacheOnlinePlaybackSource()
    const url = process.env.IS_CAPACITOR
      ? Capacitor.convertFileSrc(file.path)
      : `downloadmedia://file/${downloadId}/${this.videoId}${filePath === null ? '' : `?path=${encodeURIComponent(file.path)}`}`
    const source = {
      sabrData: null,
      streamingDataExpiryDate: null,
      activePlaybackEngine: 'built-in',
      activePlaybackEngineVersion: null,
    }
    if (download.mode === 'audio') {
      Object.assign(source, { manifestSrc: url, manifestMimeType: mimeType, legacyFormats: [] })
      this.activeFormat = 'audio'
    } else {
      const hasDimensions = Number.isInteger(file.width) && Number.isInteger(file.height)
      // A video file plays as a legacy format, which keeps the manifest type
      source.manifestSrc = null
      source.legacyFormats = [{
        itag: 0,
        qualityLabel: hasDimensions
          ? `${file.width}×${file.height} • ${this.t('Downloads.Local File')}`
          : this.t('Downloads.Local File'),
        fps: null,
        bitrate: 0,
        mimeType,
        height: file.height ?? 0,
        width: file.width ?? 0,
        localFile: true,
        localFileLabel: this.t('Downloads.Local File'),
        url
      }]
      this.activeFormat = 'legacy'
    }
    applySource(this, source)
    // A section's length isn't the video's, which its history records
    if (Number.isFinite(file.duration) && file.duration > 0 && !isSectionDownload(download)) {
      this.videoLengthSeconds = file.duration
    }
    this.thumbnail = download.thumbnail || this.thumbnail
    const useFileMetadata = this.downloadedPlaybackWithoutMetadata && filePath !== null
    if (this.errorMessage || useFileMetadata) {
      this.showDownloadedFileMetadata(download, file, useFileMetadata)
    }
    // A reached limit let only the section that played finish
    if (this.localPlaybackIsSection && (this.localPlaybackDownloadId !== downloadId || this.localPlaybackFilePath !== filePath)) {
      this.wellbeingFinishing = false
    }
    this.localFilePlayback = true
    this.localPlaybackDownloadId = downloadId
    this.localPlaybackFilePath = filePath
    this.localPlaybackIsSection = isSectionDownload(download)
    this.localPlaybackSectionStart = parseDownloadTimestamp(download.retryPayload?.startTime) ?? 0
    this.localPlaybackSectionSeconds = this.localPlaybackIsSection && Number.isFinite(file.duration) && file.duration > 0
      ? file.duration
      : null
    this.playbackSourceKey++
    return file
  },

  /** Shows the page with what the download knows about its video, for when the video's own metadata is missing. */
  showDownloadedFileMetadata: function (download, file, withChannel) {
    const fileName = file.path.split(/[/\\]/).at(-1)?.replace(/\.[^.]+$/, '') ?? this.videoId
    this.videoTitle = file.title || (download.videoId === this.videoId ? download.title : '') || fileName
    this.hasResolvedVideoTitle = true
    if (withChannel) {
      this.channelId = file.authorId || this.channelId || this.historyEntry?.authorId || ''
      this.channelName = file.author || this.channelName || this.historyEntry?.author || ''
      this.initializePlaybackRate()
      this.initializeVideoQuality()
    }
    this.errorMessage = null
    this.isLoading = false
    this.updateTitle()
  },

  cacheOnlinePlaybackSource: function () {
    if (
      this.localFilePlayback ||
      (this.manifestSrc === null && this.legacyFormats.length === 0)
    ) return

    this.onlinePlaybackSource = {
      ...snapshotSource(this),
      activeFormat: this.activeFormat,
      hasBeenLoaded: this.sabrPlaybackLoaded
    }
  },

  restoreOnlinePlaybackSource: function () {
    const source = this.onlinePlaybackSource
    if (!isSourceUsable(source)) return false

    applySource(this, source)
    this.activeFormat = source.manifestMimeType === MANIFEST_TYPE_SABR &&
      !source.hasBeenLoaded && source.legacyFormats.length > 0
      ? 'legacy'
      : source.activeFormat
    this.localFilePlayback = false
    this.localPlaybackDownloadId = null
    this.localPlaybackFilePath = null
    this.localPlaybackIsSection = false
    this.localPlaybackSectionStart = 0
    this.localPlaybackSectionSeconds = null
    this.playbackSourceKey++
    return true
  },

  playbackSourceRouteBase: function (fullPath) {
    return routeWithoutQuery(fullPath, 'downloadId', 'downloadFilePath')
  },

  watchRouteWithoutTimestamp: function (fullPath) {
    return routeWithoutQuery(fullPath, 'timestamp')
  },

  replacePlaybackSourceRoute: async function (downloadId = null) {
    const query = { ...this.tabRoute.query }
    delete query.downloadFilePath
    if (downloadId === null) {
      delete query.downloadId
    } else {
      query.downloadId = String(downloadId)
    }

    const location = { path: this.tabRoute.path, query }
    const fullPath = this.tabRouter.resolve(location).fullPath
    if (fullPath === this.tabRoute.fullPath) return

    await this.tabRouter.replace(location)
  },

  finishDownloadedPlaybackWithoutMetadata: function () {
    // Without metadata that says the video is family friendly, only a
    // download opened from the downloads plays.
    if (this.showFamilyFriendlyOnly && this.isFamilyFriendly !== true &&
      this.preferredDownload?.id !== Number(this.tabRoute.query.downloadId)) return false
    const file = this.applyDownloadedPlaybackSource()
    if (!file) return false

    const download = this.$store.getters.getYtDlpDownloads[this.localPlaybackDownloadId]
    this.downloadedPlaybackWithoutMetadata = true
    this.showDownloadedFileMetadata(download, file, true)
    return true
  },

  /**
   * Plays a completed download when its metadata is late. The pending request
   * then only fills in the metadata, as after reconnecting.
   */
  scheduleDownloadedPlaybackFallback: function (loadGeneration, videoId) {
    clearTimeout(this.downloadedPlaybackFallbackTimer)
    // Without metadata it's unknown whether the video is family friendly.
    if (this.showFamilyFriendlyOnly) return
    // Download records load at startup, so the timer looks for the download again.
    if (this.preferredDownload === null &&
      !(this.$store.getters.getEnableDownloads && !this.$store.state.downloads.ytDlpDownloadsLoaded)) return
    this.downloadedPlaybackFallbackTimer = setTimeout(() => {
      if (this.isCurrentVideoLoad(loadGeneration, videoId) && this.isLoading && !this.localFilePlayback && !this.showFamilyFriendlyOnly) {
        // The records can take longer than that
        if (!this.finishDownloadedPlaybackWithoutMetadata()) this.scheduleDownloadedPlaybackFallback(loadGeneration, videoId)
      }
    }, DOWNLOADED_PLAYBACK_METADATA_TIMEOUT_MS)
  },

  finishMetadataLoad: function () {
    const playedWithoutMetadata = this.downloadedPlaybackWithoutMetadata
    this.isLoading = false
    this.downloadedPlaybackWithoutMetadata = false
    // The page had already finished loading, so the isLoading watcher won't cache it.
    if (playedWithoutMetadata) this.updateVideoMetadataCache()
  },

  /** Returns whether the download already plays without this load's metadata. */
  settleDownloadedPlaybackFallback: function () {
    clearTimeout(this.downloadedPlaybackFallbackTimer)
    return this.downloadedPlaybackWithoutMetadata
  },

  useOnlinePlaybackSource: async function () {
    if (!this.localFilePlayback) return

    this.onlinePlaybackChosen = true
    const playbackPosition = this.getTimestamp() || this.oneTimeTimestamp
    if (this.restoreOnlinePlaybackSource()) {
      await this.replacePlaybackSourceRoute()
      return
    }

    const player = this.$refs.player
    // The download's quality says nothing about the one to stream
    if (player) this.setPlayerHandoffState({ ...player.getPlayerHandoffState(), videoQuality: this.currentVideoQuality })
    this.preserveTitleOnNextReload = true

    const query = { ...this.tabRoute.query }
    delete query.downloadId
    delete query.downloadFilePath
    if (playbackPosition > 0) query.oneTimeTimestamp = playbackPosition
    const location = { path: this.tabRoute.path, query }
    // The download may come from this device rather than the route.
    if (this.tabRouter.resolve(location).fullPath === this.tabRoute.fullPath) {
      await this.reloadView()
      return
    }
    await this.tabRouter.replace(location)
  },

  useLocalPlaybackSource: async function (downloadId) {
    if (!Number.isInteger(downloadId) ||
      !this.localPlaybackDownloads.some(download => download.id === downloadId)) return

    if (!this.applyDownloadedPlaybackSource(downloadId, null)) return

    this.onlinePlaybackChosen = false
    await this.replacePlaybackSourceRoute(downloadId)
  },
}
